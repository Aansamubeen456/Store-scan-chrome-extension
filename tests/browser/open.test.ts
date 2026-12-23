// Opening the database in every state another window or version can leave it in (docs/DESIGN.md
// §7.3, D42, D62), against a real IndexedDB.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openExact, openForStartup, type OpenOutcome } from '../../src/db/open';
import { DB_NAME, DB_VERSION } from '../../src/db/schema';
import { deleteTestDb, openTestDb, quietHooks } from './support';

const opened: { close(): void }[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of opened.splice(0)) db.close();
  await deleteTestDb();
});

/** A plain connection, as another window's: `onversionchange` does what the test says. */
function openRaw(version: number, onVersionChange?: (db: IDBDatabase) => void) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, version);
    request.onsuccess = () => {
      const db = request.result;
      opened.push(db);
      db.onversionchange = () => onVersionChange?.(db);
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

/** Makes this Store Scan ask for the database's next version, as a later release would. */
function asNextVersion(): void {
  const open = IDBFactory.prototype.open;
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(function (
    this: IDBFactory,
    name: string,
    version?: number,
  ) {
    return version === undefined ? open.call(this, name) : open.call(this, name, version + 1);
  });
}

const keep = (outcome: OpenOutcome): OpenOutcome => {
  if ('db' in outcome && outcome.db !== null) opened.push(outcome.db);
  return outcome;
};

describe('opening the database at start-up (DESIGN §7.3)', () => {
  it('[D42] says whether it made the database or found it', async () => {
    const first = keep(await openForStartup(quietHooks));
    expect(first).toMatchObject({ kind: 'ready', created: true, upgradedFrom: null });
    const second = keep(await openForStartup(quietHooks));
    expect(second).toMatchObject({ kind: 'ready', created: false, upgradedFrom: null });
  });

  it('[D62] data made by a newer version is reported and left as it is', async () => {
    (await openRaw(DB_VERSION + 1)).close();
    expect(await openForStartup(quietHooks)).toEqual({ kind: 'newer-data' });
    const [info] = await indexedDB.databases();
    expect(info).toEqual({ name: DB_NAME, version: DB_VERSION + 1 });
  });

  it('[D42] steps aside when another window upgrades: it says so and closes itself', async () => {
    const onClosedForUpgrade = vi.fn();
    const mine = keep(await openForStartup({ ...quietHooks, onClosedForUpgrade }));
    // Only goes through once this window's connection has closed.
    await openRaw(DB_VERSION + 1);
    expect(onClosedForUpgrade).toHaveBeenCalledOnce();
    if (mine.kind !== 'ready') throw new Error(mine.kind);
    expect(() => mine.db.transaction('stores')).toThrow();
  });

  it('[D42] waits for a window that keeps the old database open; a failed upgrade changes nothing', async () => {
    const db = await openTestDb();
    await db.put('stores', { storeKey: 'a', origin: 'https://a', firstSeen: 1, lastUsedAt: 1 });
    db.close();
    const other = await openRaw(DB_VERSION);
    asNextVersion();
    const onBlocked = vi.fn(() => other.close());
    // There is no upgrade step to the next version, so the upgrade throws and is rolled back.
    const outcome = keep(await openForStartup({ ...quietHooks, onBlocked }));
    expect(onBlocked).toHaveBeenCalledOnce();
    if (outcome.kind !== 'upgrade-failed' || outcome.db === null) throw new Error(outcome.kind);
    expect(outcome.db.version).toBe(DB_VERSION);
    expect(await outcome.db.count('stores')).toBe(1);
  });

  it('[D42] a first database that can’t be made leaves none behind', async () => {
    vi.spyOn(IDBDatabase.prototype, 'createObjectStore').mockImplementation(() => {
      throw new DOMException('made up', 'ConstraintError');
    });
    // The cause itself, not the "AbortError" the rolled back upgrade leaves.
    expect(await openForStartup(quietHooks)).toEqual({
      kind: 'upgrade-failed',
      db: null,
      errorName: 'ConstraintError',
    });
    expect(await indexedDB.databases()).toEqual([]);
  });

  it('[D42] a worker opens exactly this version, and never makes or upgrades a database', async () => {
    await expect(openExact()).rejects.toThrow();
    expect(await indexedDB.databases()).toEqual([]);
    (await openTestDb()).close();
    const db = await openExact();
    opened.push(db);
    expect(db.version).toBe(DB_VERSION);
  });
});
