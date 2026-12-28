// The membership run as a job, against a real IndexedDB and real Web Locks, with a made-up store
// answering through a fake request function (SRS F6 step 4, F7; docs/DESIGN.md §5.1, §5.3, §7.2;
// D77).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { readMembership } from '../../src/app/browse';
import { CatalogJobs, type CatalogDeps } from '../../src/app/catalog';
import { JobEngine } from '../../src/app/jobs';
import { askOf } from '../../src/core/catalog/fallback';
import type { JobRecord, JobState } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings, type Settings } from '../../src/core/settings/schema';
import { collectionsOf, getListSnapshot } from '../../src/db/collections';
import { getJob } from '../../src/db/jobs';
import { membershipsOf, newestMembership } from '../../src/db/membership';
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

const rawProduct = (id: number) => ({
  id,
  title: `Product ${id}`,
  handle: `product-${id}`,
  tags: [],
  options: [],
  images: [],
  variants: [{ id: id * 10, price: '10.00', available: true }],
});

const aborted = (signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve) => {
    if (signal === undefined) return;
    if (signal.aborted) resolve();
    signal.addEventListener('abort', () => resolve(), { once: true });
  });

interface Collection {
  handle: string;
  /** Product ids in the collection's own order; null answers 404 (not published). */
  members: number[] | null;
  /** `products_count`, the store's own. */
  reported?: number;
}

interface FakeStore {
  asked: string[];
  answers: Map<string, Outcome>;
  holds: Map<string, { arrive(): void; opened: Promise<void> }>;
  request: NonNullable<CatalogDeps['request']>;
}

function fakeStore(collections: Collection[]): FakeStore {
  const store: FakeStore = {
    asked: [],
    answers: new Map(),
    holds: new Map(),
    request: async (url, options) => {
      if (options.signal?.aborted) return { kind: 'cancelled' };
      const address = new URL(url);
      const path = address.pathname;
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
        return json({
          collections: collections.slice(from, from + 250).map((one, n) => ({
            id: 500_000 + from + n,
            handle: one.handle,
            title: one.handle.toUpperCase(),
            products_count: one.reported ?? one.members?.length ?? 0,
          })),
        });
      }
      const found = collections.find((one) => path === `/collections/${one.handle}/products.json`);
      if (found?.members === null || found === undefined) {
        return { kind: 'not-available', status: 404, poweredBy: null };
      }
      return json({ products: found.members.slice(from, from + 250).map(rawProduct) });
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
    { timeout: 10_000, interval: 10 },
  );
}

async function start(catalog: CatalogJobs, settings: Partial<Settings> = {}): Promise<JobRecord> {
  const result = await catalog.startMembership(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: null },
    clampSettings({ keepHistory: true, ...settings }),
  );
  expect(result.kind).toBe('running');
  const jobs = await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
  const [job] = jobs.sort((a, b) => b.createdAt - a.createdAt);
  if (job === undefined) throw new Error('no job');
  return job;
}

const range = (from: number, n: number): number[] => Array.from({ length: n }, (_, i) => from + i);

describe('the membership run (SRS F6 step 4, D77)', () => {
  it('[D77] reads the list, then each collection in its own order, and saves only which products it holds', async () => {
    const store = fakeStore([
      { handle: 'shirts', members: [5, 4, 3, 2, 1] },
      { handle: 'big', members: range(1000, 300) },
      { handle: 'hidden', members: null, reported: 7 },
    ]);
    const job = await start(setup(store));
    const done = await stopped(job.id);
    expect(done.state).toBe('completed');
    expect(done.type).toBe('membership');
    // No `/cart.js`: nothing priced is saved (R282).
    expect(store.asked).toEqual([
      '/collections.json#1',
      '/collections/shirts/products.json#1',
      '/collections/big/products.json#1',
      '/collections/big/products.json#2',
      '/collections/hidden/products.json#1',
    ]);
    expect(done.progress).toEqual({ done: 3, total: 3, unit: 'collections' });

    const id = job.snapshotId ?? '';
    const list = await getListSnapshot(db, id);
    expect(list).toMatchObject({
      kind: 'collection-list',
      status: 'complete',
      report: { received: 3, stop: 'last-page' },
      membership: {
        collections: 3,
        read: 2,
        notPublished: 1,
        notReached: 0,
        members: 305,
        gaps: [],
        stop: null,
        done: true,
      },
    });
    expect((await collectionsOf(db, id)).map((row) => row.record.handle)).toEqual([
      'shirts',
      'big',
      'hidden',
    ]);
    const rows = await membershipsOf(db, id);
    expect(rows).toHaveLength(305);
    const shirts = rows
      .filter((row) => row.collectionId === '500000')
      .sort((a, b) => a.position - b.position);
    expect(shirts.map((row) => row.productId)).toEqual(['5', '4', '3', '2', '1']);
    // No product data is copied.
    expect(await db.count('snapshotProducts')).toBe(0);
    expect(await db.count('productRecords')).toBe(0);

    expect((await newestMembership(db, STORE_KEY))?.id).toBe(id);
    const saved = await readMembership(db, STORE_KEY);
    expect(saved?.collections.map((one) => one.title)).toEqual(['SHIRTS', 'BIG', 'HIDDEN']);
    expect(saved?.membership.get('500001')?.get('1299')).toBe(299);
    expect(saved?.membership.get('500002')?.size).toBe(0);
  });

  it('[D77] [F14] asks at the user’s own number of requests', async () => {
    const store = fakeStore(range(1, 5).map((n) => ({ handle: `c${n}`, members: [n] })));
    const catalog = setup(store);
    // The list and one request for each of the 5.
    expect((await stopped((await start(catalog, { askBeforeRequests: 6 })).id)).state).toBe(
      'completed',
    );
    const asked = await stopped((await start(catalog, { askBeforeRequests: 5 })).id);
    expect(asked.stateReason).toBe('needs-approval');
  });

  it('[D77] past 50 requests it pauses to ask first; Continue goes on and asks no more', async () => {
    const many = range(1, 60).map((n) => ({ handle: `c${n}`, members: [n] }));
    const store = fakeStore(many);
    const catalog = setup(store);
    const job = await start(catalog);
    const paused = await stopped(job.id);
    expect(paused.state).toBe('paused');
    expect(paused.stateReason).toBe('needs-approval');
    expect(askOf(paused.cursor)).toMatchObject({
      unit: 'collections',
      requests: 60,
      collections: 60,
    });
    expect(store.asked).toEqual(['/collections.json#1']);
    // Not used for the filter while it waits.
    expect(await newestMembership(db, STORE_KEY)).toBeNull();

    await catalog.resume(job.id);
    const done = await stopped(job.id);
    expect(done.state).toBe('completed');
    expect(store.asked).toHaveLength(61);
    expect(await membershipsOf(db, job.snapshotId ?? '')).toHaveLength(60);
  });

  it('[D77] [D37] paused inside a collection and resumed, it ends exactly like an uninterrupted run', async () => {
    const store = fakeStore([
      { handle: 'big', members: range(1, 600), reported: 10 },
      { handle: 'small', members: [7, 8] },
    ]);
    const catalog = setup(store);
    const second = hold(store, '/collections/big/products.json#2');
    const job = await start(catalog);
    await second.held;
    await catalog.pause(job.id);
    expect((await stopped(job.id)).state).toBe('paused');
    expect(await getListSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      status: 'in-progress',
      membership: { members: 250, done: false },
    });

    await catalog.resume(job.id);
    expect((await stopped(job.id)).state).toBe('completed');
    const rows = (await membershipsOf(db, job.snapshotId ?? '')).filter(
      (row) => row.collectionId === '500000',
    );
    expect(rows).toHaveLength(600);
    expect(rows.map((row) => row.position).sort((a, b) => a - b)).toEqual(range(0, 600));
  });

  it('[D77] the store stopping the run keeps what was read, marked with what wasn’t', async () => {
    const store = fakeStore([
      { handle: 'one', members: [1, 2] },
      { handle: 'two', members: [3] },
      { handle: 'three', members: [4] },
    ]);
    store.answers.set('/collections/two/products.json#1', { kind: 'challenge' });
    const job = await start(setup(store));
    const done = await stopped(job.id);
    expect(done).toMatchObject({ state: 'completed_with_gaps', stateReason: 'stopped-by-store' });
    expect(await getListSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      membership: {
        read: 1,
        members: 2,
        notReached: 1,
        gaps: [{ handle: 'two', reason: 'stopped' }],
        stop: 'stopped-by-store',
        done: true,
      },
    });
    // Over, with gaps: the filter may use it, and says what it lacks.
    expect((await newestMembership(db, STORE_KEY))?.id).toBe(job.snapshotId);
  });

  it('[D77] a collection that fails is a gap; the run goes on to the next', async () => {
    const store = fakeStore([
      { handle: 'one', members: [1] },
      { handle: 'two', members: [2] },
    ]);
    store.answers.set('/collections/one/products.json#1', {
      kind: 'failed',
      last: 'server-error',
    });
    const job = await start(setup(store));
    const done = await stopped(job.id);
    expect(done.state).toBe('completed_with_gaps');
    expect(done.errorSummary.countsByReason).toMatchObject({ 'server-error': 1 });
    expect(await getListSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      membership: { read: 1, gaps: [{ handle: 'one', reason: 'server-error' }], stop: null },
    });
  });
});
