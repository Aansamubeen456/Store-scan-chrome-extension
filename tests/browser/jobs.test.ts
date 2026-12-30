// The job engine against a real IndexedDB, real Web Locks and real BroadcastChannels
// (docs/DESIGN.md §5, §13.1). Two engines in one page stand for two panels in two windows: they
// share the origin's locks and hear each other's "jobs changed" messages, as panels do.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  JOBS_CHANNEL,
  JobEngine,
  pauseOrphanedJobs,
  type EngineOptions,
  type JobContext,
  type JobRun,
} from '../../src/app/jobs';
import { heldLockNames, takeJobLocks, tryHold, type HeldLock } from '../../src/app/locks';
import { CURSOR_VERSIONS, newJob, type JobRecord } from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import { addJob, getJob, JobNotRunning } from '../../src/db/jobs';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { DB_NAME, type SnapshotRow } from '../../src/db/schema';
import { attachDiagnosticsWriter } from '../../src/platform/diagnostics';
import { RESUME_WINDOW_MS, SAVE_END_AGAIN_MS } from '../../src/shared/limits';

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
  // Whatever a job did, no lock may outlive it: a forgotten one would block its store.
  await expect.poll(async () => [...(await heldLockNames())]).toEqual([]);
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

function engine(options: Partial<EngineOptions> = {}): JobEngine {
  const made = new JobEngine({ db, extensionVersion: '0.0.1', ...options });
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

  it('[F13] [D44] a job on a load made with history off is a use of it, when it starts and when it ends', async () => {
    let now = 1_800_000_000_000;
    const load = { id: 'load', storeKey: 'one', kind: 'catalog', status: 'complete', pinned: 0 };
    await db.put('snapshots', { ...load, deleteAfter: now + 1 } as SnapshotRow);
    const end = async () => (await db.get('snapshots', 'load'))?.deleteAfter;
    const { run, finish, contexts } = gatedRun();
    const runner = engine({ now: () => now });
    const { job } = await runner.start({ ...catalogOf('one'), snapshotId: 'load' }, run);
    await expect.poll(() => contexts.length).toBe(1);
    await expect.poll(end).toBe(now + RESUME_WINDOW_MS);
    now += 60_000;
    finish();
    await expect.poll(() => stateOf(job.id)).toBe('completed');
    await expect.poll(end).toBe(now + RESUME_WINDOW_MS);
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

describe('jobs that can’t start (DESIGN §5.6, §5.7)', () => {
  const never: JobRun = () => Promise.reject(new Error('must not run'));

  it('[D37] one that is gone or over isn’t started; one from a newer version is left as it is', async () => {
    const runner = engine();
    expect(await runner.resume('gone', never)).toEqual({ kind: 'not-startable' });
    const over = stored({ state: 'completed' });
    const newer = stored({ state: 'paused', cursor: { v: CURSOR_VERSIONS.catalog + 1 } });
    for (const job of [over, newer]) await addJob(db, job);
    expect(await runner.resume(over.id, never)).toEqual({ kind: 'not-startable' });
    expect(await runner.resume(newer.id, never)).toEqual({ kind: 'newer-version' });
    expect(await getJob(db, newer.id)).toEqual(newer);
  });

  it('[D37] [D70] one past its window, or in an older format, ends when it is resumed', async () => {
    const runner = new JobEngine({
      db,
      extensionVersion: '0.0.1',
      now: () => RESUME_WINDOW_MS + 1,
      channel: null,
    });
    engines.push(runner);
    const cursor = { v: CURSOR_VERSIONS.catalog };
    const late = stored({ state: 'paused', checkpointAt: 0, cursor });
    const older = stored({ state: 'paused', checkpointAt: RESUME_WINDOW_MS, cursor: { v: 0 } });
    for (const job of [late, older]) await addJob(db, job);
    const ended = { state: 'completed_with_gaps' };
    expect(await runner.resume(late.id, never)).toEqual({
      kind: 'ended',
      reason: 'not-resumed-in-time',
    });
    expect(await runner.resume(older.id, never)).toEqual({
      kind: 'ended',
      reason: 'older-version',
    });
    expect(await getJob(db, late.id)).toMatchObject(ended);
    expect(await getJob(db, older.id)).toMatchObject(ended);
  });

  it('[D36] one another window holds waits for it', async () => {
    const job = stored({ state: 'paused' });
    await addJob(db, job);
    const other = await tryHold(`job:${job.id}`);
    if (other === null) throw new Error('lock taken');
    held.push(other);
    expect(await engine().resume(job.id, never)).toEqual({ kind: 'queued', blockedBy: 'job' });
  });

  it('[D37] cancelled in the moment its locks are taken: it isn’t started, and holds nothing', async () => {
    const gated = gatedLocks('heavy:one');
    const panel = new JobEngine({ db, extensionVersion: '0.0.1', locks: gated.locks });
    engines.push(panel);
    const job = stored({ state: 'paused' });
    await addJob(db, job);
    const arrived = gated.close();
    const resuming = panel.resume(job.id, never);
    await arrived;
    await engine().cancel(job.id);
    gated.open();
    expect(await resuming).toEqual({ kind: 'not-startable' });
    expect(await stateOf(job.id)).toBe('cancelled');
    await expect.poll(async () => (await heldLockNames()).has('heavy:one')).toBe(false);
  });

  it('[D34] [D37] a start that can’t be saved gives its locks back', async () => {
    const gated = gatedLocks('heavy:one');
    const panel = new JobEngine({ db, extensionVersion: '0.0.1', locks: gated.locks });
    engines.push(panel);
    const job = stored({ state: 'paused' });
    await addJob(db, job);
    const arrived = gated.close();
    const resuming = panel.resume(job.id, never);
    await arrived;
    db.close();
    gated.open();
    await expect(resuming).rejects.toThrow();
    expect(await heldLockNames()).toEqual(new Set());
  });

  it('[D34] a job cancelled while it waits never starts', async () => {
    const one = gatedRun();
    const runner = engine();
    const first = await runner.start(catalogOf('one'), one.run);
    const second = await runner.start(catalogOf('one'), never);
    expect(second.result.kind).toBe('queued');
    expect(await runner.cancel(second.job.id)).toBe(true);
    one.finish();
    await expect.poll(() => stateOf(first.job.id)).toBe('completed');
    expect(await stateOf(second.job.id)).toBe('cancelled');
    expect(await runner.cancel(second.job.id)).toBe(false);
  });
});

describe('what a panel hears of its jobs (DESIGN §5.7)', () => {
  it('[D34] every change, in any window, until it stops listening', async () => {
    const here = engine();
    let changes = 0;
    const stop = here.follow(() => {
      changes += 1;
    });
    const { run, finish } = gatedRun();
    const { job } = await engine().start(catalogOf('one'), run);
    await expect.poll(() => changes).toBeGreaterThan(0);
    expect(here.isRunningHere(job.id)).toBe(false);
    stop();
    const heard = changes;
    finish();
    await expect.poll(() => stateOf(job.id)).toBe('completed');
    expect(changes).toBe(heard);
  });

  it('[D37] deleted under it in another window, a running job stops', async () => {
    const { run, contexts, finish } = gatedRun();
    const { job } = await engine().start(catalogOf('one'), run);
    await expect.poll(() => contexts.length).toBe(1);
    await db.delete('jobs', job.id);
    const otherWindow = new BroadcastChannel(JOBS_CHANNEL);
    otherWindow.postMessage('changed');
    await expect.poll(() => contexts[0]?.signal.reason as unknown).toBe('data-deleted');
    otherWindow.close();
    finish();
  });

  it('[D42] the database closing under a job is noted; its locks are given back', async () => {
    const noted: string[] = [];
    attachDiagnosticsWriter((entry) => {
      noted.push(entry.code);
      return Promise.resolve();
    }, true);
    const { run, finish, contexts } = gatedRun();
    const { job } = await engine().start(catalogOf('one'), run);
    await expect.poll(async () => (await getJob(db, job.id))?.checkpointAt).toBeDefined();
    expect(contexts).toHaveLength(1);
    db.close();
    finish();
    await expect.poll(() => noted).toEqual(['jobs.finish-failed']);
    await expect.poll(async () => (await heldLockNames()).has(`job:${job.id}`)).toBe(false);
  });
});

describe('a disk with no room even to note that a job stopped (DESIGN §7.4)', () => {
  const noRoom = () => new DOMException('no room', 'QuotaExceededError');
  /** Jobs' records can't be written until `free`. */
  function fullDisk(): { free(): void } {
    const { put } = IDBObjectStore.prototype;
    let full = true;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (full && this.name === 'jobs') throw noRoom();
      return put.apply(this, args);
    });
    onTestFinished(() => spy.mockRestore());
    return { free: () => (full = false) };
  }
  /** Only the panel's own waiting: the database and `expect.poll` keep real time. */
  function ownClock(): () => Promise<unknown> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    return () => vi.advanceTimersByTimeAsync(SAVE_END_AGAIN_MS);
  }
  /** A run that waits for `go`, then finds the disk full, as a checkpoint does. */
  function runIntoFull(): { run: JobRun; go(): void } {
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    return { run: () => gate.then(() => Promise.reject(noRoom())), go };
  }
  const PAUSED = { state: 'paused', stateReason: 'disk-full' };

  it('[D37] the panel says it paused, frees the store, and saves it once there is room', async () => {
    const later = ownClock();
    const panel = engine();
    const { run, go } = runIntoFull();
    const { job } = await panel.start(catalogOf('one'), run);
    const disk = fullDisk();
    let told = 0;
    panel.follow(() => (told += 1));
    go();
    await expect.poll(() => panel.job(job.id)).toMatchObject(PAUSED);
    expect(await panel.jobsOf('one')).toMatchObject([PAUSED]);
    expect(await stateOf(job.id)).toBe('running');
    await expect.poll(async () => (await heldLockNames()).size).toBe(0);
    expect(told).toBeGreaterThan(0);

    await later();
    await expect.poll(() => panel.job(job.id)).toMatchObject(PAUSED);
    expect(await stateOf(job.id)).toBe('running');
    disk.free();
    await later();
    await expect.poll(() => getJob(db, job.id)).toMatchObject(PAUSED);
  });

  it('[D37] all saved but its end: Resume finishes it at once, or says no while the disk is full', async () => {
    const panel = engine();
    const { run, finish } = gatedRun();
    const { job } = await panel.start(catalogOf('one'), run);
    await expect.poll(async () => (await getJob(db, job.id))?.checkpointAt).toBeDefined();
    const disk = fullDisk();
    finish();
    await expect.poll(() => panel.job(job.id)).toMatchObject(PAUSED);
    const done: JobRun = () => Promise.resolve({ state: 'completed' });
    await expect(panel.resume(job.id, done)).rejects.toThrow('no room');
    expect(await panel.job(job.id)).toMatchObject(PAUSED);
    disk.free();
    expect(await panel.resume(job.id, done)).toEqual({ kind: 'running' });
    await expect.poll(() => stateOf(job.id)).toBe('completed');
  });

  it('[D37] Pause and Cancel stop a run also then, and the last word is what is saved', async () => {
    const later = ownClock();
    const panel = engine();
    const { run, finish, contexts } = gatedRun();
    const { job } = await panel.start(catalogOf('one'), run);
    await expect.poll(async () => (await getJob(db, job.id))?.checkpointAt).toBeDefined();
    const disk = fullDisk();
    expect(await panel.pause(job.id)).toBe(true);
    expect(contexts[0]?.signal.aborted).toBe(true);
    expect(await panel.job(job.id)).toMatchObject({ state: 'paused', stateReason: 'user-paused' });
    expect(await panel.cancel(job.id)).toBe(true);
    const cancelled = { state: 'cancelled', stateReason: 'user-cancelled' };
    expect(await panel.job(job.id)).toMatchObject(cancelled);
    // Another window's job isn't this panel's to speak for.
    await expect(engine().cancel(job.id)).rejects.toThrow('no room');
    finish();
    await expect.poll(async () => (await heldLockNames()).size).toBe(0);
    disk.free();
    await later();
    await expect.poll(() => getJob(db, job.id)).toMatchObject(cancelled);
  });

  it('[D37] jobs a closed panel left are shown as paused, then saved; one that runs is left alone', async () => {
    const later = ownClock();
    const left = [stored({ state: 'running' }), stored({ state: 'running' })];
    const elsewhere = stored({ state: 'running' });
    const late = stored({ state: 'paused', checkpointAt: -RESUME_WINDOW_MS });
    for (const job of [...left, elsewhere, late]) await addJob(db, job);
    const other = await tryHold(`job:${elsewhere.id}`);
    if (other === null) throw new Error('lock taken');
    held.push(other);
    const disk = fullDisk();
    const { changed, stopped } = await pauseOrphanedJobs(db, 10);
    expect(changed).toBe(0);
    expect(new Set(stopped.map(({ id }) => id))).toEqual(new Set(left.map(({ id }) => id)));
    const panel = engine({ stopped });
    for (const { id } of left) expect(await panel.job(id)).toMatchObject(PAUSED);
    expect(await panel.job(elsewhere.id)).toMatchObject({ state: 'running' });
    disk.free();
    await later();
    for (const { id } of left) await expect.poll(() => getJob(db, id)).toMatchObject(PAUSED);
    expect(await stateOf(elsewhere.id)).toBe('running');
  });

  it('[D36] [D37] two windows know of the same one: resumed in one, the other doesn’t stop it', async () => {
    const later = ownClock();
    const job = stored({ state: 'running' });
    await addJob(db, job);
    const disk = fullDisk();
    const { stopped } = await pauseOrphanedJobs(db, 10);
    const [one, two] = [engine({ stopped }), engine({ stopped })];
    expect(await two.job(job.id)).toMatchObject(PAUSED);
    disk.free();
    const { run, finish, contexts } = gatedRun();
    expect(await one.resume(job.id, run)).toEqual({ kind: 'running' });
    expect(await two.job(job.id)).toMatchObject({ state: 'running' });
    await later();
    // Its own try is over by now: whatever it did, it did before this answer.
    expect(await two.job(job.id)).toMatchObject({ state: 'running' });
    expect(contexts[0]?.signal.aborted).toBe(false);
    finish();
    await expect.poll(() => stateOf(job.id)).toBe('completed');
  });

  it('[D42] the database closing meanwhile ends the tries, and is noted', async () => {
    const noted: string[] = [];
    attachDiagnosticsWriter((entry) => {
      noted.push(entry.code);
      return Promise.resolve();
    }, true);
    const later = ownClock();
    const panel = engine();
    const { run, go } = runIntoFull();
    const { job } = await panel.start(catalogOf('one'), run);
    fullDisk();
    go();
    await expect.poll(() => panel.job(job.id)).toMatchObject(PAUSED);
    db.close();
    await later();
    await expect.poll(() => noted).toEqual(['jobs.finish-failed']);
    await later();
    expect(noted).toHaveLength(1);
  });
});

describe('start-up step 3 (DESIGN §4.6, §5.2)', () => {
  it('[D36] [D37] pauses a running job nobody holds; leaves one another window runs', async () => {
    const orphan = stored({ state: 'running', startedAt: 0 });
    const elsewhere = stored({ state: 'running', startedAt: 0 });
    await addJob(db, orphan);
    await addJob(db, elsewhere);
    const other = await tryHold(`job:${elsewhere.id}`);
    if (other === null) throw new Error('lock taken');
    held.push(other);
    expect(await pauseOrphanedJobs(db, 10)).toEqual({ changed: 1, stopped: [] });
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
    expect(await pauseOrphanedJobs(db, RESUME_WINDOW_MS + 1)).toMatchObject({ changed: 2 });
    expect(await getJob(db, stale.id)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'not-resumed-in-time',
    });
    expect(await getJob(db, older.id)).toMatchObject({ stateReason: 'older-version' });
    expect(await stateOf(fresh.id)).toBe('paused');
  });
});
