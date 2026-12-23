// What the export worker and the jobs list read from the database, called on the page: products in
// chunks and each product's collection (SRS F8, F6; docs/DESIGN.md §8.1, §8.3), jobs by store and a
// store's catalogs (§7.2). Against a real IndexedDB, with made-up rows.
import { describe, expect, it } from 'vitest';
import type { MembershipReport } from '../../src/core/catalog/membership';
import type { ProductRecord } from '../../src/core/catalog/record';
import { newJob, type JobRecord } from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import { catalogSnapshotsOf } from '../../src/db/catalog';
import { ListGone } from '../../src/db/collections';
import { exportChunks, type ExportChunk } from '../../src/db/export';
import { markDeleting } from '../../src/db/history';
import {
  addJob,
  allJobs,
  countJobItems,
  deleteJob,
  getJob,
  jobsOfStore,
  moveJob,
} from '../../src/db/jobs';
import { placeProducts } from '../../src/db/placing';
import type { CatalogSnapshotRow, CollectionListSnapshotRow } from '../../src/db/schema';
import { EXPORT_CHUNK_BYTES, EXPORT_CHUNK_PRODUCTS } from '../../src/shared/limits';
import { ORIGIN, STORE_KEY, testDb } from './support';

const test = testDb();

/** Products 1 to `count` of a snapshot, saved so that store order isn't id order. */
async function addProducts(
  snapshotId: string,
  count: number,
  fields: (n: number) => Partial<ProductRecord> = () => ({}),
): Promise<void> {
  const tx = test.db.transaction(['snapshotProducts', 'productRecords'], 'readwrite');
  for (let n = 1; n <= count; n += 1) {
    void tx.objectStore('productRecords').put({
      hash: `hash-${n}`,
      product: {
        id: String(n),
        handle: `product-${n}`,
        tags: [],
        options: [],
        variants: [],
        images: [],
        ...fields(n),
      },
    });
    void tx.objectStore('snapshotProducts').put({
      snapshotId,
      productId: String(n),
      hash: `hash-${n}`,
      fetchIndex: count - n,
      page: 1,
      source: 'products.json',
      fetchedAt: 1,
    });
  }
  await tx.done;
}

async function chunksOf(snapshotId: string, ids: string[] | null): Promise<ExportChunk[]> {
  const chunks: ExportChunk[] = [];
  for await (const chunk of exportChunks(test.db, snapshotId, ids)) chunks.push(chunk);
  return chunks;
}
const idsIn = (chunk: ExportChunk | undefined): string[] =>
  (chunk?.products ?? []).map(({ product }) => product.id);

describe('products read for an export (DESIGN §8.1)', () => {
  it('[F8] all of them, in store order, 500 at a time; other snapshots’ are left out', async () => {
    const total = EXPORT_CHUNK_PRODUCTS + 20;
    await addProducts('s1', total);
    await addProducts('s2', 3);
    const chunks = await chunksOf('s1', null);
    expect(chunks.map(({ products }) => products.length)).toEqual([EXPORT_CHUNK_PRODUCTS, 20]);
    expect(chunks.flatMap(idsIn)).toEqual(
      Array.from({ length: total }, (_, n) => String(total - n)),
    );
  });

  it('[F8] an exact multiple of 500 ends without an empty chunk, and so does an empty catalog', async () => {
    await addProducts('s1', EXPORT_CHUNK_PRODUCTS);
    expect((await chunksOf('s1', null)).map(({ products }) => products.length)).toEqual([
      EXPORT_CHUNK_PRODUCTS,
    ]);
    expect(await chunksOf('none', null)).toEqual([]);
  });

  it('[F8] chosen products come in the order asked for; ones no longer there are counted', async () => {
    await addProducts('s1', 5);
    await test.db.delete('productRecords', 'hash-4');
    const [chunk, ...more] = await chunksOf('s1', ['5', '9', '1', '4', '2']);
    expect(idsIn(chunk)).toEqual(['5', '1', '2']);
    expect(chunk?.missing).toBe(2);
    expect(more).toEqual([]);
  });

  it.each([['all'], ['chosen']])(
    '[F8] very large products end a chunk early, and none is lost or read twice (%s)',
    async (which) => {
      // Two of these are past the chunk's size.
      await addProducts('s1', 5, () => ({ bodyHtml: 'x'.repeat(EXPORT_CHUNK_BYTES * 0.6) }));
      const chunks = await chunksOf('s1', which === 'all' ? null : ['5', '4', '3', '2', '1']);
      expect(chunks.map(idsIn)).toEqual([['5', '4'], ['3', '2'], ['1']]);
    },
  );
});

describe('each product’s collection (DESIGN §8.3)', () => {
  /** A finished run: collection → the products it lists, in the list's order. */
  async function addRun(
    collections: [id: string, products: string[], reported?: number][],
    membership: Partial<MembershipReport> = {},
  ): Promise<void> {
    const tx = test.db.transaction(['snapshots', 'collections', 'memberships'], 'readwrite');
    void tx.objectStore('snapshots').put({
      id: 'run',
      storeKey: STORE_KEY,
      kind: 'collection-list',
      market: '/',
      status: 'complete',
      pinned: 0,
      finishedAt: 1,
      membership: { gaps: [], notReached: 0, done: true, ...membership },
    } as unknown as CollectionListSnapshotRow);
    for (const [listIndex, [id, products, reported]] of collections.entries()) {
      void tx.objectStore('collections').put({
        snapshotId: 'run',
        collectionId: id,
        listIndex,
        foundVia: 'list',
        record: {
          id,
          handle: `handle-${id}`,
          ...(id === 'untitled' ? {} : { title: `Title ${id}` }),
          ...(reported === undefined ? {} : { productsCountReported: reported }),
        },
      });
      for (const [position, productId] of products.entries()) {
        void tx
          .objectStore('memberships')
          .put({ snapshotId: 'run', collectionId: id, productId, position });
      }
    }
    await tx.done;
  }
  const placed = async (rule: 'firstFound' | 'mostSpecific') =>
    Object.fromEntries(
      [...(await placeProducts(test.db, 'run', rule))].map(([id, one]) => [id, one.id]),
    );

  it('[F6] the first in the store’s order, or the smallest; one empty or without a name claims nothing', async () => {
    await addRun([
      ['empty', []],
      ['untitled', ['1', '5']],
      ['big', ['1', '2', '3']],
      ['small', ['1', '4']],
    ]);
    expect(await placed('firstFound')).toEqual({ 1: 'big', 2: 'big', 3: 'big', 4: 'small' });
    expect(await placed('mostSpecific')).toEqual({ 1: 'small', 2: 'big', 3: 'big', 4: 'small' });
    expect((await placeProducts(test.db, 'run', 'firstFound')).get('4')).toEqual({
      id: 'small',
      handle: 'handle-small',
      title: 'Title small',
      products: 2,
    });
  });

  it('[F6] a collection not read to its end isn’t taken for a small one', async () => {
    const gap = (collectionId: string) => ({ collectionId }) as MembershipReport['gaps'][number];
    await addRun(
      [
        ['cut', ['1'], 900],
        ['unsized', ['2']],
        ['whole', ['1', '2', '3']],
      ],
      { gaps: [gap('cut'), gap('unsized')] },
    );
    // "cut" is as large as the store says; without a store count, what was read is all there is.
    expect(await placed('mostSpecific')).toEqual({ 1: 'whole', 2: 'unsized', 3: 'whole' });
  });

  it('[D46] a run deleted meanwhile is an error, never an empty column', async () => {
    await addRun([['one', ['1']]]);
    await markDeleting(test.db, 'run');
    await expect(placeProducts(test.db, 'run', 'firstFound')).rejects.toThrow(ListGone);
  });
});

describe('jobs and catalogs by store (DESIGN §7.2)', () => {
  const job = (id: string, storeKey: string): JobRecord =>
    newJob({
      id,
      type: 'catalog',
      storeKey,
      scope: { origin: ORIGIN },
      settings: clampSettings({}),
      extensionVersion: '0.0.1',
      unit: 'products',
      now: 1,
    });

  it('[D37] lists a store’s jobs, and deletes one with its own items only', async () => {
    const items = [{ handle: 'a' }, { handle: 'b' }];
    await addJob(test.db, job('one', 'one.example'), items);
    await addJob(test.db, job('two', 'two.example'), items);
    expect(await allJobs(test.db)).toHaveLength(2);
    expect((await jobsOfStore(test.db, 'one.example')).map(({ id }) => id)).toEqual(['one']);
    await deleteJob(test.db, 'one');
    expect(await getJob(test.db, 'one')).toBeNull();
    expect(await countJobItems(test.db, 'one')).toBe(0);
    expect(await countJobItems(test.db, 'two')).toBe(2);
  });

  it('[D37] a job that is gone, or no longer where it was, isn’t moved', async () => {
    expect(await moveJob(test.db, 'none', 'running', undefined, 2)).toBeNull();
    await addJob(test.db, job('one', 'one.example'));
    expect(
      await moveJob(test.db, 'one', 'cancelled', undefined, 2, { onlyFrom: 'paused' }),
    ).toBeNull();
    expect((await getJob(test.db, 'one'))?.state).toBe('queued');
  });

  it('[D44] a store’s catalogs come newest first, without expired or half-deleted ones', async () => {
    const add = (id: string, finishedAt: number, fields: Partial<CatalogSnapshotRow> = {}) =>
      test.db.put('snapshots', {
        id,
        storeKey: STORE_KEY,
        kind: 'catalog',
        status: 'complete',
        pinned: 0,
        finishedAt,
        ...fields,
      } as CatalogSnapshotRow);
    await add('old', 1);
    await add('new', 2);
    await add('expired', 3, { deleteAfter: 50 });
    await add('deleting', 4, { status: 'deleting' });
    await add('other', 5, { storeKey: 'other.example' });
    const ids = (await catalogSnapshotsOf(test.db, STORE_KEY, 60)).map(({ id }) => id);
    expect(ids).toEqual(['new', 'old']);
  });
});
