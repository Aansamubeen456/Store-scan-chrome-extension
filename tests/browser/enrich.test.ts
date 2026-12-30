// Barcode and weight enrichment as a job, against a real IndexedDB and real Web Locks, with a made-up
// store answering through a fake request function (SRS F5 "Enrichment"; docs/DESIGN.md §5.1, §5.3,
// §7.2; D78): a catalog is loaded first, then its chosen products are enriched in place.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { CatalogJobs, type CatalogDeps } from '../../src/app/catalog';
import { JobEngine } from '../../src/app/jobs';
import { askOf } from '../../src/core/catalog/fallback';
import type { JobRecord, JobState } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { readSavedProduct } from '../../src/db/browse';
import { getCatalogSnapshot } from '../../src/db/catalog';
import { getJob } from '../../src/db/jobs';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { DB_NAME } from '../../src/db/schema';

const ORIGIN = 'https://shop.example';
const STORE_KEY = 'shop.example';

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

/** As `products.json` lists it: no barcode; product 2 has its weight already. */
const listedProduct = (id: number) => ({
  id,
  title: `Product ${id}`,
  handle: `product-${id}`,
  tags: [],
  options: [],
  images: [],
  variants: [{ id: id * 10, price: '10.00', available: true, ...(id === 2 ? { grams: 250 } : {}) }],
});

/** As its `.js` answers: integer prices, a barcode, a weight and who tracks the stock. */
const jsProduct = (id: number, cents = 1000) => ({
  id,
  handle: `product-${id}`,
  title: `Product ${id}`,
  options: [],
  images: [],
  variants: [
    {
      id: id * 10,
      price: cents,
      barcode: `400638133393${id}`,
      weight: 300,
      inventory_management: 'shopify',
      available: true,
    },
  ],
});

interface FakeStore {
  asked: string[];
  answers: Map<string, Outcome>;
  request: NonNullable<CatalogDeps['request']>;
}

/** `/cart.js`, then `products.json` with `count` products, then each product's `.js`. */
function fakeStore(count: number): FakeStore {
  const store: FakeStore = {
    asked: [],
    answers: new Map(),
    request: async (url, options) => {
      if (options.signal?.aborted) return { kind: 'cancelled' };
      const path = new URL(url).pathname;
      store.asked.push(path);
      const answer = store.answers.get(path);
      if (answer !== undefined) return answer;
      if (path === '/cart.js') return json({ currency: 'PKR' });
      if (path === '/products.json') {
        return json({ products: Array.from({ length: count }, (_, i) => listedProduct(i + 1)) });
      }
      const handle = /^\/products\/product-(\d+)\.js$/.exec(path)?.[1];
      if (handle !== undefined) return json(jsProduct(Number(handle)));
      return { kind: 'not-available', status: 404, poweredBy: null };
    },
  };
  return store;
}

function setup(store: FakeStore): CatalogJobs {
  const engine = new JobEngine({ db, extensionVersion: '0.0.1' });
  const catalog = new CatalogJobs(engine, {
    db,
    access: { hasEnded: () => false } as Pick<ClickAccess, 'hasEnded'>,
    extensionVersion: '0.0.1',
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
    { timeout: 10_000, interval: 10 },
  );
}

async function newestJob(): Promise<JobRecord> {
  const jobs = await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
  const [job] = jobs.sort((a, b) => b.createdAt - a.createdAt);
  if (job === undefined) throw new Error('no job');
  return job;
}

/** A catalog load of the made-up store: its snapshot's id. */
async function loadCatalog(catalog: CatalogJobs): Promise<string> {
  await catalog.start(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: null },
    clampSettings({ keepHistory: true }),
  );
  const job = await stopped((await newestJob()).id);
  expect(job.state).toBe('completed');
  return job.snapshotId ?? '';
}

async function enrich(
  catalog: CatalogJobs,
  snapshotId: string,
  ids: number[],
  settings: Partial<Parameters<typeof clampSettings>[0]> = {},
): Promise<JobRecord> {
  await catalog.startEnrich(
    {
      storeKey: STORE_KEY,
      snapshotId,
      origin: ORIGIN,
      prefix: '/',
      products: ids.map((id) => ({ id: String(id), handle: `product-${id}` })),
    },
    clampSettings({ keepHistory: true, ...settings }),
  );
  return stopped((await newestJob()).id);
}

const rowOf = async (snapshotId: string, id: number) =>
  (await readSavedProduct(db, snapshotId, String(id)))?.row;

describe('barcode and weight enrichment (SRS F5, D78)', () => {
  it('[D78] fills the catalog’s own products in place: one `.js` each, blanks only, prices compared', async () => {
    const store = fakeStore(4);
    store.answers.set('/products/product-3.js', json(jsProduct(3, 1200)));
    store.answers.set('/products/product-4.js', {
      kind: 'not-available',
      status: 404,
      poweredBy: null,
    });
    const catalog = setup(store);
    const snapshotId = await loadCatalog(catalog);
    const before = await getCatalogSnapshot(db, snapshotId);
    const oldHash = (await rowOf(snapshotId, 1))?.hash;
    store.asked.length = 0;

    const job = await enrich(catalog, snapshotId, [1, 2, 3, 4]);
    expect(job).toMatchObject({
      type: 'enrich',
      state: 'completed_with_gaps',
      stateReason: 'finished-with-gaps',
      progress: { done: 4, total: 4, unit: 'products' },
    });
    // No `/cart.js`: no price is taken (SRS F5); one request per product, in order.
    expect(store.asked).toEqual([
      '/products/product-1.js',
      '/products/product-2.js',
      '/products/product-3.js',
      '/products/product-4.js',
    ]);

    const one = await readSavedProduct(db, snapshotId, '1');
    expect(one?.product.variants).toEqual([
      {
        id: '10',
        options: [],
        price: '10.00',
        available: true,
        barcode: '4006381333931',
        grams: 300,
        inventoryManagement: 'shopify',
      },
    ]);
    expect(one?.row.enriched).toMatchObject({
      source: 'product.js',
      fields: ['barcode', 'grams', 'inventoryManagement'],
    });
    // The record it replaced was used by no other row: gone with the move.
    expect(one?.row.hash).not.toBe(oldHash);
    expect(await db.get('productRecords', oldHash ?? '')).toBeUndefined();
    // Product 2's 250 g came with the list and stays.
    expect((await readSavedProduct(db, snapshotId, '2'))?.product.variants[0]?.grams).toBe(250);
    // Product 3's `.js` price differs: reported, the list's kept.
    expect((await readSavedProduct(db, snapshotId, '3'))?.product.variants[0]?.price).toBe('10.00');
    expect((await rowOf(snapshotId, 4))?.enriched).toBeUndefined();

    const after = await getCatalogSnapshot(db, snapshotId);
    expect(after?.enrichment).toMatchObject({
      jobId: job.id,
      listed: 4,
      checked: 3,
      filledProducts: 3,
      barcode: 3,
      grams: 2,
      inventoryManagement: 3,
      priceDiffers: 1,
      notFound: 1,
      failed: 0,
      stop: 'last-product',
    });
    // The load's own fields stay: its place in History doesn't move.
    expect(after?.finishedAt).toBe(before?.finishedAt);
    expect(after?.status).toBe(before?.status);
    expect(after?.report).toEqual(before?.report);
  });

  it('[D78] a record another snapshot still uses is kept when one snapshot’s row moves on', async () => {
    const store = fakeStore(1);
    const catalog = setup(store);
    const first = await loadCatalog(catalog);
    const second = await loadCatalog(catalog);
    const shared = (await rowOf(first, 1))?.hash;
    expect((await rowOf(second, 1))?.hash).toBe(shared);

    expect((await enrich(catalog, second, [1])).state).toBe('completed');
    expect((await rowOf(second, 1))?.hash).not.toBe(shared);
    expect((await rowOf(first, 1))?.hash).toBe(shared);
    expect(await db.get('productRecords', shared ?? '')).toBeDefined();
  });

  it('[D78] above the setting it asks before any request; Continue carries on', async () => {
    const store = fakeStore(3);
    const catalog = setup(store);
    const snapshotId = await loadCatalog(catalog);
    store.asked.length = 0;

    const asked = await enrich(catalog, snapshotId, [1, 2, 3], { askBeforeEnrichment: 2 });
    expect(asked).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(askOf(asked.cursor)).toEqual({
      unit: 'enrichment',
      requests: 3,
      perRequest: null,
      timeMs: null,
    });
    expect(store.asked).toEqual([]);

    await catalog.resume(asked.id);
    const done = await stopped(asked.id);
    expect(done.state).toBe('completed');
    expect(store.asked).toHaveLength(3);
  });

  it('[D78] two failures in a row stop it; what it filled stays', async () => {
    const store = fakeStore(4);
    const failing: Outcome = { kind: 'server-error' };
    store.answers.set('/products/product-2.js', failing);
    store.answers.set('/products/product-3.js', failing);
    const catalog = setup(store);
    const snapshotId = await loadCatalog(catalog);

    const job = await enrich(catalog, snapshotId, [1, 2, 3, 4]);
    expect(job).toMatchObject({ state: 'completed_with_gaps', progress: { done: 3, total: 4 } });
    expect((await getCatalogSnapshot(db, snapshotId))?.enrichment).toMatchObject({
      checked: 1,
      failed: 2,
      stop: 'products-failing',
    });
    expect((await rowOf(snapshotId, 1))?.enriched?.fields).toEqual([
      'barcode',
      'grams',
      'inventoryManagement',
    ]);
  });

  it('[D78] a catalog being deleted is never written to', async () => {
    const store = fakeStore(1);
    const catalog = setup(store);
    const snapshotId = await loadCatalog(catalog);
    const header = await getCatalogSnapshot(db, snapshotId);
    if (header === null) throw new Error('no catalog');
    store.asked.length = 0;
    // On its way out, or made with history off and past its day (D44).
    for (const gone of [{ status: 'deleting' as const }, { deleteAfter: Date.now() - 1 }]) {
      await db.put('snapshots', { ...header, ...gone });
      const job = await enrich(catalog, snapshotId, [1]);
      expect(job).toMatchObject({ state: 'failed', stateReason: 'data-deleted' });
      expect(store.asked).toEqual([]);
      expect((await rowOf(snapshotId, 1))?.enriched).toBeUndefined();
    }
  });
});
