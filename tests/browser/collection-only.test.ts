// Products a collection holds that the product list load doesn't have (SRS F5 step 7, F6 step 3;
// D74, D77), and what a load's row can say while it waits (B7), against a real IndexedDB with a made-up
// store.
import { describe, expect, it, vi } from 'vitest';
import type { CatalogJobs, CatalogDeps } from '../../src/app/catalog';
import {
  collectionSources,
  readCollectionOnly,
  type CollectionOnly,
} from '../../src/app/collection-only';
import type { OnWait } from '../../src/app/job-waits';
import { clampSettings } from '../../src/core/settings/schema';
import { catalogSnapshotsOf } from '../../src/db/catalog';
import { madeUpStore } from './made-up-store';
import {
  catalogJobs,
  catalogPanel,
  newestJob,
  ORIGIN,
  present,
  stopped,
  STORE_KEY,
  testDb,
} from './support';

const test = testDb();
const settings = clampSettings({ keepHistory: true });
const where = { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/' };

async function ended(starting: Promise<unknown>): Promise<string> {
  await starting;
  return (await stopped(test.db, (await newestJob(test.db)).id)).state;
}

const loadCollection = (catalog: CatalogJobs, n: number, prefix = '/'): Promise<string> =>
  ended(
    catalog.startCollection(
      {
        ...where,
        prefix,
        collection: { handle: `collection-${n}`, id: String(400_000 + n), title: `Sale ${n}` },
      },
      settings,
    ),
  );

/** What only collections showed, beside the newest product list. */
async function only(most = 50): Promise<CollectionOnly> {
  const newest = present((await catalogSnapshotsOf(test.db, STORE_KEY))[0]);
  return readCollectionOnly(test.db, newest.id, await collectionSources(test.db, newest), most);
}

describe('products found through a collection but missing from the load (F5 step 7)', () => {
  it('[F5] names those a collection’s own load read, with every collection that lists them', async () => {
    const store = madeUpStore({ products: 3, collections: 2, inCollection: 5 });
    const catalog = catalogJobs(test, store.request);
    expect(await ended(catalog.start({ ...where, reported: 3 }, settings))).toBe('completed');
    expect(await only()).toEqual({ total: 0, products: [] });

    expect(await loadCollection(catalog, 1)).toBe('completed');
    expect(await loadCollection(catalog, 2)).toBe('completed');
    const found = await only();
    expect(found.total).toBe(2);
    expect(found.products).toEqual([
      {
        id: '4',
        known: { title: 'Product 4', handle: 'product-4' },
        collections: ['Sale 1', 'Sale 2'],
        readAt: expect.any(Number) as number,
      },
      {
        id: '5',
        known: { title: 'Product 5', handle: 'product-5' },
        collections: ['Sale 1', 'Sale 2'],
        readAt: expect.any(Number) as number,
      },
    ]);

    // The store lists them now: the next load has them, and nothing is said any more.
    store.products = 5;
    expect(await ended(catalog.start({ ...where, reported: 5 }, settings))).toBe('completed');
    expect(await only()).toEqual({ total: 0, products: [] });
  });

  it('[F5] [D77] a membership run knows only their numbers; those we can name come first, and all are counted', async () => {
    const store = madeUpStore({ products: 3, collections: 2, inCollection: 7 });
    const catalog = catalogJobs(test, store.request);
    expect(await ended(catalog.start({ ...where, reported: 3 }, settings))).toBe('completed');
    expect(await ended(catalog.startMembership({ ...where, reported: null }, settings))).toBe(
      'completed',
    );
    const unnamed = await only();
    expect(unnamed.total).toBe(4);
    expect(unnamed.products.map(({ id, known }) => [id, known])).toEqual([
      ['4', null],
      ['5', null],
      ['6', null],
      ['7', null],
    ]);
    expect(unnamed.products[0]?.collections).toEqual(['Collection 1', 'Collection 2']);

    // One collection's own load, of its first five products, says what two of them are.
    store.inCollection = 5;
    expect(await loadCollection(catalog, 1)).toBe('completed');
    const mixed = await only(3);
    expect(mixed.total).toBe(4);
    expect(mixed.products.map(({ known }) => known?.handle ?? null)).toEqual([
      'product-4',
      'product-5',
      null,
    ]);
  });

  it('[F5] another market’s collections say nothing about this load (P8)', async () => {
    const store = madeUpStore({ products: 3, inCollection: 5 });
    const request: NonNullable<CatalogDeps['request']> = (url, options) =>
      store.request(url.replace('/en-ca/', '/'), options);
    const catalog = catalogJobs(test, request);
    expect(await ended(catalog.start({ ...where, reported: 3 }, settings))).toBe('completed');
    expect(await loadCollection(catalog, 1, '/en-ca/')).toBe('completed');
    expect(await only()).toEqual({ total: 0, products: [] });
  });
});

describe('what a load’s row says while it waits (B7)', () => {
  it('[F5] [F6] every request of every kind of load can say so; the row stops when the run ends', async () => {
    const store = madeUpStore({ products: 2 });
    /** The path of each request that couldn't have said it waits. */
    const silent: string[] = [];
    let wait: { path: string; until: number } | null = null;
    const held: { onWait: OnWait; go(): void }[] = [];
    const { engine, catalog } = catalogPanel(test, async (url, options) => {
      const path = new URL(url).pathname;
      if (options.onWait === undefined) silent.push(path);
      if (wait !== null && path === wait.path) {
        const { until } = wait;
        wait = null;
        options.onWait?.('limited', until);
        await new Promise<void>((go) => held.push({ onWait: options.onWait as OnWait, go }));
      }
      return store.request(url, options);
    });

    const until = Date.now() + 60_000;
    wait = { path: '/products.json', until };
    const changed = vi.fn();
    const stop = engine.follow(changed);
    await catalog.start({ ...where, reported: 2 }, settings);
    const { id } = await newestJob(test.db);
    await vi.waitFor(() => expect(engine.waitOf(id)).toEqual({ kind: 'limited', until }));
    expect(changed).toHaveBeenCalled();
    stop();
    held[0]?.go();
    expect((await stopped(test.db, id)).state).toBe('completed');
    await vi.waitFor(() => expect(engine.waitOf(id)).toBeNull());

    const newest = present((await catalogSnapshotsOf(test.db, STORE_KEY))[0]);
    const others: (() => Promise<unknown>)[] = [
      () =>
        catalog.start(
          {
            ...where,
            reported: 2,
            reader: 'storefront-graphql',
            market: { country: 'PK', language: 'EN' },
          },
          settings,
        ),
      () => catalog.start({ ...where, reported: 2, reader: 'sitemap' }, settings),
      () => catalog.startCollections({ ...where, reported: null }, settings),
      () => catalog.startMembership({ ...where, reported: null }, settings),
      () =>
        catalog.startEnrich(
          { ...where, snapshotId: newest.id, products: [{ id: '1', handle: 'product-1' }] },
          settings,
        ),
    ];
    for (const start of others) expect(await ended(start())).toBe('completed');
    expect(await loadCollection(catalog, 1)).toBe('completed');
    expect(silent).toEqual([]);
  });
});
