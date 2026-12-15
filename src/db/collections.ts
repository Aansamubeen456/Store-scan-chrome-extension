// Collection lists and single-collection snapshots in IndexedDB (docs/DESIGN.md §7.2; SRS F6, F13).
// A list load writes as it goes: each settled page's collections, the list snapshot's header and the
// cursor in one checkpoint transaction (§5.3). A single collection's products are written by the
// catalog's page writer (`db/catalog.ts`), under a `collection` header.
import type { IDBPTransaction } from 'idb';
import { touchStore } from './catalog';
import { visibleSnapshot } from './history';
import type { StoreScanDb } from './open';
import type {
  CollectionListSnapshotRow,
  CollectionRow,
  CollectionSnapshotRow,
  StoreScanDB,
} from './schema';

/** The tables a list page's checkpoint writes, with `jobs`. */
export const LIST_PAGE_STORES = ['snapshots', 'collections', 'stores'] as const;

type ListTx = IDBPTransaction<
  StoreScanDB,
  ('jobs' | (typeof LIST_PAGE_STORES)[number])[],
  'readwrite'
>;

/** The list snapshot was deleted while its job was paused: the job can't carry on (§7.2). */
export class ListGone extends Error {
  override name = 'ListGone';
}

export interface ListPageWrite {
  header: CollectionListSnapshotRow;
  /** False for the first save: the header doesn't exist yet. */
  headerSaved: boolean;
  rows: CollectionRow[];
  /** History on: the store's entry in the stores list (F13). */
  store: { storeKey: string; origin: string; at: number } | null;
}

/** Writes one settled page of the list. Issues only database requests on `tx` (§7.2, V40). */
export async function writeListPage(tx: ListTx, write: ListPageWrite): Promise<void> {
  const snapshots = tx.objectStore('snapshots');
  const existing = await snapshots.get(write.header.id);
  if (
    (write.headerSaved && existing === undefined) ||
    (existing !== undefined && existing.status === 'deleting')
  ) {
    tx.abort();
    throw new ListGone(write.header.id);
  }
  const collections = tx.objectStore('collections');
  await Promise.all(write.rows.map((row) => collections.put(row)));
  await snapshots.put(
    existing?.kind === 'collection-list'
      ? { ...write.header, pinned: existing.pinned }
      : write.header,
  );
  if (write.store !== null) await touchStore(tx.objectStore('stores'), write.store);
}

export async function getListSnapshot(
  db: StoreScanDb,
  id: string,
): Promise<CollectionListSnapshotRow | null> {
  const row = await db.get('snapshots', id);
  return row?.kind === 'collection-list' ? row : null;
}

const ofKind = (storeKey: string, kind: string): IDBKeyRange =>
  IDBKeyRange.bound([storeKey, kind, -Infinity], [storeKey, kind, Infinity]);

/** The store's collection lists that may be shown, newest first. */
export async function listSnapshotsOf(
  db: StoreScanDb,
  storeKey: string,
  now: number = Date.now(),
): Promise<CollectionListSnapshotRow[]> {
  const rows = await db.getAllFromIndex(
    'snapshots',
    'storeKindFinished',
    ofKind(storeKey, 'collection-list'),
  );
  return rows
    .filter(
      (row): row is CollectionListSnapshotRow =>
        row.kind === 'collection-list' && visibleSnapshot(row, now),
    )
    .reverse();
}

/** A list's collections in the store's order. */
export async function collectionsOf(db: StoreScanDb, snapshotId: string): Promise<CollectionRow[]> {
  const rows = await db.getAll('collections', IDBKeyRange.bound([snapshotId], [snapshotId, []]));
  return rows.sort((a, b) => a.listIndex - b.listIndex);
}

/** The ids a list holds so far: a resumed list's dedupe starts from them. */
export async function listCollectionIds(db: StoreScanDb, snapshotId: string): Promise<string[]> {
  const keys = await db.getAllKeys(
    'collections',
    IDBKeyRange.bound([snapshotId], [snapshotId, []]),
  );
  return keys.map(([, collectionId]) => collectionId);
}

/** The store's single-collection snapshots that may be shown, newest first. */
export async function collectionSnapshotsOf(
  db: StoreScanDb,
  storeKey: string,
  now: number = Date.now(),
): Promise<CollectionSnapshotRow[]> {
  const rows = await db.getAllFromIndex(
    'snapshots',
    'storeKindFinished',
    ofKind(storeKey, 'collection'),
  );
  return rows
    .filter(
      (row): row is CollectionSnapshotRow => row.kind === 'collection' && visibleSnapshot(row, now),
    )
    .reverse();
}
