// Collection membership in IndexedDB (docs/DESIGN.md §7.2; SRS F6 step 4, F7; D77). A membership
// run writes as it goes: each settled page's members, its list snapshot's header and the cursor in
// one checkpoint transaction (§5.3). Its collections are written by the list's own page writer
// (`db/collections.ts`) under the same header.
import type { IDBPTransaction } from 'idb';
import { touchStore } from './catalog';
import { ListGone } from './collections';
import { visibleSnapshot } from './history';
import type { StoreScanDb } from './open';
import type {
  CollectionListSnapshotRow,
  CollectionRow,
  MembershipRow,
  StoreScanDB,
} from './schema';

/** The tables a members page's checkpoint writes, with `jobs`. */
export const MEMBERS_PAGE_STORES = ['snapshots', 'memberships', 'stores'] as const;

type MembersTx = IDBPTransaction<
  StoreScanDB,
  ('jobs' | (typeof MEMBERS_PAGE_STORES)[number])[],
  'readwrite'
>;

export interface MembersPageWrite {
  header: CollectionListSnapshotRow;
  rows: MembershipRow[];
  /** History on: the store's entry in the stores list (F13). */
  store: { storeKey: string; origin: string; at: number } | null;
}

/**
 * Writes one settled page of a collection's members. The header exists already — the list was
 * saved first — so a missing or deleting one means the snapshot was deleted while the run was
 * paused. Issues only database requests on `tx` (§7.2, V40).
 */
export async function writeMembersPage(tx: MembersTx, write: MembersPageWrite): Promise<void> {
  const snapshots = tx.objectStore('snapshots');
  const existing = await snapshots.get(write.header.id);
  if (existing?.kind !== 'collection-list' || existing.status === 'deleting') {
    tx.abort();
    throw new ListGone(write.header.id);
  }
  const memberships = tx.objectStore('memberships');
  await Promise.all(write.rows.map((row) => memberships.put(row)));
  await snapshots.put({ ...write.header, pinned: existing.pinned });
  if (write.store !== null) await touchStore(tx.objectStore('stores'), write.store);
}

/** The products one collection holds so far: a resumed run's dedupe starts from them. */
export async function memberIdsOf(
  db: StoreScanDb,
  snapshotId: string,
  collectionId: string,
): Promise<string[]> {
  const keys = await db.getAllKeys(
    'memberships',
    IDBKeyRange.bound([snapshotId, collectionId], [snapshotId, collectionId, []]),
  );
  return keys.map(([, , productId]) => productId);
}

/** Every membership row of a snapshot. */
export async function membershipsOf(db: StoreScanDb, snapshotId: string): Promise<MembershipRow[]> {
  return await db.getAll('memberships', IDBKeyRange.bound([snapshotId], [snapshotId, []]));
}

/**
 * The store's newest collection list whose membership run is over — read through or stopped with
 * gaps — that may be shown; null if none. A run still under way isn't used: its rows are partial.
 * `market`: only one read under this prefix, since another market may list other products (P8).
 */
export async function newestMembership(
  db: StoreScanDb,
  storeKey: string,
  market: string | null = null,
  now: number = Date.now(),
): Promise<CollectionListSnapshotRow | null> {
  const rows = await db.getAllFromIndex(
    'snapshots',
    'storeKindFinished',
    IDBKeyRange.bound(
      [storeKey, 'collection-list', -Infinity],
      [storeKey, 'collection-list', Infinity],
    ),
  );
  for (const row of rows.reverse()) {
    if (row.kind !== 'collection-list' || !visibleSnapshot(row, now)) continue;
    if (market !== null && row.market !== market) continue;
    if (row.membership?.done === true) return row;
  }
  return null;
}

/** The tables a finished run is read from. */
export const RUN_STORES = ['snapshots', 'collections', 'memberships'] as const;

type RunTx = IDBPTransaction<StoreScanDB, (typeof RUN_STORES)[number][], 'readonly'>;

/** The members of one collection of a run, or with only the run's id, all of its rows. */
export const runRows = (...key: string[]): IDBKeyRange => IDBKeyRange.bound(key, [...key, []]);

/** A collection a finished run reached, with the products it listed. */
export interface ReachedCollection {
  row: CollectionRow;
  products: number;
  /** False when some of its pages couldn't be read. */
  complete: boolean;
}

/**
 * What a finished run read, in the list's order; null once it is deleted. The header is read in the
 * same transaction: a delete marks it first (§7.2), so rows counted here were all still there.
 */
export async function readRun(
  tx: RunTx,
  runId: string,
): Promise<{ header: CollectionListSnapshotRow; reached: ReachedCollection[] } | null> {
  const header = await tx.objectStore('snapshots').get(runId);
  if (
    header?.kind !== 'collection-list' ||
    header.status === 'deleting' ||
    header.membership === undefined
  ) {
    return null;
  }
  const { gaps, notReached } = header.membership;
  const listed = await tx.objectStore('collections').getAll(runRows(runId));
  listed.sort((a, b) => a.listIndex - b.listIndex);
  // The run reads them in list order, so the ones it didn't reach are the last.
  const rows = listed.slice(0, listed.length - notReached);
  const members = tx.objectStore('memberships');
  const counts = await Promise.all(
    rows.map((row) => members.count(runRows(runId, row.collectionId))),
  );
  const missing = new Set(gaps.map((gap) => gap.collectionId));
  return {
    header,
    reached: rows.map((row, at) => ({
      row,
      products: counts[at] ?? 0,
      complete: !missing.has(row.collectionId),
    })),
  };
}
