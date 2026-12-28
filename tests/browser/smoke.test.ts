// The live check's readers (docs/DESIGN.md §13.7, D59) against made-up answers: what each needs to
// pass, how a change in Shopify's answers shows, and when the check leaves a store alone.
import { describe, expect, it } from 'vitest';
import { STOREFRONT_API_VERSION } from '../../src/core/shopify/versions';
import { checkStore, READERS, REQUESTS_MAX, type SmokeReader } from '../live/smoke/readers';

const ORIGIN = 'https://shop.example';
const API = `/api/${STOREFRONT_API_VERSION}/graphql.json`;
const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
/** In every made-up text: none of it may come back. */
const SECRET = 'velvet-lamp';

interface Made {
  status?: number;
  type: string;
  body: string;
  headers?: Record<string, string>;
}
const json = (value: unknown, headers: Record<string, string> = {}): Made => ({
  type: 'application/json; charset=utf-8',
  body: JSON.stringify(value),
  headers,
});
const ajax = (value: unknown): Made => ({
  type: 'text/javascript; charset=utf-8',
  body: JSON.stringify(value),
});
const xml = (body: string): Made => ({ type: 'application/xml; charset=utf-8', body });
const html = (body: string): Made => ({ type: 'text/html; charset=utf-8', body });

const listed = {
  id: 11,
  handle: SECRET,
  title: SECRET,
  tags: [],
  options: [],
  images: [],
  variants: [{ id: 110, price: '12.50', available: true }],
};
const oneJs = {
  ...listed,
  variants: [{ id: 110, price: 1250, available: true }],
};
const apiAnswer = (nodes: unknown[]) => ({
  data: { products: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } },
});
const apiProduct = {
  id: 'gid://shopify/Product/11',
  handle: SECRET,
  title: SECRET,
  tags: [],
  options: [],
  images: { nodes: [] },
  variants: {
    pageInfo: { hasNextPage: false, endCursor: null },
    nodes: [
      {
        id: 'gid://shopify/ProductVariant/110',
        title: SECRET,
        price: { amount: '12.5', currencyCode: 'CAD' },
        selectedOptions: [],
      },
    ],
  },
};
const version = { 'x-shopify-api-version': STOREFRONT_API_VERSION };

/** What a store in order answers, by path. */
const ANSWERS: Record<string, Made> = {
  '/meta.json': json({ id: 1, name: SECRET, published_products_count: 3 }),
  '/cart.js': ajax({ currency: 'CAD', items: [] }),
  '/products.json': json({ products: [listed] }),
  '/collections.json': json({
    collections: [
      { id: 1, handle: 'small', products_count: 0 },
      { id: 2, handle: 'large', products_count: 9 },
    ],
  }),
  '/collections/large/products.json': json({ products: [listed] }),
  [`/products/${SECRET}.js`]: ajax(oneJs),
  [API]: json(apiAnswer([apiProduct]), version),
  '/sitemap.xml': xml(
    `<sitemapindex ${NS}><sitemap><loc>${ORIGIN}/sitemap_products_1.xml?from=1</loc></sitemap></sitemapindex>`,
  ),
  '/sitemap_products_1.xml': xml(
    `<urlset ${NS}><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/products/${SECRET}</loc></url></urlset>`,
  ),
  '/collections/all': html('<script>var meta = {"products":[{"id":11}]};</script><main></main>'),
};

const SCRIPTS = [`Shopify.shop = "${SECRET}.myshopify.com"; Shopify.routes.root = "/";`];

async function check(
  readers: readonly SmokeReader[],
  changed: Record<string, Made | 'no network'> = {},
  page: Partial<Parameters<typeof checkStore>[0]> = {},
) {
  const asked: string[] = [];
  const sent: RequestInit[] = [];
  const fetchFn: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    asked.push(url.pathname);
    sent.push(init ?? {});
    const made = changed[url.pathname] ?? ANSWERS[url.pathname];
    if (made === 'no network') return Promise.reject(new TypeError('Failed to fetch'));
    if (made === undefined) return Promise.resolve(new Response('', { status: 404 }));
    const { status = 200, type, body, headers } = made;
    return Promise.resolve(
      new Response(body, { status, headers: { 'content-type': type, ...headers } }),
    );
  };
  const { findings, requests } = await checkStore(
    { origin: ORIGIN, path: '/', scripts: SCRIPTS, ...page },
    readers,
    { pauseMs: 0, fetchFn },
  );
  expect(requests).toBe(asked.length);
  // Nothing of the store comes back, whatever happened.
  expect(JSON.stringify(findings)).not.toContain(SECRET);
  return { findings, asked, sent };
}

/** One reader's result, after the one it needs. */
async function one(
  reader: SmokeReader,
  changed: Record<string, Made | 'no network'> = {},
  before: readonly SmokeReader[] = [],
) {
  const { findings } = await check([...before, reader], changed);
  return findings.at(-1);
}
const fails = (why: string) => expect.objectContaining({ result: 'failed', why });

const CHANGED = 'the answer’s format changed';
const EMPTY = 'the answer lists nothing';

describe('a store in order', () => {
  it('[D59] [D41] every reader finds what it needs', async () => {
    const parts: SmokeReader[][] = [
      ['page', 'meta', 'cart', 'products', 'product-js', 'storefront-api'],
      ['collections', 'collection-products', 'sitemap', 'product-sitemap', 'best-selling'],
    ];
    expect(new Set(parts.flat())).toEqual(new Set(READERS));
    for (const readers of parts) {
      const { findings, asked } = await check(readers);
      expect(findings).toEqual(readers.map((reader) => ({ reader, result: 'ok' })));
      expect(asked).toHaveLength(REQUESTS_MAX);
      expect(new Set(asked).size).toBe(REQUESTS_MAX);
    }
  });

  it('[D59] [D20] asks as the extension does: no cookies, no referrer, one POST', async () => {
    const { sent } = await check(['meta', 'products', 'storefront-api']);
    for (const init of sent) {
      expect(init).toMatchObject({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        redirect: 'manual',
      });
    }
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'GET', 'POST']);
  });

  it('[D59] [D66] under the prefix the page is viewed in', async () => {
    const { asked } = await check(['cart', 'sitemap'], {}, { path: '/en-ca/', scripts: [] });
    expect(asked).toEqual(['/en-ca/cart.js', '/sitemap.xml']);
    const named = ['Shopify.shop = "a.myshopify.com"; Shopify.routes.root = "/fr/";'];
    expect((await check(['cart'], {}, { scripts: named })).asked).toEqual(['/fr/cart.js']);
  });
});

describe('Shopify’s answers changed', () => {
  it('[D59] [D41] the list, the collections, the store’s details and the cart', async () => {
    expect(await one('page')).toEqual({ reader: 'page', result: 'ok' });
    const silent = await check(['page'], {}, { scripts: ['var Shopify = 1;'] });
    expect(silent.findings).toEqual([fails('the page doesn’t name its store')]);

    expect(await one('meta', { '/meta.json': json({ shop: 1 }) })).toEqual(fails(CHANGED));
    expect(await one('cart', { '/cart.js': ajax({ items: [] }) })).toEqual(fails(CHANGED));
    const products = (value: unknown) => one('products', { '/products.json': json(value) });
    expect(await products({ items: [] })).toEqual(fails(CHANGED));
    expect(await products({ products: [] })).toEqual(fails(EMPTY));
    expect(await products({ products: [{ key: 1 }] })).toEqual(fails(CHANGED));
    // Products without one price among them.
    const unpriced = { ...listed, variants: [{ id: 110, price: { amount: 1 } }] };
    expect(await products({ products: [unpriced] })).toEqual(fails(CHANGED));
    const collections = (value: unknown) =>
      one('collections', { '/collections.json': json(value) });
    expect(await collections({})).toEqual(fails(CHANGED));
    expect(await collections({ collections: [] })).toEqual(fails(EMPTY));
    expect(await collections({ collections: [{ key: 1 }] })).toEqual(fails(CHANGED));
    const inCollection = { '/collections/large/products.json': json({ products: [] }) };
    expect(await one('collection-products', inCollection, ['collections'])).toEqual(fails(EMPTY));
  });

  it('[D59] [D39] a product’s own file: the product asked for, at the list’s price', async () => {
    const own = (value: unknown) =>
      one('product-js', { [`/products/${SECRET}.js`]: ajax(value) }, ['products']);
    expect(await own({ product: oneJs })).toEqual(fails(CHANGED));
    expect(await own({ ...oneJs, id: 12 })).toEqual(fails(CHANGED));
    expect(await own({ ...oneJs, variants: [{ id: 999, price: 1250 }] })).toEqual(fails(CHANGED));
    // Prices in another unit would be read wrong without a word: this is where it shows.
    const inDollars = { ...oneJs, variants: [{ id: 110, price: 13 }] };
    expect(await own(inDollars)).toEqual(fails('its prices aren’t the ones the list gave'));
  });

  it('[D59] [D40] the Storefront API: its version, its errors and its products', async () => {
    const api = (made: Made) => one('storefront-api', { [API]: made });
    const older = fails(`it no longer answers as version ${STOREFRONT_API_VERSION}`);
    const newer = { 'x-shopify-api-version': '2099-01' };
    expect(await api(json(apiAnswer([apiProduct]), newer))).toEqual(older);
    expect(await api(json(apiAnswer([apiProduct])))).toEqual(older);
    const refused = { errors: [{ message: 'x', extensions: { code: 'ACCESS_DENIED' } }] };
    expect(await api(json(refused, version))).toEqual(fails('Shopify refused the query'));
    expect(await api(json([], version))).toEqual(fails(CHANGED));
    expect(await api(json(apiAnswer([]), version))).toEqual(fails(EMPTY));
    expect(await api(json(apiAnswer([{ key: 1 }]), version))).toEqual(fails(CHANGED));
  });

  it('[D59] the sitemap and the best-selling page', async () => {
    const index = (made: Made) => one('sitemap', { '/sitemap.xml': made });
    expect(await index(xml('<sitemapindex'))).toEqual(fails(CHANGED));
    expect(await index(xml(`<urlset ${NS}></urlset>`))).toEqual(fails(CHANGED));
    expect(await index(xml(`<sitemapindex ${NS}></sitemapindex>`))).toEqual(
      fails('it names no file of products'),
    );
    const none = { '/sitemap_products_1.xml': xml(`<urlset ${NS}></urlset>`) };
    expect(await one('product-sitemap', none, ['sitemap'])).toEqual(fails(EMPTY));

    const sorted = (body: string) => one('best-selling', { '/collections/all': html(body) });
    expect(await sorted('<main>Nothing here</main>')).toEqual(fails('the page names no product'));
    expect(await sorted(`<main><a href="/products/${SECRET}">x</a></main>`)).toEqual({
      reader: 'best-selling',
      result: 'ok',
      note: 'read from the page’s links, not Shopify’s data',
    });
  });

  it('[D59] an address that is gone, or answers something else, fails its reader', async () => {
    const at = (made: Made) => one('products', { '/products.json': made });
    expect(await at({ status: 404, type: 'text/html', body: '' })).toEqual(
      fails('there is nothing at this address'),
    );
    expect(await at(html('<h1>Hello</h1>'))).toEqual(fails('the answer is a page'));
    expect(await at({ type: 'text/plain', body: 'x' })).toEqual(
      fails('the answer is of another kind'),
    );
  });

  it('[D59] a value of another type is noted, though the reader works', async () => {
    const meta = json({ id: 1, name: 5 });
    expect(await one('meta', { '/meta.json': meta })).toEqual({
      reader: 'meta',
      result: 'ok',
      note: 'name is of another type',
    });
    const odd = { ...listed, title: 5 };
    expect(await one('products', { '/products.json': json({ products: [odd] }) })).toEqual({
      reader: 'products',
      result: 'ok',
      note: 'wrong-type: 1',
    });
  });
});

describe('a store that doesn’t answer', () => {
  const page = (status: number, headers: Record<string, string> = {}): Made => ({
    status,
    type: 'text/html',
    body: '',
    headers,
  });

  it('[D59] one that turns us away is asked nothing more', async () => {
    const throttled = { errors: [{ extensions: { code: 'THROTTLED' } }] };
    const away: [string, Made, SmokeReader][] = [
      ['the store asked us to slow down', page(429, { 'retry-after': '1' }), 'cart'],
      ['the store took us for a bot', page(430), 'cart'],
      ['the store showed a security check', page(403, { 'cf-mitigated': 'challenge' }), 'cart'],
      ['the store is behind a password', page(401), 'cart'],
      ['the store asked us to slow down', json(throttled, version), 'storefront-api'],
    ];
    for (const [why, made, reader] of away) {
      const { findings, asked } = await check(['page', reader, 'meta', 'products'], {
        '/cart.js': made,
        [API]: made,
      });
      expect(asked).toHaveLength(1);
      expect(findings).toEqual([
        { reader: 'page', result: 'ok' },
        ...[reader, 'meta', 'products'].map((name) => ({
          reader: name,
          result: 'not-checked',
          why,
        })),
      ]);
    }
  });

  it('[D59] an answer that never came says nothing about its reader; nothing is asked twice', async () => {
    const { findings, asked } = await check(['meta', 'cart', 'products', 'product-js'], {
      '/meta.json': page(403),
      '/cart.js': page(503),
      '/products.json': 'no network',
    });
    expect(findings).toEqual([
      { reader: 'meta', result: 'not-checked', why: 'the store refused this address' },
      { reader: 'cart', result: 'not-checked', why: 'the store had an error of its own' },
      { reader: 'products', result: 'not-checked', why: 'no answer' },
      { reader: 'product-js', result: 'not-checked', why: 'there was nothing to ask for' },
    ]);
    expect(asked).toEqual(['/meta.json', '/cart.js', '/products.json']);
  });

  it('[D59] never a sixth request, whatever the list says', async () => {
    const { findings, asked } = await check([
      'meta',
      'cart',
      'products',
      'collections',
      'sitemap',
      'best-selling',
      'page',
    ]);
    expect(asked).toHaveLength(REQUESTS_MAX);
    expect(findings.slice(-2)).toEqual([
      { reader: 'best-selling', result: 'not-checked', why: 'five requests were made already' },
      { reader: 'page', result: 'ok' },
    ]);
  });
});
