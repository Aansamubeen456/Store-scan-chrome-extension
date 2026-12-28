// What History shows (SRS F13; docs/DESIGN.md §7.2): the saved stores, their loads and visits. A
// profile snapshot can hold tens of kilobytes, so those are read for one store at a time.
import type { FingerprintList } from '../core/fingerprints/list';
import { visitChanges, type VisitChange } from '../core/history/visits';
import type { ProbeTheme } from '../core/page/probe-result';
import { visibleSnapshot } from './history';
import type { StoreScanDb } from './open';
import type { ProfileSnapshotRow, SnapshotRow, StoreRow } from './schema';

/** Every saved snapshot but a visit's: a catalog's, one collection's, or a collection list's. */
export type LoadRow = Exclude<SnapshotRow, ProfileSnapshotRow>;

export interface SavedStore extends Pick<
  StoreRow,
  'storeKey' | 'name' | 'myshopifyDomain' | 'lastUsedAt'
> {
  /** False: not in the saved stores. Its loads are kept for a day, as history was off (D44). */
  listed: boolean;
}

export interface SavedHistory {
  /** Those with nothing but a day's data too: the user can delete that at once. */
  stores: SavedStore[];
  /** By `storeKey`, newest first. */
  loads: ReadonlyMap<string, LoadRow[]>;
}

export async function savedHistory(
  db: StoreScanDb,
  now: number = Date.now(),
): Promise<SavedHistory> {
  const loads = new Map<string, LoadRow[]>();
  for (const load of await savedLoads(db, now)) {
    const known = loads.get(load.storeKey);
    if (known === undefined) loads.set(load.storeKey, [load]);
    else known.push(load);
  }
  const stores: SavedStore[] = (await db.getAll('stores')).map(
    ({ storeKey, name, myshopifyDomain, lastUsedAt }) => ({
      storeKey,
      ...(name === undefined ? {} : { name }),
      ...(myshopifyDomain === undefined ? {} : { myshopifyDomain }),
      lastUsedAt,
      listed: true,
    }),
  );
  const listed = new Set(stores.map(({ storeKey }) => storeKey));
  for (const [storeKey, [newest]] of loads) {
    if (newest === undefined || listed.has(storeKey)) continue;
    stores.push({ storeKey, lastUsedAt: newest.finishedAt, listed: false });
  }
  return { stores, loads };
}

/** All stores' loads that may be shown, newest first. */
export async function savedLoads(db: StoreScanDb, now: number = Date.now()): Promise<LoadRow[]> {
  const { store } = db.transaction('snapshots');
  const ids: string[] = [];
  // The index names each one's kind, so no visit is read for this.
  let cursor = await store.index('storeKindFinished').openKeyCursor();
  while (cursor !== null) {
    if (cursor.key[1] !== 'profile') ids.push(cursor.primaryKey);
    cursor = await cursor.continue();
  }
  const rows = await Promise.all(ids.map((id) => store.get(id)));
  return rows
    .filter(
      (row): row is LoadRow =>
        row !== undefined && row.kind !== 'profile' && visibleSnapshot(row, now),
    )
    .sort((a, b) => b.finishedAt - a.finishedAt);
}

/** A visit, or several that found the same (R236). */
export interface SavedVisitLine {
  id: string;
  firstAt: number;
  lastAt: number;
  theme: ProbeTheme | null;
  /** High and Medium matches in use, by name; null if no look at the apps was saved. */
  apps: string[] | null;
  productCount: number | null;
  /** What it found changed since the visits before it (F13); empty for the first one. */
  changes: VisitChange[];
}

/** A store's visits, newest first; `list`: the app list in use, which every visit is matched with. */
export async function savedVisits(
  db: StoreScanDb,
  storeKey: string,
  list: FingerprintList,
  now: number = Date.now(),
): Promise<SavedVisitLine[]> {
  const tx = db.transaction(['stores', 'snapshots']);
  const [store, rows] = await Promise.all([
    tx.objectStore('stores').get(storeKey),
    tx
      .objectStore('snapshots')
      .index('storeKindFinished')
      .getAll(IDBKeyRange.bound([storeKey, 'profile', -Infinity], [storeKey, 'profile', Infinity])),
  ]);
  await tx.done;
  const visits = rows.filter(
    (row): row is ProfileSnapshotRow => row.kind === 'profile' && visibleSnapshot(row, now),
  );
  const changes = visitChanges(
    visits.map(({ id, finishedAt, lastSeenAt, profile, apps }) => ({
      id,
      firstAt: finishedAt,
      lastAt: lastSeenAt,
      profile,
      ...(apps === undefined ? {} : { apps }),
    })),
    { origin: store?.origin ?? `https://${storeKey}`, list },
  );
  return visits
    .map(({ id, finishedAt, lastSeenAt, profile, apps }) => ({
      id,
      firstAt: finishedAt,
      lastAt: lastSeenAt,
      theme: profile.theme?.value ?? null,
      apps:
        apps?.apps
          .filter(({ confidence, leftover }) => confidence !== 'low' && !leftover)
          .map(({ name }) => name) ?? null,
      productCount: profile.productCount?.value ?? null,
      changes: changes.get(id) ?? [],
    }))
    .reverse();
}
