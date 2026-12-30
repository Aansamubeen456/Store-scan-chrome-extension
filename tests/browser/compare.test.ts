// Two saved loads compared by the real worker over a real IndexedDB (SRS F13; docs/DESIGN.md §7.6): the
// products side by side however the steps fall, two collection lists with what each collection holds,
// the loads held still meanwhile, Cancel, and the changes saved as a file.
import { describe, expect, it, vi } from 'vitest';
import {
  compareCollection,
  compareLoads,
  compareProduct,
  saveChanges,
  type SaveChoice,
} from '../../src/app/compare';
import { hold } from '../../src/app/locks';
import type { ProductRecord } from '../../src/core/catalog/record';
import { snapshotLockName } from '../../src/core/jobs/job';
import { RESUME_WINDOW_MS } from '../../src/shared/limits';
import { comparedSteps, COMPARE_STEP, type ComparedStep } from '../../src/db/compare';
import { MEMBER_STEP } from '../../src/db/compare-lists';
import type { CollectionListSnapshotRow, ProductsSnapshotRow } from '../../src/db/schema';
import type { SaveOutcome } from '../../src/platform/downloads';
import { testDb } from './support';

const test = testDb();
const PAIR = { before: 'old', after: 'new' };
const ALIKE = { alike: true, presence: 'sure' } as const;

const header = (id: string, fields: Partial<ProductsSnapshotRow> = {}): ProductsSnapshotRow =>
  ({
    id,
    storeKey: 'shop.example',
    kind: 'catalog',
    status: 'complete',
    market: '/',
    currency: 'USD',
    currencyConfirmed: true,
    source: ['products.json'],
    extensionVersion: '1.0.0',
    startedAt: id === 'old' ? 1 : 3,
    finishedAt: id === 'old' ? 2 : 4,
    pinned: 0,
    report: { variantsMayBeCut: [] },
    ...fields,
  }) as unknown as ProductsSnapshotRow;

const product = (id: string, price = '20.00'): ProductRecord => ({
  id,
  handle: `p-${id}`,
  title: `Product ${id}`,
  tags: [],
  options: [],
  variants: [{ id: `v${id}`, options: ['M'], price }],
  images: [],
});

/** A load of these products, in this order. */
async function seed(head: ProductsSnapshotRow, products: readonly ProductRecord[]): Promise<void> {
  const tx = test.db.transaction(['snapshots', 'snapshotProducts', 'productRecords'], 'readwrite');
  void tx.objectStore('snapshots').put(head);
  products.forEach((one, fetchIndex) => {
    const hash = JSON.stringify(one);
    void tx.objectStore('productRecords').put({ hash, product: one });
    void tx.objectStore('snapshotProducts').put({
      snapshotId: head.id,
      productId: one.id,
      hash,
      fetchIndex,
      page: 1,
      source: 'products.json',
      fetchedAt: 1,
    });
  });
  await tx.done;
}

async function allSteps(): Promise<ComparedStep[]> {
  const steps: ComparedStep[] = [];
  for await (const step of comparedSteps(test.db, 'old', 'new')) steps.push(step);
  return steps;
}

/** A collection list that says what each collection holds, unless `members` is null. */
async function seedList(
  id: string,
  /** In the list's order: an id, and the products it holds. */
  collections: readonly (readonly [id: string, products: readonly string[]])[],
  {
    members = true,
    notReached = 0,
    gaps = [] as string[],
    titles = {} as Record<string, string>,
  } = {},
): Promise<void> {
  const tx = test.db.transaction(['snapshots', 'collections', 'memberships'], 'readwrite');
  void tx.objectStore('snapshots').put({
    id,
    storeKey: 'shop.example',
    kind: 'collection-list',
    origin: 'https://shop.example',
    market: '/',
    status: 'complete',
    extensionVersion: '1.0.0',
    startedAt: id === 'old' ? 1 : 3,
    finishedAt: id === 'old' ? 2 : 4,
    pinned: 0,
    report: { received: collections.length },
    ...(members
      ? {
          membership: {
            done: true,
            collections: collections.length,
            notReached,
            gaps: gaps.map((collectionId) => ({ collectionId, handle: 'x', reason: 'stopped' })),
          },
        }
      : {}),
  } as unknown as CollectionListSnapshotRow);
  collections.forEach(([collectionId, products], listIndex) => {
    void tx.objectStore('collections').put({
      snapshotId: id,
      collectionId,
      listIndex,
      foundVia: 'list',
      record: {
        id: collectionId,
        handle: `c-${collectionId}`,
        title: titles[collectionId] ?? `Collection ${collectionId}`,
      },
    });
    if (!members) return;
    products.forEach((productId, position) => {
      void tx.objectStore('memberships').put({ snapshotId: id, collectionId, productId, position });
    });
  });
  await tx.done;
}

const quiet = () => undefined;
const never = new AbortController().signal;
const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, n) => from + n);

describe('two loads side by side (F13)', () => {
  it('[F13] every product meets its other self, wherever the steps fall', async () => {
    // Ids sort as text (10 before 9), and the loads differ in length and in where they start.
    const n = COMPARE_STEP * 2 + 7;
    const old = range(0, n);
    const now = range(COMPARE_STEP - 3, n + COMPARE_STEP).filter((id) => id % 10 !== 0);
    await seed(
      header('old'),
      old.map((id) => product(String(id))),
    );
    await seed(
      header('new'),
      now.map((id) => product(String(id), id % 7 === 0 ? '10.00' : '20.00')),
    );
    const found = { both: [] as string[], before: [] as string[], after: [] as string[], same: 0 };
    let done = 0;
    for await (const step of comparedSteps(test.db, 'old', 'new')) {
      for (const { before, after } of step.both) {
        expect(before.product.id).toBe(after.product.id);
        found.both.push(after.product.id);
      }
      found.before.push(...step.onlyBefore.map((one) => one.product.id));
      found.after.push(...step.onlyAfter.map((one) => one.product.id));
      found.same += step.same;
      expect(step.unread).toBe(0);
      expect(step.done).toBeGreaterThan(done);
      done = step.done;
    }
    const sorted = (ids: (number | string)[]): string[] => ids.map(String).sort();
    const inBoth = now.filter((id) => id < n);
    expect(done).toBe(old.length + now.length);
    expect(sorted(found.both)).toEqual(sorted(inBoth.filter((id) => id % 7 === 0)));
    expect(found.same).toBe(inBoth.filter((id) => id % 7 !== 0).length);
    expect(sorted(found.before)).toEqual(sorted(old.filter((id) => !now.includes(id))));
    expect(sorted(found.after)).toEqual(sorted(now.filter((id) => id >= n)));
  });

  it('[F13] an empty load, and a product whose data is gone', async () => {
    await seed(header('old'), [product('1'), product('2')]);
    await seed(header('new'), []);
    const steps = await allSteps();
    expect(steps).toHaveLength(1);
    expect(steps[0]?.onlyBefore).toHaveLength(2);
    await test.db.clear('productRecords');
    const [step] = await allSteps();
    expect(step).toMatchObject({ onlyBefore: [], unread: 2 });
  });
});

describe('a comparison from the panel (F13)', () => {
  it('[F13] the worker answers with the changes; one product’s are read again', async () => {
    await seed(header('old'), [product('1'), product('2'), product('3')]);
    await seed(header('new'), [product('4'), product('2', '18.00'), product('1')]);
    const progress: number[] = [];
    const end = await compareLoads(test.db, PAIR, never, (done) => progress.push(done));
    expect(progress).toEqual([6]);
    expect(end).toMatchObject({
      kind: 'compared',
      comparison: {
        items: [
          { id: '4', groups: ['added'] },
          { id: '2', groups: ['price-down'] },
          { id: '3', groups: ['gone'] },
        ],
        same: 1,
        cut: 0,
        unread: 0,
      },
    });
    const detail = await compareProduct(test.db, PAIR, '2', ALIKE, false);
    expect(detail?.changes).toEqual([
      { field: 'price', variant: { id: 'v2', name: 'M' }, before: '20.00', after: '18.00' },
    ]);
    const gone = await compareProduct(test.db, PAIR, '3', ALIKE, false);
    expect(gone).toMatchObject({ before: { product: { id: '3' } }, after: null, changes: [] });
    expect(await compareProduct(test.db, PAIR, '9', ALIKE, false)).toBeNull();
  });

  it('[F13] [D44] comparing is a use of both: one made with history off is kept a day from then', async () => {
    const before = Date.now();
    await seed(header('old', { deleteAfter: before + 60_000 }), [product('1')]);
    await seed(header('new'), [product('1')]);
    expect((await compareLoads(test.db, PAIR, never, quiet)).kind).toBe('compared');
    const end = (await test.db.get('snapshots', 'old'))?.deleteAfter ?? 0;
    expect(end).toBeGreaterThanOrEqual(before + RESUME_WINDOW_MS);
    expect((await test.db.get('snapshots', 'new'))?.deleteAfter).toBeUndefined();
  });

  it('[F13] [D46] a load being written or deleted isn’t compared, and one being compared isn’t deleted', async () => {
    await seed(header('old'), [product('1')]);
    await seed(header('new'), [product('1')]);
    const writing = await hold(snapshotLockName('new'));
    expect(await compareLoads(test.db, PAIR, never, quiet)).toEqual({ kind: 'in-use' });
    writing.release();
    await writing.freed();
    // While the worker is at it, both are held; afterwards neither is.
    const heldBy = async (): Promise<string[]> =>
      ((await navigator.locks.query()).held ?? [])
        .map(({ name, mode }) => `${mode} ${name}`)
        .filter((name) => name.includes('snapshot:'))
        .sort();
    let during: string[] = [];
    const looking: Promise<void>[] = [];
    await compareLoads(test.db, PAIR, never, () => {
      looking.push(heldBy().then((names) => void (during = names)));
    });
    await Promise.all(looking);
    expect(during).toEqual(['shared snapshot:new', 'shared snapshot:old']);
    expect(await heldBy()).toEqual([]);
  });

  it('[F13] a load that is gone, unfinished or past its day isn’t compared (D44)', async () => {
    await seed(header('old'), [product('1')]);
    expect(await compareLoads(test.db, PAIR, never, quiet)).toEqual({ kind: 'gone' });
    await seed(header('new', { status: 'in-progress' }), [product('1')]);
    expect(await compareLoads(test.db, PAIR, never, quiet)).toEqual({ kind: 'gone' });
    await seed(header('new', { deleteAfter: 5 }), [product('1')]);
    expect(await compareLoads(test.db, PAIR, never, quiet)).toEqual({ kind: 'gone' });
  });

  it('[F13] Cancel ends the worker at once; a worker that fails says so and leaves nothing held', async () => {
    await seed(header('old'), [product('1')]);
    await seed(header('new'), [product('1')]);
    const stopping = new AbortController();
    const terminate = vi.fn();
    const silent = () => Object.assign(new EventTarget(), { postMessage: vi.fn(), terminate });
    const waiting = compareLoads(test.db, PAIR, stopping.signal, quiet, () => {
      queueMicrotask(() => stopping.abort());
      return silent() as unknown as Worker;
    });
    expect(await waiting).toEqual({ kind: 'stopped' });
    expect(terminate).toHaveBeenCalledOnce();
    expect(await compareLoads(test.db, PAIR, stopping.signal, quiet)).toEqual({ kind: 'stopped' });

    const failing = await compareLoads(test.db, PAIR, never, quiet, () => {
      const worker = silent();
      setTimeout(() => worker.dispatchEvent(new Event('error')));
      return worker as unknown as Worker;
    });
    expect(failing).toEqual({ kind: 'failed' });
    const { held } = await navigator.locks.query();
    expect(held?.filter(({ name }) => name === 'diff-worker')).toEqual([]);
  });
});

describe('two collection lists (F13 "Collections", F6)', () => {
  const SURE = { alike: true, presence: 'sure' } as const;

  it('[F13] [F6] collections that came or went, and the products in each, wherever the steps fall', async () => {
    // One collection longer than two steps, so both runs are read in several, at different places.
    const n = MEMBER_STEP * 2 + 11;
    const long = range(0, n).map(String);
    await seedList('old', [
      ['1', long],
      ['2', ['a', 'b']],
      ['3', ['a']],
      ['5', []],
    ]);
    await seedList(
      'new',
      [
        ['4', ['z']],
        ['3', ['a']],
        ['2', ['b', 'c', 'd']],
        ['1', [...long.slice(3), 'x']],
        ['5', []],
      ],
      { titles: { 5: 'New name' } },
    );
    const progress: number[] = [];
    const end = await compareLoads(test.db, PAIR, never, (done) => progress.push(done));
    expect(progress.at(-1)).toBe(4 + 5 + n + 3 + n - 2 + 5);
    expect(progress.length).toBeGreaterThan(3);
    expect(end).toMatchObject({
      kind: 'compared',
      comparison: {
        items: [
          { id: '4', groups: ['added'] },
          { id: '2', groups: ['members-added', 'members-gone'] },
          { id: '1', groups: ['members-added', 'members-gone'] },
          { id: '5', groups: ['title'] },
        ],
        counts: {
          'members-added': { items: 2, parts: 3 },
          'members-gone': { items: 2, parts: 4 },
        },
        same: 1,
        cut: 0,
      },
    });
  });

  it('[F13] [F6] a collection not read in full, or by only one run, is never said to have lost products', async () => {
    await seedList(
      'old',
      [
        ['1', ['a']],
        ['2', ['a']],
        ['3', ['a']],
      ],
      { gaps: ['1'] },
    );
    await seedList(
      'new',
      [
        ['1', ['b']],
        ['2', ['b']],
        ['3', ['b']],
      ],
      { notReached: 1 },
    );
    const end = await compareLoads(test.db, PAIR, never, quiet);
    expect(end).toMatchObject({ comparison: { items: [{ id: '2' }], same: 2, cut: 2 } });
    expect(await compareCollection(test.db, PAIR, '3', SURE)).toMatchObject({ members: 'unread' });

    await seedList(
      'new',
      [
        ['1', []],
        ['2', []],
        ['3', []],
      ],
      { members: false },
    );
    expect(await compareLoads(test.db, PAIR, never, quiet)).toMatchObject({
      comparison: { items: [], same: 3, cut: 0 },
    });
    expect(await compareCollection(test.db, PAIR, '2', SURE)).toMatchObject({ members: null });
  });

  it('[F13] the products that moved by name, from the newest saved list that has them', async () => {
    await seedList('old', [['1', ['1', '2']]]);
    await seedList('new', [['1', ['3', '4']]]);
    const at = (id: string, finishedAt: number) => header(id, { finishedAt });
    await seed(at('older', 10), [product('1'), product('3')]);
    await seed(at('newest', 20), [{ ...product('3'), title: 'New title' }, product('4')]);
    const detail = await compareCollection(test.db, PAIR, '1', SURE);
    expect(detail?.members).toEqual({
      added: [
        { id: '3', handle: 'p-3', title: 'New title' },
        { id: '4', handle: 'p-4', title: 'Product 4' },
      ],
      // Product 2 is in no saved list.
      gone: [{ id: '1', handle: 'p-1', title: 'Product 1' }, { id: '2' }],
    });
    expect(await compareCollection(test.db, PAIR, '9', SURE)).toBeNull();
    await test.db.delete('snapshots', 'old');
    expect(await compareCollection(test.db, PAIR, '1', SURE)).toBeNull();
  });
});

describe('saving the changes as a file (F13 "Comparison export")', () => {
  const origin = 'https://shop.example';
  const report = { variantsMayBeCut: [], received: 3 };
  const files = new Map<string, string>();

  async function save(
    choice: SaveChoice,
    outcome: (path: string) => SaveOutcome = (path) => ({
      kind: 'saved',
      name: path.split('/').at(-1) ?? '',
    }),
    signal = never,
  ) {
    const compared = await compareLoads(test.db, PAIR, never, quiet);
    if (compared.kind !== 'compared') throw new Error(compared.kind);
    files.clear();
    return saveChanges(
      {
        db: test.db,
        separator: 'comma',
        version: '1.0.0',
        save: async (file, path) => {
          files.set(path, await file.text());
          return outcome(path);
        },
      },
      PAIR,
      compared.comparison,
      choice,
      signal,
      quiet,
    );
  }
  const seedBoth = async (): Promise<void> => {
    const fields = { origin, report } as unknown as Partial<ProductsSnapshotRow>;
    await seed(header('old', fields), [product('1'), product('2'), product('3')]);
    await seed(header('new', fields), [product('4'), product('2', '18.00'), product('1')]);
  };

  it('[F13] [F8] the file in the order the panel lists the changes, and a report beside it', async () => {
    await seedBoth();
    const end = await save({ format: 'analysis-csv', group: null });
    const [data = '', beside = ''] = files.keys();
    expect(data).toMatch(
      /^StoreScan\/shop\.example\/[\d-]+_\d{4}_changes\/shop\.example_changes_USD_[\d-]+\.csv$/,
    );
    expect(beside).toBe(data.replace('.csv', '_report.txt'));
    expect(end).toEqual({
      kind: 'saved',
      names: [data, beside].map((path) => path.split('/').at(-1)),
    });
    const rows = (files.get(data) ?? '').trimEnd().split('\n').slice(1);
    expect(rows.map((row) => row.split(',').slice(0, 5).join())).toEqual([
      'Newly public,4,,p-4,Product 4',
      'Price lower,2,v2,p-2,Product 2',
      'No longer public,3,,p-3,Product 3',
    ]);
    expect(files.get(beside)).toContain('Changes written: 3');

    await save({ format: 'json', group: 'price-down' });
    const json = JSON.parse([...files.values()][0] ?? '') as { changes: object[] };
    expect(json).toMatchObject({
      meta: { changes: 'price-down', earlierLoad: { count: 3, currency: { code: 'USD' } } },
      changes: [{ change: 'price-down', productId: '2', before: '20.00', after: '18.00' }],
    });
  });

  it('[F13] [F6] collection lists: every product that moved has a row', async () => {
    await seedList('old', [
      ['1', ['1', '2']],
      ['2', ['1']],
    ]);
    await seedList(
      'new',
      [
        ['1', ['2', '3']],
        ['2', ['1']],
      ],
      { titles: { 2: 'Renamed' } },
    );
    await seed(header('list', { finishedAt: 9 }), [product('3')]);
    await save({ format: 'analysis-csv', group: null });
    const rowsOf = (): string[] =>
      ([...files.values()][0] ?? '')
        .trimEnd()
        .split('\n')
        .slice(1)
        .map((row) => row.split(',').slice(0, 10).join());
    expect([...files.keys()][0]).toMatch(/_changes-collections_[\d-]+\.csv$/);
    expect(rowsOf()).toEqual([
      'Products came in,1,c-1,Collection 1,,,,3,p-3,Product 3',
      'Products went out,1,c-1,Collection 1,,,,1,,',
      'Title changed,2,c-2,Renamed,Title,Collection 2,Renamed,,,',
    ]);
    await save({ format: 'analysis-csv', group: 'members-gone' });
    expect(rowsOf()).toEqual(['Products went out,1,c-1,Collection 1,,,,1,,']);
  });

  it('[F13] nothing is left held or half said when saving stops', async () => {
    await seedBoth();
    const all: SaveChoice = { format: 'analysis-csv', group: null };
    const ends = (outcome: SaveOutcome) => save(all, () => outcome);
    // Closing Chrome's "Save as" is a change of mind.
    expect(await ends({ kind: 'interrupted', reason: 'USER_CANCELED' })).toEqual({
      kind: 'stopped',
    });
    expect(files.size).toBe(1);
    expect(await ends({ kind: 'interrupted', reason: 'FILE_NO_SPACE' })).toEqual({
      kind: 'disk-full',
    });
    expect(await ends({ kind: 'interrupted', reason: 'FILE_FAILED' })).toEqual({ kind: 'failed' });
    // The changes are saved, and only the report isn't: that is no failure of the file.
    const end = await save(all, (path) =>
      path.endsWith('.csv')
        ? { kind: 'saved', name: 'c.csv' }
        : { kind: 'interrupted', reason: 'USER_CANCELED' },
    );
    expect(end).toEqual({ kind: 'saved', names: ['c.csv'] });
    expect(await save(all, undefined, AbortSignal.abort())).toEqual({ kind: 'stopped' });
    expect(files.size).toBe(0);
    const { held } = await navigator.locks.query();
    expect(held?.filter(({ name = '' }) => /snapshot:|diff-worker/.test(name))).toEqual([]);
  });
});
