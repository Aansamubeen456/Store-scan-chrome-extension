// A local web server for the page-state and store-state tests (docs/DESIGN.md §13.2). Chromium maps
// every `.test` name to it (--host-resolver-rules), so no test page ever reaches the network. Each
// store host answers `/meta.json` the way one kind of store does (SRS B5 S3–S6), and the server
// records what each of those requests carried, so tests can check it (no cookies, no referrer).
// `/` is a store's home page, which only the panel asks for (F2 fallback): no test opens it.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { resolve } from 'node:path';
import { STOREFRONT_API_VERSION } from '../../src/core/shopify/versions';

const PAGES = resolve('tests/e2e/pages');

/** The smallest PDF Chrome's viewer opens (the M0.5 spike's file). */
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n',
);

/** A made-up store's details, with the 16 keys every online store in the store matrix sent. */
export const FIXTURE_META = {
  id: 61234567890,
  name: 'Fixture Store',
  city: 'Lahore',
  province: 'Punjab',
  country: 'PK',
  currency: 'PKR',
  domain: 'shop.test',
  url: 'https://shop.test',
  myshopify_domain: 'fixture-store.myshopify.com',
  description: 'A store made up for tests.',
  ships_to_countries: ['PK'],
  money_format: 'Rs.{{amount}}',
  published_collections_count: 3,
  published_products_count: 42,
  shopify_pay_enabled_card_brands: [],
  offers_shop_pay_installments: false,
};

/** Two digits, for the made-up dates. */
const two = (n: number): string => String(n).padStart(2, '0');

/** A 1×1 PNG: the made-up store's product pictures. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Pictures on the store's own `/cdn/shop/` address (DESIGN §9.8): one sent with CORS headers, one
 * without, and one refused to an `<img>` request (as a hotlink guard would). The panel reads all
 * three itself; none may carry the shopper's cookie.
 */
export const IMAGES = {
  cors: '/cdn/shop/files/fixture-1.png',
  noCors: '/cdn/shop/files/no-cors.png',
  fetchOnly: '/cdn/shop/files/fetch-only.png',
  description: '/cdn/shop/files/swatch.png',
  /** On another host, where nothing answers (port 9): a placeholder. */
  elsewhere: 'http://img.test:9/missing.png',
} as const;

/**
 * The made-up store's products, as `products.json` lists them: as many as `/meta.json` reports.
 * They differ in vendor, type, tags, prices, sales, availability, dates and variant count, so the
 * product list's search, filters and sorts have something to find (SRS F7). Product 6 has an
 * accented title, and a description with an outside image that must never load, and one on the
 * store's own address. Products 1–4 have a picture each (`IMAGES`); a picture's address is written
 * relative to the store, since the test store's port changes.
 */
export const FIXTURE_PRODUCTS = Array.from(
  { length: FIXTURE_META.published_products_count },
  (_, n) => {
    const price = 1000 + n * 100;
    const twoSizes = n % 7 === 3;
    const variant = (id: number, size: string, amount: number) => ({
      id,
      title: size,
      option1: size,
      sku: `FX-${n + 1}-${size}`,
      price: `${amount}.00`,
      compare_at_price: n % 4 === 0 ? `${amount + 500}.00` : n % 4 === 1 ? '0.00' : null,
      available: n % 6 !== 5,
    });
    return {
      id: 7_000_000_000_001 + n,
      title: n === 5 ? 'Café shirt' : `Fixture product ${n + 1}`,
      handle: `fixture-product-${n + 1}`,
      body_html:
        n === 5
          ? '<p>Made up for tests.</p><ul><li>Lawn</li><li>Cotton</li></ul><img src="https://tracker.test/pixel.gif">' +
            `<img src="${IMAGES.description}" alt="Lawn swatch">`
          : '<p>Made up for tests.</p>',
      created_at: `2026-${two(1 + (n % 12))}-15T10:00:00+05:00`,
      published_at: `2026-${two(1 + (n % 12))}-16T10:00:00+05:00`,
      vendor: ['Fixture Store', 'Kasur Looms', 'Indus Threads'][n % 3],
      product_type: n % 2 === 0 ? 'Shirt' : 'Scarf',
      tags: n % 5 === 0 ? ['fixture', 'summer'] : ['fixture'],
      options: [{ name: 'Size', position: 1, values: twoSizes ? ['M', 'L'] : ['M'] }],
      images:
        n < 4
          ? [
              {
                id: 6_000 + n,
                src: [IMAGES.cors, IMAGES.noCors, IMAGES.fetchOnly, IMAGES.elsewhere][n],
                position: 1,
              },
            ]
          : [],
      variants: twoSizes
        ? [
            variant(8_000_000_000_001 + n, 'M', price),
            variant(8_100_000_000_001 + n, 'L', price + 400),
          ]
        : [variant(8_000_000_000_001 + n, 'M', price)],
    };
  },
);

/**
 * The made-up store's collections, as `collections.json` lists them: as many as `/meta.json`
 * reports. The counts are the store's own and needn't match what a collection lists (F6 step 1).
 */
export const FIXTURE_COLLECTIONS = [
  {
    handle: 'shirts',
    title: 'Shirts',
    description: '<p>Soft lawn.</p><p>=Cool in summer</p>',
    products_count: 42,
    products: [5, 4, 3, 2, 1],
  },
  { handle: 'all', title: 'All products', products_count: 0, products: [] },
  { handle: 'gifts', title: 'Gifts', products_count: 7, products: [] },
].map(({ products, ...collection }, n) => ({
  id: 500_000_000_001 + n,
  description: '',
  ...collection,
  image: null,
  published_at: '2026-01-02T03:04:05-05:00',
  // Fixture product numbers, in the collection's own order.
  listed: products,
}));

const COLLECTION_PRODUCTS = /^\/collections\/([^/]+)\/products\.json$/;
const PRODUCT_JS = /^\/products\/([^/]+)\.js$/;

/**
 * A product's `.js`, as Shopify writes it (F5 enrichment, D78): integer prices, a barcode (product 1
 * only; an empty one elsewhere), `weight` in grams, which `products.json` here leaves out, and who
 * tracks the stock. Product 2's price has changed since the list was loaded.
 */
function productJs(n: number) {
  const product = FIXTURE_PRODUCTS[n];
  if (product === undefined) return null;
  return {
    id: product.id,
    handle: product.handle,
    title: product.title,
    options: product.options,
    images: [],
    variants: product.variants.map((variant) => ({
      id: variant.id,
      title: variant.title,
      option1: variant.option1,
      sku: variant.sku,
      price: Number(variant.price) * 100 + (n === 1 ? 100 : 0),
      compare_at_price:
        variant.compare_at_price === null ? null : Number(variant.compare_at_price) * 100,
      available: variant.available,
      barcode: n === 0 ? '4006381300001' : '',
      weight: 200 + n * 10,
      inventory_management: n % 2 === 0 ? 'shopify' : null,
    })),
  };
}

/** The paths of the made-up store's product list, cart and collections (F5, F6). */
export function isCatalogPath(path: string): boolean {
  return (
    path === '/products.json' ||
    path === '/cart.js' ||
    path === '/collections.json' ||
    COLLECTION_PRODUCTS.test(path) ||
    PRODUCT_JS.test(path)
  );
}

/**
 * The store's product list and cart, as the store matrix saw them (DESIGN §12.3): `products.json`
 * lets any page read it, `/cart.js` doesn't (the Dawn demo store, V135). Its collections answer as
 * the Dawn demo store's did (2026-12-15); a collection it doesn't have is a 404.
 */
function answerCatalog(
  path: string,
  page: number,
  response: ServerResponse,
  hidden: ReadonlySet<string>,
): void {
  if (path === '/cart.js') {
    // As Shopify serves it: JSON with a JavaScript type (theme-dawn-demo, 2026-12-15).
    return send(
      response,
      'text/javascript; charset=utf-8',
      JSON.stringify({ currency: 'PKR', items: [] }),
    );
  }
  const cors = { 'access-control-allow-origin': '*' };
  const productHandle = PRODUCT_JS.exec(path)?.[1];
  if (productHandle !== undefined) {
    const n = FIXTURE_PRODUCTS.findIndex((product) => product.handle === productHandle);
    // Product 7 has left the store since the list was loaded.
    const answer = n === 6 ? null : productJs(n);
    if (answer === null) return send(response, 'text/html', 'Not found', 404);
    // Shopify sends `.js` products with CORS headers (spike 13).
    return send(response, 'text/javascript; charset=utf-8', JSON.stringify(answer), 200, cors);
  }
  if (path === '/collections.json') {
    const collections = page === 1 ? FIXTURE_COLLECTIONS.map(({ listed: _, ...c }) => c) : [];
    return send(
      response,
      'application/json; charset=utf-8',
      JSON.stringify({ collections }),
      200,
      cors,
    );
  }
  const handle = COLLECTION_PRODUCTS.exec(path)?.[1];
  if (handle !== undefined) {
    const collection = FIXTURE_COLLECTIONS.find((c) => c.handle === handle);
    if (collection === undefined || hidden.has(handle)) {
      return send(response, 'text/html', 'Not found', 404);
    }
    const products = page === 1 ? collection.listed.map((n) => FIXTURE_PRODUCTS[n - 1]) : [];
    return send(
      response,
      'application/json; charset=utf-8',
      JSON.stringify({ products }),
      200,
      cors,
    );
  }
  const products = page === 1 ? FIXTURE_PRODUCTS : [];
  return send(response, 'application/json; charset=utf-8', JSON.stringify({ products }), 200, cors);
}

/**
 * A store whose `products.json` comes back empty although it reports products (store matrix, R204):
 * its Storefront API, sitemap and each product's `.js` still answer (F5-FB).
 */
export const HIDDEN_COUNT = 60;

const SITEMAP_NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

function hiddenProduct(n: number) {
  return {
    id: `gid://shopify/Product/${9_000 + n}`,
    handle: `hidden-product-${n}`,
    title: `Hidden product ${n}`,
    tags: [],
    options: [{ name: 'Size', optionValues: [{ name: 'M' }] }],
    images: { nodes: [] },
    variants: {
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: [
        {
          id: `gid://shopify/ProductVariant/${19_000 + n}`,
          title: 'M',
          barcode: `00000000${n}`,
          price: { amount: '15.0', currencyCode: 'CAD' },
          // Part grams, as a live store gave them (docs/qa/m2-fallback-live.md): left blank.
          weight: 35.27,
          weightUnit: 'GRAMS',
          compareAtPrice: null,
          selectedOptions: [{ name: 'Size', value: 'M' }],
        },
      ],
    },
  };
}

/** The hidden store's catalog, by path; `body` is a POST's JSON. */
function answerHidden(path: string, port: number, body: string, response: ServerResponse): void {
  const origin = `http://${STORES.hidden}:${port}`;
  switch (path) {
    case '/cart.js':
      return send(response, 'text/javascript; charset=utf-8', JSON.stringify({ currency: 'PKR' }));
    case '/products.json':
      return send(response, 'application/json; charset=utf-8', JSON.stringify({ products: [] }));
    case `/api/${STOREFRONT_API_VERSION}/graphql.json`: {
      const variables = (JSON.parse(body) as { variables: { first: number; after: string | null } })
        .variables;
      const from = variables.after === null ? 0 : Number(variables.after);
      const count = Math.max(0, Math.min(variables.first, HIDDEN_COUNT - from));
      const nodes = Array.from({ length: count }, (_, i) => hiddenProduct(from + i + 1));
      return send(
        response,
        'application/json; charset=utf-8',
        JSON.stringify({
          data: {
            products: {
              pageInfo: {
                hasNextPage: from + count < HIDDEN_COUNT,
                endCursor: String(from + count),
              },
              nodes,
            },
          },
          extensions: { cost: { requestedQueryCost: variables.first * 10 } },
        }),
        200,
        { 'x-shopify-api-version': STOREFRONT_API_VERSION },
      );
    }
    case '/sitemap.xml':
      return send(
        response,
        'application/xml; charset=utf-8',
        `<?xml version="1.0" encoding="UTF-8"?><sitemapindex ${SITEMAP_NS}><sitemap><loc>${origin}/sitemap_products_1.xml?from=1&amp;to=60</loc></sitemap></sitemapindex>`,
      );
    case '/sitemap_products_1.xml': {
      const urls = Array.from(
        { length: HIDDEN_COUNT },
        (_, n) => `<url><loc>${origin}/products/hidden-product-${n + 1}</loc></url>`,
      ).join('');
      return send(
        response,
        'application/xml; charset=utf-8',
        `<?xml version="1.0" encoding="UTF-8"?><urlset ${SITEMAP_NS}><url><loc>${origin}/</loc></url>${urls}</urlset>`,
      );
    }
  }
  const n = Number(/^\/products\/hidden-product-(\d+)\.js$/.exec(path)?.[1] ?? NaN);
  if (Number.isInteger(n) && n >= 1 && n <= HIDDEN_COUNT) {
    return send(
      response,
      'text/javascript; charset=utf-8',
      JSON.stringify({
        id: 9_000 + n,
        handle: `hidden-product-${n}`,
        title: `Hidden product ${n}`,
        tags: [],
        options: [{ name: 'Size', position: 1, values: ['M'] }],
        images: [],
        variants: [{ id: 19_000 + n, title: 'M', option1: 'M', price: 1500, available: true }],
      }),
    );
  }
  return send(response, 'text/plain', 'Not found', 404);
}

/** The password template's form, as Shopify's Liquid `form` tag documents its output. */
const PASSWORD_FORM =
  '<form method="post" action="/password" id="login_form" accept-charset="UTF-8" ' +
  'class="storefront-password-form"><input type="hidden" name="form_type" ' +
  'value="storefront_password" /><input type="hidden" name="utf8" value="✓" />' +
  '<input type="password" name="password" /></form>';

/** One store host per answer (store matrix and §5.4). Any other host: 404, as on a plain site. */
export const STORES = {
  online: 'shop.test',
  /** Reports products, lists none in `products.json` (R204). */
  hidden: 'hidden.test',
  hydrogen: 'hydrogen.test',
  password: 'password.test',
  locked: 'locked.test',
  /** Closed, yet `/meta.json` still answers with the store's details (store matrix row 6). */
  closed: 'closed.test',
  challenge: 'challenge.test',
  blocked: 'blocked.test',
  limited: 'limited.test',
  moved: 'moved.test',
  /** Has a home page, a product page and a collection page that sends visitors elsewhere (F4). */
  apps: 'apps.test',
} as const;

/** The addresses the panel asks for to look for apps on a store's other pages (F4). */
export const isAppPage = (path: string): boolean =>
  path === '/' || /^\/(?:products|collections)\/[^/.]+$/.test(path);

export interface SeenRequest {
  host: string;
  path: string;
  cookie: string | undefined;
  referer: string | undefined;
}

export interface PageServer {
  url(host: string, path: string): string;
  /**
   * Requests for `/meta.json`, the home page, the address `moved.test` points to, the online
   * store's `/products.json`, `/cart.js` and collections, and pictures, oldest first; and the
   * apps store's other pages (F4): `isAppPage` tells them.
   */
  seen: SeenRequest[];
  /** Holds the host's answers at `path` (by default `/meta.json`) until the returned function is called. */
  hold(host: string, path?: string): () => void;
  /** The online store stops publishing a collection: its products answer 404 from now on. */
  hideCollection(handle: string): void;
  close(): Promise<void>;
}

function send(
  response: ServerResponse,
  type: string,
  body: Buffer | string,
  status = 200,
  headers: Record<string, string> = {},
): void {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers });
  response.end(body);
}

function answerMeta(host: string, port: number, response: ServerResponse): void {
  switch (host) {
    case STORES.online:
    case STORES.apps:
    case STORES.closed:
      return send(response, 'application/json; charset=utf-8', JSON.stringify(FIXTURE_META), 200, {
        'powered-by': 'Shopify',
        'access-control-allow-origin': '*',
      });
    case STORES.hidden:
      return send(
        response,
        'application/json; charset=utf-8',
        JSON.stringify({
          ...FIXTURE_META,
          domain: STORES.hidden,
          url: `https://${STORES.hidden}`,
          published_products_count: HIDDEN_COUNT,
        }),
        200,
        { 'powered-by': 'Shopify' },
      );
    case STORES.hydrogen:
      return send(response, 'text/html', '<h1>Not found</h1>', 404, {
        'powered-by': 'Shopify, Oxygen, Hydrogen',
      });
    case STORES.password:
      return send(
        response,
        'text/html; charset=utf-8',
        `<html><body>${PASSWORD_FORM}</body></html>`,
      );
    case STORES.locked:
      return send(response, 'text/plain', '', 302, { location: '/password' });
    case STORES.challenge:
      return send(response, 'text/html', '<title>Just a moment...</title>', 403, {
        'cf-mitigated': 'challenge',
      });
    case STORES.blocked:
      return send(response, 'text/plain', 'Security rejection', 430);
    case STORES.limited:
      return send(response, 'text/plain', 'Too many requests', 429, { 'retry-after': '600' });
    case STORES.moved:
      return send(response, 'text/plain', '', 301, {
        location: `http://other.test:${port}/meta-target`,
      });
    default:
      return send(response, 'text/plain', 'Not found', 404);
  }
}

export async function startPageServer(): Promise<PageServer> {
  const sockets = new Set<Socket>();
  const seen: SeenRequest[] = [];
  const held = new Map<string, Promise<void>>();
  const hiddenCollections = new Set<string>();
  let port = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const address = new URL(request.url ?? '/', 'http://localhost');
    const path = address.pathname;
    const host = (request.headers.host ?? '').replace(/:\d+$/, '');
    const catalog = host === STORES.online && isCatalogPath(path);
    // Pictures, the store's and other hosts': recorded, to check what each request carried. The
    // store page's own theme files under `/cdn/shop/t/` are the page's, not ours: not recorded.
    const picture =
      path.startsWith('/cdn/shop/files/') || host === 'img.test' || host === 'tracker.test';
    if (picture) {
      seen.push({ host, path, cookie: request.headers.cookie, referer: request.headers.referer });
      if (host !== STORES.online || !path.endsWith('.png')) {
        return send(response, 'text/plain', 'Not found', 404);
      }
      // An `<img>` asks for images first; the panel's own read asks for anything. (Over plain
      // http Chrome sends no `Sec-Fetch-Dest` to tell them apart.)
      if (path === IMAGES.fetchOnly && (request.headers.accept ?? '').startsWith('image/')) {
        return send(response, 'text/plain', 'Hotlinking refused', 403);
      }
      const cors: Record<string, string> =
        path === IMAGES.noCors || path === IMAGES.fetchOnly
          ? {}
          : { 'access-control-allow-origin': '*' };
      return send(response, 'image/png', PNG, 200, cors);
    }
    const hidden = host === STORES.hidden && path !== '/meta.json' && !path.endsWith('.html');
    const appPage = host === STORES.apps && isAppPage(path);
    if (
      path === '/meta.json' ||
      path === '/meta-target' ||
      path === '/' ||
      catalog ||
      hidden ||
      appPage
    ) {
      seen.push({ host, path, cookie: request.headers.cookie, referer: request.headers.referer });
    }
    if (hidden && path !== '/') {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      request.on('end', () => answerHidden(path, port, body, response));
      return;
    }
    if (catalog) {
      const page = Number(address.searchParams.get('page'));
      void (held.get(`${host}${path}`) ?? Promise.resolve()).then(() =>
        answerCatalog(path, page, response, hiddenCollections),
      );
      return;
    }
    if (appPage && path === '/collections/shirts') {
      return send(response, 'text/plain', '', 302, { location: '/collections/elsewhere' });
    }
    if (path === '/meta-target') return send(response, 'application/json', '{}');
    if (path === '/meta.json') {
      void (held.get(`${host}${path}`) ?? Promise.resolve()).then(() =>
        answerMeta(host, port, response),
      );
      return;
    }
    // Never answered: the page that loads it stays "loading" (closed with the server).
    if (path === '/hang') return;
    if (path === '/doc.pdf') return send(response, 'application/pdf', PDF);
    const named: Record<string, string> = {
      '/': 'home.html',
      '/admin/products': 'admin.html',
      '/password': 'password.html',
      ...(host === STORES.apps ? { '/products/tee': 'product.html' } : {}),
    };
    // Password pages other than a theme's: Shopify's generic one, and one without Shopify's marks.
    const ownPassword: Record<string, string> = {
      [STORES.closed]: 'password-generic.html',
      [STORES.locked]: 'password-unmarked.html',
    };
    const name =
      (path === '/password' ? ownPassword[host] : undefined) ?? named[path] ?? path.slice(1);
    if (!/^[a-z-]+\.html$/.test(name)) return send(response, 'text/plain', 'Not found', 404);
    let body: Buffer;
    try {
      body = readFileSync(resolve(PAGES, name));
    } catch {
      return send(response, 'text/plain', 'Not found', 404);
    }
    send(response, 'text/html; charset=utf-8', body);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
  return {
    url: (host, path) => `http://${host}:${port}${path}`,
    seen,
    hideCollection: (handle) => {
      hiddenCollections.add(handle);
    },
    hold: (host, path = '/meta.json') => {
      const key = `${host}${path}`;
      let release = (): void => undefined;
      held.set(key, new Promise<void>((done) => (release = done)));
      return () => {
        held.delete(key);
        release();
      };
    },
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      }),
  };
}
