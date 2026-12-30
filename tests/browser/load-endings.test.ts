// How each kind of load ends when something goes wrong (SRS F5, F5-FB, F6; docs/DESIGN.md §5.3, §5.6,
// §7.4): the same rules for the product list, Storefront GraphQL, a collection, the collection list
// and the membership run, against a real IndexedDB and Web Locks, and a made-up store.
import { describe, expect, it, vi } from 'vitest';
import type { CatalogJobs } from '../../src/app/catalog';
import { isReaderOff, type ReaderName } from '../../src/app/snapshot-load';
import type { JobReason, JobRecord } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { markDeleting } from '../../src/db/history';
import { getJob } from '../../src/db/jobs';
import { RESUME_WINDOW_MS } from '../../src/shared/limits';
import { madeUpStore, type MadeUpStore } from './made-up-store';
import { catalogJobs, json, newestJob, ORIGIN, stopped, STORE_KEY, testDb } from './support';

const test = testDb();

interface Load {
  name: string;
  size: Parameters<typeof madeUpStore>[0];
  start(catalog: CatalogJobs, keepHistory: boolean): Promise<unknown>;
  /** Its first page, and one after something was saved. */
  first: string;
  second: string;
  /** Pages that list something, none of it usable: the store's format changed (§6.7). */
  changed: [page: unknown, reader: ReaderName][];
  /** Why it failed when its first page can't be read. */
  unavailable: JobReason;
  /** What it counts when it is done. */
  total: number;
  /** What its snapshot says after the store stopped it later on. */
  cut?: object;
}

const at = { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: null };
const settings = (keepHistory: boolean) => clampSettings({ keepHistory });
const BAD_PRODUCTS = { products: [{ nothing: 'usable' }] };
const BAD_COLLECTIONS = { collections: [{ nothing: 'usable' }] };
const BAD_NODES = { data: { products: { nodes: [{}], pageInfo: { hasNextPage: false } } } };

const LOADS: Load[] = [
  {
    name: 'product list',
    size: { products: 260 },
    start: (catalog, keepHistory) => catalog.start(at, settings(keepHistory)),
    first: '/products.json#1',
    second: '/products.json#2',
    changed: [
      [BAD_PRODUCTS, 'products.json'],
      [BAD_PRODUCTS, 'products.json'],
    ],
    unavailable: 'catalog-unavailable',
    total: 260,
  },
  {
    name: 'Storefront GraphQL',
    size: { products: 15 },
    start: (catalog, keepHistory) =>
      catalog.start({ ...at, reported: 15, reader: 'storefront-graphql' }, settings(keepHistory)),
    first: 'graphql#0',
    second: 'graphql#10',
    changed: [
      [BAD_NODES, 'storefront-graphql'],
      [BAD_NODES, 'storefront-graphql'],
    ],
    unavailable: 'graphql-unavailable',
    total: 15,
  },
  {
    name: 'collection',
    size: { inCollection: 260 },
    start: (catalog, keepHistory) =>
      catalog.startCollection(
        { ...at, collection: { handle: 'collection-1', id: '400001' } },
        settings(keepHistory),
      ),
    first: '/collections/collection-1/products.json#1',
    second: '/collections/collection-1/products.json#2',
    changed: [
      [BAD_PRODUCTS, 'collection-products.json'],
      [BAD_PRODUCTS, 'collection-products.json'],
    ],
    unavailable: 'collection-unavailable',
    total: 260,
  },
  {
    name: 'collection list',
    size: { collections: 260 },
    start: (catalog, keepHistory) => catalog.startCollections(at, settings(keepHistory)),
    first: '/collections.json#1',
    second: '/collections.json#2',
    changed: [
      [BAD_COLLECTIONS, 'collections.json'],
      [BAD_COLLECTIONS, 'collections.json'],
    ],
    unavailable: 'collections-unavailable',
    total: 260,
  },
  {
    name: 'membership run',
    size: { collections: 2 },
    start: (catalog, keepHistory) => catalog.startMembership(at, settings(keepHistory)),
    first: '/collections.json#1',
    second: '/collections/collection-2/products.json#1',
    changed: [
      [BAD_COLLECTIONS, 'collections.json'],
      [BAD_PRODUCTS, 'collection-products.json'],
    ],
    unavailable: 'collections-unavailable',
    total: 2,
    // The list itself was read in full: the run's own report says what is missing.
    cut: { status: 'complete', membership: { stop: 'stopped-by-store', done: true } },
  },
];

const OFFLINE: Outcome = { kind: 'offline' };
const BLOCKED: Outcome = { kind: 'blocked' };
const REFUSED: Outcome = { kind: 'refused' };
const FAILED: Outcome = { kind: 'failed', last: 'server-error' };

describe.each(LOADS)('$name (DESIGN §5.6)', (load) => {
  async function begin(
    store: MadeUpStore,
    keepHistory = true,
  ): Promise<{ catalog: CatalogJobs; job: JobRecord }> {
    const catalog = catalogJobs(test, store.request);
    await load.start(catalog, keepHistory);
    return { catalog, job: await newestJob(test.db) };
  }
  const run = async (key: string, answer: Outcome): Promise<JobRecord> => {
    const store = madeUpStore(load.size);
    store.script(key, answer);
    return stopped(test.db, (await begin(store)).job.id);
  };
  const snapshotOf = (job: JobRecord) => test.db.get('snapshots', job.snapshotId ?? '');

  it('[D37] offline: pauses, and carries on by itself once back online', async () => {
    const store = madeUpStore(load.size);
    store.script(load.second, OFFLINE);
    const { job } = await begin(store);
    expect(await stopped(test.db, job.id)).toMatchObject({
      state: 'paused',
      stateReason: 'offline',
    });
    expect(await snapshotOf(job)).toMatchObject({ status: 'in-progress' });
    await vi.waitFor(async () => {
      dispatchEvent(new Event('online'));
      expect((await getJob(test.db, job.id))?.state).not.toBe('paused');
    });
    expect(await stopped(test.db, job.id)).toMatchObject({
      state: 'completed',
      progress: { done: load.total },
    });
    // Only the page it stopped at was asked for twice.
    const again = store.asked.filter((key, i) => store.asked.indexOf(key) !== i);
    expect(again).toEqual([load.second]);
    expect(await snapshotOf(job)).toMatchObject({ status: 'complete' });
  });

  it('[D56] a page that fails after the click’s access ended pauses it, to be clicked again', async () => {
    const store = madeUpStore(load.size);
    const catalog = catalogJobs(test, store.request, {
      // The user leaves the store while the second page is out.
      access: { hasEnded: () => store.asked.includes(load.second) },
    });
    store.script(load.second, FAILED);
    await load.start(catalog, true);
    const job = await newestJob(test.db);
    expect(await stopped(test.db, job.id)).toMatchObject({
      state: 'paused',
      stateReason: 'access-ended',
    });
  });

  it('[F5] stopped by the store: at once, keeping what was saved; nothing saved is a failure', async () => {
    const early = await run(load.first, BLOCKED);
    expect(early).toMatchObject({ state: 'failed', stateReason: 'stopped-by-store' });
    expect(await snapshotOf(early)).toBeUndefined();
    const late = await run(load.second, BLOCKED);
    expect(late.state).toBe('completed_with_gaps');
    expect(await snapshotOf(late)).toMatchObject(load.cut ?? { status: 'incomplete' });
  });

  it('[F5] refused with a plain 403: it ends too, and says it was refused, not stopped', async () => {
    const early = await run(load.first, REFUSED);
    // Storefront GraphQL refused at once is one way in that isn't there: the other one is offered.
    const why = load.name === 'Storefront GraphQL' ? load.unavailable : 'refused';
    expect(early).toMatchObject({ state: 'failed', stateReason: why });
    expect(await snapshotOf(early)).toBeUndefined();
    const late = await run(load.second, REFUSED);
    expect(late).toMatchObject({ state: 'completed_with_gaps', stateReason: 'refused' });
    expect(late.errorSummary.countsByReason).toEqual({ refused: 1 });
    const { cut } = load;
    expect(await snapshotOf(late)).toMatchObject(
      cut === undefined
        ? { status: 'incomplete', report: { stop: 'refused' } }
        : { ...cut, membership: { stop: 'refused', done: true } },
    );
  });

  it('[F5] a page that can’t be read is a gap; on the first page nothing is saved', async () => {
    expect(await run(load.first, FAILED)).toMatchObject({
      state: 'failed',
      stateReason: load.unavailable,
    });
    // An answer of a kind it didn't ask for counts the same.
    const late = await run(load.second, { kind: 'xml', text: '' });
    expect(late).toMatchObject({
      state: 'completed_with_gaps',
      errorSummary: { countsByReason: { 'unexpected-answer': 1 } },
    });
  });

  it('[D41] a page in a format it doesn’t know turns its reader off', async () => {
    const [first, later] = load.changed;
    if (first === undefined || later === undefined) throw new Error('two pages');
    expect(await run(load.first, json(first[0]))).toMatchObject({
      state: 'failed',
      stateReason: 'format-changed',
    });
    expect(isReaderOff(first[1])).toBe(true);
    expect((await run(load.second, json(later[0]))).state).toBe('completed_with_gaps');
    expect(isReaderOff(later[1])).toBe(true);
  });

  it('[D37] an unexpected error ends with gaps, never as finished', async () => {
    const store = madeUpStore(load.size);
    store.script(load.second, () => Promise.reject(new Error('our own fault')));
    const { job } = await begin(store);
    expect((await stopped(test.db, job.id)).state).toBe('completed_with_gaps');
    expect(await snapshotOf(job)).toMatchObject({ status: 'incomplete' });
  });

  it('[D46] data deleted while it was paused, or under it, ends it', async () => {
    const store = madeUpStore(load.size);
    store.script(load.second, OFFLINE);
    const paused = await begin(store);
    await stopped(test.db, paused.job.id);
    await markDeleting(test.db, paused.job.snapshotId ?? '');
    await paused.catalog.resume(paused.job.id);
    await vi.waitFor(async () =>
      expect(await getJob(test.db, paused.job.id)).toMatchObject({
        state: 'failed',
        stateReason: 'data-deleted',
      }),
    );

    // The snapshot's lock keeps a delete away from a running job; the write checks all the same.
    const other = madeUpStore(load.size);
    other.script(load.second, async () => {
      const job = await newestJob(test.db);
      await markDeleting(test.db, job.snapshotId ?? '');
      return FAILED;
    });
    const { job } = await begin(other);
    expect(await stopped(test.db, job.id)).toMatchObject({
      state: 'failed',
      stateReason: 'data-deleted',
    });
  });

  it('[D70] a saved position it can’t read ends it with gaps; a damaged scope fails it', async () => {
    const store = madeUpStore(load.size);
    store.script(load.second, OFFLINE);
    const { catalog, job } = await begin(store);
    const paused = await stopped(test.db, job.id);
    await test.db.put('jobs', { ...paused, cursor: { v: 1 } });
    await catalog.resume(job.id);
    await vi.waitFor(async () =>
      expect(await getJob(test.db, job.id)).toMatchObject({
        state: 'completed_with_gaps',
        stateReason: 'older-version',
      }),
    );
    await test.db.put('jobs', { ...paused, scope: { origin: 'not an address' } });
    await catalog.resume(job.id);
    await vi.waitFor(async () =>
      expect(await getJob(test.db, job.id)).toMatchObject({ state: 'failed' }),
    );
  });

  it('[D44] with history off its data is kept 24 h after its last use, and no store is listed', async () => {
    const store = madeUpStore(load.size);
    const { job } = await begin(store, false);
    expect((await stopped(test.db, job.id)).state).toBe('completed');
    const snapshot = await snapshotOf(job);
    if (snapshot === undefined || snapshot.kind === 'profile') throw new Error('no snapshot');
    // From its last save on, and at the latest from the job's end, which is a use too.
    expect(snapshot.deleteAfter).toBeGreaterThanOrEqual(snapshot.finishedAt + RESUME_WINDOW_MS);
    expect(snapshot.deleteAfter).toBeLessThanOrEqual(Date.now() + RESUME_WINDOW_MS);
    expect(await test.db.count('stores')).toBe(0);
  });
});

describe('a store that keeps asking to wait (DESIGN §5.4, §5.6)', () => {
  it('[F5] resumes by itself once when the wait is over; limited again, it waits for a click', async () => {
    const store = madeUpStore({ products: 260 });
    const until = Date.now() + 400;
    store.script(
      '/products.json#2',
      { kind: 'paused', until },
      { kind: 'paused', until: Date.now() + 60_000 },
    );
    const catalog = catalogJobs(test, store.request);
    await catalog.start(at, settings(true));
    const job = await newestJob(test.db);
    expect(await stopped(test.db, job.id)).toMatchObject({ stateReason: 'store-limiting' });
    await vi.waitFor(() => expect(catalog.resumeTime(job.id)).toBe(until));
    // It asks again on its own, and is told to wait again.
    await vi.waitFor(() => expect(store.asked).toHaveLength(4), { timeout: 5_000 });
    expect((await stopped(test.db, job.id)).state).toBe('paused');
    expect(catalog.resumeTime(job.id)).toBeNull();
    await catalog.resume(job.id);
    await vi.waitFor(async () => expect((await getJob(test.db, job.id))?.state).toBe('completed'));
  });
});
