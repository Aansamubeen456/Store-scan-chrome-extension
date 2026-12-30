// The `sitemap` reader's rules (SRS F5-FB (b), F5 step 7; docs/DESIGN.md §6.4, §6.6). The XML itself
// is parsed in the panel (tests/browser/sitemap.test.ts); here the entries are given.
import { describe, expect, it } from 'vitest';
import {
  productSitemapFiles,
  readProductsSitemap,
  sitemapIndexUrl,
  type SitemapXml,
} from '../../src/core/shopify/sitemap';

const ORIGIN = 'https://shop.example';

const index = (...locs: string[]): SitemapXml => ({
  root: 'index',
  entries: locs.map((loc) => ({ loc })),
  over: 0,
});

describe('sitemap', () => {
  it('[F5] the index is read at the origin’s root', () => {
    expect(sitemapIndexUrl(ORIGIN)).toBe(`${ORIGIN}/sitemap.xml`);
  });

  it('[F5] picks the product files of the job’s prefix, else the root’s', () => {
    // As Shopify's Dawn demo store lists them (2026-12-15).
    const xml = index(
      `${ORIGIN}/sitemap_agentic_discovery.xml`,
      `${ORIGIN}/sitemap_products_1.xml?from=1&to=99`,
      `${ORIGIN}/sitemap_products_2.xml?from=100&to=199`,
      `${ORIGIN}/sitemap_pages_1.xml`,
      `${ORIGIN}/sitemap_collections_1.xml`,
      `${ORIGIN}/en-fr/sitemap_products_1.xml?from=1&to=99`,
      `${ORIGIN}/en-fr/sitemap_collections_1.xml`,
      'https://other.example/sitemap_products_1.xml',
    );
    expect(productSitemapFiles(xml, ORIGIN, '/')).toEqual({
      files: [
        `${ORIGIN}/sitemap_products_1.xml?from=1&to=99`,
        `${ORIGIN}/sitemap_products_2.xml?from=100&to=199`,
      ],
      otherDomain: 1,
    });
    expect(productSitemapFiles(xml, ORIGIN, '/en-fr/').files).toEqual([
      `${ORIGIN}/en-fr/sitemap_products_1.xml?from=1&to=99`,
    ]);
    // No files of its own: the root's handles, requested under the job's prefix later.
    expect(productSitemapFiles(xml, ORIGIN, '/de/').files).toHaveLength(2);
    // A segment that isn't a prefix's shape is no product file.
    expect(
      productSitemapFiles(index(`${ORIGIN}/x.y/sitemap_products_1.xml`), ORIGIN, '/').files,
    ).toEqual([]);
  });

  it('[F5-FB] a Hydrogen store’s product files are named otherwise, and are the root’s', () => {
    const files = [1, 2].map((n) => `${ORIGIN}/sitemap/products/${n}.xml`);
    const xml = index(
      ...files,
      `${ORIGIN}/sitemap/collections/1.xml`,
      `${ORIGIN}/sitemap/products/latest.xml`,
      `${ORIGIN}/sitemap/products/1.xml/more`,
    );
    expect(productSitemapFiles(xml, ORIGIN, '/').files).toEqual(files);
  });

  it('[F5] reads each handle once, with its `lastmod`; other addresses are counted', () => {
    const xml: SitemapXml = {
      root: 'urlset',
      entries: [
        { loc: `${ORIGIN}/`, lastmod: '2026-12-01T00:00:00+00:00' },
        { loc: `${ORIGIN}/products/linen-shirt`, lastmod: '2026-12-02T00:00:00+00:00' },
        { loc: `${ORIGIN}/en-ca/products/wool-hat` },
        { loc: `${ORIGIN}/products/caf%C3%A9-mug` },
        { loc: `${ORIGIN}/products/linen-shirt` },
        { loc: 'https://shop-ca.example/products/linen-shirt' },
        { loc: `${ORIGIN}/collections/all` },
        { loc: `${ORIGIN}/x.y/products/odd` },
        { loc: 'not an address' },
      ],
      over: 0,
    };
    expect(readProductsSitemap(xml, ORIGIN)).toEqual({
      products: [
        { handle: 'linen-shirt', lastmod: '2026-12-02T00:00:00+00:00' },
        { handle: 'wool-hat' },
        { handle: 'café-mug' },
      ],
      otherDomain: 1,
      notProducts: 4,
    });
  });

  it('[F5] a handle that would leave the product path isn’t one', () => {
    const xml: SitemapXml = {
      root: 'urlset',
      entries: [
        { loc: `${ORIGIN}/products/a/b` },
        { loc: `${ORIGIN}/products/%E0%A4%A` },
        { loc: `${ORIGIN}/products/` },
      ],
      over: 0,
    };
    expect(readProductsSitemap(xml, ORIGIN)).toEqual({
      products: [],
      otherDomain: 0,
      notProducts: 3,
    });
  });
});
