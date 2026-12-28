// What History lists and how much space it says that takes (SRS F13; docs/DESIGN.md §7.2, §7.4),
// against a real IndexedDB and the real worker.
import { describe, expect, it, vi } from 'vitest';
import { savedSizes } from '../../src/app/saved-sizes';
import type { StoreProfile } from '../../src/core/shopify/profile';
import { setPinned } from '../../src/db/history';
import { saveProfile } from '../../src/db/profiles';
import { EMPTY_LIST } from '../../src/core/fingerprints/list';
import { savedHistory, savedVisits } from '../../src/db/saved';
import type { SnapshotRow } from '../../src/db/schema';
import { averageProductSize, measureSaved } from '../../src/db/sizes';
import { present, testDb } from './support';

const test = testDb();

const header = (id: string, storeKey: string, fields: object = {}): SnapshotRow =>
  ({
    id,
    storeKey,
    kind: 'catalog',
    status: 'complete',
    finishedAt: 1,
    pinned: 0,
    ...fields,
  }) as unknown as SnapshotRow;

const record = (n: number) => ({
  hash: `hash-${n}`,
  product: { id: `${n}`, handle: `p${n}`, tags: [], options: [], variants: [], images: [] },
});
const row = (snapshotId: string, n: number) => ({
  snapshotId,
  productId: `p${n}`,
  hash: `hash-${n}`,
  fetchIndex: n,
  page: 1,
  source: 'products.json' as const,
  fetchedAt: 1,
});
const size = (value: unknown): number => JSON.stringify(value).length;
const sum = (values: number[]): number => values.reduce((total, one) => total + one, 0);
const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, n) => from + n);

/** A load of the products `from` … `to − 1`. */
async function seed(head: SnapshotRow, from: number, to: number): Promise<void> {
  const tx = test.db.transaction(['snapshots', 'snapshotProducts', 'productRecords'], 'readwrite');
  void tx.objectStore('snapshots').put(head);
  for (const n of range(from, to)) {
    void tx.objectStore('productRecords').put(record(n));
    void tx.objectStore('snapshotProducts').put(row(head.id, n));
  }
  await tx.done;
}

const PROFILE: StoreProfile = {
  name: { value: 'Made-up Store', source: 'meta' },
  myshopifyDomain: { value: 'made-up.myshopify.com', source: 'meta' },
  productCount: { value: 42, source: 'meta' },
  theme: { value: { schemaName: 'Dawn', schemaVersion: '15.0.0' }, source: 'page' },
};
const visit = (at: number, profile: StoreProfile = PROFILE) =>
  saveProfile(test.db, {
    storeKey: 'one.example',
    origin: 'https://one.example',
    profile,
    startedAt: at - 1,
    finishedAt: at,
    extensionVersion: '0.0.1',
    fingerprintVersion: 1,
  });

describe('the saved stores (F13)', () => {
  it('[F13] lists each with its loads, newest first; no visit is among them', async () => {
    await visit(10);
    await test.db.put('snapshots', header('old', 'one.example', { finishedAt: 20 }));
    await test.db.put(
      'snapshots',
      header('new', 'one.example', { finishedAt: 30, kind: 'collection-list' }),
    );
    const { stores, loads } = await savedHistory(test.db, 50);
    expect(stores).toEqual([
      {
        storeKey: 'one.example',
        name: 'Made-up Store',
        myshopifyDomain: 'made-up.myshopify.com',
        lastUsedAt: 10,
        listed: true,
      },
    ]);
    expect(loads.get('one.example')?.map(({ id }) => id)).toEqual(['new', 'old']);
  });

  it('[F13] [D44] a load kept for a day shows its store, not listed; gone after that', async () => {
    await test.db.put(
      'snapshots',
      header('kept', 'two.example', { finishedAt: 5, deleteAfter: 100 }),
    );
    await test.db.put('snapshots', header('going', 'three.example', { status: 'deleting' }));
    expect((await savedHistory(test.db, 99)).stores).toEqual([
      { storeKey: 'two.example', lastUsedAt: 5, listed: false },
    ]);
    expect(await savedHistory(test.db, 100)).toEqual({ stores: [], loads: new Map() });
  });

  it('[F13] a store’s visits: the theme, the apps in use, the count and when', async () => {
    const first = await visit(10);
    await visit(20);
    const row = present(await test.db.get('snapshots', first.snapshotId));
    const app = (name: string, confidence: string, leftover: boolean) => ({
      id: name,
      name,
      confidence,
      leftover,
      evidence: [],
    });
    await test.db.put('snapshots', {
      ...row,
      apps: {
        fingerprintVersion: 1,
        pages: [],
        apps: [app('Sure', 'high', false), app('Left', 'medium', true), app('Maybe', 'low', false)],
      },
    } as unknown as SnapshotRow);
    await visit(30, { viewingCurrency: { value: 'EUR', source: 'page' } });
    expect(await savedVisits(test.db, 'one.example', EMPTY_LIST, 50)).toEqual([
      {
        id: expect.any(String),
        firstAt: 30,
        lastAt: 30,
        theme: null,
        apps: null,
        productCount: null,
        changes: [],
      },
      {
        id: first.snapshotId,
        firstAt: 10,
        lastAt: 20,
        theme: { schemaName: 'Dawn', schemaVersion: '15.0.0' },
        apps: ['Sure'],
        productCount: 42,
        changes: [],
      },
    ]);
    expect(await savedVisits(test.db, 'two.example', EMPTY_LIST, 50)).toEqual([]);
  });
});

describe('pins (F13)', () => {
  it('[F13] a load can be pinned and unpinned; one that is going can’t', async () => {
    await test.db.put('snapshots', header('load', 'one.example'));
    await test.db.put('snapshots', header('off', 'one.example', { deleteAfter: 100 }));
    await test.db.put('snapshots', header('going', 'one.example', { status: 'deleting' }));
    expect(await setPinned(test.db, 'load', true)).toBe(true);
    expect((await test.db.get('snapshots', 'load'))?.pinned).toBe(1);
    expect(await setPinned(test.db, 'load', false)).toBe(true);
    expect((await test.db.get('snapshots', 'load'))?.pinned).toBe(0);
    for (const id of ['off', 'going', 'missing']) {
      expect(await setPinned(test.db, id, true)).toBe(false);
    }
    expect((await test.db.get('snapshots', 'off'))?.pinned).toBe(0);
  });
});

describe('the space saved data takes (F13 "storage used")', () => {
  it('[F13] [D18] counts a shared product once in all, and for each store and load that needs it', async () => {
    const heads = {
      a1: header('a1', 'one.example'),
      a2: header('a2', 'one.example'),
      b1: header('b1', 'two.example'),
    };
    await seed(heads.a1, 0, 10);
    await seed(heads.a2, 5, 15);
    await seed(heads.b1, 14, 16);
    const member = { snapshotId: 'b1', collectionId: 'c1', productId: 'p1', position: 0 };
    const listed = {
      snapshotId: 'b1',
      collectionId: 'c1',
      listIndex: 0,
      foundVia: 'list' as const,
      record: { id: 'c1', handle: 'c1' },
    };
    await test.db.put('memberships', member);
    await test.db.put('collections', listed as never);

    const rows = (id: string, from: number, to: number): number =>
      sum(range(from, to).map((n) => size(row(id, n))));
    const records = (from: number, to: number): number =>
      sum(range(from, to).map((n) => size(record(n))));
    const a = size(heads.a1) + size(heads.a2) + rows('a1', 0, 10) + rows('a2', 5, 15);
    const b = size(heads.b1) + rows('b1', 14, 16) + size(member) + size(listed);

    const sizes = await measureSaved(test.db);
    expect(sizes.stores).toEqual(
      new Map([
        ['one.example', a + records(0, 15)],
        ['two.example', b + records(14, 16)],
      ]),
    );
    expect(sizes.total).toBe(a + b + records(0, 16));
    expect(sizes.frees).toEqual(
      new Map([
        // 5–9 are in both of the store's loads, 14 in the other store's too.
        ['a1', size(heads.a1) + rows('a1', 0, 10) + records(0, 5)],
        ['a2', size(heads.a2) + rows('a2', 5, 15) + records(10, 14)],
        ['b1', b + records(15, 16)],
      ]),
    );
  });

  it('[F13] reads tables larger than one step to their end', async () => {
    await seed(header('large', 'one.example'), 0, 1_200);
    const sizes = await measureSaved(test.db);
    const expected =
      size(header('large', 'one.example')) +
      sum(range(0, 1_200).map((n) => size(record(n)) + size(row('large', n))));
    expect(sizes.total).toBe(expected);
    expect(sizes.frees.get('large')).toBe(expected);
  });

  it('[F13] an average product, from a load’s first ones; none for a load without products', async () => {
    await seed(header('load', 'one.example'), 0, 5);
    await test.db.put('snapshots', header('empty', 'one.example'));
    const sizes = range(0, 5).map((n) => size(record(n)) + size(row('load', n)));
    expect(await averageProductSize(test.db, 'load')).toBeCloseTo(sum(sizes) / 5);
    expect(await averageProductSize(test.db, 'load', 2)).toBeCloseTo(sum(sizes.slice(0, 2)) / 2);
    expect(await averageProductSize(test.db, 'empty')).toBeNull();
  });

  it('[F13] is counted in a worker of its own, which ends with its answer', async () => {
    await seed(header('load', 'one.example'), 0, 5);
    const ended = vi.spyOn(Worker.prototype, 'terminate');
    expect(await savedSizes(new AbortController().signal)).toEqual(await measureSaved(test.db));
    expect(ended).toHaveBeenCalledTimes(1);
    ended.mockRestore();
  });

  it('[F13] nothing is said when it was stopped or the worker failed', async () => {
    const worker = (post: (self: EventTarget) => void) => {
      const made = Object.assign(new EventTarget(), {
        terminate: vi.fn(),
        postMessage: () => post(made),
      });
      return made;
    };
    const quiet = worker(() => undefined);
    const stop = new AbortController();
    const counting = savedSizes(stop.signal, () => quiet as unknown as Worker);
    stop.abort();
    expect(await counting).toBeNull();
    expect(quiet.terminate).toHaveBeenCalledTimes(1);
    const never = vi.fn();
    expect(await savedSizes(stop.signal, never)).toBeNull();
    expect(never).not.toHaveBeenCalled();

    const live = new AbortController().signal;
    const failing = worker((self) =>
      self.dispatchEvent(
        new MessageEvent('message', { data: { kind: 'failed', errorName: 'VersionError' } }),
      ),
    );
    expect(await savedSizes(live, () => failing as unknown as Worker)).toBeNull();
    const broken = worker((self) => self.dispatchEvent(new Event('error')));
    expect(await savedSizes(live, () => broken as unknown as Worker)).toBeNull();
  });
});
