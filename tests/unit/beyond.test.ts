// Products past Shopify's 25,000 in one place (SRS F5-FB "Page cap reached"; docs/DESIGN.md §6.4, D91):
// which way is cheaper, what each answer adds, when it ends, and what the report then says. The loads
// themselves are in `tests/browser/past-the-cap.test.ts`. Every value here is made up.
import { describe, expect, it } from 'vitest';
import {
  askForBeyond,
  beyondPending,
  endBeyond,
  endCollections,
  firstBeyond,
  isCapped,
  plannedCollectionPages,
  settleCollectionPage,
  settleMissing,
  wayBeyond,
  withMissing,
  type BeyondCursor,
  type BeyondReport,
} from '../../src/core/catalog/beyond';
import { laterStep } from '../../src/core/catalog/later';
import { catalogLines } from '../../src/core/catalog/lines';
import {
  catalogReport,
  countDiffers,
  firstCursor,
  isComplete,
  settlePage,
  type CatalogCursor,
  type CatalogReport,
  type CatalogScope,
} from '../../src/core/catalog/load';
import { readProductsPage, type ProductsPage } from '../../src/core/shopify/products';
import { readProductJs } from '../../src/core/shopify/product-js';
import { STRINGS } from '../../src/shared/strings';

const SCOPE: CatalogScope = { origin: 'https://shop.example', prefix: '/', reported: 25_001 };
const C = STRINGS.catalog;

const page = (ids: number[], variants = 1): ProductsPage =>
  readProductsPage({
    products: ids.map((id) => ({
      id,
      handle: `product-${id}`,
      title: `Product ${id}`,
      variants: Array.from({ length: variants }, (_, n) => ({ id: id * 1_000 + n, price: '1.00' })),
    })),
  });
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const read = (ids: number[], variants?: number) => ({
  kind: 'read' as const,
  page: page(ids, variants),
});
const failed = (reason: 'server-error' | 'not-available') => ({ kind: 'failed' as const, reason });

/** A load whose hundred pages are read: it holds `received` products. */
const capped = (received = 25_000): CatalogCursor => ({
  ...firstCursor('PKR'),
  nextPage: 101,
  received,
  stop: 'page-cap',
});
const at = (more: Partial<BeyondCursor>, report: Partial<BeyondReport> = {}): BeyondCursor => ({
  ...firstBeyond(),
  ...more,
  report: { ...firstBeyond().report, ...report },
});

describe('past the first 25,000 products (SRS F5-FB)', () => {
  it('[F5] page 100 full: the load goes on; any other end is an end', () => {
    let cursor = firstCursor(null);
    const seen = new Set<string>();
    for (let n = 0; n < 100; n += 1) {
      expect(cursor.stop).toBeNull();
      cursor = settlePage(cursor, seen, read(range(n * 250 + 1, (n + 1) * 250))).cursor;
    }
    expect(cursor).toMatchObject({ stop: 'page-cap', received: 25_000 });
    expect(beyondPending(cursor)).toBe(true);
    expect(beyondPending({ ...cursor, beyond: at({ phase: 'products' }) })).toBe(true);
    expect(beyondPending({ ...cursor, beyond: at({ phase: 'done' }) })).toBe(false);
    expect(beyondPending({ ...cursor, stop: 'last-page' })).toBe(false);
  });

  it('[R203] a count of 25,001 says “more than 25,000”, not a number to compare with', () => {
    expect(isCapped(25_001)).toBe(true);
    expect(isCapped(25_000)).toBe(false);
    expect(isCapped(null)).toBe(false);
    const cursor = {
      ...capped(31_000),
      beyond: endBeyond(withMissing(at({}, { listed: 6_000 }), new Set())),
    };
    const report = catalogReport(SCOPE, cursor);
    expect(isComplete(report)).toBe(true);
    expect(countDiffers(report)).toBe(false);
    expect(C.count(31_000, 25_001)).toContain('31,000 products loaded');
    expect(C.count(31_000, 25_001)).not.toContain('25,001');
  });

  it('[F5] [D91] the way that takes fewer requests is taken', () => {
    const collections = [
      { handle: 'a', pages: plannedCollectionPages(600) },
      { handle: 'b', pages: plannedCollectionPages(undefined) },
      { handle: 'c', pages: plannedCollectionPages(0) },
    ];
    expect(collections.map(({ pages }) => pages)).toEqual([3, 1, 1]);
    expect(plannedCollectionPages(900_000)).toBe(100);
    expect(wayBeyond(6, collections)).toBe('collections');
    expect(wayBeyond(5, collections)).toBe('products');
    expect(wayBeyond(0, collections)).toBe('done');
    // Nobody can say what is missing: the collections may still show some of it.
    expect(wayBeyond(null, collections)).toBe('collections');
    expect(wayBeyond(null, [])).toBe('done');
    expect(wayBeyond(9_000, null)).toBe('products');
  });

  it('[F5-FB] asks with what is left to read, and with the pace so far', () => {
    const collections = [
      { handle: 'a', pages: 40 },
      { handle: 'b', pages: 30 },
    ];
    const cursor = {
      ...capped(),
      requests: 10,
      waitedMs: 5_000,
      beyond: at({ phase: 'collections', page: 11 }, { missing: 7_000 }),
    };
    expect(askForBeyond(cursor, collections, 50)).toEqual({
      unit: 'beyond',
      requests: 60,
      perRequest: null,
      timeMs: 30_000,
      collections: 2,
      products: 7_000,
    });
    expect(askForBeyond({ ...cursor, approved: true }, collections, 50)).toBeNull();
    const single = { ...cursor, beyond: at({ phase: 'products' }, { missing: 45 }) };
    expect(askForBeyond(single, [], 50)).toMatchObject({ requests: 45, products: 45 });
    expect(askForBeyond({ ...single, requests: 0 }, [], 50)).toBeNull();
    expect(askForBeyond(capped(), [], 0)).toBeNull();
  });

  it('[F5] a collection’s page adds only what is new, and says what it met', () => {
    const seen = new Set(range(1, 300).map(String));
    const beyond = at({ phase: 'collections' });
    const own = new Set<string>();
    const first = settleCollectionPage(capped(300), beyond, seen, own, read(range(100, 349)));
    expect(first.added).toHaveLength(49);
    expect(first.added[0]).toEqual({ index: 201, fetchIndex: 300 });
    expect(first.met).toHaveLength(250);
    expect(first.cursor).toMatchObject({ received: 349, duplicates: 0 });
    // A full page: the collection has another one.
    expect(first.cursor.beyond).toMatchObject({ at: 0, page: 2, report: { fromCollections: 49 } });

    // The same page again means `page=` was ignored: on to the next collection.
    const again = first.cursor.beyond ?? beyond;
    const ignored = settleCollectionPage(first.cursor, again, seen, own, read(range(100, 349)));
    expect(ignored.cursor.beyond).toMatchObject({ at: 1, page: 1 });
    expect(ignored.added).toEqual([]);

    // A product cut at 250 variants is asked about later, like any other.
    const large = settleCollectionPage(capped(300), beyond, seen, new Set(), read([900], 250));
    expect(large.cursor.variantsMayBeCut).toEqual(['900']);
  });

  it('[F5] [F6] a collection that isn’t published is no gap; two failing in a row end this way', () => {
    const beyond = at({ phase: 'collections' }, { missing: 10 });
    const settle = (from: BeyondCursor, result: Parameters<typeof settleCollectionPage>[4]) =>
      settleCollectionPage(capped(), from, new Set(), new Set(), result).cursor.beyond ?? from;
    const unpublished = settle(beyond, failed('not-available'));
    expect(unpublished).toMatchObject({ at: 1, failedInARow: 0, report: { collectionsUnread: 0 } });
    const once = settle(beyond, failed('server-error'));
    expect(once).toMatchObject({ phase: 'collections', at: 1, report: { collectionsUnread: 1 } });
    expect(settle(once, failed('server-error'))).toMatchObject({
      phase: 'products',
      failedInARow: 0,
      report: { collectionsUnread: 2, done: false },
    });
    expect(settle(once, read([1]))).toMatchObject({ failedInARow: 0 });
    // Without the sitemap nobody knows which products to ask for one by one.
    expect(endCollections(at({ phase: 'collections' }))).toMatchObject({
      phase: 'done',
      report: { done: true, missing: null },
    });
  });

  it('[F5] one by one: a new product is added, one known by another handle isn’t missing', () => {
    const js = (id: number) =>
      readProductJs({ id, handle: `product-${id}`, variants: [{ id: 1, price: 100 }] }, 'whole');
    const seen = new Set(['1']);
    const beyond = at({ phase: 'products', failedInARow: 1 }, { missing: 3 });
    const added = settleMissing(capped(1), beyond, seen, js(2));
    expect(added.add).toEqual({ index: 0, fetchIndex: 1 });
    expect(added.cursor).toMatchObject({
      received: 2,
      beyond: { failedInARow: 0, report: { fromProducts: 1 } },
    });
    expect(settleMissing(capped(1), beyond, seen, js(1))).toMatchObject({
      add: null,
      cursor: { received: 1 },
    });
    // The second failure in a row: the store stopped serving them.
    expect(settleMissing(capped(1), beyond, seen, null).cursor.beyond?.phase).toBe('done');
    const first = settleMissing(capped(1), at({ phase: 'products' }), seen, null);
    expect(first.cursor.beyond?.phase).toBe('products');
  });

  it('[P2] complete only when the sitemap was read in full and nothing it names is missing', () => {
    const report = (beyond: Partial<BeyondReport>): CatalogReport => ({
      ...catalogReport(SCOPE, capped()),
      beyond: { ...firstBeyond().report, listed: 9, missing: 0, done: true, ...beyond },
    });
    expect(isComplete(report({}))).toBe(true);
    expect(isComplete(catalogReport(SCOPE, capped()))).toBe(false);
    const gaps: Partial<BeyondReport>[] = [
      { missing: 1 },
      { missing: null, listed: null },
      { failedFiles: 1 },
      { done: false },
    ];
    for (const gap of gaps) expect(isComplete(report(gap)), JSON.stringify(gap)).toBe(false);
  });

  it('[P2] the report names what is missing, and what it can’t know', () => {
    const lines = (beyond: Partial<BeyondReport> | null): string =>
      catalogLines(
        {
          ...catalogReport(SCOPE, capped()),
          ...(beyond === null ? {} : { beyond: { ...firstBeyond().report, ...beyond } }),
        },
        null,
      ).join(' ');
    // Not looked yet, or stopped before anything was known: the plain limit.
    expect(lines(null)).toBe(C.stop['page-cap']);
    expect(lines({})).toBe(C.stop['page-cap']);
    expect(lines({ listed: 9, fromCollections: 6, fromProducts: 3, missing: 0, done: true })).toBe(
      [C.beyond.limit, C.beyond.read(6, 3), C.beyond.all].join(' '),
    );
    const names = range(1, 20).map((n) => `product-${n}`);
    const missing = lines({ listed: 30, missing: 25, named: names, done: true });
    expect(missing).toContain('25 products in the store’s sitemap aren’t loaded: product-1, ');
    expect(missing).toContain('product-20 and 5 more.');
    expect(lines({ listed: 1, missing: 1, named: ['tee'], done: true })).toContain(
      '1 product in the store’s sitemap isn’t loaded: tee.',
    );
    const unknown = lines({ fromCollections: 4, collectionsUnread: 2, done: true });
    expect(unknown).toContain(C.beyond.unknown);
    expect(unknown).toContain('2 collections’ products couldn’t all be read.');
  });

  it('[P2] only the first twenty of the missing products are kept by name', () => {
    const missing = new Set(range(1, 300).map((n) => `product-${n}`));
    const { report } = withMissing(at({}), missing);
    expect(report.missing).toBe(300);
    expect(report.named).toHaveLength(20);
    expect(report.named[0]).toBe('product-1');
    expect(withMissing(at({}), null).report).toMatchObject({ missing: null, named: [] });
  });

  it('[F5] the job’s row says what a load does once its list is read', () => {
    const cut = { ...firstCursor(null), stop: 'last-page' as const, variantsMayBeCut: ['1'] };
    const job = (cursor: CatalogCursor, type: 'catalog' | 'collection' | 'export' = 'catalog') =>
      laterStep({ type, cursor });
    expect(job(capped())).toBe('beyond');
    expect(job({ ...capped(), variantsMayBeCut: ['1'] })).toBe('beyond');
    expect(job({ ...capped(), beyond: at({ phase: 'done' }), variantsMayBeCut: ['1'] })).toBe(
      'variants',
    );
    expect(job(cut)).toBe('variants');
    expect(job(cut, 'collection')).toBe('variants');
    // A single collection goes no further than its own list (F6 step 2).
    expect(job(capped(), 'collection')).toBeNull();
    expect(job({ ...cut, variantsToRead: [] })).toBeNull();
    expect(job({ ...cut, stop: null })).toBeNull();
    expect(job(cut, 'export')).toBeNull();
    expect(laterStep({ type: 'catalog', cursor: null })).toBeNull();
  });
});
