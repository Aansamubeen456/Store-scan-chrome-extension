// The panel's sitemap parser (docs/DESIGN.md §6.5, §6.6): real `DOMParser`, so it runs in the browser
// project. Broken XML is an error, never "no products".
import { describe, expect, it } from 'vitest';
import { readSitemapXml } from '../../src/panel/dom/xml';

const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const IMAGE_NS = 'xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"';

describe('readSitemapXml', () => {
  it('[F5] reads an index: each file’s address', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <sitemapindex ${NS}>
        <sitemap><loc>https://shop.example/sitemap_products_1.xml?from=1&amp;to=99</loc></sitemap>
        <sitemap><loc> https://shop.example/sitemap_pages_1.xml </loc></sitemap>
      </sitemapindex>`;
    expect(readSitemapXml(xml)).toEqual({
      root: 'index',
      entries: [
        { loc: 'https://shop.example/sitemap_products_1.xml?from=1&to=99' },
        { loc: 'https://shop.example/sitemap_pages_1.xml' },
      ],
      over: 0,
    });
  });

  it('[F5] reads a product file: `<loc>` and `<lastmod>`, never an image’s `<image:loc>`', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset ${NS} ${IMAGE_NS}>
        <url><loc>https://shop.example/</loc><changefreq>daily</changefreq></url>
        <url>
          <loc>https://shop.example/products/linen-shirt</loc>
          <lastmod>2026-12-02T00:00:00+00:00</lastmod>
          <changefreq>daily</changefreq>
          <image:image>
            <image:loc>https://cdn.shopify.com/s/files/1/p1.jpg</image:loc>
            <image:title>Linen shirt</image:title>
          </image:image>
        </url>
        <url><lastmod>2026-12-03T00:00:00+00:00</lastmod></url>
      </urlset>`;
    expect(readSitemapXml(xml)).toEqual({
      root: 'urlset',
      entries: [
        { loc: 'https://shop.example/' },
        { loc: 'https://shop.example/products/linen-shirt', lastmod: '2026-12-02T00:00:00+00:00' },
      ],
      over: 0,
    });
  });

  it('[F5] broken XML is an error, not an empty list', () => {
    expect(readSitemapXml(`<urlset ${NS}><url><loc>https://shop.example/</url>`)).toBeNull();
    expect(readSitemapXml('<!doctype html><html><body>Not found</body></html>')).toBeNull();
    expect(readSitemapXml('')).toBeNull();
  });

  it('[F5] another root, or no namespace, lists nothing to read', () => {
    expect(readSitemapXml('<rss><channel/></rss>')).toEqual({
      root: 'other',
      entries: [],
      over: 0,
    });
    expect(readSitemapXml('<urlset><url><loc>https://shop.example/</loc></url></urlset>')).toEqual({
      root: 'other',
      entries: [],
      over: 0,
    });
  });

  it('[F5] reads at most 50,000 addresses and counts the rest', () => {
    const urls = Array.from(
      { length: 50_002 },
      (_, n) => `<url><loc>https://shop.example/products/p${n}</loc></url>`,
    ).join('');
    const read = readSitemapXml(`<urlset ${NS}>${urls}</urlset>`);
    expect(read?.entries).toHaveLength(50_000);
    expect(read?.entries.at(-1)).toEqual({ loc: 'https://shop.example/products/p49999' });
    expect(read?.over).toBe(2);
  });
});
