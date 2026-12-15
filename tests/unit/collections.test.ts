// The collection list's reader and paging rules (SRS F6; docs/DESIGN.md §6.4). Fixture values are
// made up; their shape is the one Shopify's Dawn demo store served on 2026-12-15.
import { describe, expect, it } from 'vitest';
import {
  firstListCursor,
  isListComplete,
  listReport,
  readCollectionRef,
  readListCursor,
  readListScope,
  settleListPage,
  type CollectionsListCursor,
} from '../../src/core/catalog/collections';
import {
  collectionProductsUrl,
  collectionsPageUrl,
  isCollectionsPage,
  readCollectionsPage,
} from '../../src/core/shopify/collections';
import { isProductsPage, readProductsPage } from '../../src/core/shopify/products';

const ORIGIN = 'https://shop.example';

function rawCollection(n: number): Record<string, unknown> {
  return {
    id: 400_000_000_000 + n,
    handle: `collection-${n}`,
    title: `Collection ${n}`,
    description: '',
    published_at: '2026-01-02T03:04:05-05:00',
    updated_at: '2026-02-03T04:05:06-05:00',
    image: null,
    products_count: n,
  };
}

const pageOf = (from: number, count: number) =>
  readCollectionsPage({
    collections: Array.from({ length: count }, (_, n) => rawCollection(from + n)),
  });

const scope = { origin: ORIGIN, prefix: '/', reported: 3 };

describe('collections.json reader (SRS F6 step 1)', () => {
  it('[F6] asks for 250 a page under the pinned prefix; a handle is one encoded path segment', () => {
    expect(collectionsPageUrl(ORIGIN, '/', 2)).toBe(
      'https://shop.example/collections.json?limit=250&page=2',
    );
    expect(collectionsPageUrl(ORIGIN, '/en-ca/', 1)).toBe(
      'https://shop.example/en-ca/collections.json?limit=250&page=1',
    );
    expect(collectionProductsUrl(ORIGIN, '/', 'summer-sale', 1)).toBe(
      'https://shop.example/collections/summer-sale/products.json?limit=250&page=1',
    );
    // A handle never escapes its segment, whatever the store wrote.
    expect(collectionProductsUrl(ORIGIN, '/', '../a?b#c', 3)).toBe(
      'https://shop.example/collections/..%2Fa%3Fb%23c/products.json?limit=250&page=3',
    );
  });

  it('[F6] converts each collection: exact id, image, a count kept as a hint; updated_at is left out', () => {
    const raw = {
      ...rawCollection(7),
      // Past 2^53: the JSON reader hands it over as a string (§6.2).
      id: '9007199254740993',
      description: '<p>Made up.</p>',
      image: { alt: 'A made-up image', src: 'https://cdn.example/c7.jpg', id: 1, created_at: 'x' },
    };
    const page = readCollectionsPage({ collections: [raw] });
    expect(page).toMatchObject({ listed: 1, formatChanged: false, warnings: {} });
    expect(page.collections).toEqual([
      {
        id: '9007199254740993',
        handle: 'collection-7',
        title: 'Collection 7',
        descriptionHtml: '<p>Made up.</p>',
        imageSrc: 'https://cdn.example/c7.jpg',
        imageAlt: 'A made-up image',
        productsCountReported: 7,
        publishedAt: '2026-01-02T03:04:05-05:00',
      },
    ]);
  });

  it('[F6] a collection without an id or a handle is left out and counted; none usable is a format change', () => {
    const page = readCollectionsPage({
      collections: [rawCollection(1), { ...rawCollection(2), handle: '' }, { title: 'No id' }],
    });
    expect(page.collections.map((c) => c.handle)).toEqual(['collection-1']);
    expect(page.warnings['collection-without-id']).toBe(2);
    expect(page.formatChanged).toBe(false);
    expect(readCollectionsPage({ collections: [{ title: 'No id' }] }).formatChanged).toBe(true);
    expect(readCollectionsPage({ collections: [] })).toMatchObject({
      listed: 0,
      formatChanged: false,
    });
  });

  it('[F6] only a collections array is a collections page', () => {
    expect(isCollectionsPage({ collections: [] })).toBe(true);
    expect(isCollectionsPage({ products: [] })).toBe(false);
    expect(isCollectionsPage({ collections: {} })).toBe(false);
    expect(isCollectionsPage([])).toBe(false);
  });

  it("[F6] a collection's products.json is read exactly like products.json", () => {
    const value = {
      products: [
        {
          id: 1,
          title: 'One',
          handle: 'one',
          tags: [],
          options: [],
          images: [],
          variants: [{ id: 10, price: '1.00', available: true }],
        },
      ],
    };
    expect(isProductsPage(value)).toBe(true);
    expect(readProductsPage(value).products.map((p) => p.record.id)).toEqual(['1']);
  });
});

describe('collection list paging (SRS F6 step 1, D71)', () => {
  it('[F6] [D71] a short page ends the list, complete; ids are saved once, in list order', () => {
    const seen = new Set<string>();
    const { cursor, added } = settleListPage(firstListCursor(), seen, {
      kind: 'read',
      page: pageOf(1, 3),
    });
    expect(added).toEqual([
      { index: 0, listIndex: 0 },
      { index: 1, listIndex: 1 },
      { index: 2, listIndex: 2 },
    ]);
    expect(cursor).toMatchObject({ nextPage: 2, received: 3, stop: 'last-page' });
    const report = listReport(scope, cursor);
    expect(report).toMatchObject({ reported: 3, received: 3, pagesRead: 1, failedPages: [] });
    expect(isListComplete(report)).toBe(true);
  });

  it('[F6] [D71] a full page goes on; a page adding no new id means paging was ignored', () => {
    const seen = new Set<string>();
    const first = settleListPage(firstListCursor(), seen, { kind: 'read', page: pageOf(1, 250) });
    expect(first.cursor).toMatchObject({ nextPage: 2, received: 250, stop: null });
    const again = settleListPage(first.cursor, seen, { kind: 'read', page: pageOf(1, 250) });
    expect(again.added).toEqual([]);
    expect(again.cursor).toMatchObject({ duplicates: 250, stop: 'ignored-paging' });
    expect(isListComplete(listReport(scope, again.cursor))).toBe(false);
  });

  it('[F6] [D71] a failed first page stops the list; later, two failed pages in a row do', () => {
    const failedFirst = settleListPage(firstListCursor(), new Set(), {
      kind: 'failed',
      reason: 'server-error',
    });
    expect(failedFirst.cursor.stop).toBe('pages-failing');

    const seen = new Set<string>();
    const one = settleListPage(firstListCursor(), seen, { kind: 'read', page: pageOf(1, 250) });
    const two = settleListPage(one.cursor, seen, { kind: 'failed', reason: 'timeout' });
    expect(two.cursor).toMatchObject({ nextPage: 3, stop: null });
    const three = settleListPage(two.cursor, seen, { kind: 'read', page: pageOf(251, 250) });
    expect(three.added[0]).toEqual({ index: 0, listIndex: 250 });
    const four = settleListPage(three.cursor, seen, { kind: 'failed', reason: 'timeout' });
    const five = settleListPage(four.cursor, seen, { kind: 'failed', reason: 'timeout' });
    expect(five.cursor.stop).toBe('pages-failing');
    expect(listReport(scope, five.cursor).failedPages.map((f) => f.page)).toEqual([2, 4, 5]);
  });

  it('[F6] stops at page 100, the 25,000 the store lists this way', () => {
    const at100: CollectionsListCursor = { ...firstListCursor(), nextPage: 100, received: 24_750 };
    const { cursor } = settleListPage(at100, new Set(), { kind: 'read', page: pageOf(1, 250) });
    expect(cursor.stop).toBe('page-cap');
  });

  it('[F6] a page with none usable is a format change, and nothing is added', () => {
    const { cursor, added } = settleListPage(firstListCursor(), new Set(), {
      kind: 'read',
      page: readCollectionsPage({ collections: [{ title: 'No id' }] }),
    });
    expect(added).toEqual([]);
    expect(cursor.stop).toBe('format-changed');
    expect(cursor.warnings['collection-without-id']).toBe(1);
  });
});

describe('collection scopes and cursors read back from the database', () => {
  it('[F6] only a scope and a collection this version wrote are used', () => {
    expect(readListScope(scope)).toEqual(scope);
    expect(readListScope({ ...scope, prefix: 'en-ca' })).toBeNull();
    expect(readListScope({ ...scope, origin: 'https://shop.example/path' })).toBeNull();
    expect(readListScope({ ...scope, origin: 'file:///x' })).toBeNull();
    expect(readListScope({ ...scope, reported: 1.5 })).toBeNull();

    expect(readCollectionRef({ handle: 'sale', id: '12', title: 'Sale' })).toEqual({
      handle: 'sale',
      id: '12',
      title: 'Sale',
    });
    expect(readCollectionRef({ handle: '' })).toBeNull();
    expect(readCollectionRef({ handle: 'sale', id: 12 })).toBeNull();
    expect(readCollectionRef({ handle: 'sale', productsCountReported: -1 })).toBeNull();

    expect(readListCursor(firstListCursor())).toEqual(firstListCursor());
    expect(readListCursor({ ...firstListCursor(), v: 99 })).toBeNull();
    expect(readListCursor(null)).toBeNull();
  });
});
