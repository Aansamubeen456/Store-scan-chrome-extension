// Products past 25,000 (SRS F5-FB "Page cap reached"; docs/DESIGN.md §6.4, D91): Shopify lists no more
// than 25,000 products at one address, so a load whose page 100 was full goes on by itself. The sitemap
// names every product, which tells how many are missing; they are then read from the collections' own
// lists, up to 250 a request, or one by one, whichever takes fewer requests, and the rest one by one.
// Pure: `app/pages-load.ts` makes the requests.
import {
  COUNT_CAP,
  MISSING_NAMED_MAX,
  PRODUCTS_PAGE_SIZE,
  PRODUCTS_PAGES_MAX,
} from '../../shared/limits';
import type { ProductJs } from '../shopify/product-js';
import type { PriceStyle } from '../shopify/convert';
import { askFor, mustAsk, type AskingCursor, type FallbackAsk } from './asking';
import type { CatalogCursor, CatalogStop, NewProduct, SettledPage } from './load';

/** What was read past the first 25,000, for the report (P2). */
export interface BeyondReport {
  /** Products the sitemap names that the first 25,000 lack; null: the sitemap couldn't be read. */
  listed: number | null;
  /** Product files of the sitemap that couldn't be read: nobody knows what they name. */
  failedFiles: number;
  /** Products read from the collections' lists, and one by one. */
  fromCollections: number;
  fromProducts: number;
  /** Collections whose products couldn't all be read. */
  collectionsUnread: number;
  /** Of `listed`, the ones still not loaded; null when it isn't known what is missing. */
  missing: number | null;
  /** The first of those, by handle. */
  named: string[];
  /** Every way was tried to its end. */
  done: boolean;
}

export interface BeyondCursor {
  /**
   * `list`: the sitemap and the collection list are read, to know what is missing; `collections`: each
   * collection's products; `products`: one `.js` each; `done`.
   */
  phase: 'list' | 'collections' | 'products' | 'done';
  /** How the store's list writes its prices, which each product's `.js` is converted to (§6.2). */
  style: PriceStyle;
  /** The collection being read, and its next page. */
  at: number;
  page: number;
  /** Collections in a row whose first page failed: two end this way. */
  failedInARow: number;
  report: BeyondReport;
}

/** A collection to read, as the store's list gave it. */
export interface CollectionToRead {
  handle: string;
  /** Pages its own count plans for: a hint only (F6 step 1). */
  pages: number;
}

export const firstBeyond = (): BeyondCursor => ({
  phase: 'list',
  style: 'two-decimals',
  at: 0,
  page: 1,
  failedInARow: 0,
  report: {
    listed: null,
    failedFiles: 0,
    fromCollections: 0,
    fromProducts: 0,
    collectionsUnread: 0,
    missing: null,
    named: [],
    done: false,
  },
});

/** Whether the load is still to look past the first 25,000 products. */
export function beyondPending(cursor: {
  stop: CatalogStop | null;
  beyond?: BeyondCursor | null;
}): boolean {
  return cursor.stop === 'page-cap' && cursor.beyond?.phase !== 'done';
}

/** The store's own count stops at 25,001: it says "more than 25,000", not how many (R203). */
export const isCapped = (count: number | null): boolean => count === COUNT_CAP;

/** Pages a collection's own count plans for: at least one. */
export const plannedCollectionPages = (count: number | undefined): number =>
  count === undefined || count <= 0
    ? 1
    : Math.min(PRODUCTS_PAGES_MAX, Math.ceil(count / PRODUCTS_PAGE_SIZE));

const pagesOf = (collections: readonly CollectionToRead[]): number =>
  collections.reduce((sum, collection) => sum + collection.pages, 0);

/**
 * How to go on once it is known what is missing. The collections are read only when that takes fewer
 * requests than one for each missing product, or when nobody can say what is missing.
 */
export function wayBeyond(
  missing: number | null,
  collections: readonly CollectionToRead[] | null,
): 'collections' | 'products' | 'done' {
  if (missing === 0) return 'done';
  if (collections !== null && collections.length > 0) {
    if (missing === null || pagesOf(collections) < missing) return 'collections';
  }
  return missing === null ? 'done' : 'products';
}

/** The question before the collections, or the products, are read; null when none is needed. */
export function askForBeyond(
  cursor: AskingCursor & Pick<CatalogCursor, 'beyond'>,
  collections: readonly CollectionToRead[],
  askAbove: number,
): FallbackAsk | null {
  const { beyond } = cursor;
  if (beyond === null || (beyond.phase !== 'collections' && beyond.phase !== 'products')) {
    return null;
  }
  const { missing } = beyond.report;
  const byCollection = beyond.phase === 'collections';
  const left = collections.slice(beyond.at);
  const requests = byCollection ? Math.max(1, pagesOf(left) - (beyond.page - 1)) : (missing ?? 0);
  if (!mustAsk(cursor, requests, askAbove)) return null;
  return {
    ...askFor(cursor, 'beyond', requests, null),
    ...(byCollection ? { collections: left.length } : {}),
    ...(missing === null ? {} : { products: missing }),
  };
}

/** The first of these handles: as many as a report names. */
export function firstNamed(handles: Iterable<string>): string[] {
  const named: string[] = [];
  for (const handle of handles) {
    if (named.length >= MISSING_NAMED_MAX) break;
    named.push(handle);
  }
  return named;
}

/** What is still missing, by handle, in the sitemap's order: a set of them, or a map by handle. */
export function withMissing(
  beyond: BeyondCursor,
  missing: { readonly size: number; keys(): Iterable<string> } | null,
): BeyondCursor {
  const named = firstNamed(missing?.keys() ?? []);
  return { ...beyond, report: { ...beyond.report, missing: missing?.size ?? null, named } };
}

/** This way of reading is over: on to the products one by one, or to the end. */
export function endCollections(beyond: BeyondCursor): BeyondCursor {
  const { missing } = beyond.report;
  return missing === null || missing === 0
    ? endBeyond(beyond)
    : { ...beyond, phase: 'products', failedInARow: 0 };
}

export const endBeyond = (beyond: BeyondCursor): BeyondCursor => ({
  ...beyond,
  phase: 'done',
  report: { ...beyond.report, done: true },
});

export interface BeyondSettled {
  cursor: CatalogCursor;
  added: NewProduct[];
  /** The handles of the page's products: none of them is missing any more. */
  met: string[];
}

const nextCollection = (beyond: BeyondCursor): BeyondCursor => ({
  ...beyond,
  at: beyond.at + 1,
  page: 1,
});

/**
 * Settles one page of the collection at `beyond.at`. `seen` holds every product of the load and
 * gains the new ones; `inCollection` holds this collection's own and is started afresh for each. A
 * product the load has is no "duplicate" here: collections overlap.
 */
export function settleCollectionPage(
  cursor: CatalogCursor,
  beyond: BeyondCursor,
  seen: Set<string>,
  inCollection: Set<string>,
  result: SettledPage,
): BeyondSettled {
  const at = (next: BeyondCursor): BeyondSettled => ({
    cursor: { ...cursor, beyond: next },
    added: [],
    met: [],
  });
  if (result.kind === 'failed') {
    // Not published to the online store (F6): it lists nothing to visitors.
    if (beyond.page === 1 && result.reason === 'not-available') {
      return at({ ...nextCollection(beyond), failedInARow: 0 });
    }
    const unread: BeyondCursor = {
      ...nextCollection(beyond),
      report: { ...beyond.report, collectionsUnread: beyond.report.collectionsUnread + 1 },
      failedInARow: beyond.page === 1 ? beyond.failedInARow + 1 : 0,
    };
    return at(unread.failedInARow >= 2 ? endCollections(unread) : unread);
  }
  const { products, listed, warnings, formatChanged } = result.page;
  if (formatChanged) return at(endCollections(beyond));

  const added: NewProduct[] = [];
  const cut: string[] = [];
  let fresh = 0;
  products.forEach((product, index) => {
    const { id } = product.record;
    if (!inCollection.has(id)) fresh += 1;
    inCollection.add(id);
    if (seen.has(id)) return;
    seen.add(id);
    added.push({ index, fetchIndex: cursor.received + added.length });
    if (product.variantsMayBeCut) cut.push(id);
  });
  // A short page ends the collection; one with nothing new for it means `page=` was ignored (§6.4).
  const ended = listed < PRODUCTS_PAGE_SIZE || fresh === 0 || beyond.page >= PRODUCTS_PAGES_MAX;
  const next: BeyondCursor = {
    ...(ended ? nextCollection(beyond) : { ...beyond, page: beyond.page + 1 }),
    failedInARow: 0,
    report: { ...beyond.report, fromCollections: beyond.report.fromCollections + added.length },
  };
  const summed = { ...cursor.warnings };
  for (const key of Object.keys(warnings) as (keyof typeof warnings)[]) {
    summed[key] = (summed[key] ?? 0) + (warnings[key] ?? 0);
  }
  return {
    cursor: {
      ...cursor,
      received: cursor.received + added.length,
      variantsMayBeCut: [...cursor.variantsMayBeCut, ...cut],
      warnings: summed,
      beyond: next,
    },
    added,
    met: products.map((product) => product.record.handle),
  };
}

/** Settles one missing product's `.js`: its place in the load when it is new, else null. */
export function settleMissing(
  cursor: CatalogCursor,
  beyond: BeyondCursor,
  seen: Set<string>,
  read: ProductJs | null,
): { cursor: CatalogCursor; add: NewProduct | null } {
  const product = read?.product ?? null;
  if (product === null) {
    const failedInARow = beyond.failedInARow + 1;
    const next: BeyondCursor = { ...beyond, failedInARow };
    // Two in a row: the store stopped serving them (D71, D72).
    return { cursor: { ...cursor, beyond: failedInARow >= 2 ? endBeyond(next) : next }, add: null };
  }
  const { record, variantsMayBeCut } = product;
  // Known under another handle: nothing is missing.
  if (seen.has(record.id)) {
    return { cursor: { ...cursor, beyond: { ...beyond, failedInARow: 0 } }, add: null };
  }
  seen.add(record.id);
  return {
    cursor: {
      ...cursor,
      received: cursor.received + 1,
      variantsMayBeCut: variantsMayBeCut
        ? [...cursor.variantsMayBeCut, record.id]
        : cursor.variantsMayBeCut,
      beyond: {
        ...beyond,
        failedInARow: 0,
        report: { ...beyond.report, fromProducts: beyond.report.fromProducts + 1 },
      },
    },
    add: { index: 0, fetchIndex: cursor.received },
  };
}
