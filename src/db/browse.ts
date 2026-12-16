// Reading a snapshot's products back for the product list (SRS F7; docs/DESIGN.md §7.2). Reads run
// in store order from a given position, so a list that is filling while its load runs reads only
// the rows saved since it last looked.
import type { ProductRecord } from '../core/catalog/record';
import type { StoreScanDb } from './open';
import type { SnapshotProductRow } from './schema';

export interface SavedProduct {
  row: SnapshotProductRow;
  product: ProductRecord;
}

/** Rows read per transaction: a 25,000-product snapshot is read in steps, not one long read. */
const STEP = 1000;

/**
 * The snapshot's products from `fromIndex` (store order) on, and where the next read starts. A row
 * whose record is missing — which the writer never leaves (V41) — is skipped and counted.
 */
export async function readSavedProducts(
  db: StoreScanDb,
  snapshotId: string,
  fromIndex: number,
): Promise<{ products: SavedProduct[]; missing: number; next: number }> {
  const products: SavedProduct[] = [];
  let missing = 0;
  let next = fromIndex;
  for (;;) {
    const tx = db.transaction(['snapshotProducts', 'productRecords'], 'readonly');
    const rows = await tx
      .objectStore('snapshotProducts')
      .index('snapshotFetchIndex')
      .getAll(IDBKeyRange.bound([snapshotId, next], [snapshotId, Infinity]), STEP);
    const records = await Promise.all(
      rows.map((row) => tx.objectStore('productRecords').get(row.hash)),
    );
    await tx.done;
    rows.forEach((row, i) => {
      const record = records[i];
      if (record === undefined) missing += 1;
      else products.push({ row, product: record.product });
    });
    const last = rows.at(-1);
    if (last !== undefined) next = last.fetchIndex + 1;
    if (rows.length < STEP) break;
  }
  return { products, missing, next };
}

/** One product of a snapshot, for the detail view; null if it isn't there. */
export async function readSavedProduct(
  db: StoreScanDb,
  snapshotId: string,
  productId: string,
): Promise<SavedProduct | null> {
  const tx = db.transaction(['snapshotProducts', 'productRecords'], 'readonly');
  const row = await tx.objectStore('snapshotProducts').get([snapshotId, productId]);
  const record =
    row === undefined ? undefined : await tx.objectStore('productRecords').get(row.hash);
  await tx.done;
  return row === undefined || record === undefined ? null : { row, product: record.product };
}
