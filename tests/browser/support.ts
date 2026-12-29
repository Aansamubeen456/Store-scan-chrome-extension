// What several browser tests need: a fresh database for each test, a job engine over a made-up
// store, a real storage limit, and a stand-in for the parts of `chrome` the panel reads.
import { cdp } from 'vitest/browser';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { ClickAccess } from '../../src/app/access';
import { CatalogJobs, type CatalogDeps } from '../../src/app/catalog';
import { JobEngine } from '../../src/app/jobs';
import type { JobRecord, JobState } from '../../src/core/jobs/job';
import type { Outcome } from '../../src/core/net/limiter';
import { getJob } from '../../src/db/jobs';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { DB_NAME } from '../../src/db/schema';
import { readSitemapXml } from '../../src/panel/dom/xml';

export const ORIGIN = 'https://shop.example';
export const STORE_KEY = 'shop.example';

export const json = (value: unknown): Outcome => ({ kind: 'json', value, poweredBy: null });
export const NOT_FOUND: Outcome = { kind: 'not-available', status: 404, poweredBy: null };

export const quietHooks = {
  onBlocked: () => undefined,
  onClosedForUpgrade: () => undefined,
  onTerminated: () => undefined,
};

export async function openTestDb(): Promise<StoreScanDb> {
  const opened = await openForStartup(quietHooks);
  if (opened.kind !== 'ready') throw new Error(`database: ${opened.kind}`);
  return opened.db;
}

export function deleteTestDb(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

export interface TestDb {
  readonly db: StoreScanDb;
  /** Runs after the test, before the database closes. */
  onClose(close: () => void): void;
}

/** A new database for every test of the file, closed and deleted after it. */
export function testDb(): TestDb {
  let db: StoreScanDb | null = null;
  const closers: (() => void)[] = [];
  beforeEach(async () => {
    db = await openTestDb();
  });
  afterEach(async () => {
    for (const close of closers.splice(0)) close();
    db?.close();
    await deleteTestDb();
  });
  return {
    get db() {
      if (db === null) throw new Error('no database outside a test');
      return db;
    },
    onClose: (close) => closers.push(close),
  };
}

/** The panel's catalog jobs over a made-up store that answers through `request`. */
export const catalogJobs = (...of: Parameters<typeof catalogPanel>): CatalogJobs =>
  catalogPanel(...of).catalog;

export function catalogPanel(
  test: TestDb,
  request: NonNullable<CatalogDeps['request']>,
  deps: Partial<CatalogDeps> = {},
): { engine: JobEngine; catalog: CatalogJobs } {
  const engine = new JobEngine({ db: test.db, extensionVersion: '0.0.1' });
  const catalog = new CatalogJobs(engine, {
    db: test.db,
    access: { hasEnded: () => false } as Pick<ClickAccess, 'hasEnded'>,
    extensionVersion: '0.0.1',
    parseSitemap: readSitemapXml,
    request,
    pinCeiling: () => () => undefined,
    ...deps,
  });
  test.onClose(() => {
    catalog.close();
    engine.close();
  });
  return { engine, catalog };
}

const STOPPED: readonly JobState[] = [
  'paused',
  'completed',
  'completed_with_gaps',
  'failed',
  'cancelled',
];

/** The job, once it has paused or ended: as saved, or as a panel's engine knows it. */
export function stopped(from: StoreScanDb | JobEngine, jobId: string): Promise<JobRecord> {
  return vi.waitFor(
    async () => {
      const job = await (from instanceof JobEngine ? from.job(jobId) : getJob(from, jobId));
      if (job === null || !STOPPED.includes(job.state)) throw new Error('still going');
      return job;
    },
    { timeout: 10_000, interval: 10 },
  );
}

export async function newestJob(db: StoreScanDb): Promise<JobRecord> {
  const jobs = await db.getAllFromIndex('jobs', 'storeKey', STORE_KEY);
  const [job] = jobs.sort((a, b) => b.createdAt - a.createdAt);
  if (job === undefined) throw new Error('no job');
  return job;
}

/**
 * A storage bucket of this file's own, used as `indexedDB` in each of its tests. Test files share a
 * browser profile, and Chrome remembers each bucket's free space for about 30 s: in the shared one a
 * limit would sometimes do nothing, depending on which file ran before. Call it before `testDb`.
 */
export function ownBucket(name: string): void {
  const { storageBuckets } = navigator as unknown as {
    storageBuckets: {
      open(name: string): Promise<{ indexedDB: IDBFactory }>;
      delete(name: string): Promise<void>;
    };
  };
  beforeEach(async () => {
    await storageBuckets.delete(name);
    vi.stubGlobal('indexedDB', (await storageBuckets.open(name)).indexedDB);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await storageBuckets.delete(name);
  });
}

/**
 * Chrome's own storage limit for this page, `spare` bytes above what it uses now: a write past it
 * fails as it does on a full disk. Returns the function that lifts it. Chrome remembers the space it
 * found for a while, so the limit is set before a bucket's first write (`ownBucket`), and lifted only
 * once.
 */
export async function fillDisk(spare: number): Promise<() => Promise<void>> {
  const session = cdp() as unknown as { send(method: string, params: object): Promise<unknown> };
  const { origin } = location;
  const { usage = 0 } = await navigator.storage.estimate();
  await session.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: usage + spare });
  return async () => {
    await session.send('Storage.overrideQuotaForOrigin', { origin });
  };
}

type Listener = (changes: Record<string, object>, area: string) => void;

export interface FakeChrome {
  local: Map<string, unknown>;
  session: Map<string, unknown>;
}

/** The parts of `chrome` that settings, limits and start-up use, in memory. */
export function fakeChrome(version = '0.0.1'): FakeChrome {
  const listeners = new Set<Listener>();
  const area = (name: string, values: Map<string, unknown>) => ({
    get: (keys: string | string[]) =>
      Promise.resolve(
        Object.fromEntries(
          [keys]
            .flat()
            .filter((key) => values.has(key))
            .map((key) => [key, values.get(key)]),
        ),
      ),
    set: (items: Record<string, unknown>) => {
      const changes: Record<string, object> = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: values.get(key), newValue: value };
        values.set(key, value);
      }
      for (const listener of listeners) listener(changes, name);
      return Promise.resolve();
    },
  });
  const local = new Map<string, unknown>();
  const session = new Map<string, unknown>();
  vi.stubGlobal('chrome', {
    runtime: { getManifest: () => ({ version }) },
    storage: {
      local: area('local', local),
      session: area('session', session),
      onChanged: {
        addListener: (listener: Listener) => listeners.add(listener),
        removeListener: (listener: Listener) => listeners.delete(listener),
      },
    },
  });
  return { local, session };
}

/** `value`, checked to be there. */
export function present<T>(value: T | null | undefined): T {
  expect(value).toBeDefined();
  expect(value).not.toBeNull();
  return value as T;
}
