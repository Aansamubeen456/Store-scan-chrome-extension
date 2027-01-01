// The fallback cost rule (SRS F5, R263; docs/DESIGN.md §5.3, V244): past the user's own number of
// requests a load pauses with its estimate, and the user's Continue is the agreement. Shared by every
// load that goes further than the store's own list: the fallbacks (F5-FB), further variants, products
// past 25,000, and the membership and enrichment runs.
import type { JobCursor } from '../jobs/job';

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
  | 'enrichment'
  /** Variants past 250 (F5-FB): the Storefront API, at least two requests for each product. */
  | 'variants'
  /** Products past 25,000: the sitemap's product files and the collection list, to know what is missing. */
  | 'beyond-list'
  /** Products past 25,000 (F5-FB): the collections' product lists, then one `.js` per product left. */
  | 'beyond'
  /** The check for missed products (F5 step 7): the sitemap's product files. */
  | 'check-files'
  /** The products that check found missing: one `.js` each. */
  | 'missed';

/** Asked before a load goes past 50 requests: the estimate the user agrees to (V244). */
export interface FallbackAsk {
  unit: AskUnit;
  /** Requests still needed, as estimated; null when the store's size isn't known. */
  requests: number | null;
  /** GraphQL: products each request reads now. */
  perRequest: number | null;
  /** At the pace so far, one request after another; null before any answer. */
  timeMs: number | null;
  /** The membership run, and products past 25,000: collections still to read. */
  collections?: number;
  /** Further variants, and products past 25,000: the products it is about; absent when not known. */
  products?: number;
}

/** What a cursor needs for the rule. */
export interface AskingCursor extends JobCursor {
  /** Requests the rule counts, retries not counted. */
  requests: number;
  /** Time spent waiting for answers, for the time estimate. */
  waitedMs: number;
  /** The user agreed to what was asked. */
  approved: boolean;
  /** Paused for that agreement: what the rest needs, as estimated then. */
  ask: FallbackAsk | null;
}

export const NOTHING_ASKED = { requests: 0, waitedMs: 0, approved: false, ask: null } as const;

/** Whether the next requests need the user's agreement first (F5-FB, the fallback cost rule). */
export function mustAsk(
  cursor: AskingCursor,
  more: number | null,
  /** The user's own number (`askBeforeRequests`, F14): at most 50. */
  askAbove: number,
): boolean {
  if (cursor.approved) return false;
  return more === null || cursor.requests + more > askAbove;
}

/** The question to ask, with the time `more` requests take at the pace so far. */
export function askFor(
  cursor: AskingCursor,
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
  'variants',
  'beyond-list',
  'beyond',
  'check-files',
  'missed',
];

const countOrNull = (value: unknown): boolean =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);

/** The question a load paused for, read back from its saved cursor for the panel; null if none. */
export function askOf(cursor: JobCursor | null): FallbackAsk | null {
  const ask = cursor?.ask;
  if (typeof ask !== 'object' || ask === null) return null;
  const { unit, requests, perRequest, timeMs, collections, products } = ask as Record<
    string,
    unknown
  >;
  if (!ASK_UNITS.includes(unit as AskUnit)) return null;
  if (!countOrNull(requests) || !countOrNull(perRequest) || !countOrNull(timeMs)) return null;
  if (collections !== undefined && !countOrNull(collections)) return null;
  if (products !== undefined && !countOrNull(products)) return null;
  return ask as FallbackAsk;
}

/** The cursor once the user agreed: no more questions about what was asked. */
export function approved<C extends AskingCursor>(cursor: C): C {
  return { ...cursor, approved: true, ask: null };
}
