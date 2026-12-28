// The order of a store's products under its own "best-selling" sort (SRS F7b; docs/DESIGN.md §6.5):
// from the analytics data Shopify writes into the page (`var meta = {"products":[…]}` — undocumented),
// or else from the order of the page's product links. It is an order, not sales numbers.
//
// The page is the store's: an id must be one, a link must lead to this store, and nothing is run.
import { exactId, parseJson } from '../net/json';
import { jsonTextAt } from './embedded';
import { isPrefixSegment } from './prefix';

/** What names a product in the order: its id, or its handle where only links could be read. */
export type RankedBy = 'id' | 'handle';

export interface Ranking {
  by: RankedBy;
  /** Best-selling first, each once. */
  keys: readonly string[];
}

/** A sorted page, as the panel's HTML parser gives it. */
export interface ListingPage {
  /** The inline scripts' text. */
  scripts: readonly string[];
  /** Where the links in the page's main part lead, whole addresses, in page order. */
  links: readonly string[];
}

/** The store's page of all products, sorted by best-selling, under the viewing prefix (D66). */
export function bestSellingUrl(origin: string, root: string, page: number): string {
  const url = new URL(`${root}collections/all`, origin);
  url.searchParams.set('sort_by', 'best-selling');
  if (page > 1) url.searchParams.set('page', String(page));
  return url.href;
}

const META = /\bvar\s+meta\s*=\s*/g;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function idsIn(scripts: readonly string[]): string[] {
  for (const script of scripts) {
    for (const match of script.matchAll(META)) {
      const json = jsonTextAt(script, match.index + match[0].length);
      if (json === null) continue;
      let meta: unknown;
      try {
        meta = parseJson(json);
      } catch {
        // Not JSON: a theme's own `meta`.
        continue;
      }
      if (!isObject(meta) || !Array.isArray(meta['products'])) continue;
      return meta['products'].flatMap((product: unknown) => {
        const id = isObject(product) ? exactId(product['id']) : undefined;
        return id === undefined ? [] : [id];
      });
    }
  }
  return [];
}

const PRODUCT = /^(?:\/([^/]+))?(?:\/collections\/[^/]+)?\/products\/([^/]+)\/?$/;

function handleOf(link: string, origin: string): string | null {
  try {
    const url = new URL(link);
    const match = url.origin === origin ? PRODUCT.exec(url.pathname) : null;
    if (match === null || (match[1] !== undefined && !isPrefixSegment(match[1]))) return null;
    return decodeURIComponent(match[2] ?? '') || null;
  } catch {
    return null;
  }
}

const handlesIn = (links: readonly string[], origin: string): string[] =>
  links.flatMap((link) => handleOf(link, origin) ?? []);

/**
 * The products a sorted page lists. A later page is read the way the first was (`by`), since the two
 * ways name products differently. Empty: neither way found one.
 */
export function readRanking(page: ListingPage, origin: string, by?: RankedBy): Ranking {
  const once = (keys: string[]): string[] => [...new Set(keys)];
  const ids = by === 'handle' ? [] : once(idsIn(page.scripts));
  if (by === 'id' || ids.length > 0) return { by: 'id', keys: ids };
  return { by: 'handle', keys: once(handlesIn(page.links, origin)) };
}

/** Each loaded product's place, from 1, and how many the order names that aren't loaded. */
export function ranksOf(
  { by, keys }: Ranking,
  products: readonly { id: string; handle: string }[],
): { ranks: Map<string, number>; notLoaded: number } {
  const places = new Map(keys.map((key, i) => [key, i + 1]));
  const ranks = new Map<string, number>();
  for (const product of products) {
    const place = places.get(product[by]);
    if (place !== undefined) ranks.set(product.id, place);
  }
  return { ranks, notLoaded: places.size - ranks.size };
}
