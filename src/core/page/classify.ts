// What a page is, from the probe's reading alone — no network (SRS B5, F1 step 2, F2 special
// cases). Which Shopify state (S3–S6) a store is in needs one `/meta.json` request: that is the
// next step's work, so a page with a store signal is reported as `shopify` with its evidence.
//
// The signals and their strength come from the store matrix (docs/MATRIX.md) and pages checked in a
// browser on 2026-12-11:
// - every online store exposes `Shopify.shop`, a `*.myshopify.com` name;
// - Hydrogen stores have no `Shopify.shop`, but load Shopify's own scripts (`cdn.shopify.com/
//   oxygen-v2/`, `cdn.shopify.com/shopifycloud/`), Shopify's analytics and its consent API;
// - a headless store on its own hosting may show only product images on Shopify's CDN, or its
//   `*.myshopify.com` address in a link or script — which any site can also have: the weakest;
// - Shopify's marketing files (`cdn.shopify.com/shopify-marketing_assets/`) are not a store signal.
import type { ProbeResult } from './probe-result';

export type ShopifySignal =
  | 'store-object'
  | 'oxygen'
  | 'shopify-scripts'
  | 'shopify-analytics'
  | 'consent-api'
  | 'cdn-files'
  | 'myshopify-address'
  | 'buy-button';

/** Every signal in the order the panel lists them, for S2's "signals checked" (B5). */
export const SHOPIFY_SIGNALS: readonly ShopifySignal[] = [
  'store-object',
  'oxygen',
  'shopify-scripts',
  'shopify-analytics',
  'consent-api',
  'cdn-files',
  'myshopify-address',
  'buy-button',
];

/** How sure the probe alone can be that this is a Shopify store. */
export type SignalStrength = 'store' | 'headless' | 'possible';

export type PageReading =
  | { kind: 'pdf' }
  | { kind: 'shopify-admin' }
  | { kind: 'theme-editor' }
  | { kind: 'buy-button'; linkedShop: string | null }
  | { kind: 'not-shopify'; truncated: boolean }
  | {
      kind: 'shopify';
      strength: SignalStrength;
      signals: ShopifySignal[];
      shop: string | null;
      truncated: boolean;
    };

const SHOP = /^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/;

function signalsOf(reading: ProbeResult): Set<ShopifySignal> {
  const found = new Set<ShopifySignal>();
  const shop = reading.shopify?.shop;
  if (shop !== undefined && SHOP.test(shop)) found.add('store-object');
  if (reading.shopify?.consentApi) found.add('consent-api');
  if (reading.shopDomains.length > 0) found.add('myshopify-address');
  const ownCdn = `${reading.origin}/cdn/shop/`;
  for (const address of reading.resources) {
    if (address.startsWith('https://cdn.shopify.com/oxygen-v2/')) found.add('oxygen');
    else if (address.startsWith('https://cdn.shopify.com/shopifycloud/')) {
      found.add('shopify-scripts');
    } else if (
      address.startsWith('https://cdn.shopify.com/s/files/') ||
      address.startsWith(ownCdn)
    ) {
      found.add('cdn-files');
    } else if (address.startsWith('https://sdks.shopifycdn.com/buy-button/')) {
      found.add('buy-button');
    } else if (/^https:\/\/monorail-edge\.shopifysvc\.com\//.test(address)) {
      found.add('shopify-analytics');
    }
  }
  return found;
}

const HEADLESS: readonly ShopifySignal[] = [
  'oxygen',
  'shopify-scripts',
  'shopify-analytics',
  'consent-api',
];

export function classifyPage(reading: ProbeResult): PageReading {
  // Chrome doesn't refuse a PDF tab; the probe runs in its top document (spike 7, B5).
  if (reading.contentType === 'application/pdf') return { kind: 'pdf' };

  const signals = signalsOf(reading);
  let host = '';
  try {
    host = new URL(reading.origin).hostname;
  } catch {
    // Left empty: not the admin.
  }
  const adminPath = reading.path === '/admin' || reading.path.startsWith('/admin/');
  // A non-Shopify site may have its own /admin, so that path counts only with a Shopify signal.
  const anySignal = [...signals].some((signal) => signal !== 'buy-button');
  if (host === 'admin.shopify.com' || (adminPath && anySignal)) return { kind: 'shopify-admin' };
  if (reading.shopify?.designMode === true) return { kind: 'theme-editor' };

  const listed = SHOPIFY_SIGNALS.filter((signal) => signals.has(signal));
  const shop = signals.has('store-object') ? (reading.shopify?.shop ?? null) : null;
  const truncated = reading.truncated;
  if (signals.has('store-object')) {
    return { kind: 'shopify', strength: 'store', signals: listed, shop, truncated };
  }
  // The Buy Button script alone is not a store signal: no /meta.json request (F2, R23).
  if (signals.has('buy-button')) {
    return { kind: 'buy-button', linkedShop: reading.shopDomains[0] ?? null };
  }
  if (HEADLESS.some((signal) => signals.has(signal))) {
    return { kind: 'shopify', strength: 'headless', signals: listed, shop, truncated };
  }
  if (signals.size > 0) {
    return { kind: 'shopify', strength: 'possible', signals: listed, shop, truncated };
  }
  return { kind: 'not-shopify', truncated };
}
