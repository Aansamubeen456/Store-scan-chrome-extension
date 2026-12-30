// Catalog snapshots in IndexedDB (docs/DESIGN.md §7.2; SRS F5 step 5, F13). A load writes as it
// goes: each settled page's records, its rows and the snapshot header are written inside the job's
// checkpoint transaction, with the cursor (§5.3). Records are `put` with their rows every time,
// never skipped after an "already stored" check (V41).
import type { IDBPTransaction } from 'idb';
import { visibleSnapshot } from './history';
import type { StoreScanDb } from './open';
import type {
  CatalogSnapshotRow,
  ProductRecordRow,
  ProductsSnapshotRow,
  SnapshotProductRow,
  StoreRow,
  StoreScanDB,
} from './schema';

const rowsOf = (snapshotId: string): IDBKeyRange =>
  IDBKeyRange.bound([snapshotId], [snapshotId, []]);

/** The tables a page's checkpoint writes, with `jobs`. */
export const CATALOG_PAGE_STORES = [
  'snapshots',
  'productRecords',
  'snapshotProducts',
  'stores',
] as const;

/** A checkpoint's transaction over at least the page's tables. */
type PageTx = IDBPTransaction<
  StoreScanDB,
  ('jobs' | 'jobItems' | (typeof CATALOG_PAGE_STORES)[number])[],
  'readwrite'
>;

/**
 * A product the sitemap named, as a job item of a sitemap load (F5-FB (b), §6.6, §7.2, V248): the handles are
 * written once, and each item's result is written with its product.
 */
export type SitemapItemRow = {
  jobId: string;
  seq: number;
  handle: string;
  lastmod?: string;
  status: 'planned' | 'saved' | 'failed';
  /** Why it failed, as the report counts it. */
  reason?: string;
};

/** A collection to read for products past 25,000 (F5-FB), as an item of the load, after its products. */
export type CollectionItemRow = {
  jobId: string;
  seq: number;
  collection: string;
  /** Requests its own count plans for. */
  pages: number;
  status: 'planned';
};

export type JobItemRow = SitemapItemRow | CollectionItemRow;

/** The collections of a load that goes past 25,000 products, in the store's order. */
export async function collectionItemsOf(
  db: StoreScanDb,
  jobId: string,
): Promise<CollectionItemRow[]> {
  const rows = await db.getAll(
    'jobItems',
    IDBKeyRange.bound([jobId, 0], [jobId, Number.MAX_SAFE_INTEGER]),
  );
  return rows.filter(
    (row): row is CollectionItemRow =>
      typeof row.collection === 'string' && typeof row.pages === 'number',
  );
}

/** A sitemap load's items from `from` on, in order. */
export async function sitemapItemsFrom(
  db: StoreScanDb,
  jobId: string,
  from: number,
): Promise<SitemapItemRow[]> {
  const rows = await db.getAll(
    'jobItems',
    IDBKeyRange.bound([jobId, from], [jobId, Number.MAX_SAFE_INTEGER]),
  );
  return rows.filter(
    (row): row is SitemapItemRow => typeof row.handle === 'string' && typeof row.seq === 'number',
  );
}

/** The snapshot was deleted while its job was paused: the job can't carry on (§7.2). */
export class SnapshotGone extends Error {
  override name = 'SnapshotGone';
}

export interface CatalogPageWrite {
  /** A catalog's header, or a single collection's (F6 step 2). */
  header: ProductsSnapshotRow;
  /** False for the first save: the header doesn't exist yet. */
  headerSaved: boolean;
  records: ProductRecordRow[];
  rows: SnapshotProductRow[];
  /** Hashes of records that rows of this write pointed at before. */
  replaced?: readonly string[];
  /** History on: the store's entry in the stores list (F13). */
  store: { storeKey: string; origin: string; at: number } | null;
}

/** Writes one settled page. Issues only database requests on `tx` (§7.2, V40). */
export async function writeCatalogPage(tx: PageTx, write: CatalogPageWrite): Promise<void> {
  const snapshots = tx.objectStore('snapshots');
  const existing = await snapshots.get(write.header.id);
  if (
    (write.headerSaved && existing === undefined) ||
    (existing !== undefined && existing.status === 'deleting')
  ) {
    tx.abort();
    throw new SnapshotGone(write.header.id);
  }
  const records = tx.objectStore('productRecords');
  const rows = tx.objectStore('snapshotProducts');
  // Awaited together, so a failed request (a full disk) rejects here, not as a stray promise.
  await Promise.all([
    ...write.records.map((record) => records.put(record)),
    ...write.rows.map((row) => rows.put(row)),
  ]);
  for (const hash of write.replaced ?? []) {
    if ((await rows.index('hash').count(hash)) === 0) await records.delete(hash);
  }
  // Keep a pin the user set while the load was paused.
  await snapshots.put(
    existing?.kind === write.header.kind
      ? { ...write.header, pinned: existing.pinned }
      : write.header,
  );
  if (write.store !== null) await touchStore(tx.objectStore('stores'), write.store);
}

/** History on: the store's entry in the stores list, created or moved to now (F13). */
export async function touchStore(
  stores: {
    get(key: string): Promise<StoreRow | undefined>;
    put(row: StoreRow): Promise<unknown>;
  },
  store: { storeKey: string; origin: string; at: number },
): Promise<void> {
  const known = await stores.get(store.storeKey);
  const row: StoreRow = known
    ? { ...known, origin: store.origin, lastUsedAt: store.at }
    : { storeKey: store.storeKey, origin: store.origin, firstSeen: store.at, lastUsedAt: store.at };
  await stores.put(row);
}

export async function getCatalogSnapshot(
  db: StoreScanDb,
  id: string,
): Promise<CatalogSnapshotRow | null> {
  const row = await db.get('snapshots', id);
  return row?.kind === 'catalog' ? row : null;
}

/** A snapshot of products: a catalog's or a single collection's. */
export async function getProductsSnapshot(
  db: StoreScanDb,
  id: string,
): Promise<ProductsSnapshotRow | null> {
  const row = await db.get('snapshots', id);
  return row?.kind === 'catalog' || row?.kind === 'collection' ? row : null;
}

/** The product ids a snapshot holds so far: a resumed load's dedupe starts from them. */
export async function snapshotProductIds(db: StoreScanDb, snapshotId: string): Promise<string[]> {
  const keys = await db.getAllKeys('snapshotProducts', rowsOf(snapshotId));
  return keys.map(([, productId]) => productId);
}

/** A snapshot's rows in store order (F5 step 4). */
export async function snapshotRowsInOrder(
  db: StoreScanDb,
  snapshotId: string,
): Promise<SnapshotProductRow[]> {
  return await db.getAllFromIndex(
    'snapshotProducts',
    'snapshotFetchIndex',
    IDBKeyRange.bound([snapshotId, -Infinity], [snapshotId, Infinity]),
  );
}

/** The store's catalog snapshots that may be shown, newest first. */
export async function catalogSnapshotsOf(
  db: StoreScanDb,
  storeKey: string,
  now: number = Date.now(),
): Promise<CatalogSnapshotRow[]> {
  const rows = await db.getAllFromIndex(
    'snapshots',
    'storeKindFinished',
    IDBKeyRange.bound([storeKey, 'catalog', -Infinity], [storeKey, 'catalog', Infinity]),
  );
  return rows
    .filter((row): row is CatalogSnapshotRow => row.kind === 'catalog' && visibleSnapshot(row, now))
    .reverse();
}
