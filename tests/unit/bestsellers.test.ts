// The store's best-selling order (SRS F7b; docs/DESIGN.md §6.5): read from the page's data or its
// links, one page for each press, and put beside the loaded products. Requests are replaced.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Bestsellers,
  bestsellersOf,
  isOffered,
  type BestsellersDeps,
} from '../../src/app/bestsellers';
import type { StoreRequestOptions } from '../../src/app/net';
import type { ProductRecord } from '../../src/core/catalog/record';
import type { Outcome } from '../../src/core/net/limiter';
import { browse, NO_FILTERS, toBrowseItem } from '../../src/core/model/browse';
import { ranksOf, readRanking, type ListingPage } from '../../src/core/shopify/bestsellers';
import { STORE_CHECKS_KEPT } from '../../src/shared/limits';

const net = vi.hoisted(() => ({
  request: vi.fn<(url: string, options: StoreRequestOptions) => Promise<Outcome>>(),
}));
vi.mock('../../src/app/net', () => ({ storeRequest: net.request }));

const STORE = 'https://shop.example';
/** As Shopify writes it into a page: one line, slashes escaped, then copied into its own object. */
const script = (products: unknown, more = ''): string =>
  `window.ShopifyAnalytics = window.ShopifyAnalytics || {};
window.ShopifyAnalytics.meta.currency = 'EUR';
${more}var meta = ${JSON.stringify({ products, page: { pageType: 'collection' } }).replaceAll('/', '\\/')};
for (var attr in meta) { window.ShopifyAnalytics.meta[attr] = meta[attr]; }`;
const products = (...ids: number[]) =>
  ids.map((id) => ({
    id,
    gid: `gid://shopify/Product/${id}`,
    vendor: 'A "quoted" }; vendor',
    variants: [{ id: id * 10, price: 1_000, name: 'Shirt - M' }],
  }));
const page = (scripts: string[], links: string[] = []): ListingPage => ({ scripts, links });

describe('the order on a page (F7b)', () => {
  it('[F7] from the page’s own data, each product once', () => {
    expect(readRanking(page(['var a = 1;', script(products(7, 3, 7, 1))]), STORE)).toEqual({
      by: 'id',
      keys: ['7', '3', '1'],
    });
  });

  it('[F7] ids past what a number holds stay exact', () => {
    const text = 'var meta = {"products":[{"id":12345678901234567891},{"id":2}]};';
    expect(readRanking(page([text]), STORE).keys).toEqual(['12345678901234567891', '2']);
  });

  it('[F7] a theme’s own `meta`, broken data and entries without an id are passed over', () => {
    const own = 'var meta = document.title; var meta = {"title":"x"}; var meta = {title: 1};';
    expect(
      readRanking(page([own, script([{ id: 'x' }, null, ...products(4)])]), STORE).keys,
    ).toEqual(['4']);
  });

  it('[F7] without that data, from the product links: this store’s only, in page order', () => {
    const links = [
      `${STORE}/collections/all/products/caf%C3%A9-shirt?variant=1`,
      `${STORE}/products/tee`,
      `${STORE}/en-gb/products/mug#reviews`,
      `${STORE}/products/tee`,
      'https://other.example/products/not-ours',
      `${STORE}/pages/products/not-one`,
      `${STORE}/products/%E0%A4%A`,
      'mailto:shop@shop.example',
      `${STORE}/collections/all`,
    ];
    expect(readRanking(page([script([])], links), STORE)).toEqual({
      by: 'handle',
      keys: ['café-shirt', 'tee', 'mug'],
    });
    expect(readRanking(page([], []), STORE).keys).toEqual([]);
    // A later page is read as the first was: ids and handles don't mix.
    expect(readRanking(page([], links), STORE, 'id')).toEqual({ by: 'id', keys: [] });
    expect(readRanking(page([script(products(1))], links), STORE, 'handle').by).toBe('handle');
  });

  it('[F7] each loaded product’s place, and how many named ones aren’t loaded', () => {
    const loaded = [
      { id: '1', handle: 'a' },
      { id: '2', handle: 'b' },
      { id: '3', handle: 'c' },
    ];
    expect(ranksOf({ by: 'id', keys: ['3', '9', '1'] }, loaded)).toEqual({
      ranks: new Map([
        ['1', 3],
        ['3', 1],
      ]),
      notLoaded: 1,
    });
    expect(ranksOf({ by: 'handle', keys: ['b'] }, loaded).ranks).toEqual(new Map([['2', 1]]));
  });

  it('[F7] the list in that order: products without a place come last, in store order', () => {
    const item = (id: string, fetchIndex: number) =>
      toBrowseItem(
        { id, handle: id, tags: [], options: [], variants: [], images: [] } satisfies ProductRecord,
        { fetchIndex },
      );
    const items = [item('1', 0), item('2', 1), item('3', 2), item('4', 3)];
    const ids = (ranks: Map<string, number> | null) =>
      browse(items, '', NO_FILTERS, 'bestsellers', null, ranks).map(({ id }) => id);
    expect(
      ids(
        new Map([
          ['4', 1],
          ['2', 2],
        ]),
      ),
    ).toEqual(['4', '2', '1', '3']);
    expect(ids(null)).toEqual(['1', '2', '3', '4']);
  });
});

describe('asking the store (F7b)', () => {
  const html = (ids: number[]): Outcome => ({
    kind: 'html',
    text: JSON.stringify(page([script(products(...ids))])),
    poweredBy: null,
  });
  const deps: BestsellersDeps = {
    parseListing: (text) => JSON.parse(text) as ListingPage,
    accessEnded: () => false,
  };
  const asked = (): string[] =>
    net.request.mock.calls.map(([url, { expect: what }]) => `${what} ${url.slice(STORE.length)}`);
  const answer = (...outcomes: Outcome[]): void => {
    for (const outcome of outcomes) net.request.mockResolvedValueOnce(outcome);
  };

  beforeEach(() => net.request.mockReset());

  it('[F7] [D66] one page for each press, under the prefix of the open page, to its end', async () => {
    const one = new Bestsellers(STORE, '/en-gb/');
    const said: (number | null)[] = [];
    const stop = one.follow(() => said.push(one.state().found?.keys.length ?? null));
    expect(one.state()).toEqual({ found: null, missed: null, reading: null });
    answer(html([7, 3]), html([3, 1]), html([1]));
    expect(await one.read(deps)).toBe(true);
    expect(one.state().found).toMatchObject({ by: 'id', keys: ['7', '3'], pages: 1, perPage: 2 });
    expect(asked()).toEqual(['html /en-gb/collections/all?sort_by=best-selling']);
    expect(await one.read(deps)).toBe(true);
    expect(one.state().found).toMatchObject({ keys: ['7', '3', '1'], pages: 2, end: false });
    // Nothing new: the last page, or a store that takes no notice of the number.
    expect(await one.read(deps)).toBe(true);
    expect(one.state().found).toMatchObject({ keys: ['7', '3', '1'], pages: 3, end: true });
    expect(await one.read(deps)).toBe(false);
    expect(asked().slice(1)).toEqual([
      'html /en-gb/collections/all?sort_by=best-selling&page=2',
      'html /en-gb/collections/all?sort_by=best-selling&page=3',
    ]);
    stop();
    expect(said).toContain(2);
  });

  it('[F7] pressed twice, it asks once; a wait for the store is said', async () => {
    const one = new Bestsellers(STORE, '/');
    let end: (outcome: Outcome) => void = () => undefined;
    net.request.mockImplementationOnce((_url, options) => {
      options.onWait?.('limited', 0);
      return new Promise((done) => (end = done));
    });
    const first = one.read(deps);
    expect(one.state().reading).toEqual({ wait: 'limited' });
    expect(await one.read(deps)).toBe(false);
    end(html([1]));
    expect(await first).toBe(true);
    expect(one.state().reading).toBeNull();
    expect(asked()).toHaveLength(1);
  });

  it('[F7] a store without such a page: the feature goes, and says why', async () => {
    for (const [outcome, why] of [
      [{ kind: 'redirected' }, 'redirected'],
      [{ kind: 'not-available', status: 404, poweredBy: null }, 'not-there'],
      [html([]), 'no-products'],
    ] as [Outcome, string][]) {
      const one = new Bestsellers(STORE, '/');
      answer(outcome);
      expect(await one.read(deps), why).toBe(false);
      expect(one.state(), why).toMatchObject({ found: null, missed: why, reading: null });
      expect(isOffered(one.state()), why).toBe(false);
    }
  });

  it('[F7] a page that didn’t come can be asked for again, and what was read stays', async () => {
    const one = new Bestsellers(STORE, '/');
    answer({ kind: 'offline' }, html([5, 6]), { kind: 'redirected' }, html([8]));
    expect(await one.read(deps)).toBe(false);
    expect(one.state().missed).toBe('offline');
    expect(isOffered(one.state())).toBe(true);
    await one.read(deps);
    expect(one.state()).toMatchObject({ missed: null, found: { keys: ['5', '6'] } });
    // Page 2 went elsewhere: the order read so far is still offered, and so is another try.
    expect(await one.read(deps)).toBe(false);
    expect(one.state()).toMatchObject({
      missed: 'redirected',
      found: { keys: ['5', '6'], pages: 1 },
    });
    expect(isOffered(one.state())).toBe(true);
    await one.read(deps);
    expect(one.state().found).toMatchObject({ keys: ['5', '6', '8'], pages: 2 });
  });

  it('[F7] a later page without the first one’s kind of data adds nothing: ids and handles don’t mix', async () => {
    const one = new Bestsellers(STORE, '/');
    const links = [`${STORE}/products/tee`];
    answer(html([1, 2]), { ...html([]), text: JSON.stringify(page([], links)) } as Outcome);
    await one.read(deps);
    await one.read(deps);
    expect(one.state().found).toMatchObject({ by: 'id', keys: ['1', '2'], end: true });
  });

  it('[F7] a fault of ours leaves nothing "reading"', async () => {
    const one = new Bestsellers(STORE, '/');
    answer(html([1]));
    const broken = {
      ...deps,
      parseListing: () => {
        throw new Error('parser');
      },
    };
    await expect(one.read(broken)).rejects.toThrow('parser');
    expect(one.state()).toEqual({ found: null, missed: 'failed', reading: null });
  });

  it('[F7] is kept by store and market, for the stores used last', async () => {
    const one = bestsellersOf(STORE, '/');
    answer(html([1]));
    await one.read(deps);
    expect(bestsellersOf(STORE, '/')).toBe(one);
    expect(bestsellersOf(STORE, '/de/')).not.toBe(one);
    for (let n = 0; n < STORE_CHECKS_KEPT; n += 1) bestsellersOf(`https://s${n}.example`, '/');
    expect(bestsellersOf(STORE, '/').state().found).toBeNull();
  });
});
