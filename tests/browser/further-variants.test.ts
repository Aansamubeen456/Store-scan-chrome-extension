// Variants past 250 (SRS F5 step 2b; docs/DESIGN.md §6.2, §6.3): Shopify's list and `.js` stop at 250, and
// a load asks the Storefront API for the rest, taking them only when it speaks of the same market.
// Against a real IndexedDB and Web Locks, and a made-up store.
import { describe, expect, it, vi } from 'vitest';
import type { CatalogJobs } from '../../src/app/catalog';
import { askOf } from '../../src/core/catalog/asking';
import type { JobRecord } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { readSavedProduct } from '../../src/db/browse';
import { getProductsSnapshot } from '../../src/db/catalog';
import { getJob } from '../../src/db/jobs';
import { madeUpStore, type MadeUpStore } from './made-up-store';
import { catalogJobs, newestJob, ORIGIN, present, stopped, STORE_KEY, testDb } from './support';

const test = testDb();

const FAILED: Outcome = { kind: 'failed', last: 'server-error' };
const at = { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: null };
const settings = (askBeforeRequests = 50) =>
  clampSettings({ keepHistory: true, askBeforeRequests });

type Start = (catalog: CatalogJobs) => Promise<unknown>;

async function begin(
  store: MadeUpStore,
  start: Start = (catalog) => catalog.start(at, settings()),
): Promise<{ catalog: CatalogJobs; job: JobRecord }> {
  const catalog = catalogJobs(test, store.request);
  await start(catalog);
  const job = await newestJob(test.db);
  return { catalog, job: await stopped(test.db, job.id) };
}

/** Resumes a paused job and waits until it has ended. */
async function goOn(catalog: CatalogJobs, job: JobRecord): Promise<JobRecord> {
  await catalog.resume(job.id);
  return vi.waitFor(async () => {
    const now = present(await getJob(test.db, job.id));
    expect(['completed', 'completed_with_gaps', 'failed']).toContain(now.state);
    return now;
  });
}

const snapshotOf = async (job: JobRecord) =>
  present(await getProductsSnapshot(test.db, job.snapshotId ?? ''));
const savedOf = async (job: JobRecord, id: number) =>
  present(await readSavedProduct(test.db, job.snapshotId ?? '', String(id)));
const askedFor = (store: MadeUpStore) => store.asked.filter((key) => key.startsWith('variants#'));

/** Three products: the second with 600 variants, the third with exactly 250. */
const large = (more: Parameters<typeof madeUpStore>[0] = {}) =>
  madeUpStore({
    products: 3,
    many: new Map([
      [2, 600],
      [3, 250],
    ]),
    currency: () => 'PKR',
    ...more,
  });

describe('a product with more than 250 variants (SRS F5 step 2b)', () => {
  it('[F5] the rest are added from the Storefront API, and the load is complete', async () => {
    const store = large();
    const { job } = await begin(store);
    expect(job.state).toBe('completed');
    // 250, 250 and 100; one request shows that the other has no more.
    expect(askedFor(store)).toEqual(['variants#2', 'variants#2', 'variants#2', 'variants#3']);

    const snapshot = await snapshotOf(job);
    expect(snapshot).toMatchObject({
      status: 'complete',
      source: ['products.json'],
      report: { received: 3, variantsMayBeCut: [], variantsRead: 1 },
    });
    const { product, row } = await savedOf(job, 2);
    expect(product.variants).toHaveLength(600);
    // The store's own first 250 stay as they were; what is added is written as the list writes it.
    expect(product.variants[0]).toMatchObject({ options: ['V1'], price: '10.00' });
    expect(product.variants[599]).toMatchObject({ id: '20600', options: ['V600'] });
    expect(row).toMatchObject({
      fetchIndex: 1,
      source: 'products.json',
      moreVariants: { source: 'storefront-graphql', added: 350 },
    });
    expect(row.variantsMayBeCut).toBeUndefined();

    const exact = await savedOf(job, 3);
    expect(exact.product.variants).toHaveLength(250);
    expect(exact.row).toMatchObject({ moreVariants: { added: 0 } });
    expect(exact.row.variantsMayBeCut).toBeUndefined();
    // The record it replaced is gone: one for each product.
    expect(await test.db.count('productRecords')).toBe(3);
  });

  it('[F5] also after a collection’s list, and after the sitemap’s products', async () => {
    const ways: Start[] = [
      (catalog) =>
        catalog.startCollection(
          { ...at, collection: { handle: 'collection-1', id: '400001' } },
          settings(),
        ),
      (catalog) => catalog.start({ ...at, reader: 'sitemap' }, settings()),
    ];
    for (const start of ways) {
      const store = large();
      const { job } = await begin(store, start);
      expect(job.state).toBe('completed');
      expect((await savedOf(job, 2)).product.variants).toHaveLength(600);
      expect((await snapshotOf(job)).report).toMatchObject({ variantsRead: 1 });
    }
  });

  it('[F5] [P8] at the root the visit’s country is tried second, and first for the next product', async () => {
    const store = large({
      many: new Map([
        [1, 300],
        [2, 300],
      ]),
      currency: (country) => (country === 'PK' ? 'PKR' : 'CAD'),
    });
    const { job } = await begin(store, (catalog) =>
      catalog.start({ ...at, market: { country: 'PK', language: 'UR' } }, settings()),
    );
    expect(job.state).toBe('completed');
    // The default market's first page shows another currency; then two pages in the visit's.
    expect(askedFor(store)).toEqual([
      'variants#1',
      'variants#1',
      'variants#1',
      'variants#2',
      'variants#2',
    ]);
    expect((await savedOf(job, 2)).product.variants).toHaveLength(300);
  });

  it('[F5] [P1] another market’s prices are never mixed in: the product stays as listed, marked', async () => {
    const store = large({ currency: () => 'CAD' });
    const { job } = await begin(store);
    expect(job).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'finished-with-gaps',
      errorSummary: { countsByReason: { 'variants-unread': 2 } },
    });
    expect(askedFor(store)).toEqual(['variants#2', 'variants#3']);
    const snapshot = await snapshotOf(job);
    expect(snapshot).toMatchObject({
      status: 'incomplete',
      report: { variantsMayBeCut: ['2', '3'], stop: 'last-page' },
    });
    const { product, row } = await savedOf(job, 2);
    expect(product.variants).toHaveLength(250);
    expect(row.variantsMayBeCut).toBe(true);
    expect(row.moreVariants).toBeUndefined();
  });

  it('[F5] a refusal, or two products in a row that fail, leaves the rest marked', async () => {
    const many = new Map([1, 2, 3].map((n) => [n, 300]));
    const refused = large({ many });
    refused.script('variants#1', { kind: 'refused' });
    const first = await begin(refused);
    expect(first.job).toMatchObject({
      state: 'completed_with_gaps',
      errorSummary: { countsByReason: { refused: 1 } },
    });
    expect(askedFor(refused)).toEqual(['variants#1']);

    const failing = large({ many });
    failing.script('variants#1', FAILED);
    failing.script('variants#2', FAILED);
    const second = await begin(failing);
    expect(second.job.state).toBe('completed_with_gaps');
    expect(askedFor(failing)).toEqual(['variants#1', 'variants#2']);
    expect((await snapshotOf(second.job)).report.variantsMayBeCut).toEqual(['1', '2', '3']);
  });

  it('[F5-FB] above the user’s own number of requests it asks first, with what it is about', async () => {
    const store = large();
    const { catalog, job } = await begin(store, (jobs) => jobs.start(at, settings(5)));
    expect(job).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(askOf(job.cursor)).toMatchObject({ unit: 'variants', requests: 4, products: 2 });
    expect(askedFor(store)).toEqual([]);
    // What was loaded is there already, marked as it stands.
    expect(await snapshotOf(job)).toMatchObject({
      status: 'incomplete',
      report: { received: 3, variantsMayBeCut: ['2', '3'] },
    });
    expect((await goOn(catalog, job)).state).toBe('completed');
    expect(store.asked.filter((key) => key.startsWith('/products.json'))).toHaveLength(1);
    expect((await savedOf(job, 2)).product.variants).toHaveLength(600);
  });

  it('[D37] offline half-way it goes on at the same product; stopped by the store it keeps the rest', async () => {
    const store = large();
    store.script('variants#3', { kind: 'offline' });
    const { catalog, job } = await begin(store);
    expect(job).toMatchObject({ state: 'paused', stateReason: 'offline' });
    expect((await goOn(catalog, job)).state).toBe('completed');
    expect(askedFor(store)).toEqual([
      'variants#2',
      'variants#2',
      'variants#2',
      'variants#3',
      'variants#3',
    ]);

    const cut = large();
    cut.script('variants#3', { kind: 'blocked' });
    const ended = await begin(cut);
    expect(ended.job).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'stopped-by-store',
    });
    // The list itself was read to its end: only the third product's variants are in doubt.
    expect((await snapshotOf(ended.job)).report).toMatchObject({
      stop: 'last-page',
      variantsRead: 1,
      variantsMayBeCut: ['3'],
    });
  });
});
