// The diagnostics table (docs/DESIGN.md §7.2, §11.7): pruned to 1 MB and 7 days on every write.
import type { IDBPObjectStore } from 'idb';
import type { DiagnosticEntry } from '../shared/diagnostics';
import { DIAGNOSTICS_MAX_AGE_MS, DIAGNOSTICS_MAX_BYTES } from '../shared/limits';
import type { StoreScanDb } from './open';
import type { StoreScanDB } from './schema';

type DiagnosticsStore = IDBPObjectStore<StoreScanDB, ['diagnostics'], 'diagnostics', 'readwrite'>;

/** An entry's share of the 1 MB budget: its stored text, measured the same way every time. */
export function entrySize(entry: DiagnosticEntry): number {
  return new TextEncoder().encode(JSON.stringify(entry)).length;
}

/**
 * Deletes entries older than 7 days, then the oldest ones beyond the size budget. Runs inside the
 * caller's transaction and waits on nothing but the database (§7.2).
 */
async function prune(store: DiagnosticsStore, now: number): Promise<void> {
  const oldest = now - DIAGNOSTICS_MAX_AGE_MS;
  let budget = DIAGNOSTICS_MAX_BYTES;
  // Newest first: keep entries while they fit, delete the rest.
  let cursor = await store.index('time').openCursor(null, 'prev');
  while (cursor) {
    const entry = cursor.value;
    const size = entrySize(entry);
    if (entry.time < oldest || size > budget) {
      await cursor.delete();
      budget = 0; // everything older goes too, so the log never has gaps in time
    } else {
      budget -= size;
    }
    cursor = await cursor.continue();
  }
}

export async function addDiagnostic(db: StoreScanDb, entry: DiagnosticEntry): Promise<void> {
  const tx = db.transaction('diagnostics', 'readwrite');
  await tx.store.put(entry);
  await prune(tx.store, entry.time);
  await tx.done;
}

/** Clean-up's pass (§7.4): applies the age limit even when nothing new was logged. */
export async function pruneDiagnostics(db: StoreScanDb, now: number): Promise<void> {
  const tx = db.transaction('diagnostics', 'readwrite');
  await prune(tx.store, now);
  await tx.done;
}

export async function listDiagnostics(db: StoreScanDb): Promise<DiagnosticEntry[]> {
  return db.getAllFromIndex('diagnostics', 'time');
}

/** A deleted store isn't named in the log either (F13); null: no store is. */
export async function forgetStoresInLog(
  db: StoreScanDb,
  storeKeys: ReadonlySet<string> | null,
): Promise<void> {
  const tx = db.transaction('diagnostics', 'readwrite');
  let cursor = await tx.store.openCursor();
  while (cursor !== null) {
    const { storeDomain } = cursor.value;
    if (storeDomain !== undefined && (storeKeys === null || storeKeys.has(storeDomain))) {
      await cursor.delete();
    }
    cursor = await cursor.continue();
  }
  await tx.done;
}

export async function clearDiagnostics(db: StoreScanDb): Promise<void> {
  await db.clear('diagnostics');
}
