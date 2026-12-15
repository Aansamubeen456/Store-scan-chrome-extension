// The job engine against a real IndexedDB, real Web Locks and real BroadcastChannels
// (docs/DESIGN.md §5, §13.1). Two engines in one page stand for two panels in two windows: they
// share the origin's locks and hear each other's "jobs changed" messages, as panels do.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  JOBS_CHANNEL,
  JobEngine,
  pauseOrphanedJobs,
  type JobContext,
  type JobRun,
} from '../../src/app/jobs';
import { heldLockNames, takeJobLocks, tryHold, type HeldLock } from '../../src/app/locks';
import { CURSOR_VERSIONS, newJob, type JobRecord } from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import { addJob, getJob, JobNotRunning } from '../../src/db/jobs';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { DB_NAME } from '../../src/db/schema';
import { RESUME_WINDOW_MS } from '../../src/shared/limits';

let db: StoreScanDb;
const engines: JobEngine[] = [];
const held: HeldLock[] = [];
const settings = clampSettings({});

beforeEach(async () => {
  const opened = await openForStartup({
    onBlocked: () => undefined,
    onClosedForUpgrade: () => undefined,
    onTerminated: () => undefined,
  });
  if (opened.kind !== 'ready') throw new Error(`database: ${opened.kind}`);
  db = opened.db;
});

afterEach(async () => {
  for (const engine of engines.splice(0)) engine.close();
  for (const lock of held.splice(0)) lock.release();
  db.close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

function engine(): JobEngine {
  const made = new JobEngine({ db, extensionVersion: '0.0.1' });
  engines.push(made);
  return made;
}

/** A run that checkpoints once, then waits until the test lets it finish. */
function gatedRun(): { run: JobRun; finish: () => void; contexts: JobContext[] } {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const contexts: JobContext[] = [];
  const run: JobRun = async (context) => {
    contexts.push(context);
    await context.checkpoint(
      ['jobItems'],
      (tx) => tx.objectStore('jobItems').put({ jobId: context.job.id, seq: 1, status: 'saved' }),
      { cursor: { v: CURSOR_VERSIONS.catalog, page: 1 }, progress: { done: 1, unit: 'pages' } },
    );
    await gate;
    return { state: 'completed' };
  };
  return { run, finish, contexts };
}

/**
 * The page's real locks, except that requests for one name can be held at a gate, to stop a pass
 * of a panel's queue at a known point. `close` resolves once a request is waiting at the gate.
 */
function gatedLocks(gatedName: string): {
  locks: LockManager;
  close: () => Promise<void>;
  open: () => void;
} {
  let gate: Promise<void> | null = null;
  let openGate = (): void => undefined;
  let arrived = (): void => undefined;
  const locks = {
    request(name: string, options: LockOptions, callback: (lock: Lock | null) => unknown) {
      if (name !== gatedName || gate === null) {
        return navigator.locks.request(name, options, callback);
      }
      arrived();
      return gate.then(() => navigator.locks.request(name, options, callback));
    },
    query: () => navigator.locks.query(),
  } as unknown as LockManager;
  return {
    locks,
    close: () => {
      gate = new Promise<void>((resolve) => {
        openGate = resolve;
      });
      return new Promise<void>((resolve) => {
        arrived = resolve;
      });
    },
    open: () => {
      gate = null;
      openGate();
    },
  };
}

const catalogOf = (storeKey: string) => ({
  type: 'catalog' as const,
  storeKey,
  scope: { kind: 'all' },
  settings,
  unit: 'pages',
});

const stateOf = async (id: string): Promise<string | undefined> => (await getJob(db, id))?.state;

describe('locks (DESIGN §5.2)', () => {
  it('[D34] [D36] one heavy job per store, two across all stores; a failed try keeps nothing', async () => {
    const a = await takeJobLocks({ id: 'a', type: 'catalog', storeKey: 'one' }, null);
    expect(a.kind).toBe('held');
    expect(await takeJobLocks({ id: 'b', type: 'export', storeKey: 'one' }, null)).toEqual({
      kind: 'blocked',
      by: 'store',
    });
    const c = await takeJobLocks({ id: 'c', type: 'catalog', storeKey: 'two' }, null);
    expect(c.kind).toBe('held');
    expect(await takeJobLocks({ id: 'd', type: 'catalog', storeKey: 'three' }, null)).toEqual({
      kind: 'blocked',
      by: 'slots',
    });
    const names = await heldLockNames();
    expect(names.has('job:d')).toBe(false);
    expect(names.has('heavy:three')).toBe(false);
    const light = await takeJobLocks({ id: 'e', type: 'collections-list', storeKey: 'one' }, null);
    expect(light.kind).toBe('held');
    for (const taken of [a, c, light]) if (taken.kind === 'held') held.push(...taken.locks);
  });

  it('[D36] once `freed` settles, a released lock can be taken at once, every time', async () => {
    for (let round = 0; round < 50; round += 1) {
      const lock = await tryHold('freed-check');
      if (lock === null) throw new Error(`round ${round}: lock taken`);
      lock.release();
      await lock.freed();
      const again = await tryHold('freed-check');
      expect(again, `round ${round}`).not.toBeNull();
      again?.release();
      await again?.freed();
    }
  });

  it('[D46] readers share a snapshot; a writer waits for them', async () => {
    const job = (id: string) => ({
      id,
      type: 'verify' as const,
      storeKey: 'one',
      snapshotId: 's1',
    });
    const first = await takeJobLocks(job('r1'), 'shared');
    const second = await takeJobLocks(job('r2'), 'shared');
    expect([first.kind, second.kind]).toEqual(['held', 'held']);
    expect(await takeJobLocks(job('w1'), 'exclusive')).toEqual({ kind: 'blocked', by: 'snapshot' });
    for (const taken of [first, second]) if (taken.kind === 'held') held.push(...taken.locks);
  });

  it('[D36] a page that goes away releases its locks at once', async () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const inner = frame.contentWindow?.navigator.locks;
    if (inner === undefined) throw new Error('no frame');
    void inner.request('job:frame', () => new Promise<void>(() => undefined));
    await expect.poll(async () => (await heldLockNames()).has('job:frame')).toBe(true);
    const removedAt = performance.now();
    frame.remove();
    await expect.poll(async () => (await heldLockNames()).has('job:frame')).toBe(false);
    expect(performance.now() - removedAt).toBeLessThan(1_000);
  });
});

describe('running, pausing and resuming (DESIGN §5.3, §5.6, §5.7)', () => {
  it('[D37] a job saves its data with its cursor, finishes, and gives its locks back', async () => {
    const { run, finish } = gatedRun();
    const { job, result } = await engine().start(catalogOf('one'), run);
    expect(result).toEqual({ kind: 'running' });
    await expect.poll(async () => (await getJob(db, job.id))?.checkpointAt).toBeDefined();
    expect(await db.count('jobItems')).toBe(1);
    expect((await heldLockNames()).has(`job:${job.id}`)).toBe(true);
    finish();
    await expect.poll(() => stateOf(job.id)).toBe('completed');
    await expect.poll(async () => (await heldLockNames()).has(`heavy:one`)).toBe(false);
  });

  it('[D37] after a pause a checkpoint writes nothing; Resume carries on from the saved cursor', async () => {
    const runner = engine();
    let afterPause: unknown = null;
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const first: JobRun = async (context) => {
      const update = (page: number) => ({
        cursor: { v: CURSOR_VERSIONS.catalog, page },
        progress: { done: page, unit: 'pages' },
      });
      await context.checkpoint(
        ['jobItems'],
        (tx) => tx.objectStore('jobItems').put({ jobId: context.job.id, seq: 1, status: 'saved' }),
        update(1),
      );
      await gate;
      try {
        await context.checkpoint(
          ['jobItems'],
          (tx) =>
            tx.objectStore('jobItems').put({ jobId: context.job.id, seq: 2, status: 'saved' }),
          update(2),
        );
      } catch (error) {
        afterPause = error;
      }
      return { state: 'completed' };
    };
    const { job } = await runner.start(catalogOf('one'), first);
    await expect.poll(async () => (await getJob(db, job.id))?.checkpointAt).toBeDefined();
    expect(await runner.pause(job.id)).toBe(true);
    finish();
    await expect.poll(() => afterPause).toBeInstanceOf(JobNotRunning);
    expect(await stateOf(job.id)).toBe('paused');
    expect(await db.count('jobItems')).toBe(1);
    await expect.poll(async () => (await heldLockNames()).has(`job:${job.id}`)).toBe(false);

    let resumedFrom: unknown = null;
    const second: JobRun = async (context) => {
      resumedFrom = context.job.cursor;
      return { state: 'completed' };
    };
    expect(await runner.resume(job.id, second)).toEqual({ kind: 'running' });
    await expect.poll(() => stateOf(job.id)).toBe('completed');
    expect(resumedFrom).toEqual({ v: CURSOR_VERSIONS.catalog, page: 1 });
  });

  it('[D34] a second heavy job on a store waits in the other window and starts by itself', async () => {
    const one = gatedRun();
    const two = gatedRun();
    const first = await engine().start(catalogOf('one'), one.run);
    const second = await engine().start(catalogOf('one'), two.run);
    expect(second.result).toEqual({ kind: 'queued', blockedBy: 'store' });
    expect(await stateOf(second.job.id)).toBe('queued');
    one.finish();
    await expect.poll(() => stateOf(first.job.id)).toBe('completed');
    await expect.poll(() => stateOf(second.job.id)).toBe('running');
    two.finish();
    await expect.poll(() => stateOf(second.job.id)).toBe('completed');
  });

  it('[D34] a store freed while the queue is being tried is not missed: the queue is tried again', async () => {
    const gated = gatedLocks('heavy:two');
    const panel = new JobEngine({ db, extensionVersion: '0.0.1', locks: gated.locks });
    engines.push(panel);
    const otherWindow = new BroadcastChannel(JOBS_CHANNEL);
    try {
      // Another window's jobs hold both stores.
      const one = await tryHold('heavy:one');
      const two = await tryHold('heavy:two');
      if (one === null || two === null) throw new Error('store locks taken');
      held.push(two);
      const done: JobRun = () => Promise.resolve({ state: 'completed' });
      const first = await panel.start(catalogOf('one'), done);
      const second = await panel.start(catalogOf('two'), done);
      expect(first.result).toEqual({ kind: 'queued', blockedBy: 'store' });
      expect(second.result).toEqual({ kind: 'queued', blockedBy: 'store' });

      // A pass of the queue tries the first job, then stops at the second job's store lock…
      let stopped = false;
      void gated.close().then(() => {
        stopped = true;
      });
      while (!stopped) {
        otherWindow.postMessage('changed');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      // …while the first job's store frees up and the other window says so.
      one.release();
      await expect.poll(async () => (await heldLockNames()).has('heavy:one')).toBe(false);
      otherWindow.postMessage('changed');
      await new Promise((resolve) => setTimeout(resolve, 100));
      gated.open();

      await expect.poll(() => stateOf(first.job.id)).toBe('completed');
      expect(await stateOf(second.job.id)).toBe('queued');
    } finally {
      otherWindow.close();
    }
  });

  it('[D37] a job paused from another window stops at once, not at its next checkpoint', async () => {
    const { run, contexts, finish } = gatedRun();
    const { job } = await engine().start(catalogOf('one'), run);
    await expect.poll(() => contexts.length).toBe(1);
    await engine().pause(job.id);
    await expect.poll(() => contexts[0]?.signal.aborted).toBe(true);
    finish();
    expect(await stateOf(job.id)).toBe('paused');
  });

  it('[D37] an error after a checkpoint ends with gaps; before any, the job failed', async () => {
    const runner = engine();
    const late = await runner.start(catalogOf('one'), async (context) => {
      await context.checkpoint([], () => undefined, {
        cursor: { v: CURSOR_VERSIONS.catalog, page: 1 },
        progress: { done: 1, unit: 'pages' },
      });
      throw new Error('boom');
    });
    await expect.poll(() => stateOf(late.job.id)).toBe('completed_with_gaps');
    const early = await runner.start(catalogOf('two'), () => Promise.reject(new Error('boom')));
    await expect.poll(() => stateOf(early.job.id)).toBe('failed');
  });
});

describe('start-up step 3 (DESIGN §4.6, §5.2)', () => {
  function stored(fields: Partial<JobRecord>): JobRecord {
    return {
      ...newJob({
        id: crypto.randomUUID(),
        ...catalogOf('one'),
        extensionVersion: '0.0.1',
        now: 0,
      }),
      ...fields,
    };
  }

  it('[D36] [D37] pauses a running job nobody holds; leaves one another window runs', async () => {
    const orphan = stored({ state: 'running', startedAt: 0 });
    const elsewhere = stored({ state: 'running', startedAt: 0 });
    await addJob(db, orphan);
    await addJob(db, elsewhere);
    const other = await tryHold(`job:${elsewhere.id}`);
    if (other === null) throw new Error('lock taken');
    held.push(other);
    expect(await pauseOrphanedJobs(db, 10)).toBe(1);
    expect(await getJob(db, orphan.id)).toMatchObject({
      state: 'paused',
      stateReason: 'panel-closed',
    });
    expect(await stateOf(elsewhere.id)).toBe('running');
  });

  it('[D37] [D70] ends paused jobs past their window or made in an older cursor format', async () => {
    const cursor = { v: CURSOR_VERSIONS.catalog, page: 3 };
    const stale = stored({ state: 'paused', checkpointAt: 0, cursor });
    const older = stored({ state: 'paused', checkpointAt: RESUME_WINDOW_MS, cursor: { v: 0 } });
    const fresh = stored({ state: 'paused', checkpointAt: RESUME_WINDOW_MS, cursor });
    for (const job of [stale, older, fresh]) await addJob(db, job);
    expect(await pauseOrphanedJobs(db, RESUME_WINDOW_MS + 1)).toBe(2);
    expect(await getJob(db, stale.id)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'not-resumed-in-time',
    });
    expect(await getJob(db, older.id)).toMatchObject({ stateReason: 'older-version' });
    expect(await stateOf(fresh.id)).toBe('paused');
  });
});
