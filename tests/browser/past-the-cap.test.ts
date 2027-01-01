// Products past the most Shopify lists in one place (SRS F5-FB "Page cap reached"; docs/DESIGN.md §6.4,
// D91): what is missing by the sitemap, then the collections or one by one. Shopify's own limit is 100
// pages; here it is 2, so that a store of 510 products is past it (`tests/unit/beyond.test.ts` has the
// real one). Against a real IndexedDB, Web Locks and XML parser, and a made-up store.
import { describe, expect, it, vi } from 'vitest';
import type { CatalogJobs } from '../../src/app/catalog';
import { askOf } from '../../src/core/catalog/asking';
import type { JobRecord } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { getProductsSnapshot, snapshotRowsInOrder } from '../../src/db/catalog';
import { getJob } from '../../src/db/jobs';
import { madeUpStore, type MadeUpStore } from './made-up-store';
import {
  catalogJobs,
  newestJob,
  NOT_FOUND,
  ORIGIN,
  present,
  stopped,
  STORE_KEY,
  testDb,
} from './support';

vi.mock('../../src/shared/limits', async (actual) => ({
  ...(await actual<typeof import('../../src/shared/limits')>()),
  PRODUCTS_PAGES_MAX: 2,
}));

const test = testDb();

const FAILED: Outcome = { kind: 'failed', last: 'server-error' };
const MORE_THAN_25_000 = 25_001;
const settings = (askBeforeRequests = 50) =>
  clampSettings({ keepHistory: true, askBeforeRequests });
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

async function begin(
  store: MadeUpStore,
  askAbove = 50,
): Promise<{ catalog: CatalogJobs; job: JobRecord }> {
  const catalog = catalogJobs(test, store.request);
  await catalog.start(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: MORE_THAN_25_000 },
    settings(askAbove),
  );
  const job = await newestJob(test.db);
  return { catalog, job: await stopped(test.db, job.id) };
}

/** Resumes a paused job and waits until it asks again, for something else, or ends. */
async function goOn(catalog: CatalogJobs, job: JobRecord): Promise<JobRecord> {
  await catalog.resume(job.id);
  return vi.waitFor(async () => {
    const now = present(await getJob(test.db, job.id));
    expect(['running', 'queued']).not.toContain(now.state);
    expect(now.state === 'paused' && now.checkpointAt === job.checkpointAt).toBe(false);
    return now;
  });
}

const snapshotOf = async (job: JobRecord) =>
  present(await getProductsSnapshot(test.db, job.snapshotId ?? ''));
/** What was asked for after the list's two pages. */
const later = (store: MadeUpStore) => store.asked.slice(store.asked.indexOf('/sitemap.xml'));

/** 510 products: ten past the 500 the list gives. Twelve collections that hold none of those. */
const large = (more: Parameters<typeof madeUpStore>[0] = {}) =>
  madeUpStore({ products: 510, collections: 12, ...more });

describe('a store with more products than its list gives (SRS F5-FB)', () => {
  it('[F5] [D91] the sitemap names the missing ones, and few are read one by one', async () => {
    const store = large();
    const { job } = await begin(store);
    expect(job).toMatchObject({ state: 'completed', progress: { done: 510, total: 510 } });
    expect(later(store)).toEqual([
      '/sitemap.xml',
      '/sitemap_products_1.xml',
      // Twelve collections would take twelve requests: the ten products take ten.
      '/collections.json#1',
      ...range(501, 510).map((n) => `/products/product-${n}.js`),
    ]);
    const snapshot = await snapshotOf(job);
    expect(snapshot).toMatchObject({
      status: 'complete',
      source: ['products.json'],
      report: {
        received: 510,
        stop: 'page-cap',
        beyond: { listed: 10, fromCollections: 0, fromProducts: 10, missing: 0, done: true },
      },
    });
    const rows = await snapshotRowsInOrder(test.db, snapshot.id);
    expect(rows.map((row) => row.productId)).toEqual(range(1, 510).map(String));
    // Each product says where it was read (P8).
    expect(rows[499]?.source).toBe('products.json');
    expect(rows[500]?.source).toBe('product.js');
  });

  it('[F5] [D91] by collection when that takes fewer requests, and no further than needed', async () => {
    const holds = [range(1, 20), range(498, 506), range(507, 510), range(1, 5)];
    const store = large({ collections: 4, holds: (n) => holds[n - 1] ?? [] });
    const { job } = await begin(store);
    expect(job.state).toBe('completed');
    expect(later(store).slice(3)).toEqual(
      [1, 2, 3].map((n) => `/collections/collection-${n}/products.json#1`),
    );
    const { report } = await snapshotOf(job);
    expect(report).toMatchObject({
      received: 510,
      // Collections overlap: that is no product listed twice.
      duplicates: 0,
      beyond: { fromCollections: 10, fromProducts: 0, missing: 0 },
    });
    const rows = await snapshotRowsInOrder(test.db, job.snapshotId ?? '');
    expect(rows[509]?.source).toBe('collection-products.json');
  });

  it('[F5] products in no collection are read one by one after that', async () => {
    const store = large({ collections: 2, holds: () => range(495, 506) });
    const { job } = await begin(store);
    expect(job.state).toBe('completed');
    expect(later(store).slice(3)).toEqual([
      '/collections/collection-1/products.json#1',
      '/collections/collection-2/products.json#1',
      ...range(507, 510).map((n) => `/products/product-${n}.js`),
    ]);
    expect((await snapshotOf(job)).report.beyond).toMatchObject({
      fromCollections: 6,
      fromProducts: 4,
      missing: 0,
    });
  });

  it('[P2] what can’t be read is counted and named', async () => {
    const store = large();
    store.script('/products/product-509.js', NOT_FOUND);
    const { job } = await begin(store);
    expect(job).toMatchObject({
      state: 'completed_with_gaps',
      errorSummary: { countsByReason: { 'not-available': 1 } },
    });
    expect(await snapshotOf(job)).toMatchObject({
      status: 'incomplete',
      report: { received: 509, beyond: { missing: 1, named: ['product-509'], done: true } },
    });

    // Two failures in a row: the store stopped serving them, and nothing more is asked.
    const failing = large();
    failing.script('/products/product-503.js', FAILED);
    failing.script('/products/product-504.js', FAILED);
    const cut = await begin(failing);
    expect(cut.job.state).toBe('completed_with_gaps');
    const { beyond } = (await snapshotOf(cut.job)).report;
    expect(beyond).toMatchObject({ fromProducts: 2, missing: 8, done: true });
    expect(beyond?.named[0]).toBe('product-503');
  });

  it('[P2] with no sitemap the collections are read, and nobody can say what is missing', async () => {
    const store = large({ collections: 2, holds: (n) => (n === 1 ? range(501, 504) : [3]) });
    store.script('/sitemap.xml', NOT_FOUND);
    const { job } = await begin(store);
    expect(job.state).toBe('completed_with_gaps');
    expect(await snapshotOf(job)).toMatchObject({
      status: 'incomplete',
      report: { received: 504, beyond: { listed: null, fromCollections: 4, missing: null } },
    });
  });

  it('[F5] exactly as many as the list gives: the sitemap shows that nothing is missing', async () => {
    const store = madeUpStore({ products: 500 });
    const { job } = await begin(store);
    expect(job.state).toBe('completed');
    expect(later(store)).toEqual(['/sitemap.xml', '/sitemap_products_1.xml']);
  });

  it('[F5-FB] each further step asks for itself, above the user’s own number of requests', async () => {
    const store = large();
    const { catalog, job } = await begin(store, 5);
    expect(job).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(askOf(job.cursor)).toMatchObject({ unit: 'beyond-list' });
    expect(await snapshotOf(job)).toMatchObject({ report: { received: 500 } });

    const again = await goOn(catalog, job);
    expect(again).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(askOf(again.cursor)).toMatchObject({ unit: 'beyond', requests: 10, products: 10 });
    expect(store.asked).not.toContain('/products/product-501.js');

    expect(await goOn(catalog, again)).toMatchObject({ state: 'completed' });
    expect((await snapshotOf(job)).report.received).toBe(510);
  });

  it('[F5] a refused collection goes on one by one; a stop by the store ends it, saying what is missing', async () => {
    const store = large({ collections: 2, holds: () => range(495, 510) });
    store.script('/collections/collection-1/products.json#1', { kind: 'refused' });
    const { job } = await begin(store);
    expect(job).toMatchObject({
      state: 'completed',
      errorSummary: { countsByReason: { refused: 1 } },
    });
    expect((await snapshotOf(job)).report.beyond).toMatchObject({ fromProducts: 10 });

    const blocked = large();
    blocked.script('/products/product-505.js', { kind: 'blocked' });
    const cut = await begin(blocked);
    expect(cut.job).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'stopped-by-store',
    });
    expect((await snapshotOf(cut.job)).report).toMatchObject({
      received: 504,
      stop: 'page-cap',
      beyond: { missing: 6, done: false },
    });
  });

  it('[D37] offline half-way it carries on where it was, and ends as if it hadn’t stopped', async () => {
    const holds = (n: number) => (n === 1 ? range(499, 505) : range(1, 3));
    for (const key of [
      '/sitemap_products_1.xml',
      '/collections.json#1',
      '/collections/collection-2/products.json#1',
      '/products/product-508.js',
    ]) {
      const store = large({ collections: 2, holds });
      store.script(key, { kind: 'offline' });
      const { catalog, job } = await begin(store);
      expect(job, key).toMatchObject({ state: 'paused', stateReason: 'offline' });
      await catalog.resume(job.id);
      await vi.waitFor(async () =>
        expect((await getJob(test.db, job.id))?.state, key).toBe('completed'),
      );
      const rows = await snapshotRowsInOrder(test.db, job.snapshotId ?? '');
      expect(rows.map((row) => row.productId)).toEqual(range(1, 510).map(String));
      expect(store.asked.filter((asked) => asked === '/products.json#1')).toHaveLength(1);
    }
  });

  it('[F5] what it couldn’t read can be checked for and read later, and the load is then whole', async () => {
    const store = large();
    store.script('/products/product-503.js', FAILED);
    store.script('/products/product-504.js', FAILED);
    const { catalog, job } = await begin(store);
    const { id, report } = await snapshotOf(job);
    expect(report.beyond).toMatchObject({ missing: 8, done: true });
    const load = { storeKey: STORE_KEY, snapshotId: id, origin: ORIGIN, prefix: '/' };
    await catalog.startCheck(load, settings());
    const check = await stopped(test.db, (await newestJob(test.db)).id);
    expect((await snapshotOf(job)).report.check).toMatchObject({ listed: 510, missing: 8 });
    await catalog.startMissed({ ...load, checkJobId: check.id }, settings());
    expect((await stopped(test.db, (await newestJob(test.db)).id)).state).toBe('completed');
    expect(await snapshotOf(job)).toMatchObject({
      status: 'complete',
      report: { received: 510, check: { missing: 0, added: 8 } },
    });
  });

  it('[F6] a single collection past the limit stops there: its order is its own', async () => {
    const store = large({ collections: 1, holds: () => range(1, 510) });
    const catalog = catalogJobs(test, store.request);
    await catalog.startCollection(
      {
        storeKey: STORE_KEY,
        origin: ORIGIN,
        prefix: '/',
        collection: { handle: 'collection-1', id: '400001' },
      },
      settings(),
    );
    const job = await stopped(test.db, (await newestJob(test.db)).id);
    expect(job.state).toBe('completed_with_gaps');
    expect(store.asked).not.toContain('/sitemap.xml');
    expect((await snapshotOf(job)).report).toMatchObject({ received: 500, stop: 'page-cap' });
  });
});
