// The rules of F5's fallback loads (SRS F5-FB, R261–R265; docs/DESIGN.md §5.3, §6.3, §6.4, §6.6,
// V242–V251): Storefront GraphQL
// page by page, or the sitemap's products one `.js` at a time. Pure: the jobs in
// `app/catalog-fallback.ts` make the requests, and this module decides what each answer adds, when
// the user must be asked first (the fallback cost rule), and how the load ends.
import { GRAPHQL_COST_BUDGET, GRAPHQL_FIRST_MAX, GRAPHQL_FIRST_START } from '../../shared/limits';
import { CURSOR_VERSIONS, type JobCursor } from '../jobs/job';
import type { ConvertedProduct, ProductWarning, Warnings } from '../shopify/convert';
import {
  linkImages,
  nextPageSize,
  withoutFallbackImage,
  type GraphqlMarket,
  type GraphqlProduct,
} from '../shopify/graphql';
import type {
  CatalogReport,
  CatalogScope,
  CatalogStop,
  FailedPage,
  FallbackReader,
  NewProduct,
  PageFailure,
} from './load';
import type { VariantRecord } from './record';

/** What the next requests read, for the question the panel asks (F5-FB, the fallback cost rule). */
export type AskUnit =
  /** GraphQL pages, each up to `perRequest` products. */
  | 'pages'
  /** The sitemap's product files, then one request per product. */
  | 'sitemap-files'
  /** One `.js` per product. */
  | 'products'
  /** The membership run (F6 step 4): each collection's `products.json`, one request per page. */
  | 'collections'
  /** Barcode and weight enrichment (F5): one `.js` per chosen product. */
  | 'enrichment';

/** Asked before a fallback goes past 50 requests: the estimate the user agrees to (V244). */
export interface FallbackAsk {
  unit: AskUnit;
  /** Requests still needed, as estimated; null when the store's size isn't known. */
  requests: number | null;
  /** GraphQL: products each request reads now. */
  perRequest: number | null;
  /** At the pace so far, one request after another; null before any answer. */
  timeMs: number | null;
  /** The membership run: collections still to read. */
  collections?: number;
}

interface FallbackCursorBase extends JobCursor {
  v: number;
  reader: FallbackReader;
  /** The load's currency: GraphQL's first priced answer, or `/cart.js` for the sitemap's `.js`. */
  currency: string | null;
  /** The snapshot's header is written: a resumed load must find it (§5.3). */
  saved: boolean;
  received: number;
  duplicates: number;
  failedProducts: number;
  warnings: Warnings;
  stop: CatalogStop | null;
  /** Requests made so far, retries not counted: the fallback cost rule counts these. */
  requests: number;
  /** Time spent waiting for answers, for the time estimate. */
  waitedMs: number;
  /** The user agreed to go past 50 requests. */
  approved: boolean;
  /** Paused for that agreement: what the rest needs, as estimated then. */
  ask: FallbackAsk | null;
}

export interface GraphqlCursor extends FallbackCursorBase {
  reader: 'storefront-graphql';
  /** Where the next page starts; null for the first. */
  after: string | null;
  /** Products asked for per page (§6.3). */
  first: number;
  /** Pages settled. */
  pages: number;
  /** The last page's cost and size, for the estimate. */
  lastCost: number | null;
  lastFirst: number;
  otherCurrency: number;
  variantsUnread: string[];
  /** A page still failing after its retries: GraphQL can't go past it, so the load stops there. */
  failedPages: FailedPage[];
}

export interface SitemapCursor extends FallbackCursorBase {
  reader: 'sitemap';
  /** `files`: the index is read; `products`: the handles are job items, read one `.js` each. */
  phase: 'files' | 'products';
  /** The product files to read (phase `files`). */
  files: string[];
  failedFiles: number;
  listed: number;
  /** Items before this one are settled. */
  nextItem: number;
  /** Failures in a row other than "not available": two stop the load (D71). */
  failedInARow: number;
  variantsMayBeCut: string[];
}

export type FallbackCursor = GraphqlCursor | SitemapCursor;

function base<R extends FallbackReader>(reader: R, currency: string | null) {
  return {
    v: CURSOR_VERSIONS.catalog,
    reader,
    currency,
    saved: false,
    received: 0,
    duplicates: 0,
    failedProducts: 0,
    warnings: {},
    stop: null,
    requests: 0,
    waitedMs: 0,
    approved: false,
    ask: null,
  };
}

export function firstGraphqlCursor(): GraphqlCursor {
  return {
    ...base('storefront-graphql', null),
    after: null,
    first: GRAPHQL_FIRST_START,
    pages: 0,
    lastCost: null,
    lastFirst: GRAPHQL_FIRST_START,
    otherCurrency: 0,
    variantsUnread: [],
    failedPages: [],
  };
}

export function firstSitemapCursor(currency: string | null, files: string[]): SitemapCursor {
  return {
    ...base('sitemap', currency),
    phase: 'files',
    files,
    failedFiles: 0,
    listed: 0,
    nextItem: 0,
    failedInARow: 0,
    variantsMayBeCut: [],
  };
}

/** Reads a saved fallback cursor back; null if it isn't one this version wrote for `reader`. */
export function readFallbackCursor(
  value: JobCursor | null,
  reader: FallbackReader,
): FallbackCursor | null {
  if (value === null || value.v !== CURSOR_VERSIONS.catalog || value.reader !== reader) return null;
  const cursor = value as Partial<FallbackCursor>;
  if (
    typeof cursor.received !== 'number' ||
    typeof cursor.requests !== 'number' ||
    typeof cursor.saved !== 'boolean'
  ) {
    return null;
  }
  if (reader === 'storefront-graphql') {
    const graphql = value as Partial<GraphqlCursor>;
    if (
      typeof graphql.first !== 'number' ||
      !Array.isArray(graphql.variantsUnread) ||
      !Array.isArray(graphql.failedPages)
    ) {
      return null;
    }
  } else {
    const sitemap = value as Partial<SitemapCursor>;
    if (typeof sitemap.nextItem !== 'number' || !Array.isArray(sitemap.files)) return null;
  }
  return value as FallbackCursor;
}

/** `Shopify.country` as a `CountryCode`: two capital letters, or null (§6.3). */
export function countryCode(value: string | null | undefined): string | null {
  return typeof value === 'string' && /^[A-Z]{2}$/.test(value) ? value : null;
}

/**
 * `Shopify.locale` as a `LanguageCode`: the language alone (`en-US` → `EN`), except the four
 * regional codes the 2026-10 schema has (checked with Shopify's validator, 2026-12-15) — any other
 * value would make Shopify refuse the whole query.
 */
export function languageCode(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const match = /^([a-z]{2,3})(?:[-_]([a-z]{2}))?$/i.exec(value);
  if (match === null) return null;
  const language = (match[1] ?? '').toUpperCase();
  const regional = `${language}_${(match[2] ?? '').toUpperCase()}`;
  return ['PT_BR', 'PT_PT', 'ZH_CN', 'ZH_TW'].includes(regional) ? regional : language;
}

/**
 * Where a GraphQL load reads (§6.3, V243): under a prefix it names the visit's country and language, for
 * the address alone doesn't change its answer. When the page doesn't give the country, the answer would
 * be the store's default market's, so the load is one of that market and says so (P8). The prefix is no
 * substitute: `/en-eu/` and `/en-uk/` name no country Shopify knows, and it refuses the whole query.
 */
export function graphqlMarket(
  prefix: string,
  country: string | null | undefined,
  locale: string | null | undefined,
): { prefix: string; market?: GraphqlMarket } {
  if (prefix === '/') return { prefix };
  const code = countryCode(country);
  return code === null
    ? { prefix: '/' }
    : { prefix, market: { country: code, language: languageCode(locale) } };
}

const addWarnings = (into: Warnings, from: Warnings): Warnings => {
  const sum = { ...into };
  for (const [kind, count] of Object.entries(from) as [ProductWarning, number][]) {
    sum[kind] = (sum[kind] ?? 0) + count;
  }
  return sum;
};

/** Whether the next requests need the user's agreement first (F5-FB, the fallback cost rule). */
export function mustAsk(
  cursor: FallbackCursor,
  more: number | null,
  /** The user's own number (`askBeforeRequests`, F14): at most 50. */
  askAbove: number,
): boolean {
  if (cursor.approved) return false;
  return more === null || cursor.requests + more > askAbove;
}

/** The question to ask, with the time `more` requests take at the pace so far. */
export function askFor(
  cursor: FallbackCursor,
  unit: AskUnit,
  more: number | null,
  perRequest: number | null,
): FallbackAsk {
  const pace = cursor.requests > 0 ? cursor.waitedMs / cursor.requests : null;
  return {
    unit,
    requests: more,
    perRequest,
    timeMs: pace === null || more === null ? null : Math.round(pace * more),
  };
}

const ASK_UNITS: readonly AskUnit[] = [
  'pages',
  'sitemap-files',
  'products',
  'collections',
  'enrichment',
];

const countOrNull = (value: unknown): boolean =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);

/** The question a load paused for, read back from its saved cursor for the panel; null if none. */
export function askOf(cursor: JobCursor | null): FallbackAsk | null {
  const ask = cursor?.ask;
  if (typeof ask !== 'object' || ask === null) return null;
  const { unit, requests, perRequest, timeMs, collections } = ask as Record<string, unknown>;
  if (!ASK_UNITS.includes(unit as AskUnit)) return null;
  if (!countOrNull(requests) || !countOrNull(perRequest) || !countOrNull(timeMs)) return null;
  if (collections !== undefined && !countOrNull(collections)) return null;
  return ask as FallbackAsk;
}

/** The cursor once the user agreed: no more questions for this load. */
export function approved<C extends FallbackCursor>(cursor: C): C {
  return { ...cursor, approved: true, ask: null };
}

/**
 * GraphQL pages still needed for the products the store reports, sizing each page as the load
 * will (§6.3: at most double, within the cost budget). The cost is taken to grow in step with the
 * page size — it grows more slowly (V237), so the estimate errs high. Null without a store count.
 */
export function graphqlPagesLeft(cursor: GraphqlCursor, reported: number | null): number | null {
  if (cursor.stop !== null) return 0;
  if (reported === null) return null;
  const accounted = cursor.received + cursor.duplicates + cursor.otherCurrency;
  let left = reported - accounted;
  // The store says there is more, whatever its count says.
  if (left <= 0) return 1;
  const perProduct =
    cursor.lastCost === null || cursor.lastFirst <= 0 ? null : cursor.lastCost / cursor.lastFirst;
  const fits =
    perProduct === null || perProduct <= 0
      ? GRAPHQL_FIRST_MAX
      : Math.max(1, Math.floor(GRAPHQL_COST_BUDGET / perProduct));
  let size = cursor.first;
  let pages = 0;
  while (left > 0) {
    pages += 1;
    left -= size;
    size = Math.max(1, Math.min(GRAPHQL_FIRST_MAX, size * 2, fits));
  }
  return pages;
}

/**
 * A product with the variants read past its first 100 (F5-FB): their currencies join its own, and
 * each image lists the variants that show it.
 */
export function withMoreVariants(
  product: GraphqlProduct,
  variants: VariantRecord[],
  currencies: string[],
): GraphqlProduct {
  const first = product.record.images[0]?.id;
  const all = [
    ...product.record.variants,
    ...variants.map((variant) => withoutFallbackImage(variant, first)),
  ];
  const known = new Set([...(product.currency === null ? [] : [product.currency]), ...currencies]);
  const images = linkImages(product.record.images, all);
  const [currency = null] = known;
  return {
    ...product,
    record: { ...product.record, variants: all, images },
    currency,
    mixedCurrency: product.mixedCurrency || known.size > 1,
  };
}

/** One GraphQL page, its products complete. */
export interface GraphqlPageRead {
  products: GraphqlProduct[];
  /** Products listed as null beside errors (§6.3). */
  failed: number;
  after: string | null;
  cost: number | null;
  warnings: Warnings;
  /** Products whose further variants couldn't all be read: kept with what was read. */
  unread: Set<string>;
}

export interface GraphqlSettled {
  cursor: GraphqlCursor;
  /** Positions in the page's `products` of the ones to save, with their order. */
  added: NewProduct[];
}

/**
 * Settles one GraphQL page. The load's currency is its first priced product's; a product in
 * another, or in two, stays out and is counted (§6.3). `seen` gains the new ids.
 */
export function settleGraphqlPage(
  cursor: GraphqlCursor,
  seen: Set<string>,
  page: GraphqlPageRead,
): GraphqlSettled {
  let currency = cursor.currency;
  let otherCurrency = 0;
  let duplicates = 0;
  const added: NewProduct[] = [];
  const unread: string[] = [];
  page.products.forEach((product, index) => {
    if (product.mixedCurrency) {
      otherCurrency += 1;
      return;
    }
    if (product.currency !== null) {
      currency ??= product.currency;
      if (product.currency !== currency) {
        otherCurrency += 1;
        return;
      }
    }
    const { id } = product.record;
    if (seen.has(id)) {
      duplicates += 1;
      return;
    }
    seen.add(id);
    added.push({ index, fetchIndex: cursor.received + added.length });
    if (page.unread.has(id)) unread.push(id);
  });
  const warnings = addWarnings(cursor.warnings, page.warnings);
  if (otherCurrency > 0)
    warnings['other-currency'] = (warnings['other-currency'] ?? 0) + otherCurrency;
  return {
    cursor: {
      ...cursor,
      currency,
      after: page.after,
      first: nextPageSize(cursor.first, page.cost),
      pages: cursor.pages + 1,
      lastCost: page.cost ?? cursor.lastCost,
      lastFirst: page.cost === null ? cursor.lastFirst : cursor.first,
      received: cursor.received + added.length,
      duplicates: cursor.duplicates + duplicates,
      failedProducts: cursor.failedProducts + page.failed,
      otherCurrency: cursor.otherCurrency + otherCurrency,
      variantsUnread: [...cursor.variantsUnread, ...unread],
      warnings,
      stop: page.after === null ? 'last-page' : null,
    },
    added,
  };
}

/** Why one product's `.js` couldn't be used. */
export type ItemFailure = PageFailure | 'unusable-handle';

export type SettledItem =
  | { kind: 'read'; product: ConvertedProduct | null; warnings: Warnings }
  | { kind: 'failed'; reason: ItemFailure };

export interface ItemSettled {
  cursor: SitemapCursor;
  /** Save this product, at this place in the load's order. */
  add: NewProduct | null;
}

/**
 * Settles item `cursor.nextItem`. A product gone since the sitemap was written ("not available")
 * is counted, not a sign the store stopped serving; two other failures in a row stop the load, as
 * two failed pages do (D72, after D71). `seen` gains the new id.
 */
export function settleItem(
  cursor: SitemapCursor,
  seen: Set<string>,
  result: SettledItem,
): ItemSettled {
  const nextItem = cursor.nextItem + 1;
  const ended = nextItem >= cursor.listed;
  if (result.kind === 'failed' || result.product === null) {
    const counts = result.kind === 'failed' ? result.reason !== 'not-available' : true;
    const failedInARow = counts ? cursor.failedInARow + 1 : 0;
    const warnings =
      result.kind === 'read' ? addWarnings(cursor.warnings, result.warnings) : cursor.warnings;
    return {
      cursor: {
        ...cursor,
        nextItem,
        failedProducts: cursor.failedProducts + 1,
        failedInARow,
        warnings,
        stop: failedInARow >= 2 ? 'pages-failing' : ended ? 'last-page' : null,
      },
      add: null,
    };
  }
  const { record, variantsMayBeCut } = result.product;
  const warnings = addWarnings(cursor.warnings, result.warnings);
  const stop = ended ? 'last-page' : null;
  if (seen.has(record.id)) {
    return {
      cursor: {
        ...cursor,
        nextItem,
        duplicates: cursor.duplicates + 1,
        failedInARow: 0,
        warnings,
        stop,
      },
      add: null,
    };
  }
  seen.add(record.id);
  return {
    cursor: {
      ...cursor,
      nextItem,
      received: cursor.received + 1,
      failedInARow: 0,
      variantsMayBeCut: variantsMayBeCut
        ? [...cursor.variantsMayBeCut, record.id]
        : cursor.variantsMayBeCut,
      warnings,
      stop,
    },
    add: { index: 0, fetchIndex: cursor.received },
  };
}

/** The completeness report (P2) of a fallback load, in the shape every load's report has. */
export function fallbackReport(scope: CatalogScope, cursor: FallbackCursor): CatalogReport {
  const report: CatalogReport = {
    reported: scope.reported,
    received: cursor.received,
    pagesRead: cursor.reader === 'storefront-graphql' ? cursor.pages : cursor.nextItem,
    failedPages: cursor.reader === 'storefront-graphql' ? cursor.failedPages : [],
    duplicates: cursor.duplicates,
    variantsMayBeCut: cursor.reader === 'sitemap' ? cursor.variantsMayBeCut : [],
    warnings: cursor.warnings,
    stop: cursor.stop,
    emptyButReported:
      cursor.received === 0 &&
      cursor.stop === 'last-page' &&
      scope.reported !== null &&
      scope.reported > 0,
    failedProducts: cursor.failedProducts,
  };
  if (cursor.reader === 'storefront-graphql') {
    report.otherCurrency = cursor.otherCurrency;
    report.variantsUnread = cursor.variantsUnread;
  } else {
    report.listed = cursor.listed;
    report.failedFiles = cursor.failedFiles;
  }
  return report;
}
