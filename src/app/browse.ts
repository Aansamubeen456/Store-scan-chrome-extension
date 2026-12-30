// The product list's data (SRS F7): a snapshot's saved products made into list rows (docs/DESIGN.md
// §7.2). The panel calls this as a load adds pages, from where it last read.
import { toBrowseItem, type BrowseItem, type Membership } from '../core/model/browse';
import { collectionsOf } from '../db/collections';
import { membershipsOf, newestMembership } from '../db/membership';
import {
  readSavedProduct,
  readSavedProducts,
  readSavedSteps,
  type SavedProduct,
} from '../db/browse';
import type { StoreScanDb } from '../db/open';
import type { CollectionListSnapshotRow } from '../db/schema';

/** The rows a step of up to 1,000 products makes, as each step is read (§13.8). */
export async function* readBrowseSteps(
  db: StoreScanDb,
  snapshotId: string,
  fromIndex: number,
): AsyncGenerator<{ items: BrowseItem[]; missing: number; next: number }, void, undefined> {
  for await (const { products, missing, next } of readSavedSteps(db, snapshotId, fromIndex)) {
    yield { items: products.map(({ row, product }) => toBrowseItem(product, row)), missing, next };
  }
}

/** Rows read again: products whose further variants were added since (F5 step 2b). */
export async function readBrowseItemsAgain(
  db: StoreScanDb,
  snapshotId: string,
  productIds: readonly string[],
): Promise<Map<string, BrowseItem>> {
  const again = new Map<string, BrowseItem>();
  for (const id of productIds) {
    const saved = await readSavedProduct(db, snapshotId, id);
    if (saved !== null) again.set(id, toBrowseItem(saved.product, saved.row));
  }
  return again;
}

export async function readBrowseItems(
  db: StoreScanDb,
  snapshotId: string,
  fromIndex: number,
): Promise<{ items: BrowseItem[]; missing: number; next: number }> {
  const { products, missing, next } = await readSavedProducts(db, snapshotId, fromIndex);
  return { items: products.map(({ row, product }) => toBrowseItem(product, row)), missing, next };
}

export async function readProduct(
  db: StoreScanDb,
  snapshotId: string,
  productId: string,
): Promise<SavedProduct | null> {
  return await readSavedProduct(db, snapshotId, productId);
}

/** A collection the filter offers, in the store's list order. */
export interface MemberList {
  collectionId: string;
  handle: string;
  title: string;
}

export interface SavedMembership {
  snapshot: CollectionListSnapshotRow;
  collections: MemberList[];
  membership: Membership;
}

/** The store's newest finished membership run (F6 step 4, F7 collection filter), or null. */
export async function readMembership(
  db: StoreScanDb,
  storeKey: string,
): Promise<SavedMembership | null> {
  const snapshot = await newestMembership(db, storeKey);
  if (snapshot === null) return null;
  const [rows, members] = await Promise.all([
    collectionsOf(db, snapshot.id),
    membershipsOf(db, snapshot.id),
  ]);
  const membership = new Map<string, Map<string, number>>();
  for (const row of rows) membership.set(row.collectionId, new Map());
  for (const member of members) {
    membership.get(member.collectionId)?.set(member.productId, member.position);
  }
  return {
    snapshot,
    collections: rows.map((row) => ({
      collectionId: row.collectionId,
      handle: row.record.handle,
      title: row.record.title ?? '',
    })),
    membership,
  };
}
