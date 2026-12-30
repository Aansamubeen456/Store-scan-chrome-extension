// The products of a store without the Online Store (SRS B5 S4, F5-FB; docs/DESIGN.md §6.3, §6.6; R209):
// one job that tries the Storefront API once and then the sitemap. Against a real IndexedDB, Web Locks
// and XML parser, and a made-up store.
import { describe, expect, it, vi } from 'vitest';
import type { CatalogJobs } from '../../src/app/catalog';
import { askOf } from '../../src/core/catalog/asking';
import type { JobRecord } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { getProductsSnapshot } from '../../src/db/catalog';
import { getJob } from '../../src/db/jobs';
import { madeUpStore, type MadeUpStore } from './made-up-store';
import {
  catalogJobs,
  json,
  newestJob,
  NOT_FOUND,
  ORIGIN,
  present,
  stopped,
  STORE_KEY,
  testDb,
} from './support';

const test = testDb();

const FAILED: Outcome = { kind: 'failed', last: 'server-error' };

async function begin(store: MadeUpStore): Promise<{ catalog: CatalogJobs; job: JobRecord }> {
  const catalog = catalogJobs(test, store.request);
  await catalog.start(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: null, headless: true },
    clampSettings({ keepHistory: true }),
  );
  const job = await newestJob(test.db);
  return { catalog, job: await stopped(test.db, job.id) };
}

async function ended(catalog: CatalogJobs, job: JobRecord): Promise<JobRecord> {
  await catalog.resume(job.id);
  return vi.waitFor(async () => {
    const now = present(await getJob(test.db, job.id));
    expect(['completed', 'completed_with_gaps', 'failed']).toContain(now.state);
    return now;
  });
}

const snapshotOf = (job: JobRecord) => getProductsSnapshot(test.db, job.snapshotId ?? '');

/** Handles the made-up store has no `.js` for: named by the sitemap, answered 404. */
const named = (count: number) => Array.from({ length: count }, (_, n) => `only-named-${n + 1}`);

describe('a store without the Online Store (SRS B5 S4)', () => {
  it('[F5-FB] its Storefront API answers: the products come from there, and nothing else is asked', async () => {
    const store = madeUpStore({ products: 8 });
    const { job } = await begin(store);
    expect(job.state).toBe('completed');
    expect(store.asked).toEqual(['graphql#0']);
    expect(await snapshotOf(job)).toMatchObject({
      status: 'complete',
      source: ['storefront-graphql'],
      report: { received: 8 },
    });
  });

  it('[F5-FB] its size isn’t known: with more than one page it asks before it goes on', async () => {
    const store = madeUpStore({ products: 25 });
    const { catalog, job } = await begin(store);
    expect(job).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(askOf(job.cursor)).toMatchObject({ unit: 'pages', requests: null });
    expect((await ended(catalog, job)).state).toBe('completed');
    expect(await snapshotOf(job)).toMatchObject({ report: { received: 25 } });
  });

  it('[F5-FB] no Storefront API: one try, then the sitemap, in the same job', async () => {
    const answers: Outcome[] = [
      FAILED,
      NOT_FOUND,
      { kind: 'refused' },
      { kind: 'redirected' } as Outcome,
      // It answers and lists nothing: its products may only be elsewhere (P1).
      json({ data: { products: { nodes: [], pageInfo: { hasNextPage: false } } } }),
    ];
    for (const answer of answers) {
      const store = madeUpStore({ products: 4 });
      const once: unknown[] = [];
      const { request } = store;
      store.request = (url, options) => {
        if (options.jsonBody !== undefined) once.push(options.once);
        return request(url, options);
      };
      store.script('graphql#0', answer);
      const { job } = await begin(store);
      expect(job.state, answer.kind).toBe('completed');
      expect(store.asked.slice(0, 4)).toEqual([
        'graphql#0',
        '/cart.js',
        '/sitemap.xml',
        '/sitemap_products_1.xml',
      ]);
      expect(once).toEqual([true]);
      expect(await snapshotOf(job)).toMatchObject({
        status: 'complete',
        source: ['product.js'],
        report: { received: 4 },
      });
    }
  });

  it('[F5-FB] neither gives a product’s details: after three it stops, and says so', async () => {
    const store = madeUpStore({ products: 0, files: [named(60)] });
    store.script('graphql#0', NOT_FOUND);
    const { job } = await begin(store);
    expect(job).toMatchObject({ state: 'failed', stateReason: 'headless-unavailable' });
    expect(store.asked.filter((key) => key.endsWith('.js') && key !== '/cart.js')).toHaveLength(3);
    // What failed is kept, the API's failure too.
    expect(job.errorSummary.countsByReason).toEqual({ 'not-available': 4 });
    expect(await snapshotOf(job)).toBeNull();

    // No sitemap to read, or one that names no product: the same.
    for (const files of [[], [[]]]) {
      const bare = madeUpStore({ files });
      bare.script('graphql#0', NOT_FOUND);
      expect((await begin(bare)).job).toMatchObject({
        state: 'failed',
        stateReason: 'headless-unavailable',
      });
    }
  });

  it('[F5-FB] one of the first three is enough to go on', async () => {
    const files = [[...named(2), 'product-1', 'product-2', 'product-3']];
    const store = madeUpStore({ files });
    store.script('graphql#0', FAILED);
    const { job } = await begin(store);
    expect(job.state).toBe('completed_with_gaps');
    expect((await snapshotOf(job))?.report).toMatchObject({ received: 3, failedProducts: 2 });
  });

  it('[D37] paused between the two, it goes on to the sitemap and doesn’t try the API again', async () => {
    for (const key of ['/cart.js', '/sitemap.xml', '/products/product-2.js']) {
      const store = madeUpStore({ products: 4 });
      store.script('graphql#0', FAILED);
      store.script(key, { kind: 'offline' });
      const { catalog, job } = await begin(store);
      expect(job, key).toMatchObject({ state: 'paused', stateReason: 'offline' });
      expect((await ended(catalog, job)).state, key).toBe('completed');
      expect(store.asked.filter((asked) => asked === 'graphql#0')).toHaveLength(1);
      expect(await snapshotOf(job)).toMatchObject({ report: { received: 4 } });
    }
  });

  it('[F5] a store that stops us at the API isn’t asked for its sitemap', async () => {
    const store = madeUpStore();
    store.script('graphql#0', { kind: 'blocked' });
    const { job } = await begin(store);
    expect(job).toMatchObject({ state: 'failed', stateReason: 'stopped-by-store' });
    expect(store.asked).toEqual(['graphql#0']);
  });
});
