// Saved stores and their profile snapshots (SRS F2 step 4, F13; docs/DESIGN.md §7.2). Written
// only while history is on. Every writer prepares first and then waits on nothing but the
// database inside its transaction (§7.2, V40).
import { sameProfile, type ProfileSource, type StoreProfile } from '../core/shopify/profile';
import type { StoreScanDb } from './open';
import type { ProfileSnapshotRow, StoreRow } from './schema';

const profilesOf = (storeKey: string): IDBKeyRange =>
  IDBKeyRange.bound([storeKey, 'profile', -Infinity], [storeKey, 'profile', Infinity]);

/** The store's newest profile snapshot, or null. */
export async function latestProfile(
  db: StoreScanDb,
  storeKey: string,
): Promise<ProfileSnapshotRow | null> {
  const cursor = await db
    .transaction('snapshots')
    .store.index('storeKindFinished')
    .openCursor(profilesOf(storeKey), 'prev');
  const row = cursor?.value;
  return row !== undefined && row.kind === 'profile' ? row : null;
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
export async function saveProfile(
  db: StoreScanDb,
  visit: ProfileVisit,
): Promise<'added' | 'seen-again'> {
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
  const newest = (
    await snapshots.index('storeKindFinished').openCursor(profilesOf(visit.storeKey), 'prev')
  )?.value;
  let result: 'added' | 'seen-again';
  if (newest !== undefined && newest.kind === 'profile' && sameProfile(newest.profile, profile)) {
    await snapshots.put({ ...newest, lastSeenAt: visit.finishedAt });
    result = 'seen-again';
  } else {
    await snapshots.add(snapshot);
    result = 'added';
  }
  const known = await stores.get(visit.storeKey);
  await stores.put(storeRow(visit, known?.firstSeen ?? visit.finishedAt));
  await tx.done;
  return result;
}

export async function countStores(db: StoreScanDb): Promise<number> {
  return db.count('stores');
}

/**
 * Deletes all history (F13): every store and everything saved for it. M1 keeps only profile
 * snapshots and no job runs, so the tables are cleared at once; catalog snapshots (M2) bring the
 * locked, chunked delete of §7.2.
 */
export async function deleteAllHistory(db: StoreScanDb): Promise<void> {
  const tables = [
    'stores',
    'snapshots',
    'productRecords',
    'snapshotProducts',
    'collections',
    'memberships',
  ] as const;
  const tx = db.transaction(tables, 'readwrite');
  await Promise.all(tables.map((table) => tx.objectStore(table).clear()));
  await tx.done;
}
