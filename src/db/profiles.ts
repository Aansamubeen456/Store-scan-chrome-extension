// Saved stores and their profile snapshots (SRS F2 step 4, F13; docs/DESIGN.md §7.2). Written
// only while history is on. Every writer prepares first and then waits on nothing but the
// database inside its transaction (§7.2, V40).
import { addReadings, type AppReading, type FindingsContext } from '../core/fingerprints/findings';
import { sameProfile, type ProfileSource, type StoreProfile } from '../core/shopify/profile';
import { visibleSnapshot } from './history';
import type { StoreScanDb } from './open';
import type { ProfileSnapshotRow, StoreRow } from './schema';

const profilesOf = (storeKey: string): IDBKeyRange =>
  IDBKeyRange.bound([storeKey, 'profile', -Infinity], [storeKey, 'profile', Infinity]);

/** The store's newest profile snapshot that may be shown (not being deleted, not expired), or null. */
export async function latestProfile(
  db: StoreScanDb,
  storeKey: string,
  now: number = Date.now(),
): Promise<ProfileSnapshotRow | null> {
  let cursor = await db
    .transaction('snapshots')
    .store.index('storeKindFinished')
    .openCursor(profilesOf(storeKey), 'prev');
  while (cursor !== null) {
    const row = cursor.value;
    if (row.kind === 'profile' && visibleSnapshot(row, now)) return row;
    cursor = await cursor.continue();
  }
  return null;
}

export interface ProfileVisit {
  storeKey: string;
  origin: string;
  profile: StoreProfile;
  startedAt: number;
  finishedAt: number;
  extensionVersion: string;
  fingerprintVersion: number;
}

/** The snapshot a visit made, or found unchanged. */
export interface SavedVisit {
  kind: 'added' | 'seen-again';
  snapshotId: string;
  startedAt: number;
  /** `seen-again`: the snapshot's latest visit before this one. */
  seenBefore: number | null;
}

function sourcesOf(profile: StoreProfile): ProfileSource[] {
  const sources = new Set<ProfileSource>();
  for (const field of Object.values(profile)) sources.add(field.source);
  return [...sources].sort();
}

function storeRow(visit: ProfileVisit, firstSeen: number): StoreRow {
  const { profile } = visit;
  const row: StoreRow = {
    storeKey: visit.storeKey,
    origin: visit.origin,
    firstSeen,
    lastUsedAt: visit.finishedAt,
  };
  if (profile.name) row.name = profile.name.value;
  if (profile.myshopifyDomain) row.myshopifyDomain = profile.myshopifyDomain.value;
  if (profile.country) row.country = profile.country.value;
  if (profile.baseCurrency) row.baseCurrency = profile.baseCurrency.value;
  return row;
}

/**
 * Saves a visit (F13 "saved automatically on each visit"). A profile that differs from the
 * store's newest one becomes a new snapshot; the same profile only moves that snapshot's
 * `lastSeenAt`, so revisits don't pile up identical copies.
 */
export async function saveProfile(db: StoreScanDb, visit: ProfileVisit): Promise<SavedVisit> {
  const { profile } = visit;
  const snapshot: ProfileSnapshotRow = {
    id: crypto.randomUUID(),
    storeKey: visit.storeKey,
    kind: 'profile',
    market: profile.marketRoot?.value ?? null,
    currency: profile.viewingCurrency?.value ?? null,
    currencyConfirmed: false,
    locale: profile.locale?.value ?? null,
    source: sourcesOf(profile),
    extensionVersion: visit.extensionVersion,
    startedAt: visit.startedAt,
    finishedAt: visit.finishedAt,
    lastSeenAt: visit.finishedAt,
    status: 'complete',
    pinned: 0,
    profile,
    fingerprintVersion: visit.fingerprintVersion,
  };

  const tx = db.transaction(['stores', 'snapshots'], 'readwrite');
  const snapshots = tx.objectStore('snapshots');
  const stores = tx.objectStore('stores');
  let cursor = await snapshots
    .index('storeKindFinished')
    .openCursor(profilesOf(visit.storeKey), 'prev');
  while (cursor !== null && !visibleSnapshot(cursor.value, visit.finishedAt)) {
    cursor = await cursor.continue();
  }
  const newest = cursor?.value;
  const { startedAt } = visit;
  let result: SavedVisit;
  if (newest !== undefined && newest.kind === 'profile' && sameProfile(newest.profile, profile)) {
    await snapshots.put({ ...newest, lastSeenAt: visit.finishedAt });
    result = {
      kind: 'seen-again',
      snapshotId: newest.id,
      startedAt,
      seenBefore: newest.lastSeenAt,
    };
  } else {
    await snapshots.add(snapshot);
    result = { kind: 'added', snapshotId: snapshot.id, startedAt, seenBefore: null };
  }
  const known = await stores.get(visit.storeKey);
  await stores.put(storeRow(visit, known?.firstSeen ?? visit.finishedAt));
  await tx.done;
  return result;
}

/**
 * Adds what a visit found of the store's apps to its snapshot (F4, F13). When a page shows other
 * apps than on an earlier visit, that visit's snapshot ends where it was last seen before, and a new
 * one starts with the same profile. Returns the snapshot the visit is kept in from then on; nothing
 * is written once that snapshot is gone or being deleted.
 */
export async function saveApps(
  db: StoreScanDb,
  visit: SavedVisit,
  readings: readonly AppReading[],
  context: Omit<FindingsContext, 'since'> & { extensionVersion: string },
  now: number = Date.now(),
): Promise<SavedVisit> {
  const tx = db.transaction('snapshots', 'readwrite');
  const row = await tx.store.get(visit.snapshotId);
  if (row?.kind !== 'profile' || !visibleSnapshot(row, now)) {
    await tx.done;
    return visit;
  }
  const { findings, changed } = addReadings(row.apps, readings, {
    ...context,
    since: visit.startedAt,
  });
  let kept = visit;
  if (!changed) {
    await tx.store.put({ ...row, apps: findings });
  } else {
    const next: ProfileSnapshotRow = {
      ...row,
      id: crypto.randomUUID(),
      extensionVersion: context.extensionVersion,
      fingerprintVersion: context.list.version,
      startedAt: visit.startedAt,
      finishedAt: now,
      lastSeenAt: now,
      apps: findings,
    };
    await tx.store.put({ ...row, lastSeenAt: visit.seenBefore ?? row.lastSeenAt });
    await tx.store.add(next);
    kept = {
      kind: 'added',
      snapshotId: next.id,
      startedAt: visit.startedAt,
      seenBefore: null,
    };
  }
  await tx.done;
  return kept;
}

export async function countStores(db: StoreScanDb): Promise<number> {
  return db.count('stores');
}
