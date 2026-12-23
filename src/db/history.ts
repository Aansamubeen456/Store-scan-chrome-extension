// Deleting snapshots in chunks, and hiding expired or half-deleted ones (docs/DESIGN.md §7.2, §7.4;
// D44, V179). The browser lock `snapshot:<id>` that makes a delete wait for an export or a scan is
// taken by the caller (`app/history.ts`): this module only touches the database.
import { DELETE_CHUNK_ROWS } from '../shared/limits';
import type { StoreScanDb } from './open';
import type { SnapshotRow } from './schema';

/** A snapshot that may be shown, exported or resumed: not being deleted, not past `deleteAfter`. */
export function visibleSnapshot(row: SnapshotRow, now: number): boolean {
  return row.status !== 'deleting' && (row.deleteAfter === undefined || row.deleteAfter > now);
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

/**
 * Step 2: removes up to `max` of the snapshot's rows in one transaction, with the product records
 * no other snapshot uses any more (found through the `hash` index). Returns how many rows it
 * removed: 0 means none are left.
 */
export async function deleteSnapshotChunk(
  db: StoreScanDb,
  snapshotId: string,
  max: number = DELETE_CHUNK_ROWS,
): Promise<number> {
  const tx = db.transaction(
    ['snapshotProducts', 'productRecords', 'memberships', 'collections'],
    'readwrite',
  );
  let budget = max;
  const hashes = new Set<string>();
  const products = tx.objectStore('snapshotProducts');
  let cursor = await products.openCursor(rowsOf(snapshotId));
  while (cursor !== null && budget > 0) {
    hashes.add(cursor.value.hash);
    await cursor.delete();
    budget -= 1;
    cursor = await cursor.continue();
  }
  // Requests run in order, so these counts already see the rows deleted above.
  for (const hash of hashes) {
    if ((await products.index('hash').count(hash)) === 0) {
      await tx.objectStore('productRecords').delete(hash);
    }
  }
  for (const table of ['memberships', 'collections'] as const) {
    let rows = budget > 0 ? await tx.objectStore(table).openCursor(rowsOf(snapshotId)) : null;
    while (rows !== null && budget > 0) {
      await rows.delete();
      budget -= 1;
      rows = await rows.continue();
    }
  }
  await tx.done;
  return max - budget;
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

/** Steps 1–3 for one snapshot. Safe to run again after being cut off at any point. */
export async function deleteSnapshotRows(db: StoreScanDb, snapshotId: string): Promise<void> {
  if (!(await markDeleting(db, snapshotId))) return;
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

/** The saved stores, once their snapshots are gone. */
export async function deleteStores(db: StoreScanDb, storeKeys: readonly string[]): Promise<void> {
  const tx = db.transaction('stores', 'readwrite');
  for (const key of storeKeys) await tx.store.delete(key);
  await tx.done;
}

export async function allStoreKeys(db: StoreScanDb): Promise<string[]> {
  return db.getAllKeys('stores');
}
