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
export const READ_STEP = 1000;

export interface SavedStep {
  products: SavedProduct[];
  /** Rows of this step whose record was missing — which the writer never leaves (V41). */
  missing: number;
  /** Where the next read starts. */
  next: number;
}

/**
 * The snapshot's products from `fromIndex` (store order) on, one transaction of up to 1,000 rows
 * per step, so the list can show each step as it comes (§13.8). A row whose record is missing is
 * skipped and counted.
 */
export async function* readSavedSteps(
  db: StoreScanDb,
  snapshotId: string,
  fromIndex: number,
): AsyncGenerator<SavedStep, void, undefined> {
  let next = fromIndex;
  for (;;) {
    const tx = db.transaction(['snapshotProducts', 'productRecords'], 'readonly');
    const rows = await tx
      .objectStore('snapshotProducts')
      .index('snapshotFetchIndex')
      .getAll(IDBKeyRange.bound([snapshotId, next], [snapshotId, Infinity]), READ_STEP);
    const records = await Promise.all(
      rows.map((row) => tx.objectStore('productRecords').get(row.hash)),
    );
    await tx.done;
    const products: SavedProduct[] = [];
    let missing = 0;
    rows.forEach((row, i) => {
      const record = records[i];
      if (record === undefined) missing += 1;
      else products.push({ row, product: record.product });
    });
    const last = rows.at(-1);
    if (last !== undefined) next = last.fetchIndex + 1;
    // An empty step still says where the next read starts: the caller always hears back once.
    if (rows.length > 0 || next === fromIndex) yield { products, missing, next };
    if (rows.length < READ_STEP) return;
  }
}

/** All of the snapshot's products from `fromIndex` on, in one answer. */
export async function readSavedProducts(
  db: StoreScanDb,
  snapshotId: string,
  fromIndex: number,
): Promise<SavedStep> {
  const products: SavedProduct[] = [];
  let missing = 0;
  let next = fromIndex;
  for await (const step of readSavedSteps(db, snapshotId, fromIndex)) {
    products.push(...step.products);
    missing += step.missing;
    next = step.next;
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
