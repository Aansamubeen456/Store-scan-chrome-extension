// The product list's reads from a real IndexedDB, and a description made plain text in a real
// document (SRS F7; docs/DESIGN.md §7.2, §11.3). Products are made up.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readBrowseItems, readBrowseSteps, readProduct } from '../../src/app/browse';
import type { ProductRecord } from '../../src/core/catalog/record';
import {
  browse,
  facetsOf,
  membershipCounts,
  NO_FILTERS,
  toBrowseItem,
  type Membership,
} from '../../src/core/model/browse';
import { openForStartup, type StoreScanDb } from '../../src/db/open';
import { DB_NAME } from '../../src/db/schema';
import { htmlToText } from '../../src/panel/dom/text';

let db: StoreScanDb;

beforeEach(async () => {
  const opened = await openForStartup({
    onBlocked: () => undefined,
    onClosedForUpgrade: () => undefined,
    onTerminated: () => undefined,
  });
  if (opened.kind !== 'ready') throw new Error(`database: ${opened.kind}`);
  db = opened.db;
});

afterEach(async () => {
  db.close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

const product = (n: number): ProductRecord => ({
  id: String(9_000_000_000_000 + n),
  handle: `product-${n}`,
  title: `Product ${n}`,
  tags: [],
  options: [],
  variants: [{ id: String(n), options: [], price: `${n}.00`, available: true }],
  images: [],
});

/** Saves products `from`..`to` (store order) as a snapshot's rows, as a load's pages would. */
async function save(snapshotId: string, from: number, to: number, skipRecord?: number) {
  const tx = db.transaction(['productRecords', 'snapshotProducts'], 'readwrite');
  for (let n = from; n <= to; n += 1) {
    const hash = `v1:test-${n}`;
    if (n !== skipRecord) await tx.objectStore('productRecords').put({ hash, product: product(n) });
    await tx.objectStore('snapshotProducts').put({
      snapshotId,
      productId: product(n).id,
      hash,
      fetchIndex: n,
      page: 1,
      source: 'products.json',
      fetchedAt: 0,
    });
  }
  await tx.done;
}

describe('the product list’s reads (SRS F7)', () => {
  it('[F7] reads in store order, then only what a running load added since', async () => {
    await save('s1', 0, 2_499);
    // Another snapshot's rows are never read.
    await save('s2', 0, 9);
    const first = await readBrowseItems(db, 's1', 0);
    expect(first.items).toHaveLength(2_500);
    expect(first.items.map((one) => one.fetchIndex)).toEqual(
      Array.from({ length: 2_500 }, (_, n) => n),
    );
    expect(first.next).toBe(2_500);

    await save('s1', 2_500, 2_549);
    const more = await readBrowseItems(db, 's1', first.next);
    expect(more.items.map((one) => one.title)).toEqual(
      Array.from({ length: 50 }, (_, n) => `Product ${2_500 + n}`),
    );
    expect(more.next).toBe(2_550);
    const none = await readBrowseItems(db, 's1', more.next);
    expect(none).toEqual({ items: [], missing: 0, next: 2_550 });
  });

  it('[F7] the first read fills the list 1,000 products at a time', async () => {
    await save('s1', 0, 2_499);
    const steps: { count: number; next: number }[] = [];
    for await (const step of readBrowseSteps(db, 's1', 0)) {
      steps.push({ count: step.items.length, next: step.next });
    }
    expect(steps).toEqual([
      { count: 1_000, next: 1_000 },
      { count: 1_000, next: 2_000 },
      { count: 500, next: 2_500 },
    ]);
    // Nothing new: one empty step, which still says where the next read starts.
    const none: unknown[] = [];
    for await (const step of readBrowseSteps(db, 's1', 2_500)) none.push(step);
    expect(none).toEqual([{ items: [], missing: 0, next: 2_500 }]);
  });

  it('[F7] a row without its record is counted, not listed, and not read again', async () => {
    await save('s1', 0, 4, 2);
    const read = await readBrowseItems(db, 's1', 0);
    expect(read.items.map((one) => one.fetchIndex)).toEqual([0, 1, 3, 4]);
    expect(read.missing).toBe(1);
    expect(read.next).toBe(5);
  });

  it('[F7] one product for the detail view', async () => {
    await save('s1', 0, 1);
    expect((await readProduct(db, 's1', product(1).id))?.product.title).toBe('Product 1');
    expect(await readProduct(db, 's1', 'not-there')).toBeNull();
    expect(await readProduct(db, 's2', product(1).id)).toBeNull();
  });
});

describe('speed with 25,000 products (SRS F7 acceptance, B8)', () => {
  it('[F7-acceptance] a filter, a search, a sort and the counts take under 100 ms together', () => {
    const items = Array.from({ length: 25_000 }, (_, n) =>
      toBrowseItem(
        {
          ...product(n),
          vendor: `Vendor ${n % 40}`,
          productType: n % 2 === 0 ? 'Shirt' : 'Scarf',
          tags: [`tag-${n % 300}`, 'summer'],
          createdAt: `2026-${String(1 + (n % 12)).padStart(2, '0')}-15T10:00:00+05:00`,
          variants: [
            {
              id: `${n}a`,
              options: ['M'],
              price: `${n % 900}.00`,
              compareAtPrice: `${(n % 900) + 100}.00`,
              available: n % 3 !== 0,
            },
            { id: `${n}b`, options: ['L'], price: `${(n % 900) + 50}.00`, available: true },
          ],
        },
        { fetchIndex: n },
      ),
    );
    const membership: Membership = new Map(
      Array.from({ length: 300 }, (_, c) => [
        `c${c}`,
        new Map(
          Array.from({ length: 250 }, (_, i) => [items[(c * 83 + i * 7) % 25_000]?.id ?? '', i]),
        ),
      ]),
    );
    const timed = (): number => {
      const started = performance.now();
      const shown = browse(
        items,
        'product summer',
        { ...NO_FILTERS, collection: 'c7', productType: 'Shirt', availability: 'available' },
        'price-high',
        membership,
      );
      membershipCounts(items, membership);
      facetsOf(items);
      expect(shown.length).toBeGreaterThan(0);
      return performance.now() - started;
    };
    timed();
    // The middle of three runs: one slow moment of the test machine doesn't decide it.
    const runs = [timed(), timed(), timed()].sort((a, b) => a - b);
    expect(runs[1]).toBeLessThan(100);
  });
});

describe('a description as plain text (SRS F7 detail view)', () => {
  it('[F7] keeps the text and paragraph breaks, and runs or fetches nothing', () => {
    const before = performance.getEntriesByType('resource').length;
    const text = htmlToText(
      '<h2>Fabric</h2><p>Lawn,&nbsp;<b>soft</b>   and light.</p><ul><li>Wash cold</li><li>Iron low</li></ul>' +
        '<script>window.ran = true</script><style>p{color:red}</style>' +
        '<img src="https://tracker.example/pixel.gif" onerror="window.ran = true">' +
        '<p>Size&nbsp;M<br>Size L</p>',
    );
    expect(text).toBe('Fabric\nLawn, soft and light.\nWash cold\nIron low\nSize M\nSize L');
    expect((window as unknown as { ran?: boolean }).ran).toBeUndefined();
    expect(performance.getEntriesByType('resource').length).toBe(before);
  });

  it('[F7] text that isn’t HTML stays as it is', () => {
    expect(htmlToText('Plain words & more')).toBe('Plain words & more');
    expect(htmlToText('')).toBe('');
  });
});
