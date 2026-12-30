// The rules of F5's fallback loads (SRS F5-FB; docs/DESIGN.md §6.2, §6.3, §6.6): the market GraphQL
// names, the fallback cost rule's estimate, what each answer adds, and the report. Every value here
// is made up.
import { describe, expect, it } from 'vitest';
import { approved, askFor, askOf, mustAsk } from '../../src/core/catalog/asking';
import {
  fallbackReport,
  firstGraphqlCursor,
  firstSitemapCursor,
  graphqlMarket,
  graphqlPagesLeft,
  languageCode,
  readFallbackCursor,
  settleGraphqlPage,
  settleItem,
  withMoreVariants,
  type GraphqlCursor,
  type GraphqlPageRead,
  type SitemapCursor,
} from '../../src/core/catalog/fallback';
import { catalogLines } from '../../src/core/catalog/lines';
import { isComplete, type CatalogScope } from '../../src/core/catalog/load';
import type { ProductRecord } from '../../src/core/catalog/record';
import type { GraphqlProduct } from '../../src/core/shopify/graphql';
import { STRINGS } from '../../src/shared/strings';

const SCOPE: CatalogScope = { origin: 'https://shop.example', prefix: '/', reported: 42 };

function record(id: string, extra: Partial<ProductRecord> = {}): ProductRecord {
  return {
    id,
    handle: `product-${id}`,
    tags: [],
    options: [],
    variants: [{ id: `${id}0`, options: [], price: '10.00' }],
    images: [],
    ...extra,
  };
}

function product(id: string, currency: string | null = 'CAD', mixed = false): GraphqlProduct {
  return { record: record(id), currency, mixedCurrency: mixed, moreVariants: null };
}

function page(products: GraphqlProduct[], extra: Partial<GraphqlPageRead> = {}): GraphqlPageRead {
  return {
    products,
    failed: 0,
    after: 'next',
    cost: 100,
    warnings: {},
    unread: new Set(),
    ...extra,
  };
}

function sitemapCursor(listed: number, extra: Partial<SitemapCursor> = {}): SitemapCursor {
  return { ...firstSitemapCursor('PKR', []), phase: 'products', listed, ...extra };
}

describe('the market GraphQL names (§6.3)', () => {
  it('[D40] takes the visit’s country, and a language the schema has', () => {
    expect(graphqlMarket('/en-fr/', 'FR', 'en')).toEqual({
      prefix: '/en-fr/',
      market: { country: 'FR', language: 'EN' },
    });
    // `EN_US` isn't a LanguageCode: the language alone (Shopify's validator, 2026-12-15).
    expect(languageCode('en-US')).toBe('EN');
    expect(languageCode('pt-BR')).toBe('PT_BR');
    expect(languageCode('zh-TW')).toBe('ZH_TW');
    expect(languageCode('fr')).toBe('FR');
    expect(languageCode('not a locale')).toBeNull();
    expect(graphqlMarket('/en-gb/', 'GB', null)).toEqual({
      prefix: '/en-gb/',
      market: { country: 'GB', language: null },
    });
    // The store's default is asked for by naming none.
    expect(graphqlMarket('/', 'FR', 'fr')).toEqual({ prefix: '/' });
  });

  it('[F5] [D40] without the visit’s country the load is the store’s default, never one named after the prefix', () => {
    // A country that isn't two capital letters names no market: the store's default answers.
    expect(graphqlMarket('/en-fr/', 'fr', 'en')).toEqual({ prefix: '/' });
    expect(graphqlMarket('/en-fr/', null, 'en')).toEqual({ prefix: '/' });
    expect(graphqlMarket('/en-eu/', undefined, undefined)).toEqual({ prefix: '/' });
  });
});

describe('the fallback cost rule (SRS F5-FB)', () => {
  it('[F5] [F14] asks before more requests than allowed, or when their number can’t be told', () => {
    const cursor = { ...firstGraphqlCursor(), requests: 1 };
    expect(mustAsk(cursor, 49, 50)).toBe(false);
    expect(mustAsk(cursor, 50, 50)).toBe(true);
    expect(mustAsk(cursor, null, 50)).toBe(true);
    // Once agreed, the load goes on without asking again.
    const agreed = approved({ ...cursor, ask: askFor(cursor, 'pages', null, 10) });
    expect(mustAsk(agreed, null, 50)).toBe(false);
    // The user's own number (F14); at 0 every load asks.
    expect(mustAsk(cursor, 9, 10)).toBe(false);
    expect(mustAsk(cursor, 10, 10)).toBe(true);
    expect(mustAsk(firstGraphqlCursor(), 1, 0)).toBe(true);
  });

  it('[F5] estimates the time at the pace so far', () => {
    const cursor = { ...firstGraphqlCursor(), requests: 2, waitedMs: 1_000 };
    expect(askFor(cursor, 'products', 120, null)).toEqual({
      unit: 'products',
      requests: 120,
      perRequest: null,
      timeMs: 60_000,
    });
    expect(askFor(firstGraphqlCursor(), 'pages', 10, 10).timeMs).toBeNull();
  });

  it('[D40] estimates GraphQL pages as the load will size them, erring high', () => {
    // 10 products cost 100: up to 90 fit the 900-point budget, and a page at most doubles.
    const cursor: GraphqlCursor = {
      ...firstGraphqlCursor(),
      received: 10,
      pages: 1,
      first: 20,
      lastCost: 100,
      lastFirst: 10,
    };
    // 990 left: 20, 40, 80, then 90 a page → 13 pages.
    expect(graphqlPagesLeft(cursor, 1_000)).toBe(13);
    expect(graphqlPagesLeft(cursor, null)).toBeNull();
    // The store says there is more, whatever its count says: at least one page.
    expect(graphqlPagesLeft(cursor, 5)).toBe(1);
    expect(graphqlPagesLeft({ ...cursor, stop: 'last-page' }, 1_000)).toBe(0);
  });

  it('[F5] reads a paused load’s question back, and nothing else', () => {
    const ask = askFor({ ...firstGraphqlCursor(), requests: 1, waitedMs: 500 }, 'pages', 30, 20);
    expect(askOf({ v: 1, ask })).toEqual(ask);
    expect(askOf({ v: 1, ask: null })).toBeNull();
    expect(askOf({ v: 1, ask: { unit: 'pages', requests: -1, perRequest: 1, timeMs: 1 } })).toBe(
      null,
    );
    expect(askOf(null)).toBeNull();
  });
});

describe('a GraphQL page (§6.3)', () => {
  it('[D39] [D40] pins the first priced product’s currency and leaves out any other', () => {
    const seen = new Set<string>();
    const first = settleGraphqlPage(
      firstGraphqlCursor(),
      seen,
      page([
        product('1', null),
        product('2', 'CAD'),
        product('3', 'EUR'),
        product('4', 'CAD', true),
      ]),
    );
    expect(first.cursor.currency).toBe('CAD');
    expect(first.added).toEqual([
      { index: 0, fetchIndex: 0 },
      { index: 1, fetchIndex: 1 },
    ]);
    expect(first.cursor).toMatchObject({
      received: 2,
      otherCurrency: 2,
      pages: 1,
      after: 'next',
      stop: null,
      lastCost: 100,
      lastFirst: 10,
      // 10 products cost 100: 90 would fit, but a page at most doubles.
      first: 20,
    });
    expect(first.cursor.warnings['other-currency']).toBe(2);

    // The next page repeats one product and ends the list.
    const second = settleGraphqlPage(
      first.cursor,
      seen,
      page([product('2'), product('5')], { after: null, failed: 1, unread: new Set(['5']) }),
    );
    expect(second.added).toEqual([{ index: 1, fetchIndex: 2 }]);
    expect(second.cursor).toMatchObject({
      received: 3,
      duplicates: 1,
      failedProducts: 1,
      variantsUnread: ['5'],
      stop: 'last-page',
    });
  });

  it('[F5] [D73] a product’s further variants join it, and each image lists its variants', () => {
    const base: GraphqlProduct = {
      record: record('9', {
        variants: [{ id: '91', options: [], imageId: '502' }],
        images: [
          { id: '501', src: 'https://cdn.example/a.jpg', variantIds: [] },
          { id: '502', src: 'https://cdn.example/b.jpg', variantIds: ['91'] },
        ],
      }),
      currency: 'CAD',
      mixedCurrency: false,
      moreVariants: 'cursor',
    };
    const joined = withMoreVariants(
      base,
      [
        { id: '92', options: [], imageId: '502' },
        // A link to the first image may be Shopify's fallback: left blank (§6.2).
        { id: '93', options: [], imageId: '501' },
      ],
      ['CAD'],
    );
    expect(joined.record.variants.map((variant) => variant.id)).toEqual(['91', '92', '93']);
    expect(joined.record.variants[2]?.imageId).toBeUndefined();
    expect(joined.record.images.map((image) => image.variantIds)).toEqual([[], ['91', '92']]);
    expect(joined.mixedCurrency).toBe(false);
    // A further variant in another currency: the whole product stays out.
    expect(withMoreVariants(base, [], ['EUR']).mixedCurrency).toBe(true);
  });
});

describe('a sitemap product’s .js (§6.6)', () => {
  const read = (id: string) => ({
    kind: 'read' as const,
    product: { record: record(id), variantsMayBeCut: false },
    warnings: {},
  });

  it('[F5] [D72] a product gone since the sitemap was written is counted, and the load goes on', () => {
    const seen = new Set<string>();
    const gone = settleItem(sitemapCursor(4), seen, { kind: 'failed', reason: 'not-available' });
    const again = settleItem(gone.cursor, seen, { kind: 'failed', reason: 'not-available' });
    expect(again.cursor).toMatchObject({ failedProducts: 2, failedInARow: 0, stop: null });
    const one = settleItem(again.cursor, seen, read('1'));
    expect(one.add).toEqual({ index: 0, fetchIndex: 0 });
    // The same product under a second handle: kept once.
    const twice = settleItem(one.cursor, seen, read('1'));
    expect(twice.add).toBeNull();
    expect(twice.cursor).toMatchObject({
      received: 1,
      duplicates: 1,
      nextItem: 4,
      stop: 'last-page',
    });
  });

  it('[D71] [D72] two other failures in a row stop the load', () => {
    const seen = new Set<string>();
    const first = settleItem(sitemapCursor(10), seen, { kind: 'failed', reason: 'server-error' });
    expect(first.cursor.stop).toBeNull();
    const second = settleItem(first.cursor, seen, { kind: 'failed', reason: 'unusable-handle' });
    expect(second.cursor).toMatchObject({ failedInARow: 2, stop: 'pages-failing' });
    // A success in between resets the count.
    const reset = settleItem(first.cursor, seen, read('7'));
    expect(reset.cursor.failedInARow).toBe(0);
  });
});

describe('a fallback load’s report (P2)', () => {
  it('[F5] is complete only with nothing failed, left out or unread', () => {
    const done: GraphqlCursor = { ...firstGraphqlCursor(), received: 42, stop: 'last-page' };
    expect(isComplete(fallbackReport(SCOPE, done))).toBe(true);
    expect(isComplete(fallbackReport(SCOPE, { ...done, otherCurrency: 1 }))).toBe(false);
    expect(isComplete(fallbackReport(SCOPE, { ...done, failedProducts: 1 }))).toBe(false);
    expect(isComplete(fallbackReport(SCOPE, { ...done, variantsUnread: ['1'] }))).toBe(false);
    // Read to its end, empty, beside a count of products: not "no products" (R204).
    expect(fallbackReport(SCOPE, { ...done, received: 0 }).emptyButReported).toBe(true);
    const sitemap = fallbackReport(SCOPE, sitemapCursor(42, { received: 42, nextItem: 42 }));
    expect(sitemap).toMatchObject({ listed: 42, pagesRead: 42 });
  });

  it('[F5] a sitemap file that couldn’t be read is a gap, and is named', () => {
    const cursor = sitemapCursor(42, { received: 42, nextItem: 42, stop: 'last-page' });
    const C = STRINGS.catalog;
    expect(isComplete(fallbackReport(SCOPE, cursor))).toBe(true);
    const cut = fallbackReport(SCOPE, { ...cursor, failedFiles: 1 });
    expect(isComplete(cut)).toBe(false);
    expect(catalogLines(cut, 'PKR')).toEqual([C.listed(42), C.failedFiles(1)]);
    // Nothing found in the files that could be read doesn't mean the store has nothing.
    const none = { ...SCOPE, reported: null };
    const empty = sitemapCursor(0, { stop: 'last-page' });
    expect(catalogLines(fallbackReport(none, empty), null)).toContain(C.noProducts);
    expect(catalogLines(fallbackReport(none, { ...empty, failedFiles: 2 }), null)).toEqual([
      C.listed(0),
      C.failedFiles(2),
    ]);
  });

  it('[F5] reads back only a cursor of its own reader', () => {
    const cursor = firstGraphqlCursor();
    expect(readFallbackCursor(cursor, 'storefront-graphql')).toEqual(cursor);
    expect(readFallbackCursor(cursor, 'sitemap')).toBeNull();
    expect(readFallbackCursor({ v: 1, nextPage: 2 }, 'storefront-graphql')).toBeNull();
  });
});
