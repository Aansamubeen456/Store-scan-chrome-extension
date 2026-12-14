// The store profile (SRS F2 step 3 and Output; B10 Store): every value carries where it came
// from, so the panel can show its source (F2 acceptance) and nothing is shown that no source gave
// (P1). Facts about the store come from `/meta.json`; facts about this visit — the currency shown,
// the language, the market — from the page, or from the home page when the page's own
// `window.Shopify` couldn't be read (F2 fallback). Theme labels are F3's; apps are F4's (M3); the
// oldest product date comes with the catalog (F5, M2).
import type { ProbeShopify, ProbeTheme } from '../page/probe-result';
import type { MetaRecord } from './meta';

/** `page`: the live page's probe; `meta`: `/meta.json`; `home`: the home page's HTML. */
export type ProfileSource = 'page' | 'meta' | 'home';

export interface Sourced<T> {
  value: T;
  source: ProfileSource;
}

export interface StoreProfile {
  name?: Sourced<string>;
  domain?: Sourced<string>;
  myshopifyDomain?: Sourced<string>;
  /** The store's own country (`/meta.json`). */
  country?: Sourced<string>;
  /** `Shopify.country`: the market country Shopify applied to this visit, never the store's (F2). */
  marketCountry?: Sourced<string>;
  baseCurrency?: Sourced<string>;
  /** The currency this visit sees prices in. */
  viewingCurrency?: Sourced<string>;
  locale?: Sourced<string>;
  /** `Shopify.routes.root`: the market's path prefix, e.g. `/en-ca/`. */
  marketRoot?: Sourced<string>;
  /** Store-reported; 25,001 means "more than 25,000" (R203). */
  productCount?: Sourced<number>;
  collectionCount?: Sourced<number>;
  theme?: Sourced<ProbeTheme>;
}

export interface ProfileInput {
  /** The live page's `window.Shopify`, as the probe read it. */
  page: ProbeShopify | null;
  meta: MetaRecord | null;
  /** The home page's copy, read only when the page's own couldn't be (F2 fallback). */
  home: ProbeShopify | null;
}

const SHOP = /^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/;

function first<T>(...candidates: [T | undefined, ProfileSource][]): Sourced<T> | undefined {
  for (const [value, source] of candidates) {
    if (value !== undefined) return { value, source };
  }
  return undefined;
}

const shopName = (value: string | undefined): string | undefined =>
  value !== undefined && SHOP.test(value) ? value : undefined;

const hasTheme = (theme: ProbeTheme | undefined): theme is ProbeTheme =>
  theme !== undefined && Object.keys(theme).length > 0;

/** Every field in a fixed order, so two profiles with the same values compare equal as text. */
export function buildProfile({ page, meta, home }: ProfileInput): StoreProfile | null {
  const fields: [keyof StoreProfile, Sourced<unknown> | undefined][] = [
    ['name', first([meta?.name, 'meta'])],
    ['domain', first([meta?.domain, 'meta'])],
    [
      'myshopifyDomain',
      first(
        [shopName(meta?.myshopifyDomain), 'meta'],
        [shopName(page?.shop), 'page'],
        [shopName(home?.shop), 'home'],
      ),
    ],
    ['country', first([meta?.country, 'meta'])],
    ['marketCountry', first([page?.country, 'page'], [home?.country, 'home'])],
    ['baseCurrency', first([meta?.currency, 'meta'])],
    ['viewingCurrency', first([page?.currency?.active, 'page'], [home?.currency?.active, 'home'])],
    ['locale', first([page?.locale, 'page'], [home?.locale, 'home'])],
    ['marketRoot', first([page?.routesRoot, 'page'], [home?.routesRoot, 'home'])],
    ['productCount', first([meta?.publishedProductsCount, 'meta'])],
    ['collectionCount', first([meta?.publishedCollectionsCount, 'meta'])],
    [
      'theme',
      first(
        [hasTheme(page?.theme) ? page.theme : undefined, 'page'],
        [hasTheme(home?.theme) ? home.theme : undefined, 'home'],
      ),
    ],
  ];
  const profile: Record<string, Sourced<unknown>> = {};
  for (const [key, value] of fields) if (value !== undefined) profile[key] = value;
  return Object.keys(profile).length === 0 ? null : (profile as StoreProfile);
}

/** Same values from the same sources: a revisit that found nothing new (F13). */
export function sameProfile(a: StoreProfile, b: StoreProfile): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Store-reported counts stop at 25,001, which stands for "more than 25,000" (R203). */
export const COUNT_CAP = 25_001;
