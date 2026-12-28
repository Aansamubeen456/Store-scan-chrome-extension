// F5's fallback loads as jobs, against a real IndexedDB, real Web Locks and the panel's real XML
// parser, with a made-up store answering through a fake request function (SRS F5-FB; docs/DESIGN.md
// §5.3, §6.2, §6.3, §6.6). Every value here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { CatalogJobs, type CatalogDeps, type CatalogStart } from '../../src/app/catalog';
import { JobEngine } from '../../src/app/jobs';
import { askOf } from '../../src/core/catalog/fallback';
import type { JobRecord, JobState } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings, type Settings } from '../../src/core/settings/schema';
import { getCatalogSnapshot, sitemapItemsFrom, snapshotRowsInOrder } from '../../src/db/catalog';
import { getJob } from '../../src/db/jobs';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { DB_NAME } from '../../src/db/schema';
import { readSitemapXml } from '../../src/panel/dom/xml';

const ORIGIN = 'https://shop.example';
const STORE_KEY = 'shop.example';
const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

let db: StoreScanDb;
const closers: (() => void)[] = [];

beforeEach(async () => {
  const opened = await openForStartup({
    onBlocked: () => undefined,
    onClosedForUpgrade: () => undefined,
    onTerminated: () => undefined,
  });
  if (opened.kind !== 'ready') throw new Error(`database: ${opened.kind}`);
  db = opened.db;
});

afterEach(async () => {
  for (const close of closers.splice(0)) close();
  db.close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

const json = (value: unknown): Outcome => ({ kind: 'json', value, poweredBy: null });

/** A product node as Storefront GraphQL sends it, with `variants` of them on this page. */
function graphqlNode(n: number, variants: number, more: boolean, currencyCode = 'CAD') {
  return {
    id: `gid://shopify/Product/${n}`,
    handle: `product-${n}`,
    title: `Product ${n}`,
    tags: [],
    options: [{ name: 'Size', optionValues: [{ name: 'M' }] }],
    images: { nodes: [] },
    variants: {
      pageInfo: { hasNextPage: more, endCursor: more ? `v${variants}` : null },
      nodes: Array.from({ length: variants }, (_, v) => graphqlVariant(n, v, currencyCode)),
    },
  };
}

function graphqlVariant(n: number, v: number, currencyCode = 'CAD') {
  return {
    id: `gid://shopify/ProductVariant/${n * 1_000 + v}`,
    title: 'M',
    price: { amount: '10.0', currencyCode },
    compareAtPrice: null,
    selectedOptions: [{ name: 'Size', value: 'M' }],
  };
}

interface FakeStore {
  /** GraphQL: each product's variant count (1 if not listed) and currency. */
  products: number;
  variants: Map<number, number>;
  currencies: Map<number, string>;
  /** What a query of `first` products costs. */
  cost(first: number): number;
  /** The sitemap's handles; a handle not in `gone` has a `.js`. */
  handles: string[];
  gone: Set<string>;
  answers: Map<string, Outcome>;
  /** Every request, as `POST products 10`, `POST variants`, or the path asked for. */
  asked: string[];
  bodies: Record<string, unknown>[];
  request: NonNullable<CatalogDeps['request']>;
}

function fakeStore(products: number): FakeStore {
  const store: FakeStore = {
    products,
    variants: new Map(),
    currencies: new Map(),
    cost: (first) => first * 10,
    handles: Array.from({ length: products }, (_, n) => `product-${n + 1}`),
    gone: new Set(),
    answers: new Map(),
    asked: [],
    bodies: [],
    request: async (url, options) => {
      if (options.signal?.aborted === true) return { kind: 'cancelled' };
      const address = new URL(url);
      const path = address.pathname;
      if (path === '/cart.js') return json({ currency: 'PKR', items: [] });
      if (options.jsonBody !== undefined) {
        const body = JSON.parse(options.jsonBody) as {
          query: string;
          variables: Record<string, unknown>;
        };
        store.bodies.push(body.variables);
        return answerGraphql(store, body.query, body.variables);
      }
      store.asked.push(path);
      const answer = store.answers.get(path);
      if (answer !== undefined) return answer;
      if (path === '/sitemap.xml') {
        return {
          kind: 'xml',
          text: `<sitemapindex ${NS}><sitemap><loc>${ORIGIN}/sitemap_products_1.xml?from=1&amp;to=9</loc></sitemap><sitemap><loc>${ORIGIN}/sitemap_pages_1.xml</loc></sitemap></sitemapindex>`,
        };
      }
      if (path === '/sitemap_products_1.xml') {
        const urls = store.handles
          .map((handle) => `<url><loc>${ORIGIN}/products/${handle}</loc></url>`)
          .join('');
        return {
          kind: 'xml',
          text: `<urlset ${NS}><url><loc>${ORIGIN}/</loc></url>${urls}</urlset>`,
        };
      }
      const handle = /^\/products\/(.+)\.js$/.exec(path)?.[1];
      if (handle !== undefined && !store.gone.has(handle)) {
        const n = Number(handle.replace('product-', ''));
        return json({
          id: n,
          handle,
          title: `Product ${n}`,
          tags: [],
          options: [{ name: 'Size', position: 1, values: ['M'] }],
          images: [],
          variants: [{ id: n * 10, title: 'M', option1: 'M', price: 1500, available: true }],
        });
      }
      return { kind: 'not-available', status: 404, poweredBy: null };
    },
  };
  return store;
}

/** The made-up store's Storefront GraphQL: products by cursor, and a product's further variants. */
function answerGraphql(
  store: FakeStore,
  query: string,
  variables: Record<string, unknown>,
): Outcome {
  if (query.startsWith('query StoreScanVariants')) {
    store.asked.push('POST variants');
    const n = Number(String(variables.id).replace('gid://shopify/Product/', ''));
    const total = store.variants.get(n) ?? 1;
    const from = Number(String(variables.after).slice(1));
    const count = Math.min(250, total - from);
    return json({
      data: {
        product: {
          variants: {
            pageInfo: { hasNextPage: from + count < total, endCursor: `v${from + count}` },
            nodes: Array.from({ length: count }, (_, v) =>
              graphqlVariant(n, from + v, store.currencies.get(n)),
            ),
          },
        },
      },
    });
  }
  const first = Number(variables.first);
  store.asked.push(`POST products ${first}`);
  const answer = store.answers.get('graphql');
  if (answer !== undefined) return answer;
  const from = variables.after === null ? 0 : Number(variables.after);
  const count = Math.max(0, Math.min(first, store.products - from));
  const nodes = Array.from({ length: count }, (_, i) => {
    const n = from + i + 1;
    const total = store.variants.get(n) ?? 1;
    return graphqlNode(n, Math.min(100, total), total > 100, store.currencies.get(n));
  });
  return json({
    data: {
      products: {
        pageInfo: { hasNextPage: from + count < store.products, endCursor: String(from + count) },
        nodes,
      },
    },
    extensions: { cost: { requestedQueryCost: store.cost(first) } },
  });
}

function setup(store: FakeStore): CatalogJobs {
  const engine = new JobEngine({ db, extensionVersion: '0.0.1' });
  const catalog = new CatalogJobs(engine, {
    db,
    access: { hasEnded: () => false } as Pick<ClickAccess, 'hasEnded'>,
    extensionVersion: '0.0.1',
    parseSitemap: readSitemapXml,
    request: store.request,
    pinCeiling: () => () => undefined,
  });
  closers.push(() => {
    catalog.close();
    engine.close();
  });
  return catalog;
}

const STOPPED: readonly JobState[] = [
  'paused',
  'completed',
  'completed_with_gaps',
  'failed',
  'cancelled',
];

async function stopped(jobId: string): Promise<JobRecord> {
  return vi.waitFor(
    async () => {
      const job = await getJob(db, jobId);
      if (job === null || !STOPPED.includes(job.state)) throw new Error('still going');
      return job;
    },
    { timeout: 5_000, interval: 10 },
  );
}

async function start(
  catalog: CatalogJobs,
  input: Omit<CatalogStart, 'storeKey' | 'origin' | 'prefix'> & { prefix?: string },
  settings: Partial<Settings> = {},
): Promise<JobRecord> {
  const result = await catalog.start(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', ...input },
    clampSettings({ keepHistory: true, ...settings }),
  );
  expect(result.kind).toBe('running');
  const [job] = await db
    .getAllFromIndex('jobs', 'storeKey', STORE_KEY)
    .then((jobs) => jobs.sort((a, b) => b.createdAt - a.createdAt));
  if (job === undefined) throw new Error('no job');
  return job;
}

describe('Storefront GraphQL load (SRS F5-FB (a))', () => {
  it('[F5] [D40] sizes each page from the cost the store reports, and takes the currency it gives', async () => {
    const store = fakeStore(42);
    const catalog = setup(store);
    const job = await start(catalog, { reported: 42, reader: 'storefront-graphql' });
    expect((await stopped(job.id)).state).toBe('completed');

    // 10 products cost 100: the next page doubles, then doubles again (§6.3).
    expect(store.asked).toEqual(['POST products 10', 'POST products 20', 'POST products 40']);
    expect(store.bodies.every((body) => body.country === null)).toBe(true);
    const snapshot = await getCatalogSnapshot(db, job.snapshotId ?? '');
    expect(snapshot).toMatchObject({
      status: 'complete',
      source: ['storefront-graphql'],
      currency: 'CAD',
      currencyConfirmed: true,
      report: { received: 42, reported: 42, pagesRead: 3, otherCurrency: 0, stop: 'last-page' },
    });
    const rows = await snapshotRowsInOrder(db, job.snapshotId ?? '');
    expect(rows.map((row) => row.productId)).toEqual(
      Array.from({ length: 42 }, (_, n) => String(n + 1)),
    );
    expect(rows.every((row) => row.source === 'storefront-graphql')).toBe(true);
  });

  it('[D40] names the visit’s market when the load is for the prefix being viewed', async () => {
    const store = fakeStore(3);
    const catalog = setup(store);
    const job = await start(catalog, {
      prefix: '/en-fr/',
      reported: 3,
      reader: 'storefront-graphql',
      market: { country: 'FR', language: 'EN' },
    });
    expect((await stopped(job.id)).state).toBe('completed');
    expect(store.bodies[0]).toMatchObject({ country: 'FR', language: 'EN' });
  });

  it('[F5] asks before going past 50 requests; Continue finishes the load', async () => {
    const store = fakeStore(600);
    // 10 products cost 900: pages stay at 10, so 600 products need 60 requests.
    store.cost = (first) => first * 90;
    const catalog = setup(store);
    const job = await start(catalog, { reported: 600, reader: 'storefront-graphql' });
    const paused = await stopped(job.id);
    expect(paused).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(store.asked).toEqual(['POST products 10']);
    expect(askOf(paused.cursor)).toMatchObject({ unit: 'pages', requests: 59, perRequest: 10 });
    // The first page is saved and shown while the load waits.
    expect(await getCatalogSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      status: 'in-progress',
      report: { received: 10 },
    });

    expect((await catalog.resume(job.id)).kind).toBe('running');
    expect((await stopped(job.id)).state).toBe('completed');
    expect(store.asked).toHaveLength(60);
    expect(await getCatalogSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      status: 'complete',
      report: { received: 600 },
    });
  });

  it('[F5] [F14] asks at the user’s own number of requests, as it was when the job started', async () => {
    const store = fakeStore(40);
    store.cost = (first) => first * 90;
    const catalog = setup(store);
    const input: Parameters<typeof start>[1] = { reported: 40, reader: 'storefront-graphql' };
    // 4 pages of 10: within 4, one too many for 3, and 0 always asks once the number is known.
    const within = await start(catalog, input, { askBeforeRequests: 4 });
    expect((await stopped(within.id)).state).toBe('completed');
    for (const askBeforeRequests of [3, 0]) {
      store.asked.length = 0;
      const job = await start(catalog, input, { askBeforeRequests });
      expect((await stopped(job.id)).stateReason).toBe('needs-approval');
      expect(store.asked).toHaveLength(1);
      await catalog.cancel(job.id);
    }
  });

  it('[F5] reads a product’s variants past 100 by its own cursor, and leaves out another currency', async () => {
    const store = fakeStore(3);
    store.variants.set(2, 130);
    store.currencies.set(3, 'EUR');
    const catalog = setup(store);
    const job = await start(catalog, { reported: 3, reader: 'storefront-graphql' });
    expect((await stopped(job.id)).state).toBe('completed_with_gaps');
    expect(store.asked).toEqual(['POST products 10', 'POST variants']);
    const snapshot = await getCatalogSnapshot(db, job.snapshotId ?? '');
    expect(snapshot).toMatchObject({
      currency: 'CAD',
      report: { received: 2, otherCurrency: 1, variantsUnread: [] },
    });
    const rows = await snapshotRowsInOrder(db, job.snapshotId ?? '');
    const record = await db.get('productRecords', rows[1]?.hash ?? '');
    expect(record?.product.variants).toHaveLength(130);
  });

  it('[F5] a first page that keeps failing leaves nothing saved', async () => {
    const store = fakeStore(5);
    store.answers.set('graphql', { kind: 'failed', last: 'server-error' });
    const catalog = setup(store);
    const job = await start(catalog, { reported: 5, reader: 'storefront-graphql' });
    expect(await stopped(job.id)).toMatchObject({
      state: 'failed',
      stateReason: 'graphql-unavailable',
    });
    expect(await getCatalogSnapshot(db, job.snapshotId ?? '')).toBeNull();
  });
});

describe('sitemap load (SRS F5-FB (b))', () => {
  it('[F5] reads the index, the product file, then each product’s .js; a product gone is counted', async () => {
    const store = fakeStore(5);
    store.gone.add('product-3');
    const catalog = setup(store);
    const job = await start(catalog, { reported: 5, reader: 'sitemap' });
    expect((await stopped(job.id)).state).toBe('completed_with_gaps');

    // The pages file and the home page are skipped (§6.6).
    expect(store.asked).toEqual([
      '/sitemap.xml',
      '/sitemap_products_1.xml',
      '/products/product-1.js',
      '/products/product-2.js',
      '/products/product-3.js',
      '/products/product-4.js',
      '/products/product-5.js',
    ]);
    const snapshot = await getCatalogSnapshot(db, job.snapshotId ?? '');
    expect(snapshot).toMatchObject({
      status: 'incomplete',
      source: ['product.js'],
      currency: 'PKR',
      report: { received: 4, listed: 5, failedProducts: 1, stop: 'last-page' },
    });
    const rows = await snapshotRowsInOrder(db, job.snapshotId ?? '');
    expect(rows.map((row) => row.productId)).toEqual(['1', '2', '4', '5']);
    const record = await db.get('productRecords', rows[0]?.hash ?? '');
    // Minor units, written with two decimals: no `products.json` price to learn from (§6.2).
    expect(record?.product.variants[0]?.price).toBe('15.00');
    const items = await sitemapItemsFrom(db, job.id, 0);
    expect(items.map((item) => item.status)).toEqual([
      'saved',
      'saved',
      'failed',
      'saved',
      'saved',
    ]);
    expect(items[2]).toMatchObject({ handle: 'product-3', reason: 'not-available' });
  });

  it('[F5] asks with the exact count above 50 requests; Continue finishes the load', async () => {
    const store = fakeStore(60);
    const catalog = setup(store);
    const job = await start(catalog, { reported: 60, reader: 'sitemap' });
    const paused = await stopped(job.id);
    expect(paused).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(askOf(paused.cursor)).toMatchObject({ unit: 'products', requests: 60 });
    expect(store.asked).toEqual(['/sitemap.xml', '/sitemap_products_1.xml']);

    expect((await catalog.resume(job.id)).kind).toBe('running');
    expect((await stopped(job.id)).state).toBe('completed');
    expect(await getCatalogSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      status: 'complete',
      report: { received: 60, listed: 60 },
    });
  });

  it('[F5] a sitemap that isn’t XML leaves nothing saved', async () => {
    const store = fakeStore(5);
    store.answers.set('/sitemap.xml', { kind: 'unexpected-answer' });
    const catalog = setup(store);
    const job = await start(catalog, { reported: 5, reader: 'sitemap' });
    expect(await stopped(job.id)).toMatchObject({
      state: 'failed',
      stateReason: 'sitemap-unavailable',
    });
    expect(await getCatalogSnapshot(db, job.snapshotId ?? '')).toBeNull();
  });
});
