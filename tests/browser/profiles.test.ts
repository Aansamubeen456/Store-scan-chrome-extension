// Store profiles in history (SRS F2 step 4, F13; docs/DESIGN.md §7.2), against a real IndexedDB.
import { describe, expect, it } from 'vitest';
import type { StoreProfile } from '../../src/core/shopify/profile';
import { readingOf, type AppReading } from '../../src/core/fingerprints/findings';
import { readFingerprintList } from '../../src/core/fingerprints/list';
import { allSnapshotKeys, deleteSnapshotRows, snapshotsBeingDeleted } from '../../src/db/history';
import {
  countStores,
  latestProfile,
  saveApps,
  saveProfile,
  type ProfileVisit,
} from '../../src/db/profiles';
import { present, testDb } from './support';

const test = testDb();

const FULL: StoreProfile = {
  name: { value: 'Made-up Store', source: 'meta' },
  myshopifyDomain: { value: 'made-up.myshopify.com', source: 'meta' },
  country: { value: 'PK', source: 'meta' },
  baseCurrency: { value: 'PKR', source: 'meta' },
  viewingCurrency: { value: 'USD', source: 'page' },
  locale: { value: 'en', source: 'page' },
  marketRoot: { value: '/en-us/', source: 'page' },
};

const visit = (at: number, profile: StoreProfile, storeKey = 'one.example'): ProfileVisit => ({
  storeKey,
  origin: `https://${storeKey}`,
  profile,
  startedAt: at - 1,
  finishedAt: at,
  extensionVersion: '0.0.1',
  fingerprintVersion: 1,
});

describe('saving a store’s profile (SRS F13)', () => {
  it('[F13] a first visit saves the profile with its sources, and lists the store', async () => {
    expect(await saveProfile(test.db, visit(10, FULL))).toMatchObject({ kind: 'added' });
    expect(await latestProfile(test.db, 'one.example')).toMatchObject({
      market: '/en-us/',
      currency: 'USD',
      locale: 'en',
      source: ['meta', 'page'],
      finishedAt: 10,
      lastSeenAt: 10,
      profile: FULL,
    });
    expect(await test.db.get('stores', 'one.example')).toEqual({
      storeKey: 'one.example',
      origin: 'https://one.example',
      name: 'Made-up Store',
      myshopifyDomain: 'made-up.myshopify.com',
      country: 'PK',
      baseCurrency: 'PKR',
      firstSeen: 10,
      lastUsedAt: 10,
    });
  });

  it('[F13] the same profile again only moves the last visit; a changed one is a new snapshot', async () => {
    const first = await saveProfile(test.db, visit(10, FULL));
    expect(await saveProfile(test.db, visit(20, FULL))).toEqual({
      kind: 'seen-again',
      snapshotId: first.snapshotId,
      startedAt: 19,
      seenBefore: 10,
    });
    expect(await test.db.count('snapshots')).toBe(1);
    expect(await latestProfile(test.db, 'one.example')).toMatchObject({
      finishedAt: 10,
      lastSeenAt: 20,
    });

    const renamed: StoreProfile = { ...FULL, name: { value: 'New name', source: 'meta' } };
    expect(await saveProfile(test.db, visit(30, renamed))).toMatchObject({ kind: 'added' });
    expect(await test.db.count('snapshots')).toBe(2);
    expect((await latestProfile(test.db, 'one.example'))?.profile.name?.value).toBe('New name');
    // The day it was first seen stays.
    expect(await test.db.get('stores', 'one.example')).toMatchObject({
      name: 'New name',
      firstSeen: 10,
      lastUsedAt: 30,
    });
  });

  it('[F13] nothing the store didn’t give is made up: unknown values stay unknown', async () => {
    await saveProfile(test.db, visit(10, {}));
    expect(await latestProfile(test.db, 'one.example')).toMatchObject({
      market: null,
      currency: null,
      locale: null,
      source: [],
    });
    expect(Object.keys(present(await test.db.get('stores', 'one.example'))).sort()).toEqual([
      'firstSeen',
      'lastUsedAt',
      'origin',
      'storeKey',
    ]);
  });

  it('[D44] a profile being deleted isn’t compared with: the visit is saved afresh', async () => {
    await saveProfile(test.db, visit(10, FULL));
    const saved = present(await latestProfile(test.db, 'one.example'));
    await test.db.put('snapshots', { ...saved, status: 'deleting' });
    expect(await latestProfile(test.db, 'one.example')).toBeNull();
    expect(await saveProfile(test.db, visit(20, FULL))).toMatchObject({ kind: 'added' });
  });

  it('[F13] each store has its own profile, and is counted once', async () => {
    await saveProfile(test.db, visit(10, FULL));
    await saveProfile(test.db, visit(20, FULL));
    expect(await latestProfile(test.db, 'two.example')).toBeNull();
    await saveProfile(test.db, visit(30, {}, 'two.example'));
    expect(await countStores(test.db)).toBe(2);
  });
});

describe('the apps a visit found (SRS F4 "Change tracking", F13)', () => {
  const ORIGIN = 'https://one.example';
  const APP = 'https://static.klaviyo.com/onsite/js/AbC123/klaviyo.js';
  const read = readFingerprintList({
    version: 5,
    publishedAt: '2026-12-23',
    compatibleExtensionVersions: { min: '0.0.1' },
    apps: [
      {
        id: 'mail',
        name: 'Mail',
        maker: 'A maker',
        category: 'email-sms',
        url: 'https://apps.shopify.com/mail',
        patterns: { addresses: ['static.klaviyo.com/'] },
        checkedAt: '2026-12-23',
      },
    ],
    themes: [],
  });
  if (read.kind !== 'ok') throw new Error(read.reason);
  const context = { origin: ORIGIN, list: read.list, extensionVersion: '0.0.2' };

  const look = (at: number, scripts: string[]): AppReading[] => [
    readingOf(
      { path: '/', root: '/' },
      {
        origin: ORIGIN,
        scripts,
        others: [],
        scriptTags: [],
        globals: [],
        markers: [],
        links: [],
        truncated: false,
      },
      { globals: [], markers: [] },
      { from: 'open', firstAt: at, at, settled: true },
    ),
  ];
  const rows = async () =>
    (await test.db.getAll('snapshots'))
      .flatMap((row) => (row.kind === 'profile' ? [row] : []))
      .sort((a, b) => a.finishedAt - b.finishedAt);

  it('[F4] [F13] go with the visit’s snapshot: the apps, the raw signals and the list’s version', async () => {
    const saved = await saveProfile(test.db, visit(10, FULL));
    expect((await rows())[0]).not.toHaveProperty('apps');
    expect(await saveApps(test.db, saved, look(11, [APP]), context)).toEqual(saved);
    expect(await rows()).toMatchObject([
      {
        id: saved.snapshotId,
        profile: FULL,
        apps: {
          fingerprintVersion: 5,
          apps: [{ id: 'mail', confidence: 'medium' }],
          pages: [{ on: 'home', path: '/', at: 11, signals: { scripts: [APP] } }],
        },
      },
    ]);
  });

  it('[F13] the same apps on the next visit stay one snapshot', async () => {
    const first = await saveProfile(test.db, visit(10, FULL));
    await saveApps(test.db, first, look(11, [APP]), context);
    const second = await saveProfile(test.db, visit(20, FULL));
    expect(await saveApps(test.db, second, look(21, [APP]), context)).toEqual(second);
    expect(await rows()).toMatchObject([
      { finishedAt: 10, lastSeenAt: 20, apps: { pages: [{ at: 21 }] } },
    ]);
  });

  it('[F13] an app gone since then ends that snapshot at its own last visit and starts another', async () => {
    const first = await saveProfile(test.db, visit(10, FULL));
    await saveApps(test.db, first, look(11, [APP]), context);
    const second = await saveProfile(test.db, visit(20, FULL));
    const kept = await saveApps(test.db, second, look(21, []), context, 22);
    expect(kept.snapshotId).not.toBe(first.snapshotId);
    expect(await rows()).toMatchObject([
      { id: first.snapshotId, lastSeenAt: 10, apps: { apps: [{ id: 'mail' }] } },
      {
        id: kept.snapshotId,
        storeKey: 'one.example',
        startedAt: 19,
        finishedAt: 22,
        lastSeenAt: 22,
        extensionVersion: '0.0.2',
        profile: FULL,
        apps: { apps: [] },
      },
    ]);
    expect((await latestProfile(test.db, 'one.example'))?.id).toBe(kept.snapshotId);
    // The rest of the visit goes on in the new one, and so does the next visit.
    expect(await saveApps(test.db, kept, look(23, []), context)).toEqual(kept);
    expect((await saveProfile(test.db, visit(30, FULL))).snapshotId).toBe(kept.snapshotId);
    expect(await rows()).toHaveLength(2);
  });

  it('[F13] [D46] once the snapshot is deleted, or being deleted, nothing is written', async () => {
    const saved = await saveProfile(test.db, visit(10, FULL));
    const row = present(await latestProfile(test.db, 'one.example'));
    await test.db.put('snapshots', { ...row, status: 'deleting' });
    expect(await saveApps(test.db, saved, look(11, [APP]), context)).toEqual(saved);
    expect((await rows())[0]).not.toHaveProperty('apps');
    expect(await snapshotsBeingDeleted(test.db)).toEqual([
      { id: saved.snapshotId, storeKey: 'one.example' },
    ]);
    await deleteSnapshotRows(test.db, saved.snapshotId);
    await saveApps(test.db, saved, look(12, [APP]), context);
    expect(await allSnapshotKeys(test.db)).toEqual([]);
  });
});
