// Saved products in chunks for an export (docs/DESIGN.md §8.1 step 3; SRS F8): 500 products or
// about 5 MB, whichever comes first — one product can hold 2,048 variants — so the export worker
// never holds a whole catalog.
import type { ProductRecord } from '../core/catalog/record';
import { EXPORT_CHUNK_BYTES, EXPORT_CHUNK_PRODUCTS } from '../shared/limits';
import type { SavedProduct } from './browse';
import type { StoreScanDb } from './open';

/** A record's rough size in memory: enough to end a chunk early when products are very large. */
const roughBytes = (product: ProductRecord): number =>
  500 +
  (product.bodyHtml?.length ?? 0) +
  product.variants.length * 300 +
  product.images.length * 200;

export interface ExportChunk {
  products: SavedProduct[];
  /** Products asked for that the snapshot doesn't hold, or whose record is gone. */
  missing: number;
}

/**
 * A snapshot's products, in store order, or exactly those of `productIds` in the order given. Each
 * chunk is one read transaction; the job's snapshot lock keeps the data still between them (D46).
 */
export async function* exportChunks(
  db: StoreScanDb,
  snapshotId: string,
  productIds: readonly string[] | null,
): AsyncGenerator<ExportChunk, void, undefined> {
  let next = 0;
  for (;;) {
    const tx = db.transaction(['snapshotProducts', 'productRecords'], 'readonly');
    const rowsStore = tx.objectStore('snapshotProducts');
    const wanted = productIds?.slice(next, next + EXPORT_CHUNK_PRODUCTS);
    const rows =
      wanted === undefined
        ? await rowsStore
            .index('snapshotFetchIndex')
            .getAll(
              IDBKeyRange.bound([snapshotId, next], [snapshotId, Infinity]),
              EXPORT_CHUNK_PRODUCTS,
            )
        : await Promise.all(wanted.map((id) => rowsStore.get([snapshotId, id])));
    const products: SavedProduct[] = [];
    let missing = 0;
    let bytes = 0;
    let taken = 0;
    for (const row of rows) {
      const record =
        row === undefined ? undefined : await tx.objectStore('productRecords').get(row.hash);
      if (row === undefined || record === undefined) missing += 1;
      else {
        products.push({ row, product: record.product });
        bytes += roughBytes(record.product);
      }
      taken += 1;
      if (wanted === undefined && row !== undefined) next = row.fetchIndex + 1;
      if (bytes >= EXPORT_CHUNK_BYTES) break;
    }
    await tx.done;
    if (wanted !== undefined) next += taken;
    if (taken > 0) yield { products, missing };
    // Fewer rows than asked for, all of them used: that was the last chunk.
    if (taken === rows.length && rows.length < EXPORT_CHUNK_PRODUCTS) return;
  }
}
