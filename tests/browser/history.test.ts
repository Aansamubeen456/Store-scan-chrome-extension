// Deleting saved data in chunks under the snapshot lock, and hiding expired or half-deleted data
// (docs/DESIGN.md §7.2, §7.4; D44, D46), against a real IndexedDB and real Web Locks.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  cleanUpSavedData,
  deleteAllHistory,
  deleteLoads,
  deleteStoreHistory,
  type DeleteProgress,
} from '../../src/app/history';
import { heldLockNames, tryHold, type HeldLock } from '../../src/app/locks';
import { newJob, type JobRecord } from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import { addDiagnostic, listDiagnostics } from '../../src/db/diagnostics';
import {
  deleteSnapshotChunk,
  deleteSnapshotRows,
  expiredSnapshots,
  markDeleting,
  noteUse,
} from '../../src/db/history';
import { addJob, countJobItems, getJob } from '../../src/db/jobs';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { latestProfile } from '../../src/db/profiles';
import { DB_NAME, type SnapshotRow } from '../../src/db/schema';
import { RESUME_WINDOW_MS } from '../../src/shared/limits';

let db: StoreScanDb;
const held: HeldLock[] = [];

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
  for (const lock of held.splice(0)) lock.release();
  db.close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

function catalogSnapshot(id: string, fields: Partial<SnapshotRow> = {}): SnapshotRow {
  return {
    id,
    storeKey: 'one.example',
    kind: 'catalog',
    status: 'complete',
    finishedAt: 1,
    pinned: 0,
    ...fields,
  } as SnapshotRow;
}

/** A snapshot of `count` products whose records are `hash-<from>` … `hash-<from + count − 1>`. */
async function seedSnapshot(id: string, from: number, count: number, extra = 0): Promise<void> {
  const tx = db.transaction(
    ['snapshots', 'snapshotProducts', 'productRecords', 'memberships', 'collections'],
    'readwrite',
  );
  void tx.objectStore('snapshots').put(catalogSnapshot(id));
  for (let n = from; n < from + count; n += 1) {
    void tx.objectStore('productRecords').put({
      hash: `hash-${n}`,
      product: { id: `${n}`, handle: `p${n}`, tags: [], options: [], variants: [], images: [] },
    });
    void tx.objectStore('snapshotProducts').put({
      snapshotId: id,
      productId: `p${n}`,
      hash: `hash-${n}`,
      fetchIndex: n,
      page: 1,
      source: 'products.json',
      fetchedAt: 1,
    });
  }
  for (let n = 0; n < extra; n += 1) {
    void tx
      .objectStore('memberships')
      .put({ snapshotId: id, collectionId: 'c1', productId: `p${n}`, position: n });
  }
  void tx.objectStore('collections').put({
    snapshotId: id,
    collectionId: 'c1',
    listIndex: 0,
    foundVia: 'list',
    record: { id: 'c1', handle: 'c1' },
  });
  await tx.done;
}

const job = (id: string, fields: Partial<JobRecord> = {}): JobRecord => ({
  ...newJob({
    id,
    type: 'catalog',
    storeKey: 'one.example',
    scope: {},
    settings: clampSettings({}),
    extensionVersion: '0.0.1',
    unit: 'pages',
    now: 0,
  }),
  ...fields,
});

const store = (storeKey: string) =>
  db.put('stores', { storeKey, origin: `https://${storeKey}`, firstSeen: 1, lastUsedAt: 1 });

describe('chunked delete (DESIGN §7.2)', () => {
  it('[D46] removes 500 rows per transaction and keeps records another snapshot still uses', async () => {
    await seedSnapshot('s1', 0, 1_200, 300);
    await seedSnapshot('s2', 1_100, 100);
    expect(await markDeleting(db, 's1')).toBe(true);
    const chunks: number[] = [];
    for (let removed = -1; removed !== 0;) {
      removed = await deleteSnapshotChunk(db, 's1');
      chunks.push(removed);
    }
    expect(chunks).toEqual([500, 500, 500, 1, 0]);
    await deleteSnapshotRows(db, 's1');
    expect(await db.get('snapshots', 's1')).toBeUndefined();
    expect(await db.count('productRecords')).toBe(100);
    expect(await db.get('productRecords', 'hash-1150')).toBeDefined();
    expect(await db.count('snapshotProducts')).toBe(100);
    expect(await db.get('snapshots', 's2')).toBeDefined();
  });

  it('[D44] a delete cut off halfway is hidden at once and finished by the next clean-up', async () => {
    await seedSnapshot('s1', 0, 700);
    await markDeleting(db, 's1');
    await deleteSnapshotChunk(db, 's1');
    expect((await db.get('snapshots', 's1'))?.status).toBe('deleting');

    const busy = await tryHold('heavy:one.example');
    if (busy === null) throw new Error('lock taken');
    await cleanUpSavedData(db, 10);
    expect(await db.get('snapshots', 's1')).toBeDefined();
    busy.release();
    // Chrome frees a lock a moment after its holder lets go.
    await expect.poll(async () => (await heldLockNames()).has('heavy:one.example')).toBe(false);

    await cleanUpSavedData(db, 10);
    expect(await db.get('snapshots', 's1')).toBeUndefined();
    expect(await db.count('productRecords')).toBe(0);
  });

  it('[D44] data kept while history was off is gone on read, then deleted by clean-up', async () => {
    await db.put('snapshots', catalogSnapshot('kept', { deleteAfter: 100 }));
    await db.put('snapshots', catalogSnapshot('pinned', { deleteAfter: 100, pinned: 1 }));
    expect((await expiredSnapshots(db, 99)).map((s) => s.id)).toEqual([]);
    expect((await expiredSnapshots(db, 100)).map((s) => s.id)).toEqual(['kept']);
    await cleanUpSavedData(db, 100);
    expect(await db.get('snapshots', 'kept')).toBeUndefined();
    expect(await db.get('snapshots', 'pinned')).toBeDefined();
  });

  it('[F13] [D44] a use keeps such data 24 h from then; what is past its end never comes back', async () => {
    const now = 1_800_000_000_000;
    const endOf = async (id: string) => (await db.get('snapshots', id))?.deleteAfter;
    await db.put('snapshots', catalogSnapshot('kept', { deleteAfter: now + 1 }));
    await db.put('snapshots', catalogSnapshot('past', { deleteAfter: now }));
    await db.put(
      'snapshots',
      catalogSnapshot('going', { deleteAfter: now + 1, status: 'deleting' }),
    );
    await db.put('snapshots', catalogSnapshot('saved'));
    await noteUse(db, ['kept', 'past', 'going', 'saved', 'no-such'], now);
    expect(await endOf('kept')).toBe(now + RESUME_WINDOW_MS);
    expect(await endOf('past')).toBe(now);
    expect(await endOf('going')).toBe(now + 1);
    // Kept until the user deletes it: it gets no end.
    expect(await endOf('saved')).toBeUndefined();
    // Another window's clock, a little behind, never brings the end nearer.
    await noteUse(db, ['kept'], now - 5_000);
    expect(await endOf('kept')).toBe(now + RESUME_WINDOW_MS);
    // Clean-up a day after the first load, but within a day of the use: still there.
    await cleanUpSavedData(db, now + RESUME_WINDOW_MS - 1);
    expect(await endOf('kept')).toBe(now + RESUME_WINDOW_MS);
    expect(await db.get('snapshots', 'past')).toBeUndefined();
  });

  it('[D44] a profile being deleted or past its time is never shown', async () => {
    const profile = (id: string, finishedAt: number, fields: Partial<SnapshotRow> = {}) =>
      ({
        id,
        storeKey: 'one.example',
        kind: 'profile',
        status: 'complete',
        pinned: 0,
        finishedAt,
        lastSeenAt: finishedAt,
        profile: {},
        ...fields,
      }) as SnapshotRow;
    await db.put('snapshots', profile('old', 1));
    await db.put('snapshots', profile('expired', 2, { deleteAfter: 50 }));
    await db.put('snapshots', profile('deleting', 3, { status: 'deleting' }));
    expect((await latestProfile(db, 'one.example', 49))?.id).toBe('expired');
    expect((await latestProfile(db, 'one.example', 50))?.id).toBe('old');
  });
});

describe('Delete all history (SRS F13, DESIGN §7.2)', () => {
  it('[D46] cancels paused jobs, waits for an export reading a snapshot, then deletes all', async () => {
    await seedSnapshot('s1', 0, 10);
    await store('one.example');
    await addJob(db, job('scan', { state: 'paused', snapshotId: 's1' }), [{ status: 'planned' }]);
    const exporting = await tryHold('snapshot:s1', 'shared');
    if (exporting === null) throw new Error('lock taken');

    const progress: DeleteProgress[] = [];
    const deleting = deleteAllHistory(
      db,
      () => 5,
      (step) => progress.push(step),
    );
    await expect.poll(() => progress.some((step) => step.waiting)).toBe(true);
    expect(await db.get('snapshots', 's1')).toBeDefined();
    // No window can resume it while the delete waits.
    expect(await getJob(db, 'scan')).toMatchObject({
      state: 'cancelled',
      stateReason: 'data-deleted',
    });

    exporting.release();
    await deleting;
    expect(await db.count('snapshots')).toBe(0);
    expect(await db.count('stores')).toBe(0);
    expect(await db.count('productRecords')).toBe(0);
    expect(await getJob(db, 'scan')).toBeNull();
    expect(await countJobItems(db, 'scan')).toBe(0);
    expect(progress.at(-1)).toEqual({ waiting: false, done: 1, total: 1 });
  });

  it('[F13] the saved stores’ jobs go with them, but not one running, newer, or of a site not saved', async () => {
    await seedSnapshot('s1', 0, 1);
    await addJob(db, job('waiting', { state: 'queued', snapshotId: 's1' }));
    await addJob(db, job('done', { state: 'completed', snapshotId: 's1' }));
    await addJob(db, job('page', { state: 'paused', type: 'page-images' }));
    await addJob(db, job('running', { state: 'running' }));
    const own = await tryHold('job:running', 'exclusive');
    if (own === null) throw new Error('lock taken');
    held.push(own);
    // Its panel is gone, or the full disk had no room to say that it paused (DESIGN §7.4).
    await addJob(db, job('nobody', { state: 'running', snapshotId: 's1' }));
    await addJob(db, job('newer', { state: 'paused', createdAt: 6 }));
    await addJob(db, job('elsewhere', { state: 'paused', storeKey: 'site.example' }));
    await deleteAllHistory(db, () => 5);
    expect((await db.getAll('jobs')).map(({ id, state }) => [id, state])).toEqual([
      ['elsewhere', 'paused'],
      ['newer', 'paused'],
      ['running', 'running'],
    ]);
  });
});

describe('Deleting one store or some of its loads (SRS F13)', () => {
  it('[F13] [F13-acceptance] one store goes with every record of it; another keeps the products they share', async () => {
    await seedSnapshot('one', 0, 700, 20);
    await db.put('snapshots', {
      ...catalogSnapshot('visit', { pinned: 0 }),
      kind: 'profile',
      lastSeenAt: 1,
      profile: {},
    } as unknown as SnapshotRow);
    await seedSnapshot('two', 690, 20);
    await db.put('snapshots', catalogSnapshot('two', { storeKey: 'two.example' }));
    await store('one.example');
    await store('two.example');
    await addJob(db, job('done', { state: 'completed', snapshotId: 'one' }), [{ status: 'done' }]);
    await addJob(db, job('two-done', { state: 'completed', storeKey: 'two.example' }));
    const logged = (id: string, storeDomain?: string) =>
      addDiagnostic(db, {
        id,
        time: 1,
        area: 'store',
        code: 'profile.save-failed',
        ...(storeDomain === undefined ? {} : { storeDomain }),
      });
    await logged('one', 'one.example');
    await logged('two', 'two.example');
    await logged('none');

    const progress: DeleteProgress[] = [];
    await deleteStoreHistory(
      db,
      'one.example',
      () => 5,
      (step) => progress.push(step),
    );
    expect(progress).toEqual([
      { waiting: false, done: 1, total: 2 },
      { waiting: false, done: 2, total: 2 },
    ]);
    expect(await db.getAllKeys('stores')).toEqual(['two.example']);
    expect(await db.getAllKeys('snapshots')).toEqual(['two']);
    expect(await db.count('snapshotProducts')).toBe(20);
    expect(await db.count('productRecords')).toBe(20);
    expect(await db.count('memberships')).toBe(0);
    expect((await db.getAll('collections')).map((row) => row.snapshotId)).toEqual(['two']);
    expect(await db.getAllKeys('jobs')).toEqual(['two-done']);
    expect(await db.count('jobItems')).toBe(0);
    expect((await listDiagnostics(db)).map(({ id }) => id).sort()).toEqual(['none', 'two']);
  });

  it('[F13] a store saved again while its delete waited stays in the list', async () => {
    await seedSnapshot('s1', 0, 1);
    await store('one.example');
    const reading = await tryHold('snapshot:s1', 'shared');
    if (reading === null) throw new Error('lock taken');
    let waits = false;
    const deleting = deleteStoreHistory(
      db,
      'one.example',
      () => 5,
      ({ waiting }) => {
        waits ||= waiting;
      },
    );
    await expect.poll(() => waits).toBe(true);
    await db.put('snapshots', catalogSnapshot('later'));
    reading.release();
    await deleting;
    expect(await db.getAllKeys('snapshots')).toEqual(['later']);
    expect(await db.getAllKeys('stores')).toEqual(['one.example']);
  });

  it('[F13] [D46] some loads: the store and its finished jobs stay, waiting ones on them end', async () => {
    await seedSnapshot('old', 0, 10);
    await seedSnapshot('new', 5, 10);
    await store('one.example');
    await addJob(db, job('load', { state: 'completed', snapshotId: 'old' }));
    await addJob(db, job('enrich', { state: 'paused', snapshotId: 'old', type: 'enrich' }));
    await addJob(db, job('other', { state: 'paused', snapshotId: 'new' }));
    await deleteLoads(db, [{ id: 'old', storeKey: 'one.example' }], () => 5);
    expect(await db.getAllKeys('snapshots')).toEqual(['new']);
    expect(await db.count('productRecords')).toBe(10);
    expect(await db.count('stores')).toBe(1);
    expect(await getJob(db, 'load')).toMatchObject({ state: 'completed' });
    expect(await getJob(db, 'enrich')).toMatchObject({
      state: 'cancelled',
      stateReason: 'data-deleted',
    });
    expect(await getJob(db, 'other')).toMatchObject({ state: 'paused' });
  });
});

describe('a disk with no room even for the delete’s own notes (DESIGN §7.2)', () => {
  /** Every write is refused; removing still works, as Chrome does it (full-disk.test.ts). */
  function noRoom(): void {
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('no room', 'QuotaExceededError');
    });
    onTestFinished(() => spy.mockRestore());
  }

  it('[F13] [D46] a store goes with its waiting jobs; one that runs stays, and so does another store', async () => {
    await seedSnapshot('one', 0, 700, 20);
    await seedSnapshot('two', 690, 20);
    await db.put('snapshots', catalogSnapshot('two', { storeKey: 'two.example' }));
    await store('one.example');
    await store('two.example');
    await addJob(db, job('paused', { state: 'paused', snapshotId: 'one' }), [{ status: 'done' }]);
    await addJob(db, job('nobody', { state: 'running', snapshotId: 'one' }));
    await addJob(db, job('done', { state: 'completed', snapshotId: 'one' }));
    await addJob(db, job('newer', { state: 'paused', createdAt: 6 }));
    await addJob(db, job('running', { state: 'running' }));
    await addJob(db, job('two', { state: 'paused', storeKey: 'two.example' }));
    const own = await tryHold('job:running', 'exclusive');
    if (own === null) throw new Error('lock taken');
    held.push(own);
    noRoom();
    await deleteStoreHistory(db, 'one.example', () => 5);
    expect(await db.getAllKeys('stores')).toEqual(['two.example']);
    expect(await db.getAllKeys('snapshots')).toEqual(['two']);
    expect(await db.count('snapshotProducts')).toBe(20);
    expect(await db.count('productRecords')).toBe(20);
    expect(await db.count('memberships')).toBe(0);
    expect((await db.getAll('collections')).map((row) => row.snapshotId)).toEqual(['two']);
    expect(await db.getAllKeys('jobs')).toEqual(['newer', 'running', 'two']);
    expect(await db.count('jobItems')).toBe(0);
  });

  it('[F13] some loads go; a job waiting on them stays as it was', async () => {
    await seedSnapshot('old', 0, 10);
    await seedSnapshot('new', 5, 10);
    await addJob(db, job('enrich', { state: 'paused', snapshotId: 'old', type: 'enrich' }));
    noRoom();
    await deleteLoads(db, [{ id: 'old', storeKey: 'one.example' }], () => 5);
    expect(await db.getAllKeys('snapshots')).toEqual(['new']);
    expect(await db.count('productRecords')).toBe(10);
    expect(await getJob(db, 'enrich')).toMatchObject({ state: 'paused' });
  });

  it('[F13] cut off halfway, the load is whole: nothing shows it with products missing', async () => {
    await seedSnapshot('s1', 0, 1_200, 20);
    noRoom();
    const remove = IDBObjectStore.prototype.delete;
    const cut = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      const request = remove.call(this, key);
      // The header goes last: every other row is gone by now.
      if (this.name === 'snapshots') this.transaction.abort();
      return request;
    });
    onTestFinished(() => cut.mockRestore());
    await expect(deleteSnapshotRows(db, 's1')).rejects.toThrow();
    expect(cut.mock.calls.length).toBeGreaterThan(1_200);
    cut.mockRestore();
    expect(await db.get('snapshots', 's1')).toMatchObject({ status: 'complete' });
    expect(await db.count('snapshotProducts')).toBe(1_200);
    expect(await db.count('productRecords')).toBe(1_200);
    expect(await db.count('memberships')).toBe(20);

    await deleteSnapshotRows(db, 's1');
    expect(await db.count('snapshots')).toBe(0);
    expect(await db.count('productRecords')).toBe(0);
  });

  it('[F13] any other error still stops the delete', async () => {
    await seedSnapshot('s1', 0, 10);
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('closing', 'InvalidStateError');
    });
    onTestFinished(() => spy.mockRestore());
    await expect(deleteStoreHistory(db, 'one.example', () => 5)).rejects.toThrow('closing');
    expect(await db.count('snapshotProducts')).toBe(10);
  });
});

describe('the hourly clean-up (DESIGN §7.4)', () => {
  it('[D44] leaves a snapshot being read for the next one; drops jobs long finished', async () => {
    await seedSnapshot('read', 0, 1);
    await markDeleting(db, 'read');
    const reader = await tryHold('snapshot:read', 'shared');
    if (reader === null) throw new Error('lock taken');
    const finished = (id: string, finishedAt: number) => ({
      ...newJob({
        id,
        type: 'export',
        storeKey: 'one.example',
        scope: {},
        settings: clampSettings({}),
        extensionVersion: '0.0.1',
        unit: 'products',
        now: 0,
      }),
      state: 'completed' as const,
      finishedAt,
    });
    await addJob(db, finished('old', 0));
    await addJob(db, finished('recent', 10));
    await cleanUpSavedData(db, RESUME_WINDOW_MS + 5);
    expect(await db.get('snapshots', 'read')).toBeDefined();
    expect(await getJob(db, 'old')).toBeNull();
    expect(await getJob(db, 'recent')).not.toBeNull();
    reader.release();
    await reader.freed();
    await cleanUpSavedData(db, RESUME_WINDOW_MS + 5);
    expect(await db.get('snapshots', 'read')).toBeUndefined();
  });
});
