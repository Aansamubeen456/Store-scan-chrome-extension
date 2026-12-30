// Exports as jobs, with the real worker, IndexedDB, Blobs and Web Locks (SRS F8; docs/DESIGN.md
// §4.5, §8.1; D34, D46): a made-up store is loaded first, then exported. Only the last step, Chrome's
// downloads, is a stand-in here: the end-to-end tests save real files.
import { parse } from 'csv-parse/sync';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { CatalogJobs } from '../../src/app/catalog';
import {
  ExportJobs,
  importAskOf,
  importRemarksOf,
  savedFilesOf,
  type ExportDeps,
  type ExportStart,
} from '../../src/app/export';
import { JobEngine } from '../../src/app/jobs';
import { tryHold } from '../../src/app/locks';
import { newJob, type JobRecord, type JobState } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings, type Settings } from '../../src/core/settings/schema';
import type { MembershipReport } from '../../src/core/catalog/membership';
import { getProductsSnapshot } from '../../src/db/catalog';
import { markDeleting } from '../../src/db/history';
import { addJob, getJob } from '../../src/db/jobs';
import { newestMembership } from '../../src/db/membership';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { placeProducts } from '../../src/db/placing';
import { snapshotLockName } from '../../src/core/jobs/job';
import {
  DB_NAME,
  type CollectionListSnapshotRow,
  type ProductsSnapshotRow,
} from '../../src/db/schema';
import type { SaveOutcome } from '../../src/platform/downloads';
import { RESUME_WINDOW_MS, SHOPIFY_PART_BYTES } from '../../src/shared/limits';
import { htmlToText } from '../../src/panel/dom/text';
import { STRINGS } from '../../src/shared/strings';
import { validateFile } from '../../vendor/upload-tool-core/pipeline/validate';

const ORIGIN = 'https://shop.example';
const STORE_KEY = 'shop.example';
const PAGE = 250;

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

/** Changes to a made-up product, by its number. */
type Changes = (id: number) => object;

const listedProduct = (id: number, changes: Changes) => ({
  id,
  title: id === 2 ? 'Two, "quoted"\nlines' : `Product ${id}`,
  handle: `product-${id}`,
  tags: [],
  options: [{ name: 'Size', position: 1, values: ['S', 'M'] }],
  images: [],
  variants: ['S', 'M'].map((size, i) => ({
    id: id * 10 + i,
    option1: size,
    price: '64.80',
    available: true,
  })),
  ...changes(id),
});

/** `/cart.js` (unless the currency is to stay unknown), then `products.json` in full pages. */
function fakeRequest(count: number, currency: string | null, changes: Changes) {
  return (url: string): Promise<Outcome> => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/cart.js' && currency !== null) return Promise.resolve(json({ currency }));
    if (pathname !== '/products.json') {
      return Promise.resolve({ kind: 'not-available', status: 404, poweredBy: null });
    }
    const before = (Number(searchParams.get('page') ?? '1') - 1) * PAGE;
    const length = Math.max(0, Math.min(PAGE, count - before));
    return Promise.resolve(
      json({ products: Array.from({ length }, (_, i) => listedProduct(before + i + 1, changes)) }),
    );
  };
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

async function newestJob(type: JobRecord['type']): Promise<JobRecord> {
  const jobs = await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
  const [job] = jobs.filter((one) => one.type === type).sort((a, b) => b.createdAt - a.createdAt);
  if (job === undefined) throw new Error('no job');
  return job;
}

async function loadStore(
  count: number,
  currency: string | null = 'PKR',
  changes: Changes = () => ({}),
) {
  const engine = new JobEngine({ db, extensionVersion: '0.0.1' });
  const catalog = new CatalogJobs(engine, {
    db,
    access: { hasEnded: () => false } as Pick<ClickAccess, 'hasEnded'>,
    extensionVersion: '0.0.1',
    request: fakeRequest(count, currency, changes),
    pinCeiling: () => () => undefined,
  });
  closers.push(() => {
    catalog.close();
    engine.close();
  });
  await catalog.start(
    { storeKey: STORE_KEY, origin: ORIGIN, prefix: '/', reported: count },
    clampSettings({ keepHistory: true }),
  );
  const job = await stopped((await newestJob('catalog')).id);
  const snapshot = await getProductsSnapshot(db, job.snapshotId ?? '');
  if (snapshot === null) throw new Error('nothing loaded');
  return { engine, snapshot };
}

/** Files "saved", by name, in the order they came. */
function disk() {
  const files = new Map<string, Blob>();
  const save = (file: Blob, name: string): Promise<SaveOutcome> => {
    files.set(name, file);
    return Promise.resolve({ kind: 'saved', name: name.split('/').at(-1) ?? name });
  };
  const text = async (index: number): Promise<string> => {
    const file = [...files.values()][index];
    if (file === undefined) throw new Error(`no file ${index}`);
    // `Blob.text()` would drop the byte order mark.
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer());
  };
  return { files, save, text };
}

const exporter = (engine: JobEngine, deps: Partial<ExportDeps>): ExportJobs =>
  new ExportJobs(engine, { db, extensionVersion: '0.0.2', plainText: htmlToText, ...deps });

const wanted = (source: ProductsSnapshotRow, more: Partial<ExportStart> = {}): ExportStart => ({
  source,
  kind: 'all',
  format: 'analysis-csv',
  anyway: false,
  ...more,
});

const settings = (more: Partial<Settings> = {}): Settings =>
  clampSettings({ keepHistory: true, ...more });

async function finished(jobs: ExportJobs, input: ExportStart, set = settings()) {
  expect((await jobs.start(input, set)).kind).toBe('running');
  return stopped((await newestJob('export')).id);
}

describe('exports as jobs (SRS F8)', () => {
  it('[F8] [D47] the worker writes every product across its chunks, in store order, then the report', async () => {
    // More than two chunks of 500, so the chunks' edges are read too.
    const count = 1_203;
    const { engine, snapshot } = await loadStore(count);
    const { files, save, text } = disk();
    const job = await finished(exporter(engine, { save }), wanted(snapshot));
    expect(job).toMatchObject({
      state: 'completed',
      progress: { done: count, total: count, unit: 'products' },
    });
    const [data = '', report = ''] = [...files.keys()];
    expect(data).toMatch(
      /^StoreScan\/shop\.example\/[\d-]+_\d{4}_all\/shop\.example_all_PKR_[\d-]+\.csv$/,
    );
    expect(report).toBe(data.replace(/\.csv$/, '_report.txt'));
    expect(savedFilesOf(job)).toEqual([data, report].map((name) => name.split('/').at(-1)));

    const csv = await text(0);
    expect(csv.startsWith('\uFEFFHandle,')).toBe(true);
    const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[];
    expect(rows).toHaveLength(count * 2);
    expect(rows.filter((_, i) => i % 2 === 0).map((row) => row['Handle'])).toEqual(
      Array.from({ length: count }, (_, i) => `product-${i + 1}`),
    );
    expect(rows[2]).toMatchObject({ Title: 'Two, "quoted"\nlines', Price: '64.80' });
    const said = await text(1);
    expect(said).toContain(`Products written: ${count}\nVariants: ${count * 2}\n`);
    expect(said).toContain('nothing is known to be missing');
  });

  it('[F8] [D48] writes the chosen products in the order given, and says which are gone', async () => {
    const { engine, snapshot } = await loadStore(5);
    const { save, text } = disk();
    const job = await finished(
      exporter(engine, { save }),
      wanted(snapshot, { kind: 'selected', productIds: ['4', '2', '999'] }),
      settings({ analysisSeparator: 'semicolon' }),
    );
    // One product is missing: never a plain "completed" (P2).
    expect(job).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'finished-with-gaps',
    });
    const rows = parse(await text(0), { bom: true, columns: true, delimiter: ';' }) as Record<
      string,
      string
    >[];
    expect(rows.map((row) => row['Handle'])).toEqual([
      'product-4',
      'product-4',
      'product-2',
      'product-2',
    ]);
    expect(rows[0]?.['Price']).toBe('64,80');
    expect(await text(1)).toContain('Products written: 2 of 3');
  });

  it('[F8] the JSON file reads back with its header and every product', async () => {
    const { engine, snapshot } = await loadStore(3);
    const { save, text } = disk();
    await finished(exporter(engine, { save }), wanted(snapshot, { format: 'json' }));
    const read = JSON.parse(await text(0)) as {
      meta: Record<string, unknown>;
      products: { handle: string }[];
    };
    expect(read.meta).toMatchObject({
      store: { host: 'shop.example', origin: ORIGIN },
      products: 3,
      currency: { code: 'PKR', confirmed: true },
      exportedAnyway: false,
    });
    expect(read.products.map((product) => product.handle)).toEqual([
      'product-1',
      'product-2',
      'product-3',
    ]);
  });

  it('[F8] an unconfirmed currency needs "Export anyway": without it, no job at all', async () => {
    const { engine, snapshot } = await loadStore(2, null);
    const { files, save, text } = disk();
    const jobs = exporter(engine, { save });
    expect(await jobs.start(wanted(snapshot), settings())).toEqual({ kind: 'needs-anyway' });
    await expect(newestJob('export')).rejects.toThrow('no job');
    await finished(jobs, wanted(snapshot, { anyway: true }));
    expect([...files.keys()][0]).toContain('_currency-unconfirmed_');
    const report = await text(1);
    expect(report).toContain('Currency: not confirmed');
    expect(report).toContain('You chose “Export anyway”.');
  });

  it('[F8] [D46] holds the load in shared mode until its files are saved: a delete waits', async () => {
    const { engine, snapshot } = await loadStore(2);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { save } = disk();
    const jobs = exporter(engine, { save: (file, name) => gate.then(() => save(file, name)) });
    await jobs.start(wanted(snapshot), settings());
    const name = snapshotLockName(snapshot.id);
    await vi.waitFor(async () => {
      expect((await newestJob('export')).progress.done).toBe(2);
    });
    expect(await tryHold(name, 'exclusive')).toBeNull();
    release();
    await stopped((await newestJob('export')).id);
    await vi.waitFor(async () => {
      const lock = await tryHold(name, 'exclusive');
      expect(lock).not.toBeNull();
      await lock?.release();
    });
  });

  it('[F8] a crashed worker pauses the export; starting again writes the whole file', async () => {
    const { engine, snapshot } = await loadStore(3);
    const { files, save } = disk();
    let crash = true;
    const jobs = exporter(engine, {
      save,
      startWorker: () => {
        if (!crash) {
          return new Worker(new URL('../../src/workers/csv.worker.ts', import.meta.url), {
            type: 'module',
          });
        }
        crash = false;
        const url = URL.createObjectURL(new Blob(['onmessage = () => { throw new Error("x"); }']));
        return new Worker(url);
      },
    });
    const paused = await finished(jobs, wanted(snapshot));
    expect(paused).toMatchObject({ state: 'paused', stateReason: 'worker-crashed' });
    expect(files.size).toBe(0);
    await jobs.resume(paused.id);
    await vi.waitFor(async () => {
      expect((await getJob(db, paused.id))?.state).toBe('completed');
    });
    expect(files.size).toBe(2);
  });

  it('[F8] cancelling ends the worker and saves nothing; a full disk pauses, a refusal fails', async () => {
    const { engine, snapshot } = await loadStore(2);
    const { files, save } = disk();
    // A worker that never answers: the export is still being built when it is cancelled.
    const silent = exporter(engine, {
      save,
      startWorker: () => new Worker(URL.createObjectURL(new Blob(['']))),
    });
    await silent.start(wanted(snapshot), settings());
    const { id } = await newestJob('export');
    expect(await silent.cancel(id)).toBe(true);
    expect((await stopped(id)).state).toBe('cancelled');
    expect(files.size).toBe(0);

    const ending = async (reason: string) => {
      const jobs = exporter(engine, {
        save: () => Promise.resolve({ kind: 'interrupted', reason }),
      });
      // The cancelled export gives its locks back a moment later.
      await vi.waitFor(() => expect(engine.isRunningHere(id)).toBe(false));
      const job = await finished(jobs, wanted(snapshot));
      await vi.waitFor(() => expect(engine.isRunningHere(job.id)).toBe(false));
      return [job.state, job.stateReason];
    };
    expect(await ending('FILE_NO_SPACE')).toEqual(['paused', 'disk-full']);
    expect(await ending('FILE_ACCESS_DENIED')).toEqual(['failed', 'download-failed']);
  });
});

describe('an export whose data went away before it ran (SRS F8, P2)', () => {
  it('[F8] [D46] saves nothing, and says the data was deleted', async () => {
    const { engine, snapshot } = await loadStore(2);
    const { files, save } = disk();
    const jobs = exporter(engine, { save });
    const ended = async (input: ExportStart, set = settings()) => {
      const { id, state, stateReason } = await finished(jobs, input, set);
      await vi.waitFor(() => expect(engine.isRunningHere(id)).toBe(false));
      return [state, stateReason];
    };
    const gone = ['failed', 'data-deleted'];
    // The membership run its "Collection" column was to come from.
    const run = { id: 'deleted-run' } as NonNullable<ExportStart['run']>;
    const column = settings({ collectionColumn: 'firstFound' });
    const placed = wanted(snapshot, { format: 'shopify-csv', run, anyway: true });
    expect(await ended(placed, column)).toEqual(gone);
    // The load itself: made with history off and past its day, on its way out, then gone.
    await db.put('snapshots', { ...snapshot, deleteAfter: Date.now() - 1 });
    expect(await ended(wanted(snapshot))).toEqual(gone);
    expect((await db.get('snapshots', snapshot.id))?.deleteAfter).toBeLessThan(Date.now());
    await db.put('snapshots', snapshot);
    await markDeleting(db, snapshot.id);
    expect(await ended(wanted(snapshot))).toEqual(gone);
    await db.delete('snapshots', snapshot.id);
    expect(await ended(wanted(snapshot))).toEqual(gone);
    expect(files.size).toBe(0);
  });

  it('[F8] [D70] a request this version can’t read ends the job', async () => {
    const { engine } = await loadStore(1);
    const { files, save } = disk();
    const jobs = exporter(engine, { save });
    const job = newJob({
      id: 'old',
      type: 'export',
      storeKey: STORE_KEY,
      scope: { format: 'xlsx' },
      settings: settings(),
      extensionVersion: '0.0.1',
      unit: 'products',
      now: Date.now(),
    });
    await addJob(db, { ...job, state: 'paused' });
    await jobs.resume('old');
    expect(await stopped('old')).toMatchObject({ state: 'failed', stateReason: 'older-version' });
    expect(files.size).toBe(0);
  });
});

describe('the Shopify import CSV as a job (SRS F8 format 1; DESIGN §8.1, §8.5)', () => {
  const shopify = (source: ProductsSnapshotRow) => wanted(source, { format: 'shopify-csv' });
  /** 36 products of half a megabyte: more than one file Shopify takes. */
  const large: Changes = () => ({ body_html: `<p>${'lawn '.repeat(100_000)}</p>` });

  it('[F8] [D11] is cut below 15 MB, each part read back by the upload tool, with one report', async () => {
    const { engine, snapshot } = await loadStore(36, 'PKR', large);
    const { files, save, text } = disk();
    const job = await finished(exporter(engine, { save }), shopify(snapshot));
    expect(job.state).toBe('completed');
    const names = [...files.keys()].map((name) => name.split('/').at(-1) ?? '');
    expect(names).toHaveLength(3);
    expect(names[0]).toMatch(/^shop\.example_all_PKR_[\d-]+_part1\.csv$/);
    expect(names.slice(1)).toEqual([
      names[0]?.replace('_part1', '_part2'),
      names[0]?.replace('_part1.csv', '_report.txt'),
    ]);
    expect(savedFilesOf(job)).toEqual(names);

    const handles: (string | undefined)[] = [];
    for (const part of [...files.values()].slice(0, 2)) {
      expect(part.size).toBeLessThan(SHOPIFY_PART_BYTES);
      const read = validateFile(new Uint8Array(await part.arrayBuffer()));
      expect(read.findings.filter((finding) => finding.severity === 'error')).toEqual([]);
      handles.push(...read.products.map((product) => product.handle));
    }
    expect(handles).toEqual(Array.from({ length: 36 }, (_, i) => `product-${i + 1}`));
    const report = await text(2);
    expect(report).toContain('Products written: 36\n');
    expect(report).toContain('No errors found.');
  });

  it('[F8] [D11] problems wait for "Save anyway", with nothing saved; then the report says so', async () => {
    // Shopify fetches pictures over https only.
    const { engine, snapshot } = await loadStore(3, 'PKR', (id) =>
      id === 2 ? { images: [{ id: 9, src: 'http://shop.example/a.jpg', position: 1 }] } : {},
    );
    const { files, save, text } = disk();
    const jobs = exporter(engine, { save });
    const paused = await finished(jobs, shopify(snapshot), settings({ csvStatus: 'active' }));
    expect(paused).toMatchObject({ state: 'paused', stateReason: 'import-errors' });
    expect(files.size).toBe(0);
    const ask = importAskOf(paused);
    expect(ask?.problems).toBe(1);
    expect(ask?.lines[0]).toContain('product-2');

    await jobs.resume(paused.id);
    await vi.waitFor(async () => {
      expect((await getJob(db, paused.id))?.state).toBe('completed');
    });
    expect(files.size).toBe(2);
    const rows = parse(await text(0), { columns: true }) as Record<string, string>[];
    // Written as the store gives it: the problem is told, not hidden (P2).
    expect(rows.find((row) => row['Image Src'] !== '')?.['Image Src']).toBe(
      'http://shop.example/a.jpg',
    );
    expect(rows[0]).toMatchObject({ Status: 'active', Published: 'false' });
    expect(await text(1)).toContain('You chose “Save anyway”.');
  });

  it('[F8] [D11] what is over a limit of Shopify’s waits for "Save anyway" too', async () => {
    const { engine, snapshot } = await loadStore(2, 'PKR', (id) =>
      id === 2
        ? {
            options: ['A', 'B', 'C', 'D'].map((name, i) => ({
              name,
              position: i + 1,
              values: ['S'],
            })),
            images: [
              {
                id: 9,
                src: 'https://cdn.shopify.com/a.jpg',
                width: 6_000,
                height: 20,
                position: 1,
              },
            ],
            variants: [
              { id: 21, option1: 'S', option2: 'S', option3: 'S', price: '64.80', available: true },
            ],
          }
        : {},
    );
    const { files, save, text } = disk();
    const jobs = exporter(engine, { save });
    const paused = await finished(jobs, shopify(snapshot));
    expect(paused).toMatchObject({ state: 'paused', stateReason: 'import-errors' });
    expect(files.size).toBe(0);
    expect(importAskOf(paused)).toEqual({
      problems: 2,
      lines: [
        STRINGS.export.check.moreOptions('product-2'),
        expect.stringContaining('6000 × 20') as string,
      ],
    });
    await jobs.resume(paused.id);
    await vi.waitFor(async () => {
      expect((await getJob(db, paused.id))?.state).toBe('completed');
    });
    const report = await text(1);
    expect(report).toContain('No errors found.');
    expect(report).toContain('You chose “Save anyway”.');
  });

  it('[F8] [D11] the validator’s warnings hold nothing back, and the job keeps them to show', async () => {
    const { engine, snapshot } = await loadStore(3, 'PKR', (id) =>
      id === 3 ? { tags: ['été'] } : {},
    );
    const { files, save } = disk();
    const job = await finished(exporter(engine, { save }), shopify(snapshot));
    expect(job.state).toBe('completed');
    expect(files.size).toBe(2);
    expect(importRemarksOf(job)).toEqual({
      problems: 1,
      lines: [expect.stringContaining('product-3') as string],
    });
  });

  it('[F8] cancelled after its first part, the report says the export is incomplete', async () => {
    const { engine, snapshot } = await loadStore(36, 'PKR', large);
    const { files, save, text } = disk();
    // The second part waits for the cancel, as a download would.
    const jobs = exporter(engine, {
      save: (file, name, signal) =>
        name.endsWith('_part2.csv')
          ? new Promise((resolve) => {
              signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }));
            })
          : save(file, name),
    });
    await jobs.start(shopify(snapshot), settings());
    const { id } = await newestJob('export');
    await vi.waitFor(() => expect(files.size).toBe(1), { timeout: 10_000 });
    await jobs.cancel(id);
    await vi.waitFor(() => expect(files.size).toBe(2));
    expect((await stopped(id)).state).toBe('cancelled');
    expect([...files.keys()][1]).toMatch(/_report\.txt$/);
    expect(await text(1)).toContain(STRINGS.export.report.incomplete(1, 2));
  });

  it('[F8] cancelled while the last file is saved, the files still get their report', async () => {
    const { engine, snapshot } = await loadStore(2);
    const { files, save, text } = disk();
    let jobId = '';
    const jobs: ExportJobs = exporter(engine, {
      save: async (file, name) => {
        const outcome = await save(file, name);
        if (name.endsWith('.csv')) {
          jobId = (await newestJob('export')).id;
          await jobs.cancel(jobId);
        }
        return outcome;
      },
    });
    await jobs.start(shopify(snapshot), settings());
    await vi.waitFor(() => expect(files.size).toBe(2), { timeout: 10_000 });
    expect((await stopped(jobId)).state).toBe('cancelled');
    expect(await text(1)).not.toContain('Export incomplete');
  });
});

describe('the Shopify CSV’s "Collection" column as a job (SRS F6, F14; DESIGN §8.3)', () => {
  interface Listed {
    title: string;
    members: number[];
    /** The store's own count, when it isn't the number of members. */
    reported?: number;
    gap?: boolean;
  }

  /** A finished membership run, as its job leaves it (F6 step 4, D77). */
  async function saveRun(
    id: string,
    collections: Listed[],
    more: Partial<CollectionListSnapshotRow> = {},
  ): Promise<CollectionListSnapshotRow> {
    const gaps = collections.flatMap(({ gap }, n) =>
      gap === true ? [{ collectionId: `${n + 1}`, handle: `c-${n + 1}` }] : [],
    );
    const header = {
      id,
      storeKey: STORE_KEY,
      kind: 'collection-list',
      origin: ORIGIN,
      market: '/',
      requestMode: 'public',
      jobId: `job-${id}`,
      extensionVersion: '0.0.1',
      startedAt: Date.now() - 1_000,
      finishedAt: Date.now(),
      status: 'complete',
      pinned: 0,
      report: {
        reported: collections.length,
        received: collections.length,
        pagesRead: 1,
        failedPages: [],
        duplicates: 0,
        warnings: {},
        stop: 'last-page',
      },
      membership: {
        collections: collections.length,
        read: collections.length - gaps.length,
        notPublished: 0,
        notReached: 0,
        members: collections.reduce((sum, { members }) => sum + members.length, 0),
        gaps: gaps as unknown as MembershipReport['gaps'],
        stop: null,
        done: true,
      },
      ...more,
    } as CollectionListSnapshotRow;
    await db.put('snapshots', header);
    for (const [n, { title, members, reported }] of collections.entries()) {
      const collectionId = `${n + 1}`;
      await db.put('collections', {
        snapshotId: id,
        collectionId,
        listIndex: n,
        foundVia: 'list',
        record: {
          id: collectionId,
          handle: `c-${collectionId}`,
          title,
          productsCountReported: reported ?? members.length,
        },
      });
      for (const [position, member] of members.entries()) {
        const productId = String(member);
        await db.put('memberships', { snapshotId: id, collectionId, productId, position });
      }
    }
    return header;
  }

  const start = (source: ProductsSnapshotRow, run?: CollectionListSnapshotRow): ExportStart =>
    wanted(source, { format: 'shopify-csv', ...(run === undefined ? {} : { run }) });

  /** Each product's collection in the file, in the file's order. */
  const placedIn = (csv: string): (string | undefined)[] =>
    (parse(csv, { columns: true }) as Record<string, string>[])
      .filter((row) => row['Title'] !== '')
      .map((row) => row['Collection']);

  it('[F6] [F8] the worker names each product’s collection by the rule, from the run it was given', async () => {
    const { engine, snapshot } = await loadStore(5);
    const run = await saveRun('run', [
      { title: 'Everything', members: [4, 3, 2, 1] },
      { title: 'Shirts', members: [1, 2] },
      // Fewer than the store says, and not read to its end: it may not be the smallest.
      { title: 'Sale', members: [1], reported: 40, gap: true },
      { title: 'Eid', members: [2, 3] },
      { title: 'Empty', members: [] },
      // Listed since the products were loaded: not in the file, so not in its report.
      { title: 'New', members: [99] },
    ]);
    // Newer, but not the one the dialog showed.
    await saveRun('later', [{ title: 'Later', members: [1, 2, 3, 4, 5] }]);
    const { save, text } = disk();
    const jobs = exporter(engine, { save });
    const input = start(snapshot, run);

    const specific = settings({ collectionColumn: 'mostSpecific' });
    expect((await jobs.start(input, specific)).kind).toBe('needs-anyway');
    const job = await finished(jobs, { ...input, anyway: true }, specific);
    expect(job.state).toBe('completed');
    expect(placedIn(await text(0))).toEqual(['Shirts', 'Eid', 'Eid', 'Everything', '']);
    const report = await text(1);
    expect(report).toContain('Collections named in the file: 3\n');
    expect(report).toContain('Products in no collection, so left blank: 1\n  - product-5\n');
    expect(report).toContain('Not read in full: c-3.');
    expect(report).not.toContain('New (');

    const first = settings({ collectionColumn: 'firstFound' });
    const other = disk();
    await finished(exporter(engine, { save: other.save }), { ...input, anyway: true }, first);
    expect(placedIn(await other.text(0))).toEqual([...Array<string>(4).fill('Everything'), '']);
  });

  it('[F13] [D44] naming collections uses the run they come from; one past its day gives none', async () => {
    const { engine, snapshot } = await loadStore(2);
    const run = await saveRun('run', [{ title: 'Shirts', members: [1, 2] }]);
    const { files, save } = disk();
    const jobs = exporter(engine, { save });
    const rule = settings({ collectionColumn: 'firstFound' });
    const before = Date.now();
    await db.put('snapshots', { ...run, deleteAfter: before + 60_000 });
    const job = await finished(jobs, start(snapshot, run), rule);
    expect(job.state).toBe('completed');
    await vi.waitFor(() => expect(engine.isRunningHere(job.id)).toBe(false));
    const end = (await db.get('snapshots', run.id))?.deleteAfter;
    expect(end).toBeGreaterThanOrEqual(before + RESUME_WINDOW_MS);

    await db.put('snapshots', { ...run, deleteAfter: before - 1 });
    expect(await finished(jobs, start(snapshot, run), rule)).toMatchObject({
      state: 'failed',
      stateReason: 'data-deleted',
    });
    expect(files.size).toBe(2);
  });

  it('[F6] no run, no job; other formats and "None" need none; a deleted run saves nothing', async () => {
    const { engine, snapshot } = await loadStore(3);
    const rule = settings({ collectionColumn: 'mostSpecific' });
    const spreadsheet = disk();
    const analysis = exporter(engine, { save: spreadsheet.save });
    expect((await analysis.start(start(snapshot), rule)).kind).toBe('needs-run');
    expect((await finished(analysis, wanted(snapshot), rule)).state).toBe('completed');
    expect(spreadsheet.files.size).toBe(2);
    const { files, save, text } = disk();
    const jobs = exporter(engine, { save });
    const run = await saveRun('run', [{ title: 'Shirts', members: [1] }]);
    expect((await finished(jobs, start(snapshot, run))).state).toBe('completed');
    expect((await text(0)).split('\n')[0]).not.toContain('Collection');
    expect(files.size).toBe(2);

    await markDeleting(db, run.id);
    expect((await jobs.start(start(snapshot, run), rule)).kind).toBe('running');
    await vi.waitFor(async () => {
      const all = await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
      expect(all.map((job) => job.stateReason)).toContain('data-deleted');
    });
    expect(files.size).toBe(2);
    await expect(placeProducts(db, run.id, 'firstFound')).rejects.toThrow();
  });

  it('[F6] only a run of the same market counts: another one may list other products', async () => {
    const now = Date.now();
    await saveRun('french', [{ title: 'Chemises', members: [1] }], {
      market: '/fr/',
      finishedAt: now,
    });
    expect(await newestMembership(db, STORE_KEY, '/')).toBeNull();
    const root = await saveRun('root', [{ title: 'Shirts', members: [1] }], {
      finishedAt: now - 1_000,
    });
    expect((await newestMembership(db, STORE_KEY, '/'))?.id).toBe(root.id);
    expect((await newestMembership(db, STORE_KEY))?.id).toBe('french');
  });
});

describe('the copied validator in a browser (DESIGN §8.5)', () => {
  it('[D11] runs in Chromium with the parser’s browser build', () => {
    const csv =
      'Title,URL handle,Option1 name,Option1 value,Price,Status\nShirt,shirt,Title,Default Title,10.00,draft\n';
    const result = validateFile(new TextEncoder().encode(csv));
    expect(result.fatal).toBe(false);
    expect(result.products).toHaveLength(1);
  });
});
