// The catalog load as a job, against a real IndexedDB and real Web Locks, with a made-up store
// answering through a fake request function (SRS F5; docs/DESIGN.md §5.3, §5.6, §7.2, §12.3, §13.6).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { CatalogJobs, type CatalogDeps } from '../../src/app/catalog';
import { JobEngine, pauseOrphanedJobs } from '../../src/app/jobs';
import { heldLockNames } from '../../src/app/locks';
import type { JobRecord, JobState } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { getCatalogSnapshot, snapshotRowsInOrder } from '../../src/db/catalog';
import { getJob } from '../../src/db/jobs';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { DB_NAME } from '../../src/db/schema';
import { RESUME_WINDOW_MS } from '../../src/shared/limits';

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

function rawProduct(id: number): Record<string, unknown> {
  return {
    id,
    title: `Product ${id}`,
    handle: `product-${id}`,
    tags: [],
    options: [],
    images: [],
    variants: [{ id: id * 10, price: '10.00', available: true }],
  };
}

/** Resolves when `signal` aborts. */
const aborted = (signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve) => {
    if (signal === undefined) return;
    if (signal.aborted) resolve();
    signal.addEventListener('abort', () => resolve(), { once: true });
  });

interface Gate {
  /** Called when the page is asked for. */
  arrive(): void;
  opened: Promise<void>;
}

const isAborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;

interface FakeStore {
  products: number;
  /** Answers that replace a page's products. */
  answers: Map<number, Outcome>;
  cart: Outcome;
  /** Pages held until their gate opens. */
  gates: Map<number, Gate>;
  /** Pages asked for, in order. */
  asked: number[];
  request: NonNullable<CatalogDeps['request']>;
}

function fakeStore(products: number): FakeStore {
  const store: FakeStore = {
    products,
    answers: new Map(),
    cart: { kind: 'json', value: { currency: 'PKR', items: [] }, poweredBy: null },
    gates: new Map(),
    asked: [],
    request: async (url, options) => {
      if (isAborted(options.signal)) return { kind: 'cancelled' };
      const address = new URL(url);
      if (address.pathname.endsWith('/cart.js')) return store.cart;
      const page = Number(address.searchParams.get('page'));
      store.asked.push(page);
      const gate = store.gates.get(page);
      if (gate !== undefined) {
        store.gates.delete(page);
        gate.arrive();
        await Promise.race([gate.opened, aborted(options.signal)]);
      }
      if (isAborted(options.signal)) return { kind: 'cancelled' };
      const answer = store.answers.get(page);
      if (answer !== undefined) return answer;
      const from = (page - 1) * 250;
      const count = Math.max(0, Math.min(250, store.products - from));
      return {
        kind: 'json',
        value: { products: Array.from({ length: count }, (_, n) => rawProduct(from + n + 1)) },
        poweredBy: null,
      };
    },
  };
  return store;
}

/** Holds page `page` of `store` until `open` is called; `held` resolves once it is asked for. */
function hold(store: FakeStore, page: number): { held: Promise<void>; open(): void } {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  let arrive!: () => void;
  const held = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  store.gates.set(page, { arrive, opened });
  return { held, open };
}

function setup(
  store: FakeStore,
  options: { ended?: boolean; now?: () => number } = {},
): { engine: JobEngine; catalog: CatalogJobs; access: { ended: boolean } } {
  const access = { ended: options.ended ?? false };
  const engine = new JobEngine({
    db,
    extensionVersion: '0.0.1',
    ...(options.now ? { now: options.now } : {}),
  });
  const catalog = new CatalogJobs(engine, {
    db,
    access: { hasEnded: () => access.ended } as Pick<ClickAccess, 'hasEnded'>,
    extensionVersion: '0.0.1',
    request: store.request,
    pinCeiling: () => () => undefined,
    ...(options.now ? { now: options.now } : {}),
  });
  closers.push(() => {
    catalog.close();
    engine.close();
  });
  return { engine, catalog, access };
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
  reported: number | null,
  keepHistory = true,
): Promise<JobRecord> {
  const result = await catalog.start(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported },
    clampSettings({ keepHistory }),
  );
  expect(result.kind).toBe('running');
  const [job] = await db
    .getAllFromIndex('jobs', 'storeKey', STORE_KEY)
    .then((jobs) => jobs.sort((a, b) => b.createdAt - a.createdAt));
  if (job === undefined) throw new Error('no job');
  return job;
}

/** What a load leaves, without the ids that differ from run to run. */
async function rowsOf(snapshotId: string) {
  return (await snapshotRowsInOrder(db, snapshotId)).map((row) => ({
    productId: row.productId,
    fetchIndex: row.fetchIndex,
    page: row.page,
    hash: row.hash,
  }));
}

describe('catalog load (SRS F5)', () => {
  it('[F5] [D18] reads every page in store order, completes, and stores each product once', async () => {
    const store = fakeStore(510);
    const { catalog } = setup(store);
    const first = await start(catalog, 510);
    expect((await stopped(first.id)).state).toBe('completed');

    const snapshot = await getCatalogSnapshot(db, first.snapshotId ?? '');
    expect(snapshot).toMatchObject({
      status: 'complete',
      currency: 'PKR',
      currencyConfirmed: true,
      market: '/',
      requestMode: 'public',
      report: { received: 510, reported: 510, pagesRead: 3, failedPages: [], stop: 'last-page' },
    });
    expect(snapshot).not.toHaveProperty('deleteAfter');
    const rows = await rowsOf(first.snapshotId ?? '');
    expect(rows.map((row) => row.productId)).toEqual(
      Array.from({ length: 510 }, (_, n) => String(n + 1)),
    );
    expect(rows.map((row) => row.fetchIndex)).toEqual(Array.from({ length: 510 }, (_, n) => n));
    expect(await db.count('productRecords')).toBe(510);
    expect(await db.get('stores', STORE_KEY)).toMatchObject({ origin: ORIGIN });

    // Loaded again, unchanged: a second snapshot, and not one record more (D18).
    const second = await start(catalog, 510);
    expect((await stopped(second.id)).state).toBe('completed');
    expect(await db.count('productRecords')).toBe(510);
    expect(await db.count('snapshotProducts')).toBe(1_020);
  });

  it('[D46] holds its snapshot lock while it runs', async () => {
    const store = fakeStore(300);
    const gate = hold(store, 2);
    const { catalog } = setup(store);
    const job = await start(catalog, 300);
    await gate.held;
    expect([...(await heldLockNames())]).toEqual(
      expect.arrayContaining([`job:${job.id}`, `heavy:${STORE_KEY}`, `snapshot:${job.snapshotId}`]),
    );
    gate.open();
    expect((await stopped(job.id)).state).toBe('completed');
  });

  it('[D37] [F5] paused mid-load and resumed, it ends exactly like an uninterrupted load', async () => {
    const whole = fakeStore(510);
    const reference = setup(whole);
    const uninterrupted = await start(reference.catalog, 510);
    await stopped(uninterrupted.id);
    const expected = await rowsOf(uninterrupted.snapshotId ?? '');

    const store = fakeStore(510);
    const gate = hold(store, 2);
    const { catalog } = setup(store);
    const job = await start(catalog, 510);
    await gate.held;
    expect(await catalog.pause(job.id)).toBe(true);
    const paused = await stopped(job.id);
    expect(paused).toMatchObject({ state: 'paused', stateReason: 'user-paused' });
    expect(paused.cursor).toMatchObject({ nextPage: 2, received: 250 });
    expect((await getCatalogSnapshot(db, job.snapshotId ?? ''))?.status).toBe('in-progress');

    store.asked.length = 0;
    expect((await catalog.resume(job.id)).kind).toBe('running');
    expect((await stopped(job.id)).state).toBe('completed');
    // Page 1 was saved with the cursor: it isn't asked again.
    expect(store.asked).not.toContain(1);
    expect(await rowsOf(job.snapshotId ?? '')).toEqual(expected);
  });

  it('[D37] a panel closed mid-load: the next start-up pauses it, and Resume carries on', async () => {
    const store = fakeStore(510);
    const gate = hold(store, 3);
    const first = setup(store);
    const job = await start(first.catalog, 510);
    await gate.held;
    // The panel goes: its runs stop where they are, still `running` in the database.
    first.engine.stopAll();
    await vi.waitFor(async () =>
      expect([...(await heldLockNames())]).not.toContain(`job:${job.id}`),
    );
    expect((await getJob(db, job.id))?.state).toBe('running');

    expect(await pauseOrphanedJobs(db, Date.now())).toMatchObject({ changed: 1 });
    expect(await getJob(db, job.id)).toMatchObject({
      state: 'paused',
      stateReason: 'panel-closed',
    });
    const next = setup(store);
    expect((await next.catalog.resume(job.id)).kind).toBe('running');
    expect((await stopped(job.id)).state).toBe('completed');
    expect((await rowsOf(job.snapshotId ?? '')).map((row) => row.fetchIndex)).toEqual(
      Array.from({ length: 510 }, (_, n) => n),
    );
  });

  it('[F5] a password page or a 430 mid-load keeps what was saved, marked incomplete', async () => {
    const store = fakeStore(510);
    store.answers.set(2, { kind: 'blocked' });
    const { catalog } = setup(store);
    const job = await start(catalog, 510);
    expect(await stopped(job.id)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'stopped-by-store',
    });
    expect(await getCatalogSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      status: 'incomplete',
      report: { received: 250, stop: 'stopped-by-store' },
    });
  });

  it('[F5] [D71] stopped by the store at the start, or with no product list, nothing is saved', async () => {
    const password = fakeStore(10);
    password.answers.set(1, { kind: 'password' });
    const one = setup(password);
    const stoppedJob = await start(one.catalog, 10);
    expect(await stopped(stoppedJob.id)).toMatchObject({
      state: 'failed',
      stateReason: 'stopped-by-store',
    });
    expect(await getCatalogSnapshot(db, stoppedJob.snapshotId ?? '')).toBeNull();

    const missing = fakeStore(10);
    missing.answers.set(1, { kind: 'not-available', status: 404, poweredBy: null });
    const two = setup(missing);
    const missingJob = await start(two.catalog, 10);
    const ended = await stopped(missingJob.id);
    expect(ended).toMatchObject({ state: 'failed', stateReason: 'catalog-unavailable' });
    expect(ended.errorSummary.countsByReason).toEqual({ 'not-available': 1 });
    expect(await getCatalogSnapshot(db, missingJob.snapshotId ?? '')).toBeNull();
    expect(missing.asked).toEqual([1]);
  });

  it('[F5] a store that keeps limiting pauses the load until its wait is over', async () => {
    const store = fakeStore(510);
    const until = Date.now() + 10 * 60_000;
    store.answers.set(2, { kind: 'paused', until });
    const { catalog } = setup(store);
    const job = await start(catalog, 510);
    expect(await stopped(job.id)).toMatchObject({ state: 'paused', stateReason: 'store-limiting' });
    // The panel resumes it once by itself when the wait is over (§5.4).
    expect(catalog.resumeTime(job.id)).toBe(until);
    expect((await getJob(db, job.id))?.cursor).toMatchObject({ nextPage: 2 });
  });

  it('[F5] offline before the first page: paused, and nothing saved yet', async () => {
    const store = fakeStore(10);
    store.cart = { kind: 'offline' };
    const { catalog } = setup(store);
    const job = await start(catalog, 10);
    expect(await stopped(job.id)).toMatchObject({ state: 'paused', stateReason: 'offline' });
    expect(store.asked).toEqual([]);
  });

  it('[F5] without a currency from /cart.js, prices are labelled "not confirmed"', async () => {
    const store = fakeStore(5);
    store.cart = { kind: 'failed', last: 'server-error' };
    const { catalog } = setup(store);
    const job = await start(catalog, 5);
    expect((await stopped(job.id)).state).toBe('completed');
    expect(await getCatalogSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      currency: null,
      currencyConfirmed: false,
    });
  });

  it('[D56] after the click’s access ends, /cart.js pauses at once; product pages go on', async () => {
    const before = fakeStore(5);
    const ended = setup(before, { ended: true });
    const atStart = await start(ended.catalog, 5);
    expect(await stopped(atStart.id)).toMatchObject({
      state: 'paused',
      stateReason: 'access-ended',
    });
    expect(before.asked).toEqual([]);

    const store = fakeStore(510);
    const gate = hold(store, 2);
    const { catalog, access } = setup(store);
    const job = await start(catalog, 510);
    await gate.held;
    access.ended = true;
    gate.open();
    expect((await stopped(job.id)).state).toBe('completed');

    const refused = fakeStore(510);
    refused.answers.set(2, { kind: 'access-ended' });
    const third = setup(refused);
    const pausedJob = await start(third.catalog, 510);
    expect(await stopped(pausedJob.id)).toMatchObject({
      state: 'paused',
      stateReason: 'access-ended',
    });
  });

  it('[D44] with history off, the load is kept 24 h after its last use, and no store is listed', async () => {
    const now = 1_800_000_000_000;
    const store = fakeStore(5);
    const { catalog } = setup(store, { now: () => now });
    const job = await start(catalog, 5, false);
    expect((await stopped(job.id)).state).toBe('completed');
    expect((await getCatalogSnapshot(db, job.snapshotId ?? ''))?.deleteAfter).toBe(
      now + RESUME_WINDOW_MS,
    );
    expect(await db.count('stores')).toBe(0);
  });

  it('[F5] a cancelled load keeps its pages, marked incomplete', async () => {
    const store = fakeStore(510);
    const gate = hold(store, 2);
    const { catalog } = setup(store);
    const job = await start(catalog, 510);
    await gate.held;
    expect(await catalog.cancel(job.id)).toBe(true);
    expect((await stopped(job.id)).state).toBe('cancelled');
    expect(await getCatalogSnapshot(db, job.snapshotId ?? '')).toMatchObject({
      status: 'incomplete',
      report: { received: 250 },
    });
  });
});
