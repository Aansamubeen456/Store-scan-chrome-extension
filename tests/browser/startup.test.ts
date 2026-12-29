// The panel's start-up tasks (docs/DESIGN.md §4.6, §7.3; D30, D42, D62) against a real IndexedDB and
// real Web Locks; only `chrome` is a stand-in. Each panel is its own copy of the module, as each
// panel page is.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tryHold } from '../../src/app/locks';
import { writeSetting } from '../../src/app/settings';
import type { StartupState } from '../../src/app/startup';
import { newJob } from '../../src/core/jobs/job';
import { clampSettings, SETTINGS_SCHEMA_VERSION } from '../../src/core/settings/schema';
import { listDiagnostics } from '../../src/db/diagnostics';
import type { StoreScanDb } from '../../src/db/open';
import { DB_NAME, DB_VERSION, type CatalogSnapshotRow } from '../../src/db/schema';
import { CLEANUP_INTERVAL_MS } from '../../src/shared/limits';
import { attachDiagnosticsWriter } from '../../src/platform/diagnostics';
import { deleteTestDb, fakeChrome, openTestDb, STORE_KEY, type FakeChrome } from './support';

type Follow = (onState: (state: StartupState) => void) => () => void;

let chrome: FakeChrome;
let copies = 0;
const closers: (() => void)[] = [];

beforeEach(() => {
  chrome = fakeChrome('1.2.3');
});

afterEach(async () => {
  for (const close of closers.splice(0)) close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await deleteTestDb();
});

/** Opens a panel: its `followStartup`, and every state it has reported. */
async function openPanel(): Promise<{ states: StartupState[]; follow: Follow; close(): void }> {
  copies += 1;
  const path = `/src/app/startup.ts?panel=${copies}`;
  const { followStartup: follow } = (await import(/* @vite-ignore */ path)) as {
    followStartup: Follow;
  };
  const states: StartupState[] = [];
  const close = (): void => {
    for (const state of states) if ('db' in state) state.db?.close();
  };
  closers.push(
    close,
    follow((state) => states.push(state)),
  );
  return { states, follow, close };
}

const settled = (states: StartupState[]): Promise<StartupState> =>
  vi.waitFor(() => {
    const last = states.at(-1);
    if (last === undefined || last.kind === 'starting' || last.kind === 'blocked') {
      throw new Error('still starting');
    }
    return last;
  });

type Ready = Extract<StartupState, { kind: 'ready' }>;

async function ready(): Promise<
  { states: StartupState[]; close(): void } & Pick<Ready, 'db' | 'stopped'>
> {
  const panel = await openPanel();
  const state = await settled(panel.states);
  if (state.kind !== 'ready') throw new Error(state.kind);
  return { ...panel, db: state.db, stopped: state.stopped };
}

const kinds = (states: StartupState[]): string[] => states.map(({ kind }) => kind);
const codes = async (db: StoreScanDb): Promise<string[]> =>
  (await listDiagnostics(db)).map(({ code }) => code);

function openRaw(version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, version);
    request.onsuccess = () => {
      const db = request.result;
      closers.push(() => db.close());
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

/** A snapshot whose delete was cut off: what clean-up finishes. */
const halfDeleted = (id: string) =>
  ({
    id,
    storeKey: STORE_KEY,
    kind: 'catalog',
    status: 'deleting',
    pinned: 0,
    finishedAt: 1,
  }) as CatalogSnapshotRow;

describe('a panel starting up (DESIGN §4.6)', () => {
  it('[D42] makes the database, notes which version did, and has the theme list ready', async () => {
    const { states, follow } = await openPanel();
    const state = await settled(states);
    expect(kinds(states)).toEqual(['starting', 'ready']);
    if (state.kind !== 'ready') throw new Error(state.kind);
    expect(state.fingerprints.themes.length).toBeGreaterThan(0);
    expect(chrome.local.get('data:madeBy')).toBe('1.2.3');

    // Asked again, it runs nothing again: the state at once, and nothing after leaving.
    const later: StartupState[] = [];
    follow((next) => later.push(next))();
    expect(later).toEqual([state]);
    const other = await openRaw(DB_VERSION + 1);
    other.close();
    await vi.waitFor(() => expect(kinds(states).at(-1)).toBe('reload-needed'));
    expect(later).toHaveLength(1);
  });

  it('[D42] a later panel leaves that note alone: it made nothing', async () => {
    (await ready()).close();
    chrome.local.delete('data:madeBy');
    await ready();
    expect(chrome.local.has('data:madeBy')).toBe(false);
  });

  it.each([
    ['2.0.0', '2.0.0'],
    ['<b>2</b>', null],
  ])(
    '[D62] data from a newer Store Scan: starts nothing, names version %s',
    async (saved, named) => {
      (await openRaw(DB_VERSION + 1)).close();
      chrome.local.set('data:madeBy', saved);
      const { states } = await openPanel();
      expect(await settled(states)).toEqual({ kind: 'newer-data', madeBy: named });
    },
  );

  it('[D42] waits for a window with the old data; a failed upgrade leaves it readable', async () => {
    (await openTestDb()).close();
    const other = await openRaw(DB_VERSION);
    const open = IDBFactory.prototype.open;
    vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(function (
      this: IDBFactory,
      name: string,
      version?: number,
    ) {
      return version === undefined ? open.call(this, name) : open.call(this, name, version + 1);
    });
    const { states } = await openPanel();
    await vi.waitFor(() => expect(kinds(states)).toContain('blocked'));
    other.close();
    const state = await settled(states);
    expect(kinds(states)).toEqual(['starting', 'blocked', 'upgrade-failed']);
    if (state.kind !== 'upgrade-failed' || state.db === null) throw new Error('no old data');
    expect(state.firstRun).toBe(false);
    // Nothing is written to data that couldn't be upgraded, not even the log.
    expect(await codes(state.db)).toEqual([]);
  });

  it('[D30] an error outside the database stops start-up, and says so', async () => {
    vi.stubGlobal('chrome', {
      storage: { local: { get: () => Promise.reject(new Error('made up')) } },
    });
    const { states } = await openPanel();
    expect(await settled(states)).toEqual({ kind: 'failed' });
  });
});

describe('settings at start-up (DESIGN §12.1)', () => {
  it('[F14] settings from a newer version are used as they are, and that is noted', async () => {
    chrome.local.set('settings:schemaVersion', SETTINGS_SCHEMA_VERSION + 1);
    // Noted before the database is open: the log's own buffer keeps it (`diagnostics.test.ts`).
    const noted: string[] = [];
    attachDiagnosticsWriter((entry) => {
      noted.push(entry.code);
      return Promise.resolve();
    }, true);
    await ready();
    expect(noted).toEqual(['settings.newer']);
    expect(chrome.local.get('settings:schemaVersion')).toBe(SETTINGS_SCHEMA_VERSION + 1);
  });

  it.each([
    [false, []],
    [true, ['db.closed-for-upgrade']],
  ])(
    '[F14] the diagnostics log follows its setting while the panel is open (%s)',
    async (on, log) => {
      chrome.local.set('setting:diagnosticsLog', !on);
      const { states } = await ready();
      await writeSetting('diagnosticsLog', on);
      await new Promise((resolve) => setTimeout(resolve, 20));
      // Another window's upgrade: the last thing this panel can note.
      const raw = await openRaw(DB_VERSION + 1);
      expect(kinds(states).at(-1)).toBe('reload-needed');
      const entries = await new Promise<{ code: string }[]>((resolve) => {
        const request = raw.transaction('diagnostics').objectStore('diagnostics').getAll();
        request.onsuccess = () => resolve(request.result as { code: string }[]);
      });
      expect(entries.map(({ code }) => code)).toEqual(log);
    },
  );
});

describe('what a closed panel left (DESIGN §4.6 steps 3 and 4)', () => {
  async function leaveRunning(): Promise<void> {
    const before = await openTestDb();
    await before.put('jobs', {
      ...newJob({
        id: 'left',
        type: 'catalog',
        storeKey: STORE_KEY,
        scope: {},
        settings: clampSettings({}),
        extensionVersion: '1.2.3',
        unit: 'products',
        now: Date.now(),
      }),
      state: 'running',
    });
    before.close();
  }

  it('[D37] its running job is paused, and offers Resume', async () => {
    await leaveRunning();
    const { db, stopped } = await ready();
    expect(await db.get('jobs', 'left')).toMatchObject({
      state: 'paused',
      stateReason: 'panel-closed',
    });
    expect(stopped).toEqual([]);
  });

  it('[D37] on a disk with no room to save that, the panel is told of it and opens all the same', async () => {
    await leaveRunning();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('no room', 'QuotaExceededError');
    });
    const { db, stopped } = await ready();
    expect(stopped).toMatchObject([{ id: 'left' }]);
    expect(await db.get('jobs', 'left')).toMatchObject({ state: 'running' });
  });

  it('[D44] clean-up runs by itself, at most once an hour', async () => {
    const first = await ready();
    await vi.waitFor(() => expect(chrome.session.has('cleanup:lastRunAt')).toBe(true));
    await first.db.put('snapshots', halfDeleted('s1'));
    first.close();
    const second = await ready();
    // Long enough for a clean-up that shouldn't happen.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await second.db.count('snapshots')).toBe(1);
    second.close();
    chrome.session.set('cleanup:lastRunAt', Date.now() - CLEANUP_INTERVAL_MS - 1);
    const third = await ready();
    await vi.waitFor(async () => expect(await third.db.count('snapshots')).toBe(0));
  });

  it('[D36] another window already cleaning up is left to it', async () => {
    const before = await openTestDb();
    await before.put('snapshots', halfDeleted('s1'));
    before.close();
    const other = await tryHold('cleanup');
    if (other === null) throw new Error('lock taken');
    const { db } = await ready();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await db.count('snapshots')).toBe(1);
    expect(chrome.session.has('cleanup:lastRunAt')).toBe(false);
    other.release();
    await other.freed();
  });

  it('[D30] a clean-up that fails is noted and never stops the panel', async () => {
    vi.spyOn(globalThis.chrome.storage.session, 'get').mockImplementation(() =>
      Promise.reject(new TypeError('made up')),
    );
    const { db } = await ready();
    await vi.waitFor(async () =>
      expect(await listDiagnostics(db)).toMatchObject([
        { area: 'startup', code: 'cleanup.failed', detail: 'TypeError' },
      ]),
    );
  });
});
