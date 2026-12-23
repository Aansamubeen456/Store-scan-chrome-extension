// The store's other pages, read for the apps on them (SRS F4 signal 7; docs/DESIGN.md §4.4, D83):
// which pages, in what order, once each, and what is said of a page that wasn't read. Requests and
// the HTML parser are replaced: here a page's "HTML" is the JSON of what it shows.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreRequestOptions } from '../../src/app/net';
import {
  otherPages,
  type MissedReason,
  type OtherPagesDeps,
  type StorePage,
} from '../../src/app/other-pages';
import { EMPTY_LIST, type FingerprintList } from '../../src/core/fingerprints/list';
import { pageKindOf, pathTo } from '../../src/core/fingerprints/other-pages';
import type { AppSignals } from '../../src/core/fingerprints/signals';
import type { Outcome } from '../../src/core/net/limiter';

const net = vi.hoisted(() => ({
  request: vi.fn<(url: string, options: StoreRequestOptions) => Promise<Outcome>>(),
}));
vi.mock('../../src/app/net', () => ({ storeRequest: net.request }));
vi.mock('../../src/inject/apps', () => ({
  readAppSignals: (_input: unknown, other: { document: string; url: string }): unknown => ({
    v: 1,
    origin: new URL(other.url).origin,
    scripts: [],
    others: [],
    scriptTags: [],
    globals: [],
    markers: [],
    links: [],
    ...(JSON.parse(other.document) as object),
  }),
}));

const STORE = 'https://shop.example';
const PAGE: StorePage = { origin: STORE, path: '/cart', root: '/', headless: false };

describe('which pages', () => {
  it.each([
    ['/', '/', 'home'],
    ['/en-gb', '/en-gb/', 'home'],
    ['/en-gb/', '/en-gb/', 'home'],
    ['/products/tee', '/', 'product'],
    ['/en-gb/products/tee', '/en-gb/', 'product'],
    ['/collections/shirts/products/tee', '/', 'product'],
    ['/collections/shirts', '/', 'collection'],
    ['/collections/shirts/red/', '/', 'collection'],
    ['/collections', '/', null],
    ['/products/tee/reviews', '/', null],
    ['/pages/about', '/', null],
    // Another market's page is no page of this one's.
    ['/de/products/tee', '/en-gb/', null],
  ])('[F4] %s under %s is %s', (path, root, kind) => {
    expect(pageKindOf(path, root)).toBe(kind);
  });

  it('[F4] [D66] a link gives only its handle: the address is ours, under the viewing prefix', () => {
    const page = { origin: STORE, root: '/en-gb/', headless: false };
    const links = [
      'https://other.example/products/not-ours',
      `${STORE}/de/products/not-this-market`,
      `${STORE}/collections/vendors`,
      `${STORE}/en-gb/collections/shirts/products/caf%C3%A9-tee`,
      `${STORE}/en-gb/products/second`,
      `${STORE}/collections/shirts`,
    ];
    expect(pathTo('home', page, links)).toBe('/en-gb/');
    expect(pathTo('product', page, links)).toBe('/en-gb/products/caf%C3%A9-tee');
    expect(pathTo('collection', page, links)).toBe('/en-gb/collections/shirts');
  });

  it('[F4] without a link: every online store has "all"; a headless one needn’t', () => {
    const page = { origin: STORE, root: '/', headless: false };
    expect(pathTo('product', page, [])).toBeNull();
    expect(pathTo('collection', page, [])).toBe('/collections/all');
    expect(pathTo('collection', { ...page, headless: true }, [])).toBeNull();
  });
});

describe('reading them', () => {
  /** What the store answers, by path; anything else isn't there. */
  let answers: Record<string, Outcome>;
  let list: FingerprintList;
  let changes: number;
  const html = (shown: Partial<AppSignals> = {}): Outcome => ({
    kind: 'html',
    text: JSON.stringify(shown),
    poweredBy: null,
  });
  const link = (path: string): string => `${STORE}${path}`;
  const asked = (): string[] =>
    net.request.mock.calls.map(([url, { expect: kind }]) => `${kind} ${url.slice(STORE.length)}`);

  const deps: OtherPagesDeps = {
    parsePage: (text) => text as unknown as Document,
    parseSitemap: (text) => {
      const locs = JSON.parse(text) as string[] | null;
      if (locs === null) return null;
      const entries = locs.map((loc) => ({ loc: link(loc) }));
      return { root: locs[0]?.endsWith('.xml') ? 'index' : 'urlset', entries, over: 0 };
    },
    accessEnded: () => false,
  };
  const reader = (page: Partial<StorePage> = {}) =>
    otherPages({ ...PAGE, ...page }, list, { globals: [], markers: [] }, deps, () => {
      changes += 1;
    });
  type Reader = ReturnType<typeof reader>;
  /** Reads until there is nothing left to do. */
  const done = async (one: Reader, links: string[] = []): Promise<string[]> => {
    one.read(links);
    await vi.waitFor(() => expect(one.state().reading).toBeNull());
    return shown(one);
  };
  const shown = (one: Reader): string[] =>
    one
      .state()
      .pages.map((page) =>
        page.kind === 'read' ? `${page.on} ${page.path}` : `${page.on}: ${page.why}`,
      );

  beforeEach(() => {
    changes = 0;
    answers = {};
    // A list of its own for each test: what was read is kept by list.
    list = { ...EMPTY_LIST };
    net.request.mockReset();
    net.request.mockImplementation((url) =>
      Promise.resolve(
        answers[url.slice(STORE.length)] ?? { kind: 'not-available', status: 404, poweredBy: null },
      ),
    );
  });

  it('[F4] the home page, a product and a collection, one at a time, from the page’s links', async () => {
    answers = {
      '/': html({ scripts: ['https://a.example/home.js'] }),
      '/products/tee': html(),
      '/collections/shirts': html(),
    };
    let out = 0;
    net.request.mockImplementation(async (url) => {
      out += 1;
      expect(out).toBe(1);
      await Promise.resolve();
      out -= 1;
      return answers[url.slice(STORE.length)] ?? { kind: 'failed', last: 'timeout' };
    });
    const one = reader();
    expect(await done(one, [link('/collections/shirts'), link('/products/tee')])).toEqual([
      'home /',
      'product /products/tee',
      'collection /collections/shirts',
    ]);
    expect(asked()).toEqual(['html /', 'html /products/tee', 'html /collections/shirts']);
    expect(one.state().pages[0]).toMatchObject({
      on: 'home',
      signals: { scripts: ['https://a.example/home.js'] },
    });
    expect(changes).toBeGreaterThanOrEqual(4);
    // All read: nothing more to ask for, however often the user does.
    expect(one.state().more).toBe(false);
    one.read([]);
    expect(asked()).toHaveLength(3);
  });

  it('[F4] not the kind that is open, whose own page was already read', async () => {
    answers = { '/': html(), '/collections/all': html() };
    expect(await done(reader({ path: '/products/tee' }))).toEqual([
      'home /',
      'collection /collections/all',
    ]);
  });

  it('[F4] a product no link leads to yet is looked for on the pages read, then in the sitemap', async () => {
    answers = {
      '/': html(),
      '/collections/all': html({ links: [link('/products/from-collection')] }),
      '/products/from-collection': html(),
    };
    expect(await done(reader())).toContain('product /products/from-collection');
    expect(asked()).not.toContain('xml /sitemap.xml');

    net.request.mockClear();
    list = { ...EMPTY_LIST };
    answers = {
      '/': html(),
      '/collections/all': html(),
      '/sitemap.xml': { kind: 'xml', text: '["/sitemap_products_1.xml"]' },
      '/sitemap_products_1.xml': { kind: 'xml', text: '["/","/products/caf%C3%A9"]' },
      '/products/caf%C3%A9': html(),
    };
    expect(await done(reader())).toContain('product /products/caf%C3%A9');
    expect(asked()).toEqual([
      'html /',
      'html /collections/all',
      'xml /sitemap.xml',
      'xml /sitemap_products_1.xml',
      'html /products/caf%C3%A9',
    ]);
  });

  it.each<[string, Record<string, Outcome>]>([
    ['there is none', {}],
    ['it can’t be read', { '/sitemap.xml': { kind: 'xml', text: 'null' } }],
    ['it lists no products', { '/sitemap.xml': { kind: 'xml', text: '["/pages/about.xml"]' } }],
  ])('[F4] a sitemap that leads nowhere means no product page: %s', async (_, sitemap) => {
    answers = { '/': html(), '/collections/all': html(), ...sitemap };
    const one = reader();
    expect(await done(one)).toContain('product: no-link');
    expect(one.state().more).toBe(true);
  });

  it('[F4] [D83] kept for each store and market while the panel is open; nothing by itself', async () => {
    answers = { '/': html(), '/collections/all': html(), '/en-gb/': html() };
    await done(reader());
    net.request.mockClear();
    // Another page of the store: what is known shows at once, without a request…
    const next = reader({ path: '/collections/shirts' });
    expect(shown(next)).toEqual(['home /', 'product: no-link', 'collection /collections/all']);
    expect(next.state()).toMatchObject({ more: true, reading: null });
    expect(asked()).toEqual([]);
    // …and asking again asks only for what is missing: the product this page links to.
    answers['/products/tee'] = html();
    expect(await done(next, [link('/products/tee')])).toContain('product /products/tee');
    expect(asked()).toEqual(['html /products/tee']);

    net.request.mockClear();
    await done(reader({ root: '/en-gb/', path: '/en-gb/cart' }));
    expect(asked()).toContain('html /en-gb/');
  });

  it.each<[MissedReason, Outcome]>([
    ['redirected', { kind: 'redirected' }],
    ['not-there', { kind: 'not-available', status: 404, poweredBy: null }],
    ['failed', { kind: 'failed', last: 'server-error' }],
    ['failed', { kind: 'too-large' }],
    ['failed', { kind: 'refused' }],
  ])(
    '[F4] [R216] a page not read is said to be %s; the others are still read',
    async (why, bad) => {
      answers = { '/': bad, '/collections/all': html(), '/products/tee': html() };
      const links = [link('/products/tee')];
      const expected = [`home: ${why}`, 'product /products/tee', 'collection /collections/all'];
      expect(await done(reader(), links)).toEqual(expected);
      // Asked again only when the user does, and then only for what is missing.
      answers['/'] = html();
      expect((await done(reader(), links))[0]).toBe('home /');
      expect(asked()).toHaveLength(4);
    },
  );

  it.each<[MissedReason, Outcome]>([
    ['password', { kind: 'password' }],
    ['blocked', { kind: 'challenge' }],
    ['blocked', { kind: 'blocked' }],
    ['busy', { kind: 'paused', until: 1 }],
    ['offline', { kind: 'offline' }],
    ['access-ended', { kind: 'access-ended' }],
  ])('[F4] a store that stops us (%s) isn’t asked for the rest', async (why, outcome) => {
    answers = { '/': outcome };
    expect(await done(reader(), [link('/products/tee')])).toEqual([
      `home: ${why}`,
      `product: ${why}`,
      `collection: ${why}`,
    ]);
    expect(asked()).toEqual(['html /']);
  });

  it('[F4] a store that stops us at its sitemap', async () => {
    answers = { '/': html(), '/collections/all': html(), '/sitemap.xml': { kind: 'blocked' } };
    expect(await done(reader())).toContain('product: blocked');
  });

  it('[F4] says while it waits for the store, and hands on whether our access has ended', async () => {
    const one = reader();
    let answer = (_: Outcome): void => undefined;
    net.request.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve as typeof answer)),
    );
    one.read([]);
    const options = net.request.mock.calls[0]?.[1];
    expect(one.state().reading).toEqual({ wait: null });
    options?.onWait?.('limited', 0);
    expect(one.state().reading).toEqual({ wait: 'limited' });
    expect(options?.accessEnded?.()).toBe(false);
    // Already reading: not started twice.
    one.read([]);
    expect(net.request).toHaveBeenCalledTimes(1);
    answer(html());
    await vi.waitFor(() => expect(one.state().reading).toBeNull());
  });

  it('[F4] stopped when the user moves on: nothing more is asked, shown or kept of that page', async () => {
    const one = reader();
    let answer = (_: Outcome): void => undefined;
    net.request.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve as typeof answer)),
    );
    one.read([]);
    one.stop();
    expect(net.request.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    const before = changes;
    answer(html());
    await vi.waitFor(() => expect(one.state().reading).toBeNull());
    expect(changes).toBe(before);
    expect(one.state().pages).toEqual([]);
    one.read([]);
    expect(net.request).toHaveBeenCalledTimes(1);
  });
});
