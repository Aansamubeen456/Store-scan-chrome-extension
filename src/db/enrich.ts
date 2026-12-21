// Barcode and weight enrichment in IndexedDB (SRS F5; docs/DESIGN.md §7.2; D78). The chosen products
// are the job's items, written with the job. Each product's result is saved with the cursor in one
// checkpoint: its new record (put with its row, V41), its row pointing at it and marked enriched,
// the record it replaced if no row uses it any more, and the run's report on the catalog's header.
import type { IDBPTransaction } from 'idb';
import type { EnrichedField, EnrichmentReport } from '../core/catalog/enrich';
import { SnapshotGone } from './catalog';
import type { StoreScanDb } from './open';
import type { ProductRecordRow, StoreScanDB } from './schema';

/** The tables a product's checkpoint writes, with `jobs`. */
export const ENRICH_STORES = [
  'snapshots',
  'snapshotProducts',
  'productRecords',
  'jobItems',
] as const;

type EnrichTx = IDBPTransaction<
  StoreScanDB,
  ('jobs' | (typeof ENRICH_STORES)[number])[],
  'readwrite'
>;

/** One chosen product, as a job item of an enrichment run (§7.2). */
export type EnrichItemRow = {
  jobId: string;
  seq: number;
  productId: string;
  handle: string;
  status: 'planned' | 'saved' | 'failed';
  /** Why it wasn't enriched, as the report counts it. */
  reason?: string;
};

/** An enrichment run's items from `from` on, in order. */
export async function enrichItemsFrom(
  db: StoreScanDb,
  jobId: string,
  from: number,
): Promise<EnrichItemRow[]> {
  const rows = await db.getAll(
    'jobItems',
    IDBKeyRange.bound([jobId, from], [jobId, Number.MAX_SAFE_INTEGER]),
  );
  return rows.filter(
    (row): row is EnrichItemRow =>
      typeof row.productId === 'string' &&
      typeof row.handle === 'string' &&
      typeof row.seq === 'number',
  );
}

export interface EnrichedWrite {
  snapshotId: string;
  report: EnrichmentReport;
  /** The product's item with its result; null when only the report changes. */
  item: EnrichItemRow | null;
  /** The product's result; null when it wasn't compared (failed, gone, another product). */
  product: {
    productId: string;
    /** The filled record, prepared before the transaction (V40); null when nothing was filled. */
    record: ProductRecordRow | null;
    at: number;
    fields: EnrichedField[];
  } | null;
}

/**
 * Saves one product's result. Issues only database requests on `tx` (§7.2, V40). The snapshot must
 * still be there and not being deleted; a row that is gone is left gone.
 */
export async function writeEnriched(tx: EnrichTx, write: EnrichedWrite): Promise<void> {
  const snapshots = tx.objectStore('snapshots');
  const header = await snapshots.get(write.snapshotId);
  if (header?.kind !== 'catalog' || header.status === 'deleting') {
    tx.abort();
    throw new SnapshotGone(write.snapshotId);
  }
  if (write.item !== null) await tx.objectStore('jobItems').put(write.item);
  const { product } = write;
  if (product !== null) {
    const rows = tx.objectStore('snapshotProducts');
    const row = await rows.get([write.snapshotId, product.productId]);
    if (row !== undefined) {
      const old = row.hash;
      const next = {
        ...row,
        enriched: { source: 'product.js' as const, at: product.at, fields: product.fields },
      };
      if (product.record !== null && product.record.hash !== old) {
        await tx.objectStore('productRecords').put(product.record);
        next.hash = product.record.hash;
      }
      await rows.put(next);
      // Requests run in order, so this count already sees the row moved above.
      if (next.hash !== old && (await rows.index('hash').count(old)) === 0) {
        await tx.objectStore('productRecords').delete(old);
      }
    }
  }
  // The catalog's own fields stay as the load left them: its finish time keeps its place in History.
  await snapshots.put({ ...header, enrichment: write.report });
}
