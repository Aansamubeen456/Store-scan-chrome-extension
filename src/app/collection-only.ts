// Products a collection was found to hold that the store's product list load doesn't have (SRS F5 step
// 7, F6 step 3): from the collections' own loads, which also say what each product is, and from the
// newest membership run, which knows only their ids (D77). Read under the load's own market prefix
// only: another market may list other products (P8).
import { TITLES } from '../core/model/browse';
import { readSavedProduct } from '../db/browse';
import { snapshotProductIds } from '../db/catalog';
import { collectionSnapshotsOf, collectionsOf } from '../db/collections';
import { membershipsOf, newestMembership } from '../db/membership';
import type { StoreScanDb } from '../db/open';
import type {
  CatalogSnapshotRow,
  CollectionListSnapshotRow,
  CollectionSnapshotRow,
} from '../db/schema';

export interface CollectionOnlyProduct {
  id: string;
  /** Null when only a membership run saw it: that saves ids, no product data. */
  known: { title: string; handle: string } | null;
  /** The collections that list it, A to Z. */
  collections: string[];
  /** When the latest of them was read. */
  readAt: number;
}

export interface CollectionOnly {
  total: number;
  /** The first of them: those we can name, A to Z, then the others. */
  products: CollectionOnlyProduct[];
}

export interface CollectionSources {
  /** Each collection's newest finished load. */
  loads: CollectionSnapshotRow[];
  run: CollectionListSnapshotRow | null;
  /** The same as long as the same things were read. */
  key: string;
}

/** What there is to compare a load with: headers only, so it can be asked at every job change. */
export async function collectionSources(
  db: StoreScanDb,
  { storeKey, market }: Pick<CatalogSnapshotRow, 'storeKey' | 'market'>,
): Promise<CollectionSources> {
  const [all, run] = await Promise.all([
    collectionSnapshotsOf(db, storeKey),
    newestMembership(db, storeKey, market),
  ]);
  const newest = new Map<string, CollectionSnapshotRow>();
  for (const load of all) {
    const { handle } = load.collection;
    if (load.market !== market || load.status === 'in-progress' || newest.has(handle)) continue;
    newest.set(handle, load);
  }
  const loads = [...newest.values()];
  return { loads, run, key: [...loads, ...(run === null ? [] : [run])].map(({ id }) => id).join() };
}

const nameOf = (title: string | undefined, handle: string): string =>
  title === undefined || title === '' ? handle : title;

/** `most`: how many are read and returned; the total counts them all. */
export async function readCollectionOnly(
  db: StoreScanDb,
  catalogId: string,
  { loads, run }: CollectionSources,
  most: number,
): Promise<CollectionOnly> {
  const loaded = new Set(await snapshotProductIds(db, catalogId));
  const missing = new Map<
    string,
    { collections: Set<string>; readAt: number; from: string | null }
  >();
  const add = (id: string, collection: string, readAt: number, from: string | null): void => {
    if (loaded.has(id)) return;
    const seen = missing.get(id) ?? { collections: new Set<string>(), readAt, from };
    seen.collections.add(collection);
    seen.readAt = Math.max(seen.readAt, readAt);
    seen.from ??= from;
    missing.set(id, seen);
  };

  for (const { id, collection, finishedAt } of loads) {
    const name = nameOf(collection.title, collection.handle);
    for (const productId of await snapshotProductIds(db, id)) {
      add(productId, name, finishedAt, id);
    }
  }
  if (run !== null) {
    const [rows, members] = await Promise.all([
      collectionsOf(db, run.id),
      membershipsOf(db, run.id),
    ]);
    const names = new Map(
      rows.map(({ collectionId, record }) => [collectionId, nameOf(record.title, record.handle)]),
    );
    for (const { collectionId, productId } of members) {
      const name = names.get(collectionId);
      if (name !== undefined) add(productId, name, run.finishedAt, null);
    }
  }

  // Those with product data first: they are the ones that can be named.
  const first = [...missing]
    .sort(([, a], [, b]) => Number(a.from === null) - Number(b.from === null))
    .slice(0, most);
  const products = await Promise.all(
    first.map(async ([id, { collections, readAt, from }]): Promise<CollectionOnlyProduct> => {
      const saved = from === null ? null : await readSavedProduct(db, from, id);
      return {
        id,
        known:
          saved === null
            ? null
            : { title: saved.product.title ?? '', handle: saved.product.handle },
        collections: [...collections].sort(TITLES.compare),
        readAt,
      };
    }),
  );
  return {
    total: missing.size,
    products: products.sort(
      (a, b) =>
        Number(a.known === null) - Number(b.known === null) ||
        TITLES.compare(a.known?.title ?? a.id, b.known?.title ?? b.id),
    ),
  };
}
