// The catalog load's rules, page by page (SRS F5 steps 1–5; docs/DESIGN.md §6.4, §6.7, §5.3). Pure:
// the job in `app/catalog.ts` fetches pages, and this module decides what each settled page adds,
// whether to go on, and how the load ends. Pages are settled strictly in page order, so store order
// (`fetchIndex`) and dedupe come out the same however the requests overlapped, and the same after a
// resume as in an uninterrupted run (§13.6).
import { PRODUCTS_PAGE_SIZE, PRODUCTS_PAGES_MAX } from '../../shared/limits';
import { CURSOR_VERSIONS, type JobCursor } from '../jobs/job';
import type { GraphqlMarket } from '../shopify/graphql';
import type { ProductWarning, ProductsPage } from '../shopify/products';
import { NOTHING_ASKED, type AskingCursor } from './asking';
import { isCapped, type BeyondCursor, type BeyondReport } from './beyond';
import { nothingMissed, type SitemapCheck } from './check';
import type { CollectionRef } from './collections';
import { NO_VARIANTS_READ, type VariantsCursor } from './variants';

/** F5's fallbacks (F5-FB): the readers a load can use when `products.json` doesn't serve. */
export type FallbackReader = 'storefront-graphql' | 'sitemap';

/** What a catalog job loads: fixed when it starts (P8). */
export interface CatalogScope {
  origin: string;
  /** The market prefix pinned for the whole job, `/` or `/xx-yy/` (F5). */
  prefix: string;
  /** The store-reported product count at the start (F2), or null if unknown. */
  reported: number | null;
  /** A fallback load's reader (F5-FB); absent for `products.json`. */
  reader?: FallbackReader;
  /**
   * The visit's country and language, for the Storefront API's `@inContext` (§6.3): a load through
   * it reads that market's products; any other load only its products' variants past 250, and only
   * when they are priced as its own.
   */
  market?: GraphqlMarket;
  /**
   * A store without the Online Store (S4): the Storefront API, tried once, and then the sitemap, in
   * one job (F5-FB, R209).
   */
  headless?: true;
  /** A `collection` job (F6 step 2): this collection's `products.json`, in its own order. */
  collection?: CollectionRef;
}

/** Why reading stopped. */
export type CatalogStop =
  /** A page with fewer than 250 products, or an empty one: the normal end (F5 step 2). */
  | 'last-page'
  /** Page 100 was full: Shopify lists no more than 25,000 products this way (`beyond` goes on). */
  | 'page-cap'
  /** A page added no new ids: the store ignored `page=` (§6.4). */
  | 'ignored-paging'
  /** Two pages in a row failed: the store isn't serving its product list. */
  | 'pages-failing'
  /** A password page, a challenge or a 430 (S5, S6). */
  | 'stopped-by-store'
  /** A plain 403: the store refuses this way in, and another may still work (§5.4). */
  | 'refused'
  /** Records listed but none usable: Shopify's format changed (§6.7, D41). */
  | 'format-changed'
  /** GraphQL: one product alone was over the complexity limit, so the cursor can't pass it (§6.3). */
  | 'product-too-large';

/** Why one page failed, after the limiter's retries (§5.4). */
export type PageFailure =
  | 'server-error'
  | 'network-error'
  | 'timeout'
  | 'unexpected-answer'
  | 'too-large'
  | 'not-available'
  | 'redirected';

export interface FailedPage {
  page: number;
  reason: PageFailure;
}

/** The catalog job's cursor (§5.3): everything needed to carry on, and the report so far. */
export interface CatalogCursor extends JobCursor, AskingCursor, VariantsCursor {
  v: number;
  /** From `/cart.js` in the same request mode, or null: "Currency not confirmed" (F5 step 0). */
  currency: string | null;
  /** Pages before this one are settled: saved or failed. */
  nextPage: number;
  /** Products saved, each once; also the next store-order index. */
  received: number;
  /** Products met again on a later page (pages shift while a store changes, F5 step 4). */
  duplicates: number;
  failedPages: FailedPage[];
  warnings: Partial<Record<ProductWarning, number>>;
  stop: CatalogStop | null;
  /** Past a full page 100: the products beyond 25,000 (F5-FB); null before that. */
  beyond: BeyondCursor | null;
}

export function firstCursor(currency: string | null): CatalogCursor {
  return {
    v: CURSOR_VERSIONS.catalog,
    currency,
    nextPage: 1,
    received: 0,
    duplicates: 0,
    failedPages: [],
    warnings: {},
    stop: null,
    beyond: null,
    ...NO_VARIANTS_READ,
    ...NOTHING_ASKED,
  };
}

/** Reads a saved cursor back; null if it isn't one this version wrote. */
export function readCatalogCursor(value: JobCursor | null): CatalogCursor | null {
  if (value === null || value.v !== CURSOR_VERSIONS.catalog) return null;
  const cursor = value as Partial<CatalogCursor>;
  if (
    typeof cursor.nextPage !== 'number' ||
    typeof cursor.received !== 'number' ||
    typeof cursor.requests !== 'number' ||
    !Array.isArray(cursor.failedPages) ||
    !Array.isArray(cursor.variantsMayBeCut)
  ) {
    return null;
  }
  return value as CatalogCursor;
}

/**
 * How many pages may be asked for before their answers are known. The store-reported count only
 * decides this at first; past those pages, one page at a time (F5 step 1).
 */
export function plannedPages(reported: number | null): number {
  if (reported === null || !Number.isFinite(reported) || reported <= 0) return 1;
  return Math.min(PRODUCTS_PAGES_MAX, Math.max(1, Math.ceil(reported / PRODUCTS_PAGE_SIZE)));
}

/** A product of a settled page that is new to this load. */
export interface NewProduct {
  index: number;
  fetchIndex: number;
}

export type SettledPage =
  { kind: 'read'; page: ProductsPage } | { kind: 'failed'; reason: PageFailure };

export interface Settled {
  cursor: CatalogCursor;
  /** Positions in the page's `products` of the ones to save, with their store order. */
  added: NewProduct[];
}

const addWarnings = (
  into: Partial<Record<ProductWarning, number>>,
  from: Partial<Record<ProductWarning, number>>,
): Partial<Record<ProductWarning, number>> => {
  const sum = { ...into };
  for (const [kind, count] of Object.entries(from) as [ProductWarning, number][]) {
    sum[kind] = (sum[kind] ?? 0) + count;
  }
  return sum;
};

/**
 * Settles page `cursor.nextPage`. `seen` holds the ids saved so far and gains this page's new
 * ones. Returns the next cursor and which products to save.
 */
export function settlePage(cursor: CatalogCursor, seen: Set<string>, result: SettledPage): Settled {
  const page = cursor.nextPage;
  if (result.kind === 'failed') {
    const failedPages = [...cursor.failedPages, { page, reason: result.reason }];
    const previousFailed = cursor.failedPages.some((failed) => failed.page === page - 1);
    const stop: CatalogStop | null = previousFailed
      ? 'pages-failing'
      : page >= PRODUCTS_PAGES_MAX
        ? 'page-cap'
        : null;
    return { cursor: { ...cursor, failedPages, nextPage: page + 1, stop }, added: [] };
  }

  const { products, listed, warnings, formatChanged } = result.page;
  if (formatChanged) {
    return {
      cursor: {
        ...cursor,
        warnings: addWarnings(cursor.warnings, warnings),
        stop: 'format-changed',
      },
      added: [],
    };
  }
  const added: NewProduct[] = [];
  const cut: string[] = [];
  let duplicates = 0;
  products.forEach((product, index) => {
    const { id } = product.record;
    if (seen.has(id)) {
      duplicates += 1;
      return;
    }
    seen.add(id);
    added.push({ index, fetchIndex: cursor.received + added.length });
    if (product.variantsMayBeCut) cut.push(id);
  });

  let stop: CatalogStop | null = null;
  if (listed === 0 || listed < PRODUCTS_PAGE_SIZE) stop = 'last-page';
  else if (added.length === 0) stop = 'ignored-paging';
  else if (page >= PRODUCTS_PAGES_MAX) stop = 'page-cap';

  return {
    cursor: {
      ...cursor,
      nextPage: page + 1,
      received: cursor.received + added.length,
      duplicates: cursor.duplicates + duplicates,
      variantsMayBeCut: [...cursor.variantsMayBeCut, ...cut],
      warnings: addWarnings(cursor.warnings, warnings),
      stop,
    },
    added,
  };
}

/** The completeness report (P2, F5 acceptance), kept on the snapshot. */
export interface CatalogReport {
  reported: number | null;
  received: number;
  pagesRead: number;
  failedPages: FailedPage[];
  duplicates: number;
  variantsMayBeCut: string[];
  warnings: Partial<Record<ProductWarning, number>>;
  stop: CatalogStop | null;
  /** The first page was empty although the store reports products (F5-FB, R204). */
  emptyButReported: boolean;
  /** Fallbacks: products that couldn't be read, one by one (`.js`) or listed as null (GraphQL). */
  failedProducts?: number;
  /** The sitemap: product files that couldn't be read, so nobody knows how many products are missing. */
  failedFiles?: number;
  /** GraphQL: products priced in another currency than the load's, left out (§6.3). */
  otherCurrency?: number;
  /** GraphQL: products with more variants than could be read (F5-FB). */
  variantsUnread?: string[];
  /** Products whose variants past 250 were read through the Storefront API and added (F5 step 2b). */
  variantsRead?: number;
  /** What was read past the first 25,000 products (F5-FB). */
  beyond?: BeyondReport;
  /** Sitemap: the products it listed (F5-FB (b)). */
  listed?: number;
  /** The latest check of this load against the store's sitemap (F5 step 7). */
  check?: SitemapCheck;
}

export function catalogReport(scope: CatalogScope, cursor: CatalogCursor): CatalogReport {
  const report: CatalogReport = {
    reported: scope.reported,
    received: cursor.received,
    pagesRead: cursor.nextPage - 1 - cursor.failedPages.length,
    failedPages: cursor.failedPages,
    duplicates: cursor.duplicates,
    variantsMayBeCut: cursor.variantsMayBeCut,
    warnings: cursor.warnings,
    stop: cursor.stop,
    emptyButReported:
      cursor.received === 0 &&
      cursor.stop === 'last-page' &&
      scope.reported !== null &&
      scope.reported > 0,
  };
  if (cursor.variantsRead > 0) report.variantsRead = cursor.variantsRead;
  if (cursor.beyond !== null) report.beyond = cursor.beyond.report;
  return report;
}

/** Past 25,000 products, the sitemap says what there is: all of it was loaded (F5-FB). */
const nothingBeyond = (beyond: BeyondReport | undefined): boolean =>
  beyond !== undefined && beyond.done && beyond.missing === 0 && beyond.failedFiles === 0;

/** Whether the load read its own list to the end, leaving no product out. */
const readWhole = (report: CatalogReport): boolean =>
  (report.stop === 'last-page' || (report.stop === 'page-cap' && nothingBeyond(report.beyond))) &&
  report.failedPages.length === 0 &&
  (report.failedProducts ?? 0) === 0 &&
  (report.failedFiles ?? 0) === 0 &&
  (report.otherCurrency ?? 0) === 0;

/**
 * Whether the load has every product. A check against the store's sitemap knows better than the pages
 * (F5 step 7): a product it names that isn't here is a gap in a list read to its last page, and none
 * missing makes up for a page that failed. One that couldn't read every file only finds gaps.
 */
function hasEveryProduct(report: CatalogReport): boolean {
  const { check } = report;
  if (check !== undefined && check.missing > 0) return false;
  return nothingMissed(check) || readWhole(report);
}

/** Whether a finished load is complete: every product, each with its variants (§5.6). */
export function isComplete(report: CatalogReport): boolean {
  return (
    hasEveryProduct(report) &&
    report.variantsMayBeCut.length === 0 &&
    !report.emptyButReported &&
    (report.variantsUnread?.length ?? 0) === 0
  );
}

/**
 * A complete load whose count isn't the store's own (SRS F5-FB, R260): the panel says why, so
 * "229 of 331" beside "Complete" doesn't read as a contradiction. A count of 25,001 says no number.
 */
export function countDiffers(report: CatalogReport): boolean {
  return (
    isComplete(report) &&
    report.reported !== null &&
    !isCapped(report.reported) &&
    report.reported !== report.received
  );
}
