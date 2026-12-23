// Each product's collection for the Shopify import CSV (SRS F6, F14; docs/DESIGN.md §8.3), from a
// finished membership run's rows (D77). The rule itself is in `core/export/placing.ts`.
import {
  placingOrder,
  type Placing,
  type PlacingCollection,
  type PlacingRule,
} from '../core/export/placing';
import { ListGone } from './collections';
import { readRun, RUN_STORES, runRows, type ReachedCollection } from './membership';
import type { StoreScanDb } from './open';

/**
 * A collection not read to its end may only look small: then the store's own count speaks too, or
 * "most specific" would pick it for what is missing.
 */
const sizeOf = ({ row, products, complete }: ReachedCollection): number =>
  complete ? products : Math.max(products, row.record.productsCountReported ?? 0);

/** One transaction, one collection's product ids held at a time. Throws if the run is deleted. */
export async function placeProducts(
  db: StoreScanDb,
  runId: string,
  rule: PlacingRule,
): Promise<Placing> {
  const tx = db.transaction(RUN_STORES, 'readonly');
  const run = await readRun(tx, runId);
  if (run === null) throw new ListGone(runId);
  const collections = run.reached
    .filter(({ products }) => products > 0)
    .map((one) => ({
      id: one.row.collectionId,
      handle: one.row.record.handle,
      title: one.row.record.title ?? '',
      products: sizeOf(one),
    }));
  const members = tx.objectStore('memberships');
  const placed = new Map<string, PlacingCollection>();
  for (const collection of placingOrder(collections, rule)) {
    for (const [, , productId] of await members.getAllKeys(runRows(runId, collection.id))) {
      if (!placed.has(productId)) placed.set(productId, collection);
    }
  }
  await tx.done;
  return placed;
}
