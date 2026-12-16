// The product list's data (SRS F7): a snapshot's saved products made into list rows (docs/DESIGN.md
// §7.2). The panel calls this as a load adds pages, from where it last read.
import { toBrowseItem, type BrowseItem } from '../core/model/browse';
import { readSavedProduct, readSavedProducts, type SavedProduct } from '../db/browse';
import type { StoreScanDb } from '../db/open';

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
