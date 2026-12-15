// The `collectionsPage` and `collectionProductsPage` readers (SRS F6; docs/DESIGN.md §6.1, §6.4).
// `/[prefix]collections.json` lists the collections published to the online store; a collection's
// `/[prefix]collections/{handle}/products.json` lists its products in the collection's own order,
// in exactly the shape of `products.json`, so `readProductsPage` converts it (seen on Shopify's
// Dawn demo store, 2026-12-15).
import { COLLECTIONS_PAGE_SIZE, PRODUCTS_PAGE_SIZE } from '../../shared/limits';
import { isRecord, list, own, Reader, setIf, type Warnings } from './convert';

/** One collection as the store lists it (SRS B10 Collection). */
export interface CollectionRecord {
  /** The exact decimal id (§6.2). */
  id: string;
  /** Never translated under a language prefix (spike 14). */
  handle: string;
  title?: string;
  /** HTML as the store wrote it; shown and exported as plain text only (F2, F6). */
  descriptionHtml?: string;
  imageSrc?: string;
  imageAlt?: string;
  /**
   * `products_count`, store-reported and a hint only (F6 step 1): on Shopify's own demo store a
   * collection reported 118 products and listed 26, in a store of 32.
   */
  productsCountReported?: number;
  publishedAt?: string;
}

/** The list's address under the job's pinned prefix (§6.4); `prefix` is `/` or `/xx-yy/`. */
export function collectionsPageUrl(origin: string, prefix: string, page: number): string {
  const url = new URL(`${prefix}collections.json`, origin);
  url.searchParams.set('limit', String(COLLECTIONS_PAGE_SIZE));
  url.searchParams.set('page', String(page));
  return url.href;
}

/** A collection's products, in its own order. The handle is encoded as a path segment (§6.4). */
export function collectionProductsUrl(
  origin: string,
  prefix: string,
  handle: string,
  page: number,
): string {
  const url = new URL(`${prefix}collections/${encodeURIComponent(handle)}/products.json`, origin);
  url.searchParams.set('limit', String(PRODUCTS_PAGE_SIZE));
  url.searchParams.set('page', String(page));
  return url.href;
}

/** The shape check (§5.4): JSON with a `collections` array. Anything else is "unexpected answer". */
export function isCollectionsPage(value: unknown): boolean {
  return isRecord(value) && Array.isArray(own(value, 'collections'));
}

export interface CollectionsPage {
  collections: CollectionRecord[];
  /** How many collections the page listed, kept or not. */
  listed: number;
  warnings: Warnings;
  /** Collections were listed but none had an id and a handle: Shopify's format changed (§6.7). */
  formatChanged: boolean;
}

function readCollection(reader: Reader, raw: unknown): CollectionRecord | null {
  if (!isRecord(raw)) return null;
  const id = reader.id(own(raw, 'id'));
  const handle = reader.text(own(raw, 'handle'));
  if (id === undefined || handle === undefined || handle === '') {
    reader.warn('collection-without-id');
    return null;
  }
  const collection: CollectionRecord = { id, handle };
  setIf(collection, 'title', reader.text(own(raw, 'title')));
  setIf(collection, 'descriptionHtml', reader.text(own(raw, 'description')));
  setIf(collection, 'productsCountReported', reader.count(own(raw, 'products_count')));
  setIf(collection, 'publishedAt', reader.text(own(raw, 'published_at')));
  // `updated_at` is left out, as on products: whether it is the collection's own is unknown (F5).
  const image = own(raw, 'image');
  if (isRecord(image)) {
    const src = reader.text(own(image, 'src'));
    if (src !== undefined && src !== '') collection.imageSrc = src;
    setIf(collection, 'imageAlt', reader.text(own(image, 'alt')));
  }
  return collection;
}

/** One page of the list, converted. `value` must have passed `isCollectionsPage`. */
export function readCollectionsPage(value: unknown): CollectionsPage {
  const reader = new Reader();
  const listed = isRecord(value) ? list(value, 'collections') : [];
  const collections = listed.flatMap((raw) => readCollection(reader, raw) ?? []);
  return {
    collections,
    listed: listed.length,
    warnings: reader.warnings,
    formatChanged: listed.length > 0 && collections.length === 0,
  };
}
