// The collections list export as a job, against a real IndexedDB, Web Locks and DOM (SRS F6
// "Collections export", F8 format 4; docs/DESIGN.md §8.1, §8.4): a made-up store's list and one
// collection are loaded first, then exported. Only Chrome's downloads are a stand-in.
import { parse } from 'csv-parse/sync';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { CatalogJobs, type CatalogDeps } from '../../src/app/catalog';
import { ExportJobs, savedFilesOf } from '../../src/app/export';
import { JobEngine } from '../../src/app/jobs';
import { tryHold } from '../../src/app/locks';
import type { MembershipReport } from '../../src/core/catalog/membership';
import { snapshotLockName, type JobRecord, type JobState } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings } from '../../src/core/settings/schema';
import { collectionsOf, listSnapshotsOf } from '../../src/db/collections';
import { deleteSnapshotRows, markDeleting } from '../../src/db/history';
import { getJob } from '../../src/db/jobs';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { collectionReadings } from '../../src/db/readings';
import {
  DB_NAME,
  type CollectionListSnapshotRow,
  type CollectionSnapshotRow,
} from '../../src/db/schema';
import { htmlToText } from '../../src/panel/dom/text';
import type { SaveOutcome } from '../../src/platform/downloads';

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

/** A store with this many collections; the first one lists three products. */
const fakeRequest =
  (collections: number, lastPageFails: boolean): NonNullable<CatalogDeps['request']> =>
  (url) => {
    const { pathname, searchParams } = new URL(url);
    const page = Number(searchParams.get('page') ?? '1');
    if (pathname === '/cart.js') return Promise.resolve(json({ currency: 'PKR' }));
    if (pathname === '/collections.json') {
      const before = (page - 1) * 250;
      const length = Math.max(0, Math.min(250, collections - before));
      if (lastPageFails && length < 250) {
        return Promise.resolve({ kind: 'failed', last: 'server-error' });
      }
      return Promise.resolve(
        json({
          collections: Array.from({ length }, (_, i) => ({
            id: before + i + 1,
            handle: `collection-${before + i + 1}`,
            title: `Collection ${before + i + 1}`,
            description: '<p>Soft &amp; light</p><script>alert(1)</script><p>Second line</p>',
            products_count: 9,
            image: null,
          })),
        }),
      );
    }
    if (pathname === '/collections/collection-1/products.json') {
      return Promise.resolve(
        json({
          products: [3, 1, 2].map((id) => ({
            id,
            title: `Product ${id}`,
            handle: `product-${id}`,
            tags: [],
            options: [],
            images: [],
            variants: [{ id: id * 10, price: '10.00', available: true }],
          })),
        }),
      );
    }
    return Promise.resolve({ kind: 'not-available', status: 404, poweredBy: null });
  };

const STOPPED: readonly JobState[] = [
  'paused',
  'completed',
  'completed_with_gaps',
  'failed',
  'cancelled',
];

async function stopped(type: JobRecord['type']): Promise<JobRecord> {
  const jobs = await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
  const [newest] = jobs
    .filter((one) => one.type === type)
    .sort((a, b) => b.createdAt - a.createdAt);
  return vi.waitFor(
    async () => {
      const job = await getJob(db, newest?.id ?? '');
      if (job === null || !STOPPED.includes(job.state)) throw new Error('still going');
      return job;
    },
    { timeout: 10_000, interval: 10 },
  );
}

const settings = clampSettings({ keepHistory: true });

/** Loads the store's list, and its first collection's products if asked. */
async function loadStore(count: number, more: { first?: boolean; lastPageFails?: boolean } = {}) {
  const engine = new JobEngine({ db, extensionVersion: '0.0.1' });
  const catalog = new CatalogJobs(engine, {
    db,
    access: { hasEnded: () => false } as Pick<ClickAccess, 'hasEnded'>,
    extensionVersion: '0.0.1',
    request: fakeRequest(count, more.lastPageFails === true),
    pinCeiling: () => () => undefined,
  });
  closers.push(() => {
    catalog.close();
    engine.close();
  });
  const at = { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/' };
  await catalog.startCollections({ ...at, reported: count }, settings);
  await stopped('collections-list');
  if (more.first === true) {
    await catalog.startCollection(
      { ...at, collection: { handle: 'collection-1', id: '1', title: 'Collection 1' } },
      settings,
    );
    await stopped('collection');
  }
  const [list] = await listSnapshotsOf(db, STORE_KEY);
  if (list === undefined) throw new Error('nothing loaded');
  return { engine, list };
}

/** Files "saved", by name, in the order they came. */
function disk() {
  const files = new Map<string, Blob>();
  const save = (file: Blob, name: string): Promise<SaveOutcome> => {
    files.set(name, file);
    return Promise.resolve({ kind: 'saved', name: name.split('/').at(-1) ?? name });
  };
  const text = async (index: number): Promise<string> =>
    (await [...files.values()][index]?.text()) ?? '';
  return { files, save, text };
}

const exporter = (engine: JobEngine, save: ReturnType<typeof disk>['save']): ExportJobs =>
  new ExportJobs(engine, { db, extensionVersion: '0.0.2', plainText: htmlToText, save });

describe('the collections list export as a job (SRS F6, F8 format 4)', () => {
  it('[F6] [F8] writes every collection in the store’s order, with the products really loaded', async () => {
    // More than two chunks of 250, and three pages of the list.
    const count = 603;
    const { engine, list } = await loadStore(count, { first: true });
    const { files, save, text } = disk();
    const started = await exporter(engine, save).startList(
      { source: list, format: 'analysis-csv', anyway: false },
      settings,
    );
    expect(started.kind).toBe('running');
    const job = await stopped('export');
    expect(job).toMatchObject({
      state: 'completed',
      progress: { done: count, total: count, unit: 'collections' },
    });
    const names = [...files.keys()];
    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(
      /^StoreScan\/shop\.example\/[\d_-]+_collections-list\/shop\.example_collections-list_[\d-]+\.csv$/,
    );
    expect(savedFilesOf(job)).toEqual(names.map((name) => name.split('/').at(-1)));

    const rows = parse(await text(0), { bom: true, columns: true }) as Record<string, string>[];
    expect(rows.map((row) => row['Handle'])).toEqual(
      Array.from({ length: count }, (_, i) => `collection-${i + 1}`),
    );
    expect(rows[0]).toMatchObject({
      // Plain text: no tags, and nothing of a script (F2, F6).
      Description: 'Soft & light\nSecond line',
      'Products (store count)': '9',
      'Products loaded': '3',
      'All products loaded': 'Yes',
    });
    expect(rows[1]).toMatchObject({ 'Products (store count)': '9', 'Products loaded': '' });
    const report = await text(1);
    expect(report).toContain('Collections written: 603\n');
    expect(report).toContain('  - collection-1: the store says 9, 3 loaded\n');
  });

  it('[F6] [F8] the JSON reads back; a list with a page missing needs "Export anyway"', async () => {
    const { engine, list } = await loadStore(300, { lastPageFails: true });
    expect(list.status).toBe('incomplete');
    const { files, save, text } = disk();
    const jobs = exporter(engine, save);
    const input = { source: list, format: 'json' as const, anyway: false };
    expect((await jobs.startList(input, settings)).kind).toBe('needs-anyway');
    expect(await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY)).toHaveLength(1);

    await jobs.startList({ ...input, anyway: true }, settings);
    expect((await stopped('export')).state).toBe('completed');
    expect(files.size).toBe(2);
    const read = JSON.parse(await text(0)) as { meta: object; collections: { id: string }[] };
    expect(read.meta).toMatchObject({ format: 'store-scan-collections', exportedAnyway: true });
    expect(read.collections).toHaveLength(250);
    expect(await text(1)).toContain('You chose “Export anyway”.');
  });

  it('[F6] [D46] holds the list while it saves, so a delete waits; a deleted list saves nothing', async () => {
    const { engine, list } = await loadStore(3);
    const { files, save } = disk();
    let blocked = false;
    const jobs = exporter(engine, async (file, name) => {
      const own = await tryHold(snapshotLockName(list.id), 'exclusive');
      blocked = own === null;
      own?.release();
      return save(file, name);
    });
    const input = { source: list, format: 'analysis-csv' as const, anyway: false };
    await jobs.startList(input, settings);
    expect((await stopped('export')).state).toBe('completed');
    expect(blocked).toBe(true);

    await deleteSnapshotRows(db, list.id);
    await jobs.startList(input, settings);
    await vi.waitFor(async () => {
      const all = await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
      expect(all.map((job) => job.stateReason)).toContain('data-deleted');
    });
    expect(files.size).toBe(2);
  });
});

describe('what is known of each collection’s products (SRS F6)', () => {
  const AT = Date.now();

  /** A single collection's finished load, as the catalog job leaves its header. */
  const load = (
    id: string,
    collectionId: string,
    received: number,
    more: Partial<CollectionSnapshotRow> = {},
  ): CollectionSnapshotRow =>
    ({
      id,
      storeKey: STORE_KEY,
      kind: 'collection',
      origin: ORIGIN,
      market: '/',
      status: 'complete',
      pinned: 0,
      startedAt: AT,
      finishedAt: AT,
      collection: { handle: `collection-${collectionId}`, id: collectionId },
      report: { received },
      ...more,
    }) as CollectionSnapshotRow;

  /** A finished membership run over the list's own collections: `members` each, by id. */
  async function run(
    list: CollectionListSnapshotRow,
    members: Record<string, number>,
    report: Partial<MembershipReport>,
    more: Partial<CollectionListSnapshotRow> = {},
  ): Promise<string> {
    const id = 'run';
    await db.put('snapshots', {
      ...list,
      id,
      finishedAt: AT + 1_000,
      membership: { done: true, gaps: [], notReached: 0, ...report } as MembershipReport,
      ...more,
    });
    for (const row of await collectionsOf(db, list.id)) {
      await db.put('collections', { ...row, snapshotId: id });
      for (let n = 0; n < (members[row.collectionId] ?? 0); n += 1) {
        const { collectionId } = row;
        await db.put('memberships', {
          snapshotId: id,
          collectionId,
          productId: String(n),
          position: n,
        });
      }
    }
    return id;
  }

  const seen = async (list: CollectionListSnapshotRow): Promise<Record<string, string>> =>
    Object.fromEntries(
      [...(await collectionReadings(db, list))].map(([id, { products, complete }]) => [
        id,
        `${products}${complete ? '' : ' partly'}`,
      ]),
    );

  it('[F6] [D77] a membership run counts too: in full, with a gap, empty, and not reached', async () => {
    const { list } = await loadStore(4);
    expect(await seen(list)).toEqual({});
    const id = await run(
      list,
      { 1: 5, 2: 2 },
      { gaps: [{ collectionId: '2', handle: 'collection-2', reason: 'stopped' }], notReached: 1 },
    );
    expect(await seen(list)).toEqual({ 1: '5', 2: '2 partly', 3: '0' });
    // A run that is being deleted would be counted short: it isn't used at all.
    await markDeleting(db, id);
    expect(await seen(list)).toEqual({});
  });

  it('[F6] the latest reading counts, but one in full beats one with pages missing', async () => {
    const { list } = await loadStore(3);
    await run(
      list,
      { 1: 5, 2: 5, 3: 5 },
      {
        gaps: [{ collectionId: '3', handle: 'collection-3', reason: 'stopped' }],
      },
    );
    await db.put('snapshots', load('older', '1', 4));
    await db.put('snapshots', load('newer', '2', 6, { finishedAt: AT + 2_000 }));
    await db.put('snapshots', load('whole', '3', 9));
    expect(await seen(list)).toEqual({ 1: '5', 2: '6', 3: '9' });
  });

  it('[F6] a load of another market, or one not finished, says nothing about this list', async () => {
    const { list } = await loadStore(3);
    await run(list, { 1: 5 }, {}, { market: '/fr/' });
    await db.put('snapshots', load('french', '2', 6, { market: '/fr/' }));
    await db.put('snapshots', load('going', '3', 250, { status: 'in-progress' }));
    expect(await seen(list)).toEqual({});
  });
});
