// Collection membership in IndexedDB (docs/DESIGN.md §7.2; SRS F6 step 4, F7; D77). A membership
// run writes as it goes: each settled page's members, its list snapshot's header and the cursor in
// one checkpoint transaction (§5.3). Its collections are written by the list's own page writer
// (`db/collections.ts`) under the same header.
import type { IDBPTransaction } from 'idb';
import { touchStore } from './catalog';
import { ListGone } from './collections';
import { visibleSnapshot } from './history';
import type { StoreScanDb } from './open';
import type { CollectionListSnapshotRow, MembershipRow, StoreScanDB } from './schema';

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
  if (existing?.kind !== 'collection-list') {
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
 */
export async function newestMembership(
  db: StoreScanDb,
  storeKey: string,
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
    if (row.membership?.done === true) return row;
  }
  return null;
}
