// What only the fallback loads and enrichment meet (SRS F5, F5-FB; docs/DESIGN.md §5.3, §6.3, §6.6;
// D78): GraphQL pages that cost too much and variants past 100, a sitemap's files, and one `.js` per
// product. Against a real IndexedDB, Web Locks and XML parser, and a made-up store.
import { describe, expect, it, vi } from 'vitest';
import type { CatalogDeps, CatalogJobs } from '../../src/app/catalog';
import { askOf } from '../../src/core/catalog/asking';
import type { CatalogReport, FallbackReader } from '../../src/core/catalog/load';
import { CURSOR_VERSIONS, type JobRecord } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { STOREFRONT_API_VERSION } from '../../src/core/shopify/versions';
import { readSavedProduct } from '../../src/db/browse';
import { getCatalogSnapshot, sitemapItemsFrom } from '../../src/db/catalog';
import { markDeleting } from '../../src/db/history';
import { getJob } from '../../src/db/jobs';
import { attachDiagnosticsWriter } from '../../src/platform/diagnostics';
import type { DiagnosticEntry } from '../../src/shared/diagnostics';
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

const OFFLINE: Outcome = { kind: 'offline' };
const FAILED: Outcome = { kind: 'failed', last: 'server-error' };
const BLOCKED: Outcome = { kind: 'blocked' };
const settings = clampSettings({ keepHistory: true });

async function begin(
  store: MadeUpStore,
  reader: FallbackReader | null,
  deps: Partial<CatalogDeps> = {},
): Promise<{ catalog: CatalogJobs; job: JobRecord }> {
  const catalog = catalogJobs(test, store.request, deps);
  await catalog.start(
    {
      storeKey: STORE_KEY,
      origin: ORIGIN,
      prefix: '/',
      reported: store.products,
      ...(reader === null ? {} : { reader }),
    },
    settings,
  );
  const job = await newestJob(test.db);
  return { catalog, job: await stopped(test.db, job.id) };
}

/** Resumes a paused job and waits for it to pause again or end. */
async function goOn(catalog: CatalogJobs, job: JobRecord): Promise<JobRecord> {
  const { startedAt, checkpointAt, lastUsedAt } = present(await getJob(test.db, job.id));
  await catalog.resume(job.id);
  await vi.waitFor(async () => {
    const now = present(await getJob(test.db, job.id));
    expect([now.startedAt, now.checkpointAt, now.lastUsedAt]).not.toEqual([
      startedAt,
      checkpointAt,
      lastUsedAt,
    ]);
  });
  return stopped(test.db, job.id);
}

const reportOf = async (job: JobRecord): Promise<CatalogReport> =>
  present(await getCatalogSnapshot(test.db, job.snapshotId ?? '')).report;

const TOO_COMPLEX = json({ errors: [{ extensions: { code: 'MAX_COMPLEXITY_EXCEEDED' } }] });

describe('Storefront GraphQL (SRS F5-FB (a); DESIGN §6.3)', () => {
  it('[F5] a page that costs too much is asked for again with half as many products', async () => {
    const store = madeUpStore({ products: 12 });
    store.script('graphql#0', TOO_COMPLEX, TOO_COMPLEX);
    const { job } = await begin(store, 'storefront-graphql');
    expect(job.state).toBe('completed');
    // 10, then 5, then 2 products a page.
    expect(store.asked.slice(0, 4)).toEqual(['graphql#0', 'graphql#0', 'graphql#0', 'graphql#2']);
    expect((await reportOf(job)).received).toBe(12);
  });

  it('[F5] a single product too large to read ends the load, keeping what came before', async () => {
    const enough = Array.from({ length: 5 }, () => TOO_COMPLEX);
    const none = madeUpStore({ products: 12 });
    none.script('graphql#0', ...enough);
    expect((await begin(none, 'storefront-graphql')).job).toMatchObject({
      state: 'failed',
      stateReason: 'graphql-unavailable',
    });
    const some = madeUpStore({ products: 12 });
    some.script('graphql#10', ...enough);
    const { job } = await begin(some, 'storefront-graphql');
    expect(job.state).toBe('completed_with_gaps');
    expect(await reportOf(job)).toMatchObject({ received: 10, stop: 'product-too-large' });
  });

  it('[D40] an answer of another API version is noted once a load; the load goes on', async () => {
    const noted: DiagnosticEntry[] = [];
    attachDiagnosticsWriter((entry) => Promise.resolve(void noted.push(entry)), true);
    const answeredBy = async (apiVersion: string): Promise<string> => {
      const store = madeUpStore({ products: 12, variants: 120 });
      const { request } = store;
      store.request = async (url, options) => {
        const outcome = await request(url, options);
        return outcome.kind === 'json' ? { ...outcome, apiVersion } : outcome;
      };
      const { job } = await begin(store, 'storefront-graphql');
      return job.state;
    };
    expect(await answeredBy(STOREFRONT_API_VERSION)).toBe('completed');
    expect(noted).toEqual([]);
    expect(await answeredBy('2099-01')).toBe('completed');
    // Our own code and the store's name: never the header's text.
    expect(noted).toEqual([
      {
        id: expect.any(String),
        time: expect.any(Number),
        area: 'catalog',
        code: 'graphql.other-version',
        storeDomain: new URL(ORIGIN).hostname,
      },
    ]);
  });

  it('[F5] a product whose further variants can’t be read is kept, and named as cut', async () => {
    const store = madeUpStore({ products: 3, variants: 120 });
    store.script('variants#1', FAILED);
    store.script('variants#3', TOO_COMPLEX);
    const { job } = await begin(store, 'storefront-graphql');
    expect(job.state).toBe('completed_with_gaps');
    expect(await reportOf(job)).toMatchObject({ received: 3, variantsUnread: ['1', '3'] });
    const variants = async (id: string) =>
      (await readSavedProduct(test.db, job.snapshotId ?? '', id))?.product.variants.length;
    expect([await variants('1'), await variants('2')]).toEqual([100, 120]);
  });

  it('[F5] offline between a product’s variants: its page is read again on resume', async () => {
    const store = madeUpStore({ products: 2, variants: 120 });
    store.script('variants#2', OFFLINE);
    const { catalog, job } = await begin(store, 'storefront-graphql');
    expect(job).toMatchObject({ state: 'paused', stateReason: 'offline' });
    expect((await goOn(catalog, job)).state).toBe('completed');
    expect(store.asked).toEqual([
      'graphql#0',
      'variants#1',
      'variants#2',
      'graphql#0',
      'variants#1',
      'variants#2',
    ]);
  });

  it('[F5] asks before its 51st request, even in the middle of a page of variants', async () => {
    // Ten products with Shopify's 2,048 variants: eight more requests each.
    const store = madeUpStore({ products: 10, variants: 2_048 });
    const { catalog, job } = await begin(store, 'storefront-graphql');
    expect(job).toMatchObject({ state: 'paused', stateReason: 'needs-approval' });
    expect(store.asked).toHaveLength(50);
    expect(askOf(job.cursor)).toMatchObject({ unit: 'pages', requests: 1 });
    expect(await getCatalogSnapshot(test.db, job.snapshotId ?? '')).toBeNull();
    expect((await goOn(catalog, job)).state).toBe('completed');
    expect((await reportOf(job)).received).toBe(10);
  });

  it('[D37] a Pause click stops the request that is out; Resume finishes the load', async () => {
    const store = madeUpStore({ products: 15 });
    const held = store.hold('graphql#10');
    const catalog = catalogJobs(test, store.request);
    await catalog.start(
      {
        storeKey: STORE_KEY,
        origin: ORIGIN,
        prefix: '/',
        reported: 15,
        reader: 'storefront-graphql',
      },
      settings,
    );
    await held;
    const job = await newestJob(test.db);
    await catalog.pause(job.id);
    expect(await stopped(test.db, job.id)).toMatchObject({ stateReason: 'user-paused' });
    await catalog.resume(job.id);
    await vi.waitFor(async () => expect((await getJob(test.db, job.id))?.state).toBe('completed'));
    expect(await reportOf(job)).toMatchObject({ received: 15, duplicates: 0 });
  });
});

describe('the sitemap (SRS F5-FB (b); DESIGN §6.6)', () => {
  const itemsOf = (job: JobRecord) => sitemapItemsFrom(test.db, job.id, 0);

  it('[F5] offline at each step: it carries on from the step it was at', async () => {
    const store = madeUpStore({ products: 3 });
    const steps = ['/cart.js', '/sitemap.xml', '/sitemap_products_1.xml', '/products/product-2.js'];
    for (const key of steps) store.script(key, OFFLINE);
    const { catalog, job } = await begin(store, 'sitemap');
    let now = job;
    for (const key of steps) {
      expect(now, key).toMatchObject({ state: 'paused', stateReason: 'offline' });
      now = await goOn(catalog, now);
    }
    expect(now.state).toBe('completed');
    expect((await reportOf(now)).received).toBe(3);
    // The index was read once it could be, and never again.
    expect(store.asked.filter((key) => key === '/sitemap.xml')).toHaveLength(2);
  });

  it('[F5] a product in two files is read once; its date is kept', async () => {
    const store = madeUpStore({
      products: 3,
      files: [
        ['product-1', 'product-2'],
        ['product-2', 'product-3'],
      ],
    });
    const { job } = await begin(store, 'sitemap');
    expect(job.state).toBe('completed');
    expect((await itemsOf(job)).map(({ handle, lastmod }) => [handle, lastmod])).toEqual(
      ['product-1', 'product-2', 'product-3'].map((handle) => [handle, '2026-12-01']),
    );
  });

  it('[F5] a file that can’t be read is a gap; none readable, or none listed, is a failure', async () => {
    const files = [['product-1'], ['product-2']];
    const one = madeUpStore({ products: 2, files });
    one.script('/sitemap_products_1.xml', { kind: 'xml', text: 'not xml' });
    const { job } = await begin(one, 'sitemap');
    expect(job.state).toBe('completed_with_gaps');
    expect(await reportOf(job)).toMatchObject({ received: 1, failedFiles: 1 });

    const both = madeUpStore({ products: 2, files });
    both.script('/sitemap_products_1.xml', NOT_FOUND);
    both.script('/sitemap_products_2.xml', FAILED);
    const none = madeUpStore({ products: 2, files: [] });
    const page = madeUpStore({ products: 2, files });
    page.script('/sitemap.xml', NOT_FOUND);
    for (const store of [both, none, page]) {
      expect((await begin(store, 'sitemap')).job).toMatchObject({
        state: 'failed',
        stateReason: 'sitemap-unavailable',
      });
    }
  });

  it('[F5] files that list no product: read to the end, and empty', async () => {
    const { job } = await begin(madeUpStore({ products: 0, files: [[]] }), 'sitemap');
    expect(await reportOf(job)).toMatchObject({ received: 0, listed: 0, stop: 'last-page' });
  });

  it('[F5] asks before reading more than 50 files, then again for their products', async () => {
    const handles = Array.from({ length: 60 }, (_, n) => `product-${n + 1}`);
    const store = madeUpStore({ products: 60, files: handles.map((handle) => [handle]) });
    const { catalog, job } = await begin(store, 'sitemap');
    expect(job.stateReason).toBe('needs-approval');
    expect(askOf(job.cursor)).toMatchObject({ unit: 'sitemap-files', requests: 60 });
    const again = await goOn(catalog, job);
    expect(again.stateReason).toBe('needs-approval');
    expect(askOf(again.cursor)).toMatchObject({ unit: 'products', requests: 60 });
    expect((await goOn(catalog, again)).state).toBe('completed');
    expect((await reportOf(job)).received).toBe(60);
  });

  it('[F5] [D71] two products in a row that can’t be read stop it; two gone ones don’t', async () => {
    const failing = madeUpStore({ products: 4 });
    failing.script('/products/product-1.js', FAILED);
    failing.script('/products/product-2.js', json({ id: null, variants: [] }));
    expect((await begin(failing, 'sitemap')).job).toMatchObject({
      state: 'failed',
      stateReason: 'catalog-unavailable',
    });
    const gone = madeUpStore({ products: 4 });
    gone.script('/products/product-1.js', NOT_FOUND);
    gone.script('/products/product-2.js', NOT_FOUND);
    const { job } = await begin(gone, 'sitemap');
    expect(job.state).toBe('completed_with_gaps');
    expect(await reportOf(job)).toMatchObject({ received: 2, failedProducts: 2 });
  });

  it('[F5] stopped by the store: at the currency nothing is saved, later what was read stays', async () => {
    for (const key of ['/cart.js', '/sitemap.xml', '/sitemap_products_1.xml']) {
      const store = madeUpStore({ products: 3 });
      store.script(key, BLOCKED);
      expect((await begin(store, 'sitemap')).job, key).toMatchObject({
        state: 'failed',
        stateReason: 'stopped-by-store',
      });
    }
    const late = madeUpStore({ products: 3 });
    late.script('/products/product-3.js', BLOCKED);
    const { job } = await begin(late, 'sitemap');
    expect(job.state).toBe('completed_with_gaps');
    expect(await reportOf(job)).toMatchObject({ received: 2, stop: 'stopped-by-store' });
  });

  it('[D37] deleted while paused, or a position it can’t read: it ends', async () => {
    const store = madeUpStore({ products: 3 });
    store.script('/products/product-2.js', OFFLINE);
    const { catalog, job } = await begin(store, 'sitemap');
    await markDeleting(test.db, job.snapshotId ?? '');
    expect(await goOn(catalog, job)).toMatchObject({
      state: 'failed',
      stateReason: 'data-deleted',
    });
    await test.db.put('jobs', {
      ...job,
      cursor: { v: CURSOR_VERSIONS.catalog, reader: 'sitemap' },
    });
    expect(await goOn(catalog, job)).toMatchObject({ stateReason: 'older-version' });
  });

  it('[F5] where there is no XML parser nothing is asked', async () => {
    const store = madeUpStore();
    const { job } = await begin(store, 'sitemap', { parseSitemap: undefined });
    expect(job).toMatchObject({ state: 'failed', stateReason: 'nothing-saved' });
    expect(store.asked).toEqual([]);
  });
});

describe('barcodes and weights (SRS F5; D78)', () => {
  /** A loaded catalog of `products`, then an enrichment of the first `chosen` of them. */
  async function enrich(
    store: MadeUpStore,
    chosen: { id: string; handle: string }[],
  ): Promise<{ catalog: CatalogJobs; job: JobRecord; snapshotId: string }> {
    const { catalog, job } = await begin(store, null);
    const snapshotId = job.snapshotId ?? '';
    store.asked.length = 0;
    await catalog.startEnrich(
      { storeKey: STORE_KEY, snapshotId, origin: ORIGIN, prefix: '/', products: chosen },
      settings,
    );
    const { id } = await newestJob(test.db);
    return { catalog, job: await stopped(test.db, id), snapshotId };
  }
  const choose = (...ids: number[]) =>
    ids.map((id) => ({ id: String(id), handle: `product-${id}` }));
  const barcodeOf = async (snapshotId: string, id: number) =>
    (await readSavedProduct(test.db, snapshotId, String(id)))?.product.variants[0]?.barcode;

  it('[D78] offline: pauses, then carries on from the product it stopped at', async () => {
    const store = madeUpStore({ products: 3 });
    store.script('/products/product-2.js', OFFLINE);
    const { catalog, job, snapshotId } = await enrich(store, choose(1, 2, 3));
    expect(job).toMatchObject({ stateReason: 'offline', progress: { done: 1, total: 3 } });
    expect((await goOn(catalog, job)).state).toBe('completed');
    expect(store.asked.filter((key) => key === '/products/product-1.js')).toHaveLength(1);
    expect(await barcodeOf(snapshotId, 3)).toBe('400638133393');
  });

  it('[D78] stopped by the store: at once, keeping what it filled', async () => {
    const store = madeUpStore({ products: 3 });
    store.script('/products/product-2.js', BLOCKED);
    const { job, snapshotId } = await enrich(store, choose(1, 2, 3));
    expect(job).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'stopped-by-store',
    });
    expect(await barcodeOf(snapshotId, 1)).toBeDefined();
    expect(await barcodeOf(snapshotId, 2)).toBeUndefined();
  });

  it('[D78] a handle that now names another product, or isn’t saved, fills nothing', async () => {
    const store = madeUpStore({ products: 4 });
    // Product 1's address was given to a new product; the next answers something else entirely.
    store.script('/products/product-1.js', json(productJs(99, 'product-1')));
    store.script('/products/product-2.js', { kind: 'xml', text: '' });
    const { job, snapshotId } = await enrich(store, [
      ...choose(1, 2, 3),
      { id: '777', handle: 'product-4' },
      ...choose(4),
      { id: '4', handle: '' },
    ]);
    expect(job.state).toBe('completed_with_gaps');
    const items = await test.db.getAll('jobItems', IDBKeyRange.bound([job.id], [job.id, []]));
    expect(items.map(({ status, reason }) => reason ?? status)).toEqual([
      'other-product',
      'unexpected-answer',
      'saved',
      'not-saved',
      'saved',
      'unusable-handle',
    ]);
    // Without a usable address nothing is asked.
    expect(store.asked).toHaveLength(5);
    expect(await barcodeOf(snapshotId, 1)).toBeUndefined();
    expect(await barcodeOf(snapshotId, 3)).toBeDefined();
  });

  it('[D78] an answer without a usable product is a failure, not an empty barcode', async () => {
    const store = madeUpStore({ products: 1 });
    store.script('/products/product-1.js', json({ id: null, variants: [] }));
    const { job } = await enrich(store, choose(1));
    expect(job.errorSummary.countsByReason).toEqual({ 'unexpected-answer': 1 });
  });

  it('[D78] nothing chosen: done, with a report that says so', async () => {
    const { job, snapshotId } = await enrich(madeUpStore(), []);
    expect(job.state).toBe('completed');
    expect((await getCatalogSnapshot(test.db, snapshotId))?.enrichment).toMatchObject({
      listed: 0,
    });
  });

  it('[D78] [D37] a Pause click, a deleted catalog, a damaged position and our own faults end it as they should', async () => {
    const store = madeUpStore({ products: 2 });
    const held = store.hold('/products/product-2.js');
    const { catalog, job: load } = await begin(store, null);
    const snapshotId = load.snapshotId ?? '';
    const input = {
      storeKey: STORE_KEY,
      snapshotId,
      origin: ORIGIN,
      prefix: '/',
      products: choose(1, 2),
    };
    await catalog.startEnrich(input, settings);
    await held;
    const { id } = await newestJob(test.db);
    await vi.waitFor(async () => expect((await getJob(test.db, id))?.progress.done).toBe(1));
    await catalog.pause(id);
    const paused = await stopped(test.db, id);
    expect(paused.stateReason).toBe('user-paused');

    await test.db.put('jobs', { ...paused, cursor: { v: 1 } });
    expect(await goOn(catalog, paused)).toMatchObject({ stateReason: 'older-version' });
    await test.db.put('jobs', { ...paused, scope: null });
    expect(await goOn(catalog, paused)).toMatchObject({
      state: 'failed',
      stateReason: 'older-version',
    });
    await test.db.put('jobs', paused);
    store.script('/products/product-2.js', () => Promise.reject(new Error('our own fault')));
    expect((await goOn(catalog, paused)).state).toBe('completed_with_gaps');

    // Deleted while the answer was on its way: the write finds it gone.
    await test.db.put('jobs', paused);
    store.script('/products/product-2.js', async () => {
      await markDeleting(test.db, snapshotId);
      return FAILED;
    });
    expect(await goOn(catalog, paused)).toMatchObject({
      state: 'failed',
      stateReason: 'data-deleted',
    });
  });
});
