// A disk that fills up while loads are saving (docs/DESIGN.md §7.4): Chrome's own storage limit, set
// low, against a real IndexedDB in a bucket of its own (see `ownBucket`). Each load starts with room and
// runs out of it. The panel is asked how it ended, not the database: Chrome sometimes finds no room even
// for that one line, and the panel then saves it later (V540).
import { expect, it, vi } from 'vitest';
import type { CatalogJobs } from '../../src/app/catalog';
import { JobEngine, pauseOrphanedJobs } from '../../src/app/jobs';
import { deleteLoads, deleteStoreHistory } from '../../src/app/history';
import { newJob } from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import { addJob, getJob } from '../../src/db/jobs';
import { madeUpStore } from './made-up-store';
import {
  catalogPanel,
  fillDisk,
  newestJob,
  ORIGIN,
  ownBucket,
  stopped,
  STORE_KEY,
  testDb,
} from './support';

ownBucket('full-disk');
const test = testDb();

/** Text no database can compress. */
const noise = (length: number): string =>
  Array.from({ length: Math.ceil(length / 60_000) }, () =>
    String.fromCharCode(
      ...crypto.getRandomValues(new Uint8Array(60_000)).map((n) => 33 + (n % 90)),
    ),
  )
    .join('')
    .slice(0, length);

/** Another job's rows, ever smaller, until Chrome refuses even 60 letters. */
async function useUpTheRest(): Promise<void> {
  let seq = 0;
  for (let size = 1_000_000; size >= 60; size = Math.floor(size / 4)) {
    const fits = (): Promise<boolean> =>
      test.db.put('jobItems', { jobId: 'other', seq, rest: noise(size) }).then(
        () => true,
        () => false,
      );
    while (await fits()) seq += 1;
  }
}

const at = { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: null };
const settings = clampSettings({ keepHistory: true });

type Start = (catalog: CatalogJobs) => Promise<unknown>;

/** The load pauses at `before`; with room again, Resume brings it to `after`. */
async function pausesAndFinishes(
  { engine, catalog }: ReturnType<typeof catalogPanel>,
  start: Start,
  makeSpace: () => Promise<void>,
  { before, after, halfWay }: { before: number; after: number; halfWay(): Promise<void> },
): Promise<void> {
  await start(catalog);
  const { id } = await newestJob(test.db);
  expect(await stopped(engine, id)).toMatchObject({
    state: 'paused',
    stateReason: 'disk-full',
    progress: { done: before },
  });
  // What it saved is exactly what its position says.
  await halfWay();
  await makeSpace();
  await catalog.resume(id);
  await vi.waitFor(
    async () =>
      expect(await getJob(test.db, id)).toMatchObject({
        state: 'completed',
        progress: { done: after },
      }),
    { timeout: 10_000 },
  );
}

it('[D37] barcodes and weights: a full disk pauses them with nothing half-written, and they finish once there is space', async () => {
  // The catalog fits, but not a second copy of its one large product.
  const makeSpace = await fillDisk(12_000_000);
  const huge = noise(8_000_000);
  const panel = catalogPanel(test, madeUpStore({ products: 1, body: () => huge }).request);
  await panel.catalog.start(at, settings);
  const loaded = await stopped(panel.engine, (await newestJob(test.db)).id);
  expect(loaded.state).toBe('completed');
  const chosen = {
    storeKey: STORE_KEY,
    snapshotId: loaded.snapshotId ?? '',
    origin: ORIGIN,
    prefix: '/',
    products: [{ id: '1', handle: 'product-1' }],
  };
  await pausesAndFinishes(panel, (catalog) => catalog.startEnrich(chosen, settings), makeSpace, {
    before: 0,
    after: 1,
    halfWay: async () => expect(await test.db.count('productRecords')).toBe(1),
  });
});

/** Lists of 260: the first page fits, the ten large ones after it don't. */
const LISTS: { name: string; start: Start; count: () => Promise<number[]> }[] = [
  {
    name: 'products',
    start: (catalog) => catalog.start(at, settings),
    count: () => Promise.all([test.db.count('snapshotProducts'), test.db.count('productRecords')]),
  },
  {
    name: 'collections',
    start: (catalog) => catalog.startCollections(at, settings),
    count: () => Promise.all([test.db.count('collections')]),
  },
];

it.each(LISTS)(
  '[D37] $name: a full disk pauses the load with nothing half-written, and it finishes once there is space',
  async ({ start, count }) => {
    const makeSpace = await fillDisk(12_000_000);
    const large = noise(1_500_000);
    const store = madeUpStore({
      products: 260,
      collections: 260,
      body: (n) => (n > 250 ? large : ''),
    });
    await pausesAndFinishes(catalogPanel(test, store.request), start, makeSpace, {
      before: 250,
      after: 260,
      halfWay: async () => expect(new Set(await count())).toEqual(new Set([250])),
    });
    expect(new Set(await count())).toEqual(new Set([260]));
  },
);

/** A load of 260 products that pauses at 250, on a disk that then has no room left at all. */
async function pausedWithNoRoom() {
  await fillDisk(12_000_000);
  const large = noise(1_500_000);
  const { request } = madeUpStore({ products: 260, body: (n) => (n > 250 ? large : '') });
  const { engine, catalog } = catalogPanel(test, request);
  await catalog.start(at, settings);
  const { id } = await newestJob(test.db);
  const { state, snapshotId = '' } = await stopped(engine, id);
  expect(state).toBe('paused');
  await useUpTheRest();
  return { engine, catalog, id, snapshotId };
}

it('[F13] [D37] with no room at all, a load is still deleted, and its job says so', async () => {
  const { engine, catalog, id, snapshotId } = await pausedWithNoRoom();
  await deleteLoads(test.db, [{ id: snapshotId, storeKey: STORE_KEY }], Date.now);
  expect(await test.db.count('snapshots')).toBe(0);
  expect(await test.db.count('productRecords')).toBe(0);
  // At once if there was room for that by then, else when the user resumes it.
  await vi.waitFor(async () => {
    if ((await engine.job(id))?.state === 'paused') await catalog.resume(id);
    expect(await engine.job(id)).toMatchObject({ stateReason: 'data-deleted' });
  });
});

it('[F13] [D37] with no room at all, a whole store goes with its paused load', async () => {
  const { engine } = await pausedWithNoRoom();
  await deleteStoreHistory(test.db, STORE_KEY, Date.now);
  for (const table of [
    'stores',
    'snapshots',
    'snapshotProducts',
    'productRecords',
    'jobs',
  ] as const)
    expect(await test.db.count(table)).toBe(0);
  expect(await engine.jobsOf(STORE_KEY)).toEqual([]);
});

it('[D37] with no room at all, a load that a closed panel left running is shown as paused', async () => {
  await fillDisk(12_000_000);
  const input = {
    type: 'catalog',
    storeKey: STORE_KEY,
    scope: {},
    settings,
    unit: 'products',
  } as const;
  const left = newJob({ ...input, id: 'left', extensionVersion: '0.0.1', now: 1 });
  await addJob(test.db, { ...left, state: 'running' });
  await useUpTheRest();
  const { stopped } = await pauseOrphanedJobs(test.db, Date.now());
  const engine = new JobEngine({ db: test.db, extensionVersion: '0.0.1', stopped });
  test.onClose(() => engine.close());
  // Chrome sometimes finds room for that one line after all: then the database says it itself.
  expect(await engine.jobsOf(STORE_KEY)).toMatchObject([{ id: 'left', state: 'paused' }]);
});
