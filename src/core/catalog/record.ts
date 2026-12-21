// The catalog's product record and its key (docs/DESIGN.md §7.2; D18, D43; SRS B10). A record holds
// only what describes the product itself; what changes from scan to scan (store order, source,
// flags, fetch time) sits on the snapshot's row, so an unchanged product is stored once.

export interface ImageRecord {
  id?: string;
  src: string;
  width?: number;
  height?: number;
  alt?: string;
  position?: number;
  variantIds: string[];
}

export interface VariantRecord {
  id: string;
  title?: string;
  /** option1–option3, as many as the product has. */
  options: string[];
  sku?: string;
  /** `products.json` has none: from a product's `.js` or Storefront GraphQL (§6.2). */
  barcode?: string;
  /**
   * Who tracks the variant's stock (`shopify`, or an app's name), from a product's `.js`
   * `inventory_management`; absent when nothing tracks it or it wasn't read (§6.2, D78).
   */
  inventoryManagement?: string;
  /** Exact decimal strings, as the store wrote them (§6, D38). */
  price?: string;
  compareAtPrice?: string;
  available?: boolean;
  grams?: number;
  requiresShipping?: boolean;
  taxable?: boolean;
  imageId?: string;
  position?: number;
  /** `products.json` shows an image's alt text only in a variant's `featured_image` (F5). */
  imageAlt?: string;
}

export interface OptionRecord {
  name: string;
  position?: number;
  values: string[];
}

export interface ProductRecord {
  /** The exact decimal id (D39). */
  id: string;
  handle: string;
  title?: string;
  bodyHtml?: string;
  vendor?: string;
  productType?: string;
  tags: string[];
  createdAt?: string;
  publishedAt?: string;
  /**
   * Only from a source that gives the product's own date — Storefront GraphQL — never from
   * `products.json`, whose `updated_at` is the time of the answer (SRS F5, spike 12).
   */
  updatedAt?: string;
  options: OptionRecord[];
  variants: VariantRecord[];
  images: ImageRecord[];
}

/** Where a product came from (F5 "one converter per source"; P8). */
export type ProductSource =
  | 'products.json'
  | 'product.js'
  | 'storefront-graphql'
  /** A collection's `products.json` (F6 step 2): the same shape and converter as `products.json`. */
  | 'collection-products.json';

/** Values a record may hold: what RFC 8785 canonical JSON is defined for. */
type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

/**
 * RFC 8785 (JSON Canonicalization Scheme): object keys sorted by UTF-16 code units, no spaces,
 * numbers as ECMAScript writes them, strings escaped as `JSON.stringify` does. Missing fields are
 * left out (D43); a non-finite number can't be written.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('canonical JSON: non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item: unknown) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  throw new TypeError(`canonical JSON: ${typeof value}`);
}

/** The record key: `v1:` + SHA-256 of the canonical JSON, in hex (D43). */
export async function recordHash(record: ProductRecord | Json): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(record));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `v1:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
