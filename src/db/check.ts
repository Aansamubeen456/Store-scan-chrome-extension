// The check for missed products in IndexedDB (SRS F5 step 7; docs/DESIGN.md §7.2; D92). What it finds is
// the job's items and a part of the load's report; each product read afterwards is saved with the cursor
// in one checkpoint: its record (put with its row, V41), its row at the end of the load's order, its
// item, and the load's report.
import type { IDBPTransaction } from 'idb';
import { isComplete, type CatalogReport } from '../core/catalog/load';
import { SnapshotGone, type SitemapItemRow } from './catalog';
import type { StoreScanDb } from './open';
import type { ProductRecordRow, SnapshotProductRow, StoreScanDB } from './schema';

/** The tables a check's checkpoint writes, with `jobs`. */
export const CHECK_STORES = [
  'snapshots',
  'snapshotProducts',
  'productRecords',
  'jobItems',
] as const;

type CheckTx = IDBPTransaction<
  StoreScanDB,
  ('jobs' | (typeof CHECK_STORES)[number])[],
  'readwrite'
>;

export interface CheckedWrite {
  snapshotId: string;
  report: CatalogReport;
  /** The products a check found, or the one just read with its result. */
  items: readonly SitemapItemRow[];
  /** A product to add, prepared before the transaction (V40). */
  records: readonly ProductRecordRow[];
  rows: readonly SnapshotProductRow[];
}

/**
 * Saves what a check found or read. Issues only database requests on `tx` (§7.2, V40). The load must
 * still be there and not being deleted. Its finish time stays: it keeps its place in History.
 */
export async function writeChecked(tx: CheckTx, write: CheckedWrite): Promise<void> {
  const snapshots = tx.objectStore('snapshots');
  const header = await snapshots.get(write.snapshotId);
  if (header?.kind !== 'catalog' || header.status === 'deleting') {
    tx.abort();
    throw new SnapshotGone(write.snapshotId);
  }
  const { report } = write;
  await Promise.all([
    ...write.items.map((item) => tx.objectStore('jobItems').put(item)),
    ...write.records.map((record) => tx.objectStore('productRecords').put(record)),
    ...write.rows.map((row) => tx.objectStore('snapshotProducts').put(row)),
    snapshots.put({ ...header, status: isComplete(report) ? 'complete' : 'incomplete', report }),
  ]);
}

/** The place in store order after a load's last product. */
export async function nextFetchIndex(db: StoreScanDb, snapshotId: string): Promise<number> {
  const last = await db
    .transaction('snapshotProducts')
    .store.index('snapshotFetchIndex')
    .openKeyCursor(IDBKeyRange.bound([snapshotId, -Infinity], [snapshotId, Infinity]), 'prev');
  return last === null ? 0 : last.key[1] + 1;
}
