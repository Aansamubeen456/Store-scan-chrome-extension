// Opening and upgrading the database (docs/DESIGN.md §7.3, D42, D62).
import { openDB, type IDBPDatabase } from 'idb';
import { DB_NAME, DB_VERSION, type StoreScanDB } from './schema';
import { runUpgrades } from './upgrades';

export type StoreScanDb = IDBPDatabase<StoreScanDB>;

export type OpenOutcome =
  | { kind: 'ready'; db: StoreScanDb; created: boolean; upgradedFrom: number | null }
  /** IndexedDB's `VersionError`: a newer Store Scan made this data (D62). Nothing is touched. */
  | { kind: 'newer-data' }
  /**
   * The upgrade failed and IndexedDB rolled it back. `db` is the untouched older database opened
   * read-only, or null when there was no database before (the first creation failed).
   */
  | { kind: 'upgrade-failed'; db: StoreScanDb | null; errorName: string };

export interface OpenHooks {
  /** An older connection (another window) blocks the upgrade (§7.3). */
  onBlocked(): void;
  /** Another window asked for an upgrade: this connection has closed itself (§7.3). */
  onClosedForUpgrade(): void;
  /** The browser closed the connection abnormally (e.g. the database was deleted). */
  onTerminated(): void;
}

const nameOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && typeof (error as Error).name === 'string'
    ? (error as Error).name
    : 'Error';

/** A failed upgrade is reported by the open itself, not also by its transaction's promise. */
const ignoreDone = (tx: { done: Promise<void> }): void => {
  tx.done.catch(() => undefined);
};

/**
 * The panel's start-up open: creates or upgrades the database to DB_VERSION (§4.6 step 1). Only
 * the panel calls this; workers use `openExact`.
 */
export async function openForStartup(hooks: OpenHooks): Promise<OpenOutcome> {
  let created = false;
  let upgradedFrom: number | null = null;
  let cause: unknown = null;
  try {
    const db = await openDB<StoreScanDB>(DB_NAME, DB_VERSION, {
      upgrade(database, oldVersion, newVersion, tx) {
        created = oldVersion === 0;
        upgradedFrom = oldVersion === 0 ? null : oldVersion;
        ignoreDone(tx);
        try {
          runUpgrades(database, oldVersion, newVersion ?? DB_VERSION, tx);
        } catch (error) {
          // Rolled back here: thrown on, it would be an uncaught error, and all the open could
          // report is "AbortError".
          cause = error;
          tx.abort();
        }
      },
      blocked: () => hooks.onBlocked(),
      // Every connection closes itself when an upgrade is requested (§7.3).
      blocking() {
        // The hook may still write (a diagnostics entry): close() lets started transactions finish.
        hooks.onClosedForUpgrade();
        db.close();
      },
      terminated: () => hooks.onTerminated(),
    });
    return { kind: 'ready', db, created, upgradedFrom };
  } catch (error) {
    if (nameOf(error) === 'VersionError') return { kind: 'newer-data' };
    return {
      kind: 'upgrade-failed',
      db: await openOldReadOnly(),
      errorName: nameOf(cause ?? error),
    };
  }
}

/**
 * After a failed upgrade, the old database exactly as it was. Opening without a version would
 * create an empty database if none existed, so it is opened only when the browser lists it.
 */
async function openOldReadOnly(): Promise<StoreScanDb | null> {
  try {
    const existing = await indexedDB.databases();
    if (!existing.some((info) => info.name === DB_NAME)) return null;
    return await openDB<StoreScanDB>(DB_NAME);
  } catch {
    return null;
  }
}

/**
 * Opens exactly DB_VERSION and never upgrades: what a worker does after start-up has finished
 * (§7.3). If the database is older, the would-be upgrade is aborted and this fails.
 */
export async function openExact(): Promise<StoreScanDb> {
  return openDB<StoreScanDB>(DB_NAME, DB_VERSION, {
    upgrade(_database, _oldVersion, _newVersion, tx) {
      ignoreDone(tx);
      tx.abort();
    },
  });
}
