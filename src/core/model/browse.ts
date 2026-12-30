// The product list's rows, filters and sorts (SRS F7). A row holds what the list shows and what
// its filters and sorts need, worked out once from the saved record — not the record itself, so
// 25,000 products fit in the panel (B8). Filters combine with AND (F7 acceptance).
import type { ProductRecord } from '../catalog/record';
import {
  discountPercent,
  isDecimal,
  priceWithin,
  productAvailability,
  productDiscount,
  productOnSale,
  productPrice,
  type Availability,
  type PriceRange,
} from './definitions';
import { matchesWords, productSearchText, queryWords } from './search';

export interface BrowseItem {
  id: string;
  handle: string;
  /** Empty when the store gave none. */
  title: string;
  vendor: string | null;
  productType: string | null;
  tags: string[];
  /** Store order (F5 step 4). */
  fetchIndex: number;
  price: PriceRange | null;
  /** Every variant's price, for "any variant in range" (F7). */
  prices: string[];
  /** The lowest price as a number: sorting only, never shown or exported (F7). */
  priceSort: number | null;
  onSale: boolean;
  /** The highest variant discount, a fraction; null when not on sale. */
  discount: number | null;
  availability: Availability;
  variantCount: number;
  imageCount: number;
  /** The first image's address as the store wrote it: the row's thumbnail (§9.8). */
  thumb: string | null;
  /** The store's own date (`YYYY-MM-DD` as written), for the date filters. */
  createdDay: string | null;
  publishedDay: string | null;
  /** The moment, for sorting. */
  createdAt: number | null;
  publishedAt: number | null;
  variantsMayBeCut: boolean;
  search: string;
}

/** The date as the timestamp writes it: the store's own day (or UTC's, for a `Z` time). */
export function dayOf(timestamp: string | undefined): string | null {
  return timestamp !== undefined && /^\d{4}-\d{2}-\d{2}/.test(timestamp)
    ? timestamp.slice(0, 10)
    : null;
}

function momentOf(timestamp: string | undefined): number | null {
  if (timestamp === undefined) return null;
  const time = Date.parse(timestamp);
  return Number.isNaN(time) ? null : time;
}

export function toBrowseItem(
  product: ProductRecord,
  row: { fetchIndex: number; variantsMayBeCut?: true },
): BrowseItem {
  const price = productPrice(product);
  const prices = product.variants
    .map((variant) => variant.price)
    .filter((value): value is string => value !== undefined && isDecimal(value));
  return {
    id: product.id,
    handle: product.handle,
    title: product.title ?? '',
    vendor: product.vendor !== undefined && product.vendor !== '' ? product.vendor : null,
    productType:
      product.productType !== undefined && product.productType !== '' ? product.productType : null,
    tags: product.tags,
    fetchIndex: row.fetchIndex,
    price,
    prices,
    priceSort: price === null ? null : Number(price.min),
    onSale: productOnSale(product),
    discount: productDiscount(product),
    availability: productAvailability(product),
    variantCount: product.variants.length,
    imageCount: product.images.length,
    thumb: product.images[0]?.src ?? null,
    createdDay: dayOf(product.createdAt),
    publishedDay: dayOf(product.publishedAt),
    createdAt: momentOf(product.createdAt),
    publishedAt: momentOf(product.publishedAt),
    variantsMayBeCut: row.variantsMayBeCut === true,
    search: productSearchText(product),
  };
}

/**
 * Which products each collection holds, and where in its order (F6 step 4, D77): collection id →
 * product id → position from 0. Read from the store's newest membership run.
 */
export type Membership = ReadonlyMap<string, ReadonlyMap<string, number>>;

export interface BrowseFilters {
  /** A collection's id (F7, from the membership run); null = any. */
  collection: string | null;
  /** Exact values; null = any. */
  vendor: string | null;
  productType: string | null;
  tag: string | null;
  /** `available`: a variant available to buy; `not-available`: none is (F7). */
  availability: 'any' | 'available' | 'not-available';
  /** Decimal strings as typed; '' = no bound. Matches when any variant is in range (F7). */
  priceMin: string;
  priceMax: string;
  onSale: boolean;
  /** Whole per cent; null = any. */
  discountMin: number | null;
  /** `YYYY-MM-DD`, both ends included; '' = open. */
  createdFrom: string;
  createdTo: string;
  publishedFrom: string;
  publishedTo: string;
  variants: 'any' | 'one' | 'several';
  images: 'any' | 'none' | 'some' | 'several';
}

export const NO_FILTERS: BrowseFilters = {
  collection: null,
  vendor: null,
  productType: null,
  tag: null,
  availability: 'any',
  priceMin: '',
  priceMax: '',
  onSale: false,
  discountMin: null,
  createdFrom: '',
  createdTo: '',
  publishedFrom: '',
  publishedTo: '',
  variants: 'any',
  images: 'any',
};

/** How many filters are on: the panel's "Filters (2 on)". */
export function filtersOn(filters: BrowseFilters): number {
  return (Object.keys(NO_FILTERS) as (keyof BrowseFilters)[]).filter(
    (key) => filters[key] !== NO_FILTERS[key],
  ).length;
}

function dayWithin(day: string | null, from: string, to: string): boolean {
  if (from === '' && to === '') return true;
  if (day === null) return false;
  return (from === '' || day >= from) && (to === '' || day <= to);
}

/**
 * `membership`: needed by the collection filter; without it — none read yet, or its run deleted —
 * a chosen collection matches nothing.
 */
export function matchesFilters(
  item: BrowseItem,
  filters: BrowseFilters,
  membership: Membership | null = null,
): boolean {
  if (filters.collection !== null && membership?.get(filters.collection)?.has(item.id) !== true) {
    return false;
  }
  if (filters.vendor !== null && item.vendor !== filters.vendor) return false;
  if (filters.productType !== null && item.productType !== filters.productType) return false;
  if (filters.tag !== null && !item.tags.includes(filters.tag)) return false;
  if (filters.availability !== 'any' && item.availability !== filters.availability) return false;
  const priceMin = isDecimal(filters.priceMin) ? filters.priceMin : '';
  const priceMax = isDecimal(filters.priceMax) ? filters.priceMax : '';
  if (
    (priceMin !== '' || priceMax !== '') &&
    !item.prices.some((price) => priceWithin(price, priceMin, priceMax))
  ) {
    return false;
  }
  if (filters.onSale && !item.onSale) return false;
  if (
    filters.discountMin !== null &&
    // By the per cent the list shows: 6.40 instead of 8.00 is 20 %, though not quite in binary.
    (item.discount === null || discountPercent(item.discount) < filters.discountMin)
  ) {
    return false;
  }
  if (!dayWithin(item.createdDay, filters.createdFrom, filters.createdTo)) return false;
  if (!dayWithin(item.publishedDay, filters.publishedFrom, filters.publishedTo)) return false;
  if (filters.variants === 'one' && item.variantCount !== 1) return false;
  if (filters.variants === 'several' && item.variantCount < 2) return false;
  if (filters.images === 'none' && item.imageCount !== 0) return false;
  if (filters.images === 'some' && item.imageCount < 1) return false;
  if (filters.images === 'several' && item.imageCount < 2) return false;
  return true;
}

export const SORTS = [
  'store',
  /** The chosen collection's own order (F6 step 2): offered only when a collection is chosen. */
  'collection',
  /** The store's own best-selling sort (F7b): offered only once it was read. */
  'bestsellers',
  'created-new',
  'created-old',
  'published-new',
  'published-old',
  'price-low',
  'price-high',
  'title',
  'discount',
  'variants',
] as const;
export type BrowseSort = (typeof SORTS)[number];

/** Names in the browser's language order, ignoring case and accents, numbers in order (F7). */
export const TITLES = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Orders two values, a missing one always last; equal values keep store order. */
function byValue<T>(a: T | null, b: T | null, compare: (x: T, y: T) => number): number | null {
  if (a === null && b === null) return null;
  if (a === null) return 1;
  if (b === null) return -1;
  const order = compare(a, b);
  return order === 0 ? null : order;
}

const up = (x: number, y: number) => x - y;
const down = (x: number, y: number) => y - x;

function compareItems(
  a: BrowseItem,
  b: BrowseItem,
  sort: BrowseSort,
  positions: ReadonlyMap<string, number> | null,
  ranks: ReadonlyMap<string, number> | null,
): number {
  const byPlace = (places: ReadonlyMap<string, number> | null) =>
    // Without a chosen collection, or a best-selling order read, there is none: store order.
    places === null ? null : byValue(places.get(a.id) ?? null, places.get(b.id) ?? null, up);
  let order: number | null = null;
  switch (sort) {
    case 'store':
      break;
    case 'collection':
      order = byPlace(positions);
      break;
    case 'bestsellers':
      order = byPlace(ranks);
      break;
    case 'created-new':
      order = byValue(a.createdAt, b.createdAt, down);
      break;
    case 'created-old':
      order = byValue(a.createdAt, b.createdAt, up);
      break;
    case 'published-new':
      order = byValue(a.publishedAt, b.publishedAt, down);
      break;
    case 'published-old':
      order = byValue(a.publishedAt, b.publishedAt, up);
      break;
    case 'price-low':
      order = byValue(a.priceSort, b.priceSort, up);
      break;
    case 'price-high':
      order = byValue(a.priceSort, b.priceSort, down);
      break;
    case 'title':
      order = byValue(a.title === '' ? null : a.title, b.title === '' ? null : b.title, (x, y) =>
        TITLES.compare(x, y),
      );
      break;
    case 'discount':
      order = byValue(a.discount, b.discount, down);
      break;
    case 'variants':
      order = byValue(a.variantCount, b.variantCount, down);
      break;
  }
  return order ?? a.fetchIndex - b.fetchIndex;
}

/** The rows the list shows: searched, filtered, then sorted. `ranks`: places from F7b, by product id. */
export function browse(
  items: readonly BrowseItem[],
  query: string,
  filters: BrowseFilters,
  sort: BrowseSort,
  membership: Membership | null = null,
  ranks: ReadonlyMap<string, number> | null = null,
): BrowseItem[] {
  const words = queryWords(query);
  const shown = items.filter(
    (item) => matchesWords(item.search, words) && matchesFilters(item, filters, membership),
  );
  const positions =
    filters.collection === null ? null : (membership?.get(filters.collection) ?? null);
  return sort === 'store'
    ? shown.sort((a, b) => a.fetchIndex - b.fetchIndex)
    : shown.sort((a, b) => compareItems(a, b, sort, positions, ranks));
}

/**
 * For the collection filter: how many of the loaded products each collection holds, and how many
 * products the collections list that the loaded product list doesn't hold (F7, D77) — added or
 * published since, or listed only in a collection.
 */
export function membershipCounts(
  items: readonly BrowseItem[],
  membership: Membership,
): { counts: Map<string, number>; notLoaded: number } {
  const loaded = new Set(items.map((item) => item.id));
  const counts = new Map<string, number>();
  const missing = new Set<string>();
  for (const [collectionId, members] of membership) {
    let count = 0;
    for (const productId of members.keys()) {
      if (loaded.has(productId)) count += 1;
      else missing.add(productId);
    }
    counts.set(collectionId, count);
  }
  return { counts, notLoaded: missing.size };
}

/** The values the vendor, type and tag filters offer, each with its product count, A to Z. */
export interface Facets {
  vendors: [string, number][];
  productTypes: [string, number][];
  tags: [string, number][];
}

/** How many products have each value, and how many have none. */
export interface Tally {
  counts: Map<string, number>;
  without: number;
}

export function tallyOf(items: readonly BrowseItem[]): Record<keyof Facets, Tally> {
  const tally = (valuesOf: (item: BrowseItem) => Iterable<string>): Tally => {
    const counts = new Map<string, number>();
    let without = 0;
    for (const item of items) {
      let any = false;
      for (const value of valuesOf(item)) {
        any = true;
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      if (!any) without += 1;
    }
    return { counts, without };
  };
  const one = (value: string | null): string[] => (value === null ? [] : [value]);
  return {
    vendors: tally(({ vendor }) => one(vendor)),
    productTypes: tally(({ productType }) => one(productType)),
    tags: tally(({ tags }) => new Set(tags)),
  };
}

export function facetsOf(items: readonly BrowseItem[]): Facets {
  const sorted = ({ counts }: Tally) =>
    [...counts].sort(([a], [b]) => TITLES.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0));
  const { vendors, productTypes, tags } = tallyOf(items);
  return { vendors: sorted(vendors), productTypes: sorted(productTypes), tags: sorted(tags) };
}
