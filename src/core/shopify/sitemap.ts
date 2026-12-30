// The `sitemap` reader (docs/DESIGN.md §6.1, §6.6; SRS F5-FB (b), F5 step 7, F6). `/sitemap.xml` is
// an index of files; the product files list `/products/{handle}` addresses with their `lastmod`. The
// XML is parsed in the panel (§6.5, `panel/dom/xml.ts`), which hands this module the entries only,
// so `core` stays free of DOM code.
//
// Seen on Shopify's Dawn demo store, 2026-12-15 (V234): the root index also lists each market's own
// files (`/en-fr/sitemap_products_1.xml`), and a product file's first address is the home page.
// A store built with Hydrogen names them `/sitemap/products/1.xml`, for all its languages together
// (Shopify's own source, 2026-04; V566).
import { isPrefixSegment } from './prefix';

/** One `<sitemap>` or `<url>` entry: its `<loc>` and, when given, its `<lastmod>`. */
export interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

/** A sitemap file as the panel's parser reads it. */
export interface SitemapXml {
  /** `<sitemapindex>`, `<urlset>`, or another root element. */
  root: 'index' | 'urlset' | 'other';
  /** At most 50,000, the Sitemaps protocol's own limit (§6.6). */
  entries: SitemapEntry[];
  /** Entries past the limit: counted in the report, not read. */
  over: number;
}

/** Parses one sitemap's text; null when it isn't well-formed XML — never "empty" (§6.5). */
export type ParseSitemap = (text: string) => SitemapXml | null;

/** The index lives at the origin's root, whatever the job's prefix. */
export function sitemapIndexUrl(origin: string): string {
  return new URL('/sitemap.xml', origin).href;
}

/**
 * An address on the connected origin; `other` for another domain, counted and never requested
 * (§6.6); null for text that isn't an address.
 */
function onOrigin(loc: string, origin: string): URL | 'other' | null {
  try {
    const url = new URL(loc.trim());
    return url.origin === origin ? url : 'other';
  } catch {
    return null;
  }
}

/** `/sitemap_products_1.xml` or `/en-fr/sitemap_products_1.xml`: the file's prefix, or null. */
function productFilePrefix(path: string): string | null {
  if (/^\/sitemap\/products\/\d+\.xml$/.test(path)) return '/';
  const match = /^(?:\/([^/]+))?\/sitemap_products_\d+\.xml$/.exec(path);
  if (match === null) return null;
  const segment = match[1];
  if (segment === undefined) return '/';
  return isPrefixSegment(segment) ? `/${segment}/` : null;
}

export interface ProductSitemapFiles {
  /** The files to read, in the index's order. */
  files: string[];
  /** Index entries on another domain (§6.6). */
  otherDomain: number;
}

/**
 * The product files for the job's prefix: the prefix's own files when the index lists them (a
 * language can translate handles), the root's otherwise.
 */
export function productSitemapFiles(
  index: SitemapXml,
  origin: string,
  prefix: string,
): ProductSitemapFiles {
  const byPrefix = new Map<string, string[]>();
  let otherDomain = 0;
  for (const entry of index.entries) {
    const url = onOrigin(entry.loc, origin);
    if (url === 'other') otherDomain += 1;
    if (url === null || url === 'other') continue;
    const filePrefix = productFilePrefix(url.pathname);
    if (filePrefix === null) continue;
    byPrefix.set(filePrefix, [...(byPrefix.get(filePrefix) ?? []), url.href]);
  }
  return { files: byPrefix.get(prefix) ?? byPrefix.get('/') ?? [], otherDomain };
}

/** A product named by the sitemap: by handle only, until its id is read (§6.2). */
export interface SitemapProduct {
  handle: string;
  lastmod?: string;
}

export interface ProductsSitemap {
  products: SitemapProduct[];
  /** Addresses on another domain (§6.6). */
  otherDomain: number;
  /** Addresses that aren't a product page, such as the home page. */
  notProducts: number;
}

/** `/products/{handle}` after an optional market or language prefix; the handle decoded. */
function productHandle(path: string): string | null {
  const match = /^(?:\/([^/]+))?\/products\/([^/]+)\/?$/.exec(path);
  if (match === null) return null;
  const segment = match[1];
  if (segment !== undefined && !isPrefixSegment(segment)) return null;
  try {
    const handle = decodeURIComponent(match[2] ?? '');
    return handle === '' ? null : handle;
  } catch {
    return null;
  }
}

/** One product file's handles, each once, in the file's order. */
export function readProductsSitemap(xml: SitemapXml, origin: string): ProductsSitemap {
  const seen = new Set<string>();
  const products: SitemapProduct[] = [];
  let otherDomain = 0;
  let notProducts = 0;
  for (const entry of xml.entries) {
    const url = onOrigin(entry.loc, origin);
    if (url === 'other') {
      otherDomain += 1;
      continue;
    }
    const handle = url === null ? null : productHandle(url.pathname);
    if (handle === null) {
      notProducts += 1;
      continue;
    }
    if (seen.has(handle)) continue;
    seen.add(handle);
    products.push(entry.lastmod === undefined ? { handle } : { handle, lastmod: entry.lastmod });
  }
  return { products, otherDomain, notProducts };
}
