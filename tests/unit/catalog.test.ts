// The catalog load's pure parts (SRS F5; docs/DESIGN.md §6.2, §6.4, §6.7, §7.2; D18, D38, D39, D43).
import { describe, expect, it } from 'vitest';
import {
  catalogReport,
  countDiffers,
  firstCursor,
  isComplete,
  plannedPages,
  readCatalogCursor,
  settlePage,
  type CatalogCursor,
  type CatalogScope,
} from '../../src/core/catalog/load';
import { canonicalJson, recordHash, type ProductRecord } from '../../src/core/catalog/record';
import { readAnswer } from '../../src/core/net/answer';
import { exactId, parseJson } from '../../src/core/net/json';
import {
  cartCurrency,
  cartUrl,
  isCartAnswer,
  isProductsPage,
  productsPageUrl,
  readProductsPage,
} from '../../src/core/shopify/products';

/** A product as `products.json` lists it (fields observed live, SRS F5). */
function rawProduct(id: number | string, variants = 1): Record<string, unknown> {
  return {
    id,
    title: `Product ${String(id)}`,
    handle: `product-${String(id)}`,
    body_html: '<p>Hello</p>',
    published_at: '2026-01-02T03:04:05+05:00',
    created_at: '2026-01-01T00:00:00+05:00',
    updated_at: '2026-12-15T10:00:00+05:00',
    vendor: 'Fixture',
    product_type: 'Shirt',
    tags: ['a', 'b'],
    variants: Array.from({ length: variants }, (_, n) => ({
      id: Number(id) * 1000 + n,
      title: `V${n}`,
      option1: `Size ${n}`,
      option2: null,
      option3: null,
      sku: `SKU-${n}`,
      requires_shipping: true,
      taxable: true,
      featured_image: null,
      available: n % 2 === 0,
      price: '64.80',
      grams: 200,
      compare_at_price: null,
      position: n + 1,
    })),
    images: [
      {
        id: Number(id) * 10,
        src: `https://cdn.shopify.com/s/files/1/p${String(id)}.jpg`,
        width: 800,
        height: 600,
        position: 1,
        variant_ids: [],
      },
    ],
    options: [{ name: 'Size', position: 1, values: ['Size 0'] }],
  };
}

const page = (ids: number[]) => readProductsPage({ products: ids.map((id) => rawProduct(id)) });
const range = (from: number, count: number): number[] =>
  Array.from({ length: count }, (_, n) => from + n);
const scope: CatalogScope = { origin: 'https://shop.example', prefix: '/', reported: 510 };

describe('exact ids (DESIGN §6.2)', () => {
  it('[D39] keeps an id past 2^53 as its exact digits, and leaves every other value alone', () => {
    const value = parseJson('{"id":9007199254740993,"n":42,"p":"1.10","f":1.5,"big":1e400}') as {
      id: unknown;
      n: unknown;
      p: unknown;
      f: unknown;
    };
    expect(value.id).toBe('9007199254740993');
    expect(value.n).toBe(42);
    expect(value.p).toBe('1.10');
    expect(value.f).toBe(1.5);
    expect(exactId(value.id)).toBe('9007199254740993');
    expect(exactId(42)).toBe('42');
    expect(exactId(-1)).toBeUndefined();
    expect(exactId('gid://shopify/Product/1')).toBeUndefined();
  });

  it('[D39] every JSON answer is read with exact ids', () => {
    const got = readAnswer(
      {
        kind: 'answer',
        status: 200,
        body: '{"products":[{"id":12345678901234567890,"handle":"x"}]}',
        headers: {
          contentType: 'application/json',
          retryAfter: null,
          cfMitigated: null,
          poweredBy: null,
          apiVersion: null,
        },
      },
      0,
    );
    expect(got.kind).toBe('json');
    const products = readProductsPage(got.kind === 'json' ? got.value : null).products;
    expect(products[0]?.record.id).toBe('12345678901234567890');
  });
});

describe('record key (DESIGN §7.2)', () => {
  it('[D43] writes RFC 8785’s own example exactly', () => {
    // RFC 8785 §3.2.3: the canonical form of its sample object.
    const input = JSON.parse(
      '{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],' +
        '"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/",' +
        '"literals":[null,true,false]}',
    ) as unknown;
    expect(canonicalJson(input)).toBe(
      '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
        '"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}',
    );
  });

  it('[D43] sorts keys by UTF-16 code units, as RFC 8785 shows', () => {
    const input = JSON.parse(
      '{"\\u20ac":"Euro Sign","\\r":"Carriage Return","\\ufb33":"Hebrew Letter Dalet With Dagesh",' +
        '"1":"One","\\ud83d\\ude00":"Emoji: Grinning Face","\\u0080":"Control",' +
        '"\\u00f6":"Latin Small Letter O With Diaeresis"}',
    ) as Record<string, string>;
    // A JS object lists integer-like keys first, so the order is checked on the text itself.
    const text = canonicalJson(input);
    const at = (name: string): number => text.indexOf(`"${name}"`);
    const sorted = [
      'Carriage Return',
      'One',
      'Control',
      'Latin Small Letter O With Diaeresis',
      'Euro Sign',
      'Emoji: Grinning Face',
      'Hebrew Letter Dalet With Dagesh',
    ].map(at);
    expect(sorted.every((position) => position > 0)).toBe(true);
    expect(sorted).toEqual([...sorted].sort((a, b) => a - b));
  });

  it('[D43] [D18] the same product gives the same key, whatever its key order or missing fields', async () => {
    const a: ProductRecord = {
      id: '1',
      handle: 'a',
      tags: [],
      options: [],
      variants: [],
      images: [],
    };
    const b = { images: [], variants: [], options: [], tags: [], handle: 'a', id: '1' };
    const withUndefined = { ...a, title: undefined };
    const hash = await recordHash(a);
    expect(hash).toMatch(/^v1:[0-9a-f]{64}$/);
    expect(await recordHash(b)).toBe(hash);
    expect(await recordHash(withUndefined)).toBe(hash);
    expect(await recordHash({ ...a, title: 'A' })).not.toBe(hash);
  });
});

describe('products.json converter (DESIGN §6, §6.7)', () => {
  it('[F5] [D38] keeps prices, ids and text exactly as the store wrote them', () => {
    const long = 'x'.repeat(200_000);
    const raw = rawProduct(7);
    raw.body_html = long;
    (raw.variants as Record<string, unknown>[])[0]!.price = '1500';
    (raw.variants as Record<string, unknown>[])[0]!.compare_at_price = '1800.50';
    const [product] = readProductsPage({ products: [raw] }).products;
    expect(product?.record.bodyHtml).toBe(long);
    expect(product?.record.variants[0]).toMatchObject({
      id: '7000',
      price: '1500',
      compareAtPrice: '1800.50',
      options: ['Size 0'],
      available: true,
    });
    expect(product?.record.images[0]).toMatchObject({ id: '70', width: 800 });
  });

  it('[F5] never keeps `updated_at`: it is the time of the answer', () => {
    const [product] = page([1]).products;
    expect(product?.record).not.toHaveProperty('updatedAt');
    expect(JSON.stringify(product?.record)).not.toContain('2026-12-15');
  });

  it('[F5] counts values of the wrong type and products without an id or handle', () => {
    const bad = rawProduct(2);
    bad.vendor = 5;
    (bad.variants as Record<string, unknown>[])[0]!.price = 64.8;
    const noHandle = { ...rawProduct(3), handle: '' };
    const read = readProductsPage({ products: [rawProduct(1), bad, noHandle, 'x'] });
    expect(read.listed).toBe(4);
    expect(read.products.map((p) => p.record.id)).toEqual(['1', '2']);
    expect(read.warnings).toEqual({
      'wrong-type': 1,
      'price-not-decimal': 1,
      'product-without-id': 1,
    });
    expect(read.products[1]?.record).not.toHaveProperty('vendor');
    expect(read.formatChanged).toBe(false);
  });

  it('[F5] a page whose records are none of them usable means the format changed (D41)', () => {
    expect(readProductsPage({ products: [{ name: 'x' }, { id: 1 }] }).formatChanged).toBe(true);
    expect(readProductsPage({ products: [] }).formatChanged).toBe(false);
  });

  it('[F5] flags a product listed with exactly 250 variants: Shopify may have cut the rest', () => {
    const read = readProductsPage({ products: [rawProduct(1, 250), rawProduct(2, 249)] });
    expect(read.products.map((p) => p.variantsMayBeCut)).toEqual([true, false]);
  });

  it('[F5] reads tags written as one comma-separated string', () => {
    const raw = { ...rawProduct(1), tags: 'red, blue ,,green' };
    expect(readProductsPage({ products: [raw] }).products[0]?.record.tags).toEqual([
      'red',
      'blue',
      'green',
    ]);
  });

  it('[F5] builds addresses under the pinned prefix, and checks the answers’ shape', () => {
    expect(productsPageUrl('https://shop.example', '/fr/', 3)).toBe(
      'https://shop.example/fr/products.json?limit=250&page=3',
    );
    expect(cartUrl('https://shop.example', '/')).toBe('https://shop.example/cart.js');
    expect(isProductsPage({ products: [] })).toBe(true);
    expect(isProductsPage({ product: {} })).toBe(false);
    expect(isCartAnswer({ currency: 'PKR', items: [] })).toBe(true);
    expect(cartCurrency({ currency: 'JPY' })).toBe('JPY');
    expect(cartCurrency({ currency: 'yen' })).toBeNull();
  });
});

describe('page rules (SRS F5 steps 1–4, DESIGN §6.4)', () => {
  function run(pages: (ReturnType<typeof page> | 'failed')[]): CatalogCursor {
    let cursor = firstCursor('PKR');
    const seen = new Set<string>();
    for (const next of pages) {
      if (cursor.stop !== null) break;
      cursor = settlePage(
        cursor,
        seen,
        next === 'failed'
          ? { kind: 'failed', reason: 'server-error' }
          : { kind: 'read', page: next },
      ).cursor;
    }
    return cursor;
  }

  it('[F5] goes on while pages are full, and stops at the first short page', () => {
    const cursor = run([page(range(1, 250)), page(range(251, 250)), page(range(501, 10))]);
    expect(cursor).toMatchObject({ stop: 'last-page', nextPage: 4, received: 510 });
    const report = catalogReport(scope, cursor);
    expect(report).toMatchObject({ received: 510, pagesRead: 3, reported: 510 });
    expect(isComplete(report)).toBe(true);
  });

  it('[F5] keeps each product once, in the order received, when pages shift', () => {
    let cursor = firstCursor(null);
    const seen = new Set<string>();
    const first = settlePage(cursor, seen, { kind: 'read', page: page(range(1, 250)) });
    cursor = first.cursor;
    // The store added a product: page 2 starts with the last of page 1 again.
    const second = settlePage(cursor, seen, { kind: 'read', page: page(range(250, 5)) });
    expect(second.added.map((a) => a.fetchIndex)).toEqual([250, 251, 252, 253]);
    expect(second.cursor).toMatchObject({ received: 254, duplicates: 1, stop: 'last-page' });
    expect(isComplete(catalogReport(scope, second.cursor))).toBe(true);
  });

  it('[F5] a page that adds no new ids means the store ignored paging (V33)', () => {
    const cursor = run([page(range(1, 250)), page(range(1, 250))]);
    expect(cursor).toMatchObject({ stop: 'ignored-paging', received: 250 });
    expect(isComplete(catalogReport(scope, cursor))).toBe(false);
  });

  it('[F5] stops at page 100: Shopify lists no more than 25,000 products this way', () => {
    const pages = range(0, 100).map((n) => page(range(n * 250 + 1, 250)));
    const cursor = run(pages);
    expect(cursor).toMatchObject({ stop: 'page-cap', nextPage: 101, received: 25_000 });
    expect(plannedPages(25_001)).toBe(100);
  });

  it('[F5] [D71] a failed page is reported and the next one tried; two in a row stop', () => {
    const once = run([page(range(1, 250)), 'failed', page(range(501, 3))]);
    expect(once).toMatchObject({ stop: 'last-page', received: 253 });
    expect(once.failedPages).toEqual([{ page: 2, reason: 'server-error' }]);
    expect(isComplete(catalogReport(scope, once))).toBe(false);
    const twice = run([page(range(1, 250)), 'failed', 'failed', page(range(751, 3))]);
    expect(twice).toMatchObject({ stop: 'pages-failing', received: 250 });
  });

  it('[F5] an empty first page is complete for a store reporting none, not for one reporting some', () => {
    const empty = run([page([])]);
    expect(isComplete(catalogReport({ ...scope, reported: 0 }, empty))).toBe(true);
    const report = catalogReport({ ...scope, reported: 324 }, empty);
    expect(report.emptyButReported).toBe(true);
    expect(isComplete(report)).toBe(false);
  });

  it('[F5] a complete load says why its count differs from the store’s own', () => {
    // Denim Tears on 2026-12-15: every page read, 229 listed, 331 reported (SRS R260).
    const short = run([page(range(1, 229))]);
    expect(countDiffers(catalogReport({ ...scope, reported: 331 }, short))).toBe(true);
    expect(countDiffers(catalogReport({ ...scope, reported: 229 }, short))).toBe(false);
    expect(countDiffers(catalogReport({ ...scope, reported: null }, short))).toBe(false);
    // Not complete anyway: the page cap says why on its own.
    const pages = range(0, 100).map((n) => page(range(n * 250 + 1, 250)));
    expect(countDiffers(catalogReport({ ...scope, reported: 25_001 }, run(pages)))).toBe(false);
  });

  it('[F5] products with 250 variants leave the load incomplete', () => {
    const cursor = run([readProductsPage({ products: [rawProduct(1, 250), rawProduct(2)] })]);
    expect(cursor.variantsMayBeCut).toEqual(['1']);
    expect(isComplete(catalogReport(scope, cursor))).toBe(false);
  });

  it('[F5] plans the first requests from the reported count only', () => {
    expect(plannedPages(null)).toBe(1);
    expect(plannedPages(0)).toBe(1);
    expect(plannedPages(510)).toBe(3);
  });

  it('[D70] reads back only a cursor in its own format', () => {
    expect(readCatalogCursor(firstCursor('PKR'))).not.toBeNull();
    expect(readCatalogCursor({ v: 99 })).toBeNull();
    expect(readCatalogCursor({ v: 1, page: 3 })).toBeNull();
  });
});
