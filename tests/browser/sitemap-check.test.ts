// The check for products a load missed, and reading them into it (SRS F5 step 7; docs/DESIGN.md §5.1,
// §6.6, §7.2). Against a real IndexedDB, Web Locks and XML parser, and a made-up store whose sitemap
// names more than its list. The rules are in `tests/unit/check.test.ts`.
import { describe, expect, it, vi } from 'vitest';
import type { CatalogDeps, CatalogJobs } from '../../src/app/catalog';
import { askOf } from '../../src/core/catalog/asking';
import type { JobRecord } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { readSavedProduct } from '../../src/db/browse';
import {
  catalogSnapshotsOf,
  getCatalogSnapshot,
  sitemapItemsFrom,
  snapshotRowsInOrder,
} from '../../src/db/catalog';
import { deleteJob, getJob } from '../../src/db/jobs';
import { CHECK_WINDOW_MS } from '../../src/shared/limits';
import { madeUpStore, productJs, type MadeUpStore } from './made-up-store';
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
const REFUSED: Outcome = { kind: 'refused' };
const settings = (askBeforeRequests = 50) =>
  clampSettings({ keepHistory: true, askBeforeRequests });
const handles = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `product-${from + i}`);
const js = (handle: string) => `/products/${handle}.js`;

/** Five products in the store's list, and what its sitemap names. */
const storeOf = (named: string[], more: Parameters<typeof madeUpStore>[0] = {}) =>
  madeUpStore({ products: 5, files: [named], ...more });

interface Loaded {
  store: MadeUpStore;
  catalog: CatalogJobs;
  id: string;
}

/** A finished load of the store's list; what it asked for is forgotten. */
async function loaded(store: MadeUpStore, deps: Partial<CatalogDeps> = {}): Promise<Loaded> {
  const catalog = catalogJobs(test, store.request, deps);
  await catalog.start(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: store.products },
    settings(),
  );
  const job = await stopped(test.db, (await newestJob(test.db)).id);
  store.asked.length = 0;
  return { store, catalog, id: job.snapshotId ?? '' };
}

const loadOf = async ({ id }: Loaded) => present(await getCatalogSnapshot(test.db, id));
const target = ({ id }: Loaded) => ({
  storeKey: STORE_KEY,
  snapshotId: id,
  origin: ORIGIN,
  prefix: '/',
});

/** The job just started, once it has paused or ended. */
const settled = async (): Promise<JobRecord> => stopped(test.db, (await newestJob(test.db)).id);

async function check(of: Loaded, askAbove = 50): Promise<JobRecord> {
  await of.catalog.startCheck(target(of), settings(askAbove));
  return settled();
}

async function read(of: Loaded, askAbove = 50): Promise<JobRecord> {
  const { report } = await loadOf(of);
  const checkJobId = present(report.check).jobId;
  await of.catalog.startMissed({ ...target(of), checkJobId }, settings(askAbove));
  return settled();
}

/** Continues or resumes a paused job until it stops again. */
async function goOn({ catalog }: Loaded, job: JobRecord): Promise<JobRecord> {
  await catalog.resume(job.id);
  return vi.waitFor(async () => {
    const now = present(await getJob(test.db, job.id));
    expect(['running', 'queued', 'paused']).not.toContain(now.state);
    return now;
  });
}

const idsOf = async (of: Loaded) =>
  (await snapshotRowsInOrder(test.db, of.id)).map(({ productId }) => productId);

describe('the check for missed products (SRS F5 step 7)', () => {
  it('[F5] [P2] [D92] names what the sitemap lists and the load lacks, and asks for nothing else', async () => {
    const of = await loaded(storeOf(handles(1, 7)));
    const before = await loadOf(of);
    expect(before.status).toBe('complete');
    const job = await check(of);
    expect(job).toMatchObject({ type: 'verify', state: 'completed', progress: { done: 7 } });
    expect(of.store.asked).toEqual(['/sitemap.xml', '/sitemap_products_1.xml']);
    const after = await loadOf(of);
    expect(after).toMatchObject({
      // Every page was read, and yet two products aren't here.
      status: 'incomplete',
      finishedAt: before.finishedAt,
      report: {
        received: 5,
        check: { jobId: job.id, listed: 7, missing: 2, named: handles(6, 7), added: 0 },
      },
    });
    const items = await sitemapItemsFrom(test.db, job.id, 0);
    expect(items.map(({ handle, status }) => [handle, status])).toEqual([
      ['product-6', 'planned'],
      ['product-7', 'planned'],
    ]);
  });

  it('[F5] [P2] a load that has them all is complete', async () => {
    const of = await loaded(storeOf(handles(1, 5)));
    expect((await check(of)).state).toBe('completed');
    expect(await loadOf(of)).toMatchObject({
      status: 'complete',
      report: { check: { listed: 5, missing: 0, named: [], failedFiles: 0 } },
    });
  });

  it('[F5] one sitemap file that can’t be read is said, and changes nothing else', async () => {
    const store = storeOf([], { files: [handles(1, 5), handles(6, 7)] });
    const of = await loaded(store);
    store.script('/sitemap_products_2.xml', FAILED);
    expect(await check(of)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'finished-with-gaps',
    });
    expect(await loadOf(of)).toMatchObject({
      status: 'complete',
      report: { check: { listed: 5, missing: 0, failedFiles: 1 } },
    });
  });

  it('[F5] without a readable sitemap the load stays as it was', async () => {
    const of = await loaded(storeOf(handles(1, 7)));
    const before = await loadOf(of);
    of.store.script('/sitemap.xml', NOT_FOUND);
    expect(await check(of)).toMatchObject({ state: 'failed', stateReason: 'sitemap-unavailable' });
    of.store.script('/sitemap_products_1.xml', FAILED);
    expect(await check(of)).toMatchObject({ state: 'failed', stateReason: 'sitemap-unavailable' });
    of.store.script('/sitemap.xml', { kind: 'blocked' });
    expect(await check(of)).toMatchObject({ state: 'failed', stateReason: 'stopped-by-store' });
    expect(await loadOf(of)).toEqual(before);
  });

  it('[F5] asks first when the sitemap has more files than the user’s own number of requests', async () => {
    const store = storeOf([], { files: handles(1, 7).map((handle) => [handle]) });
    const of = await loaded(store);
    const job = await check(of, 5);
    expect(job).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(askOf(job.cursor)).toMatchObject({ unit: 'check-files', requests: 7 });
    expect(store.asked).toEqual(['/sitemap.xml']);
    // It runs again from its start, and doesn't ask twice (§5.1).
    expect((await goOn(of, job)).state).toBe('completed');
    expect((await loadOf(of)).report.check).toMatchObject({ listed: 7, missing: 2 });
  });
});

describe('the missed products, read into the load (SRS F5 step 7)', () => {
  it('[F5] [P8] [D92] one request each, last in store order, each saying where it was read', async () => {
    const of = await loaded(storeOf(['product-7', ...handles(1, 6)]));
    const before = await loadOf(of);
    await check(of);
    of.store.asked.length = 0;
    const job = await read(of);
    expect(job).toMatchObject({
      type: 'missed',
      state: 'completed',
      progress: { done: 2, total: 2 },
    });
    // The currency first: they join products priced in the load's own.
    expect(of.store.asked).toEqual(['/cart.js', js('product-7'), js('product-6')]);
    expect(await loadOf(of)).toMatchObject({
      status: 'complete',
      finishedAt: before.finishedAt,
      source: ['products.json'],
      report: { received: 7, check: { jobId: job.id, missing: 0, named: [], added: 2 } },
    });
    expect(await idsOf(of)).toEqual(['1', '2', '3', '4', '5', '7', '6']);
    const rows = await snapshotRowsInOrder(test.db, of.id);
    expect(rows[5]).toMatchObject({ source: 'product.js', fetchIndex: 5 });
    // Its price is written as the store's list writes prices (§6.2).
    const saved = present(await readSavedProduct(test.db, of.id, '7'));
    expect(saved.product.variants[0]?.price).toBe('10.00');
    expect(await catalogSnapshotsOf(test.db, STORE_KEY)).toHaveLength(1);

    // Checked again: nothing more, and what was added is still said.
    await check(of);
    expect((await loadOf(of)).report.check).toMatchObject({ missing: 0, added: 2 });
  });

  it('[F5] [P2] makes up for a page that failed, after asking', async () => {
    const store = madeUpStore({ products: 510 });
    store.script('/products.json#2', FAILED);
    const of = await loaded(store);
    expect(await loadOf(of)).toMatchObject({ status: 'incomplete', report: { received: 260 } });
    await check(of);
    expect((await loadOf(of)).report.check).toMatchObject({
      missing: 250,
      named: handles(251, 270),
    });
    store.asked.length = 0;
    const asking = await read(of);
    expect(asking).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(askOf(asking.cursor)).toMatchObject({ unit: 'missed', requests: 250 });
    expect(store.asked).toEqual(['/cart.js']);
    expect((await goOn(of, asking)).state).toBe('completed');
    // The currency was confirmed before the question.
    expect(store.asked).toHaveLength(251);
    const { status, report } = await loadOf(of);
    expect(status).toBe('complete');
    expect(report).toMatchObject({ received: 510, failedPages: [{ page: 2 }] });
    expect(new Set(await idsOf(of)).size).toBe(510);
  });

  it('[F5] a product that is gone, or in the load under another address, isn’t missing', async () => {
    const store = storeOf([...handles(1, 5), 'left-the-store', 'old-name']);
    const of = await loaded(store);
    await check(of);
    store.script(js('old-name'), json(productJs(2, 'old-name')));
    expect((await read(of)).state).toBe('completed');
    expect(await loadOf(of)).toMatchObject({
      status: 'complete',
      report: { received: 5, check: { missing: 0, added: 0, known: 1, gone: 1 } },
    });
  });

  it('[F5] two failures in a row end it; what is left stays missing and can be tried again', async () => {
    const store = storeOf(handles(1, 9));
    const of = await loaded(store);
    await check(of);
    store.script(js('product-7'), FAILED);
    store.script(js('product-8'), FAILED);
    expect(await read(of)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'finished-with-gaps',
    });
    expect(await loadOf(of)).toMatchObject({
      status: 'incomplete',
      report: { received: 6, check: { missing: 3, named: handles(7, 9), added: 1 } },
    });
    store.asked.length = 0;
    expect((await read(of)).state).toBe('completed');
    expect(store.asked).toEqual(['/cart.js', ...handles(7, 9).map(js)]);
    expect((await loadOf(of)).report).toMatchObject({ received: 9, check: { added: 4 } });
    expect(await idsOf(of)).toHaveLength(9);
  });

  it('[F5] a refusal ends it at once and keeps what was read', async () => {
    const store = storeOf(handles(1, 8));
    const of = await loaded(store);
    await check(of);
    store.script(js('product-7'), REFUSED);
    expect(await read(of)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'refused',
    });
    expect((await loadOf(of)).report).toMatchObject({
      received: 6,
      check: { missing: 2, named: handles(7, 8) },
    });
  });

  it('[F5] [P8] [D92] adds nothing when the store’s prices aren’t surely in the load’s currency', async () => {
    const of = await loaded(storeOf(handles(1, 7)));
    await check(of);
    const before = await loadOf(of);
    for (const answer of [json({ currency: 'USD' }), FAILED]) {
      of.store.script('/cart.js', answer);
      of.store.asked.length = 0;
      expect(await read(of)).toMatchObject({ state: 'failed', stateReason: 'other-currency' });
      expect(of.store.asked).toEqual(['/cart.js']);
      expect(await loadOf(of)).toEqual(before);
    }
  });

  it('[F5] [D37] paused half-way, it goes on where it was, each product once', async () => {
    const store = storeOf(handles(1, 8));
    const of = await loaded(store);
    await check(of);
    const held = store.hold(js('product-7'));
    const { report } = await loadOf(of);
    await of.catalog.startMissed(
      { ...target(of), checkJobId: present(report.check).jobId },
      settings(),
    );
    await held;
    const { id } = await newestJob(test.db);
    await vi.waitFor(async () => expect((await loadOf(of)).report.received).toBe(6));
    await of.catalog.pause(id);
    const job = await stopped(test.db, id);
    expect(job.state).toBe('paused');
    store.asked.length = 0;
    expect((await goOn(of, job)).state).toBe('completed');
    expect(store.asked).toEqual([js('product-7'), js('product-8')]);
    expect(await idsOf(of)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  });

  it('[F5] [P2] one listed with exactly 250 variants leaves the load incomplete', async () => {
    const of = await loaded(storeOf(handles(1, 6), { many: new Map([[6, 300]]) }));
    await check(of);
    expect((await read(of)).state).toBe('completed');
    expect(await loadOf(of)).toMatchObject({
      status: 'incomplete',
      report: { variantsMayBeCut: ['6'], check: { missing: 0 } },
    });
    const rows = await snapshotRowsInOrder(test.db, of.id);
    expect(rows[5]?.variantsMayBeCut).toBe(true);
  });

  it('[F5] checks again first when what the check found is no longer saved', async () => {
    const of = await loaded(storeOf(handles(1, 6)));
    const found = await check(of);
    await deleteJob(test.db, found.id);
    const again = await read(of);
    expect(again).toMatchObject({ type: 'verify', state: 'completed' });
    expect(await read(of)).toMatchObject({ type: 'missed', state: 'completed' });
    expect((await loadOf(of)).report.received).toBe(6);
  });
});

describe('a load that can’t be added to any more', () => {
  it('[F5] [D92] over a day after it ended, old and new products aren’t mixed', async () => {
    let later = 0;
    const of = await loaded(storeOf(handles(1, 8)), { now: () => Date.now() + later });
    await check(of);
    const held = of.store.hold(js('product-7'));
    const { report } = await loadOf(of);
    const checkJobId = present(report.check).jobId;
    await of.catalog.startMissed({ ...target(of), checkJobId }, settings());
    await held;
    const { id } = await newestJob(test.db);
    await vi.waitFor(async () => expect((await loadOf(of)).report.received).toBe(6));
    await of.catalog.pause(id);
    later = CHECK_WINDOW_MS + 60_000;
    of.store.asked.length = 0;
    // What it added before stays.
    const paused = await stopped(test.db, id);
    expect(await goOn(of, paused)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'load-too-old',
    });
    expect(await read(of)).toMatchObject({ state: 'failed', stateReason: 'load-too-old' });
    expect(await check(of)).toMatchObject({ state: 'failed', stateReason: 'load-too-old' });
    expect(of.store.asked).toEqual([]);
    expect((await loadOf(of)).report.received).toBe(6);
  });

  it('[F5] a deleted load isn’t brought back', async () => {
    const of = await loaded(storeOf(handles(1, 6)));
    const row = await loadOf(of);
    await test.db.put('snapshots', { ...row, status: 'deleting' });
    expect(await check(of)).toMatchObject({ state: 'failed', stateReason: 'data-deleted' });
    await test.db.delete('snapshots', of.id);
    expect(await check(of)).toMatchObject({ state: 'failed', stateReason: 'data-deleted' });
    expect(of.store.asked).toEqual([]);

    // Deleted while the check's requests are out.
    const other = await loaded(storeOf(handles(1, 6)));
    const held = other.store.hold('/sitemap_products_1.xml');
    await other.catalog.startCheck(target(other), settings());
    await held;
    await test.db.delete('snapshots', other.id);
    const { id } = await newestJob(test.db);
    await other.catalog.pause(id);
    expect(await goOn(other, await stopped(test.db, id))).toMatchObject({
      state: 'failed',
      stateReason: 'data-deleted',
    });
    expect(await getCatalogSnapshot(test.db, other.id)).toBeNull();
  });
});
