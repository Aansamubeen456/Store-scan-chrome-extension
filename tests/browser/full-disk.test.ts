// A disk that fills up while loads are saving (docs/DESIGN.md §7.4): Chrome's own storage limit, set
// low, against a real IndexedDB in a bucket of its own (see `ownBucket`).
import { expect, it, vi } from 'vitest';
import type { CatalogJobs } from '../../src/app/catalog';
import type { JobRecord } from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import { getJob } from '../../src/db/jobs';
import { madeUpStore } from './made-up-store';
import {
  catalogJobs,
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
  ).join('');

const at = { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: null };
const settings = clampSettings({ keepHistory: true });

it('[D37] every load pauses with nothing half-written, and finishes once there is space', async () => {
  const makeSpace = await fillDisk(12_000_000);
  const large = noise(1_500_000);
  const huge = noise(8_000_000);

  async function run(start: (catalog: CatalogJobs) => Promise<unknown>, catalog: CatalogJobs) {
    await start(catalog);
    return stopped(test.db, (await newestJob(test.db)).id);
  }

  // Barcodes and weights: the catalog fits, but not a second copy of its one large product.
  const one = catalogJobs(test, madeUpStore({ products: 1, body: () => huge }).request);
  const loaded = await run((catalog) => catalog.start(at, settings), one);
  expect(loaded.state).toBe('completed');
  const enriched = await run(
    (catalog) =>
      catalog.startEnrich(
        {
          storeKey: STORE_KEY,
          snapshotId: loaded.snapshotId ?? '',
          origin: ORIGIN,
          prefix: '/',
          products: [{ id: '1', handle: 'product-1' }],
        },
        settings,
      ),
    one,
  );

  // Lists: the first page fits, the ten large ones after it don't.
  const many = madeUpStore({
    products: 260,
    collections: 260,
    body: (n) => (n > 250 ? large : ''),
  });
  const lists = catalogJobs(test, many.request);
  const products = await run((catalog) => catalog.start(at, settings), lists);
  const collections = await run((catalog) => catalog.startCollections(at, settings), lists);

  const paused: [CatalogJobs, JobRecord, before: number, after: number][] = [
    [one, enriched, 0, 1],
    [lists, products, 250, 260],
    [lists, collections, 250, 260],
  ];
  for (const [, job, before] of paused) {
    expect(job).toMatchObject({
      state: 'paused',
      stateReason: 'disk-full',
      progress: { done: before },
    });
  }
  // What each saved is exactly what its position says.
  expect(await test.db.count('collections')).toBe(250);
  expect(await test.db.count('snapshotProducts')).toBe(251);
  expect(await test.db.count('productRecords')).toBe(251);

  await makeSpace();
  for (const [catalog, job, , after] of paused) {
    await catalog.resume(job.id);
    await vi.waitFor(
      async () =>
        expect(await getJob(test.db, job.id)).toMatchObject({
          state: 'completed',
          progress: { done: after },
        }),
      { timeout: 10_000 },
    );
  }
  expect(await test.db.count('collections')).toBe(260);
  expect(await test.db.count('snapshotProducts')).toBe(261);
});
