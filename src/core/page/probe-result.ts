// The probe's reading as the panel accepts it (docs/DESIGN.md §4.3, §4.4, D14). Everything from
// the page is checked again here — types, lengths, list sizes — because the page owns the world the
// probe ran in and may have replaced the built-ins it used.
import { PAGE_RESOURCES_MAX, PROBE_SHOP_DOMAINS_MAX, PROBE_STRING_MAX } from '../../shared/limits';

export interface ProbeTheme {
  name?: string;
  id?: number;
  handle?: string;
  role?: string;
  schemaName?: string;
  schemaVersion?: string;
  /** null: not a Theme Store theme (F2). */
  themeStoreId?: number | null;
}

export interface ProbeShopify {
  shop?: string;
  country?: string;
  locale?: string;
  routesRoot?: string;
  designMode?: boolean;
  theme?: ProbeTheme;
  currency?: { active?: string; rate?: string };
  consentApi: boolean;
}

export interface ProbeResult {
  origin: string;
  path: string;
  contentType: string | null;
  readyState: string | null;
  shopify: ProbeShopify | null;
  resources: string[];
  shopDomains: string[];
  /** A POST form to this site's `/password` with a password field; see `inject/probe.ts`. */
  passwordForm: { formType: boolean } | null;
  /** Shopify's `shopify-s` or `shopify-y` meta tag is on the page. */
  shopifyMeta: boolean;
  truncated: boolean;
}

type Bag = Record<string, unknown>;

const isBag = (value: unknown): value is Bag =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= PROBE_STRING_MAX ? value : undefined;
const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function set<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined) {
  if (value !== undefined) target[key] = value;
}

const HOST_NAME = /^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/;

function readTheme(value: unknown): ProbeTheme | undefined {
  if (!isBag(value)) return undefined;
  const theme: ProbeTheme = {};
  set(theme, 'name', text(value.name));
  set(theme, 'id', number(value.id));
  set(theme, 'handle', text(value.handle));
  set(theme, 'role', text(value.role));
  set(theme, 'schemaName', text(value.schema_name));
  set(theme, 'schemaVersion', text(value.schema_version));
  set(theme, 'themeStoreId', value.theme_store_id === null ? null : number(value.theme_store_id));
  return theme;
}

/** `Shopify`'s fields, each checked on its own; also used for the home page's copy (F2). */
export function readShopify(value: unknown): ProbeShopify | null {
  if (!isBag(value)) return null;
  const shopify: ProbeShopify = { consentApi: value.consentApi === true };
  set(shopify, 'shop', text(value.shop));
  set(shopify, 'country', text(value.country));
  set(shopify, 'locale', text(value.locale));
  set(shopify, 'routesRoot', text(value.routesRoot));
  if (typeof value.designMode === 'boolean') shopify.designMode = value.designMode;
  set(shopify, 'theme', readTheme(value.theme));
  if (isBag(value.currency)) {
    const currency: { active?: string; rate?: string } = {};
    set(currency, 'active', text(value.currency.active));
    set(currency, 'rate', text(value.currency.rate));
    shopify.currency = currency;
  }
  return shopify;
}

function readUrls(value: unknown, max: number, valid: (item: string) => boolean): string[] | null {
  if (!Array.isArray(value)) return null;
  const result: string[] = [];
  for (const item of value.slice(0, max)) {
    if (typeof item === 'string' && item.length <= PROBE_STRING_MAX && valid(item)) {
      result.push(item);
    }
  }
  return result;
}

const isWebAddress = (item: string): boolean => /^https?:\/\/[^/\s]+\/\S*$/.test(item);

/**
 * The reading, or null when its frame is not ours to trust: wrong version, no address, lists that
 * aren't lists. A field of the wrong type is dropped on its own.
 */
export function parseProbeResult(value: unknown): ProbeResult | null {
  if (!isBag(value) || value.v !== 1) return null;
  const origin = text(value.origin);
  const path = text(value.path);
  if (origin === undefined || origin === '' || path === undefined) return null;
  const resources = readUrls(value.resources, PAGE_RESOURCES_MAX, isWebAddress);
  const shopDomains = readUrls(value.shopDomains, PROBE_SHOP_DOMAINS_MAX, (item) =>
    HOST_NAME.test(item),
  );
  if (resources === null || shopDomains === null) return null;
  return {
    origin,
    path,
    contentType: text(value.contentType) ?? null,
    readyState: text(value.readyState) ?? null,
    shopify: readShopify(value.shopify),
    resources,
    shopDomains,
    passwordForm: isBag(value.passwordForm)
      ? { formType: value.passwordForm.formType === true }
      : null,
    shopifyMeta: value.shopifyMeta === true,
    truncated: value.truncated === true,
  };
}
