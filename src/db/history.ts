// Deleting snapshots in chunks, and hiding expired or half-deleted ones (docs/DESIGN.md §7.2, §7.4;
// D44, V179). The browser lock `snapshot:<id>` that makes a delete wait for an export or a scan is
// taken by the caller (`app/history.ts`): this module only touches the database.
import { DELETE_CHUNK_ROWS, RESUME_WINDOW_MS } from '../shared/limits';
import { isQuotaError } from '../shared/quota';
import type { StoreScanDb } from './open';
import type { SnapshotRow } from './schema';

/** A snapshot that may be shown, exported or resumed: not being deleted, not past `deleteAfter`. */
export function visibleSnapshot(row: SnapshotRow, now: number): boolean {
  return row.status !== 'deleting' && (row.deleteAfter === undefined || row.deleteAfter > now);
}

/**
 * Data loaded while history was off was used just now: kept for 24 h from here (F13, D44). Nothing
 * past its end comes back, and what is kept until the user deletes it gets no end.
 */
export async function noteUse(
  db: StoreScanDb,
  snapshotIds: readonly string[],
  now: number,
): Promise<void> {
  if (snapshotIds.length === 0) return;
  const tx = db.transaction('snapshots', 'readwrite');
  // Awaited together, so a failed request (a full disk) rejects here, not as a stray promise.
  await Promise.all([
    ...snapshotIds.map(async (id) => {
      const row = await tx.store.get(id);
      if (row?.deleteAfter === undefined || !visibleSnapshot(row, now)) return;
      const deleteAfter = Math.max(row.deleteAfter, now + RESUME_WINDOW_MS);
      await tx.store.put({ ...row, deleteAfter });
    }),
    tx.done,
  ]);
}

const rowsOf = (snapshotId: string): IDBKeyRange =>
  IDBKeyRange.bound([snapshotId], [snapshotId, []]);

/** Step 1: hidden everywhere from now on. Returns false if the snapshot is gone already. */
export async function markDeleting(db: StoreScanDb, snapshotId: string): Promise<boolean> {
  const tx = db.transaction('snapshots', 'readwrite');
  const row = await tx.store.get(snapshotId);
  if (row !== undefined && row.status !== 'deleting') {
    await tx.store.put({ ...row, status: 'deleting' } as SnapshotRow);
  }
  await tx.done;
  return row !== undefined;
}

/** All a snapshot has but its header. */
const ROWS = ['snapshotProducts', 'productRecords', 'memberships', 'collections'] as const;
type RowsTx = ReturnType<typeof rowsTx>;
const rowsTx = (db: StoreScanDb) => db.transaction(ROWS, 'readwrite');

/**
 * Removes up to `max` of the snapshot's rows, with the product records no other snapshot uses any
 * more (found through the `hash` index). Returns how many rows it removed: 0 means none are left.
 */
async function removeRows(tx: RowsTx, snapshotId: string, max: number): Promise<number> {
  // Asked for together, not row by row: a store of 25,000 products goes in seconds (V462).
  const products = tx.objectStore('snapshotProducts');
  const rows = await products.getAll(rowsOf(snapshotId), max);
  let removed = rows.length;
  const [first, last] = [rows[0], rows.at(-1)];
  if (first !== undefined && last !== undefined) {
    await products.delete(
      IDBKeyRange.bound([snapshotId, first.productId], [snapshotId, last.productId]),
    );
    // Requests run in order, so these counts already see the rows deleted above.
    await Promise.all(
      [...new Set(rows.map(({ hash }) => hash))].map(async (hash) => {
        if ((await products.index('hash').count(hash)) === 0) {
          await tx.objectStore('productRecords').delete(hash);
        }
      }),
    );
  }
  for (const table of ['memberships', 'collections'] as const) {
    if (removed === max) break;
    const store = tx.objectStore(table);
    const keys = await store.getAllKeys(rowsOf(snapshotId), max - removed);
    await Promise.all(keys.map((key) => store.delete(key)));
    removed += keys.length;
  }
  return removed;
}

/** Step 2: one chunk, in a transaction of its own. */
export async function deleteSnapshotChunk(
  db: StoreScanDb,
  snapshotId: string,
  max: number = DELETE_CHUNK_ROWS,
): Promise<number> {
  const tx = rowsTx(db);
  const removed = await removeRows(tx, snapshotId, max);
  await tx.done;
  return removed;
}

/** Step 3: the header goes last, and only once no row of the snapshot is left. */
export async function removeSnapshotHeader(db: StoreScanDb, snapshotId: string): Promise<boolean> {
  const tx = db.transaction(
    ['snapshots', 'snapshotProducts', 'memberships', 'collections'],
    'readwrite',
  );
  const left =
    (await tx.objectStore('snapshotProducts').count(rowsOf(snapshotId))) +
    (await tx.objectStore('memberships').count(rowsOf(snapshotId))) +
    (await tx.objectStore('collections').count(rowsOf(snapshotId)));
  if (left === 0) await tx.objectStore('snapshots').delete(snapshotId);
  await tx.done;
  return left === 0;
}

/**
 * All of a snapshot in one transaction, for a disk with no room to mark it first (§7.2): Chrome still
 * removes there, and one cut off halfway changes nothing, so no half-deleted load is ever shown.
 */
async function deleteAtOnce(db: StoreScanDb, snapshotId: string): Promise<void> {
  const tx = db.transaction(['snapshots', ...ROWS], 'readwrite');
  // A request that fails reports it; the transaction's own promise must not do so a second time.
  tx.done.catch(() => undefined);
  // The same four stores and one more, which idb's types take for another kind of transaction.
  const rows = tx as unknown as RowsTx;
  while ((await removeRows(rows, snapshotId, DELETE_CHUNK_ROWS)) > 0) {
    // In steps all the same: a load of 25,000 products isn't read into memory whole.
  }
  await tx.objectStore('snapshots').delete(snapshotId);
  await tx.done;
}

/** Steps 1–3 for one snapshot. Safe to run again after being cut off at any point. */
export async function deleteSnapshotRows(db: StoreScanDb, snapshotId: string): Promise<void> {
  try {
    if (!(await markDeleting(db, snapshotId))) return;
  } catch (error) {
    if (!isQuotaError(error)) throw error;
    await deleteAtOnce(db, snapshotId);
    return;
  }
  while ((await deleteSnapshotChunk(db, snapshotId)) > 0) {
    // One transaction per chunk: a delete cut off here is finished by the next clean-up.
  }
  await removeSnapshotHeader(db, snapshotId);
}

export interface SnapshotKey {
  id: string;
  storeKey: string;
}

/** One row at a time: a profile snapshot holds its pages' app signals, tens of kilobytes (V364). */
async function snapshotKeys(
  db: StoreScanDb,
  wanted: (row: SnapshotRow) => boolean,
): Promise<SnapshotKey[]> {
  const keys: SnapshotKey[] = [];
  let cursor = await db.transaction('snapshots').store.openCursor();
  while (cursor !== null) {
    const row = cursor.value;
    if (wanted(row)) keys.push({ id: row.id, storeKey: row.storeKey });
    cursor = await cursor.continue();
  }
  return keys;
}

export const allSnapshotKeys = (db: StoreScanDb): Promise<SnapshotKey[]> =>
  snapshotKeys(db, () => true);

/** Snapshots a delete started and didn't finish (§7.2): the clean-up finishes them. */
export const snapshotsBeingDeleted = (db: StoreScanDb): Promise<SnapshotKey[]> =>
  snapshotKeys(db, (row) => row.status === 'deleting');

/** Snapshots kept while history was off and now past their `deleteAfter` (D44, §7.4). */
export async function expiredSnapshots(db: StoreScanDb, now: number): Promise<SnapshotKey[]> {
  const range = IDBKeyRange.upperBound(now);
  return (await db.getAllFromIndex('snapshots', 'deleteAfter', range))
    .filter((row) => row.pinned === 0)
    .map((row) => ({ id: row.id, storeKey: row.storeKey }));
}

/**
 * The saved stores, once their snapshots are gone. One that was visited or loaded meanwhile stays in
 * the list, or what was saved then would belong to no store in it.
 */
export async function deleteStores(db: StoreScanDb, storeKeys: readonly string[]): Promise<void> {
  const tx = db.transaction(['stores', 'snapshots'], 'readwrite');
  const snapshots = tx.objectStore('snapshots').index('storeKindFinished');
  for (const key of storeKeys) {
    if ((await snapshots.count(IDBKeyRange.bound([key], [key, []]))) === 0) {
      await tx.objectStore('stores').delete(key);
    }
  }
  await tx.done;
}

/** Keeps a load out of clean-up, or no longer (F13 "Pin"). False if it isn't there any more. */
export async function setPinned(
  db: StoreScanDb,
  snapshotId: string,
  pinned: boolean,
): Promise<boolean> {
  const tx = db.transaction('snapshots', 'readwrite');
  const row = await tx.store.get(snapshotId);
  // What is kept while history is off goes after a day, whatever is pinned (D44).
  const can =
    row !== undefined &&
    row.kind !== 'profile' &&
    row.status !== 'deleting' &&
    row.deleteAfter === undefined;
  if (can) await tx.store.put({ ...row, pinned: pinned ? 1 : 0 });
  await tx.done;
  return can;
}

export async function allStoreKeys(db: StoreScanDb): Promise<string[]> {
  return db.getAllKeys('stores');
}
