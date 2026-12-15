// The collection list and a single collection's products as jobs, against a real IndexedDB and
// real Web Locks, with a made-up store answering through a fake request function (SRS F6;
// docs/DESIGN.md §5.3, §5.6, §6.4, §7.2).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { CatalogJobs, type CatalogDeps } from '../../src/app/catalog';
import { JobEngine } from '../../src/app/jobs';
import type { JobRecord, JobState } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { getProductsSnapshot, snapshotRowsInOrder } from '../../src/db/catalog';
import {
  collectionSnapshotsOf,
  collectionsOf,
  getListSnapshot,
  listSnapshotsOf,
} from '../../src/db/collections';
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

const rawCollection = (n: number) => ({
  id: 400_000 + n,
  handle: `collection-${n}`,
  title: `Collection ${n}`,
  image: null,
  // As on Shopify's demo store: the count is the store's own and needn't match (F6 step 1).
  products_count: 999,
});

const rawProduct = (id: number) => ({
  id,
  title: `Product ${id}`,
  handle: `product-${id}`,
  tags: [],
  options: [],
  images: [],
  variants: [{ id: id * 10, price: '10.00', available: true }],
});

const json = (value: unknown): Outcome => ({ kind: 'json', value, poweredBy: null });

const aborted = (signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve) => {
    if (signal === undefined) return;
    if (signal.aborted) resolve();
    signal.addEventListener('abort', () => resolve(), { once: true });
  });

interface FakeStore {
  collections: number;
  /** Products of `collection-1`, listed newest first: the collection's own order. */
  inCollection: number;
  /** Answers that replace a request, by path and page (`/collections.json#2`). */
  answers: Map<string, Outcome>;
  /** Requests held until released, by the same key. */
  holds: Map<string, { arrive(): void; opened: Promise<void> }>;
  asked: string[];
  request: NonNullable<CatalogDeps['request']>;
}

function fakeStore(collections: number, inCollection: number): FakeStore {
  const store: FakeStore = {
    collections,
    inCollection,
    answers: new Map(),
    holds: new Map(),
    asked: [],
    request: async (url, options) => {
      if (options.signal?.aborted) return { kind: 'cancelled' };
      const address = new URL(url);
      const path = address.pathname;
      if (path.endsWith('/cart.js')) return json({ currency: 'PKR', items: [] });
      const page = Number(address.searchParams.get('page'));
      const key = `${path}#${page}`;
      store.asked.push(key);
      const hold = store.holds.get(key);
      if (hold !== undefined) {
        store.holds.delete(key);
        hold.arrive();
        await Promise.race([hold.opened, aborted(options.signal)]);
      }
      if (options.signal?.aborted) return { kind: 'cancelled' };
      const answer = store.answers.get(key);
      if (answer !== undefined) return answer;
      const from = (page - 1) * 250;
      if (path === '/collections.json') {
        const count = Math.max(0, Math.min(250, store.collections - from));
        return json({
          collections: Array.from({ length: count }, (_, n) => rawCollection(from + n + 1)),
        });
      }
      if (path === '/collections/collection-1/products.json') {
        const count = Math.max(0, Math.min(250, store.inCollection - from));
        // Newest first: the reverse of id order, to show the collection's own order is kept.
        return json({
          products: Array.from({ length: count }, (_, n) =>
            rawProduct(store.inCollection - from - n),
          ),
        });
      }
      return { kind: 'not-available', status: 404, poweredBy: null };
    },
  };
  return store;
}

function hold(store: FakeStore, key: string): { held: Promise<void>; open(): void } {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  let arrive!: () => void;
  const held = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  store.holds.set(key, { arrive, opened });
  return { held, open };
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
    { timeout: 5_000, interval: 10 },
  );
}

async function newestJob(): Promise<JobRecord> {
  const jobs = await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
  const [job] = jobs.sort((a, b) => b.createdAt - a.createdAt);
  if (job === undefined) throw new Error('no job');
  return job;
}

const settings = clampSettings({ keepHistory: true });

async function startList(catalog: CatalogJobs, reported: number | null): Promise<JobRecord> {
  const result = await catalog.startCollections(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported },
    settings,
  );
  expect(result.kind).toBe('running');
  return newestJob();
}

async function startCollection(catalog: CatalogJobs, handle = 'collection-1'): Promise<JobRecord> {
  const result = await catalog.startCollection(
    {
      storeKey: STORE_KEY,
      origin: ORIGIN,
      prefix: '/',
      collection: { handle, id: '400001', title: 'Collection 1', productsCountReported: 999 },
    },
    settings,
  );
  expect(result.kind).toBe('running');
  return newestJob();
}

describe('collection list (SRS F6 step 1)', () => {
  it('[F6] reads every page in list order, completes, and keeps each collection once', async () => {
    const store = fakeStore(260, 0);
    const catalog = setup(store);
    const job = await startList(catalog, 262);
    const done = await stopped(job.id);
    expect(done.state).toBe('completed');
    expect(done.progress).toEqual({ done: 260, total: 262, unit: 'collections' });
    expect(store.asked).toEqual(['/collections.json#1', '/collections.json#2']);

    const list = await getListSnapshot(db, job.snapshotId ?? '');
    expect(list).toMatchObject({
      kind: 'collection-list',
      status: 'complete',
      market: '/',
      requestMode: 'public',
      report: { reported: 262, received: 260, pagesRead: 2, failedPages: [], stop: 'last-page' },
    });
    const rows = await collectionsOf(db, job.snapshotId ?? '');
    expect(rows.map((row) => row.listIndex)).toEqual(Array.from({ length: 260 }, (_, n) => n));
    expect(rows[0]).toMatchObject({
      collectionId: '400001',
      foundVia: 'list',
      record: { handle: 'collection-1', title: 'Collection 1', productsCountReported: 999 },
    });
    expect(await listSnapshotsOf(db, STORE_KEY)).toHaveLength(1);
  });

  it('[F6] [D37] paused mid-list and resumed, it ends exactly like an uninterrupted load', async () => {
    const store = fakeStore(300, 0);
    const catalog = setup(store);
    const second = hold(store, '/collections.json#2');
    const job = await startList(catalog, null);
    await second.held;
    await catalog.pause(job.id);
    expect((await stopped(job.id)).state).toBe('paused');
    expect(await getListSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      status: 'in-progress',
      report: { received: 250 },
    });

    await catalog.resume(job.id);
    expect((await stopped(job.id)).state).toBe('completed');
    const rows = await collectionsOf(db, job.snapshotId ?? '');
    expect(new Set(rows.map((row) => row.collectionId)).size).toBe(300);
    expect(rows.map((row) => row.listIndex)).toEqual(Array.from({ length: 300 }, (_, n) => n));
  });

  it('[F6] [D71] a list that fails on its first page saves nothing', async () => {
    const store = fakeStore(5, 0);
    // Still failing after the limiter's retries (§5.4).
    store.answers.set('/collections.json#1', { kind: 'failed', last: 'server-error' });
    const catalog = setup(store);
    const job = await startList(catalog, 5);
    expect(await stopped(job.id)).toMatchObject({
      state: 'failed',
      stateReason: 'collections-unavailable',
    });
    expect(await getListSnapshot(db, job.snapshotId ?? '')).toBeNull();
  });

  it('[F6] a store that lists no collections: complete and empty, not an error', async () => {
    const store = fakeStore(0, 0);
    const catalog = setup(store);
    const job = await startList(catalog, 3);
    expect((await stopped(job.id)).state).toBe('completed');
    expect(await getListSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      status: 'complete',
      report: { received: 0, reported: 3 },
    });
  });
});

describe("a single collection's products (SRS F6 step 2)", () => {
  it('[F6] [D74] a snapshot of its own: the collection’s order, no product count trusted', async () => {
    const store = fakeStore(0, 270);
    const catalog = setup(store);
    const job = await startCollection(catalog);
    const done = await stopped(job.id);
    expect(done.state).toBe('completed');
    expect(done.progress).toEqual({ done: 270, unit: 'products' });

    const snapshot = await getProductsSnapshot(db, job.snapshotId ?? '');
    expect(snapshot).toMatchObject({
      kind: 'collection',
      status: 'complete',
      currency: 'PKR',
      source: ['collection-products.json'],
      collection: { handle: 'collection-1', id: '400001', productsCountReported: 999 },
      report: { reported: null, received: 270, stop: 'last-page' },
    });
    const rows = await snapshotRowsInOrder(db, job.snapshotId ?? '');
    expect(rows.slice(0, 3).map((row) => row.productId)).toEqual(['270', '269', '268']);
    expect(await collectionSnapshotsOf(db, STORE_KEY)).toHaveLength(1);
    // A collection's snapshot is never taken for the catalog.
    expect(await db.getAllFromIndex('snapshots', 'storeKindFinished')).toHaveLength(1);
  });

  it('[F6] a collection that isn’t published (404) ends at once, with nothing saved', async () => {
    const store = fakeStore(0, 0);
    const catalog = setup(store);
    const job = await startCollection(catalog, 'hidden-one');
    expect(await stopped(job.id)).toMatchObject({
      state: 'failed',
      stateReason: 'collection-not-published',
    });
    expect(store.asked).toEqual(['/collections/hidden-one/products.json#1']);
    expect(await getProductsSnapshot(db, job.snapshotId ?? '')).toBeNull();
  });

  it('[F6] a cancelled collection load keeps its pages, marked incomplete', async () => {
    const store = fakeStore(0, 600);
    const catalog = setup(store);
    const third = hold(store, '/collections/collection-1/products.json#3');
    const job = await startCollection(catalog);
    await third.held;
    await vi.waitFor(async () => {
      const snapshot = await getProductsSnapshot(db, job.snapshotId ?? '');
      if ((snapshot?.report.received ?? 0) < 500) throw new Error('not yet');
    });
    await catalog.cancel(job.id);
    expect((await stopped(job.id)).state).toBe('cancelled');
    expect(await getProductsSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      kind: 'collection',
      status: 'incomplete',
      report: { received: 500 },
    });
  });
});
