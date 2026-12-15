// Sitemaps are parsed in the panel, which has `DOMParser` (docs/DESIGN.md §6.5, §6.6). A parsed
// document is inert: nothing in it is fetched or run. Broken XML is an error, never "empty":
// `DOMParser` doesn't throw, it returns a document holding a `<parsererror>`. Only each entry's
// `<loc>` and `<lastmod>` are kept, at most 50,000 of them; the document is dropped on return.
import type { SitemapEntry, SitemapXml } from '../../core/shopify/sitemap';
import { SITEMAP_URLS_MAX } from '../../shared/limits';

/** The Sitemaps protocol's namespace: `<image:loc>` and other extensions are never read as `<loc>`. */
const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';

const child = (parent: Element, name: string): string | undefined => {
  for (const element of parent.children) {
    if (element.localName === name && element.namespaceURI === SITEMAP_NS) {
      return element.textContent?.trim();
    }
  }
  return undefined;
};

export function readSitemapXml(text: string): SitemapXml | null {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) return null;
  const root = document.documentElement;
  const kind =
    root.namespaceURI !== SITEMAP_NS
      ? 'other'
      : root.localName === 'sitemapindex'
        ? 'index'
        : root.localName === 'urlset'
          ? 'urlset'
          : 'other';
  const name = kind === 'index' ? 'sitemap' : 'url';
  const entries: SitemapEntry[] = [];
  let over = 0;
  if (kind !== 'other') {
    for (const element of root.children) {
      if (element.localName !== name || element.namespaceURI !== SITEMAP_NS) continue;
      const loc = child(element, 'loc');
      if (loc === undefined || loc === '') continue;
      if (entries.length >= SITEMAP_URLS_MAX) {
        over += 1;
        continue;
      }
      const lastmod = child(element, 'lastmod');
      entries.push(lastmod === undefined || lastmod === '' ? { loc } : { loc, lastmod });
    }
  }
  return { root: kind, entries, over };
}
