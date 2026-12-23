// Deleting saved data in chunks under the snapshot lock, and hiding expired or half-deleted data
// (docs/DESIGN.md §7.2, §7.4; D44, D46), against a real IndexedDB and real Web Locks.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanUpSavedData, deleteAllHistory, type DeleteProgress } from '../../src/app/history';
import { heldLockNames, tryHold, type HeldLock } from '../../src/app/locks';
import { newJob } from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import {
  deleteSnapshotChunk,
  deleteSnapshotRows,
  expiredSnapshots,
  markDeleting,
} from '../../src/db/history';
import { addJob, getJob } from '../../src/db/jobs';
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
  it('[D46] waits for an export reading a snapshot, then deletes all and cancels its paused jobs', async () => {
    await seedSnapshot('s1', 0, 10);
    await db.put('stores', {
      storeKey: 'one.example',
      origin: 'https://one.example',
      firstSeen: 1,
      lastUsedAt: 1,
    });
    const paused = {
      ...newJob({
        id: 'scan',
        type: 'catalog',
        storeKey: 'one.example',
        scope: {},
        settings: clampSettings({}),
        extensionVersion: '0.0.1',
        snapshotId: 's1',
        unit: 'pages',
        now: 0,
      }),
      state: 'paused' as const,
    };
    await addJob(db, paused);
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

    exporting.release();
    await deleting;
    expect(await db.count('snapshots')).toBe(0);
    expect(await db.count('stores')).toBe(0);
    expect(await db.count('productRecords')).toBe(0);
    expect(await getJob(db, 'scan')).toMatchObject({
      state: 'cancelled',
      stateReason: 'data-deleted',
    });
    expect(progress.at(-1)).toEqual({ waiting: false, done: 1, total: 1 });
  });

  it('[D46] leaves other jobs as they are: finished ones, and those of other data', async () => {
    await seedSnapshot('s1', 0, 1);
    const job = (id: string, fields: object) => ({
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
    await addJob(db, job('waiting', { state: 'queued', snapshotId: 's1' }));
    await addJob(db, job('done', { state: 'completed', snapshotId: 's1' }));
    await addJob(db, job('other', { state: 'paused', snapshotId: 's2' }));
    await addJob(db, job('no-data', { state: 'paused' }));
    await deleteAllHistory(db, () => 5);
    const states = await Promise.all(
      ['waiting', 'done', 'other', 'no-data'].map(async (id) => (await getJob(db, id))?.state),
    );
    expect(states).toEqual(['cancelled', 'completed', 'paused', 'paused']);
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
