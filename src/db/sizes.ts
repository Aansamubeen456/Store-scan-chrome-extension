// How much of the saved data belongs to each store (SRS F13 "storage used"; docs/DESIGN.md §7.4).
// IndexedDB doesn't tell, so every row is read and its text counted; Chrome's own figure is for all of
// it together, and stays the same or even grows right after a delete (V461). For a worker: a large
// history takes seconds.
import type { SavedSizes } from '../core/history/protocol';
import type { StoreScanDb } from './open';

const ROWS = 5_000;
const RECORDS = 500;

const sizeOf = (row: unknown): number => JSON.stringify(row).length;

/** A table's rows in key order, some at a time: a table can be larger than what fits in memory. */
async function* inSteps<Row>(
  read: (after: IDBKeyRange | null) => Promise<Row[]>,
  keyOf: (row: Row) => IDBValidKey,
  step: number,
): AsyncGenerator<Row[], void, undefined> {
  let after: IDBKeyRange | null = null;
  for (;;) {
    const rows = await read(after);
    yield rows;
    const last = rows.at(-1);
    if (last === undefined || rows.length < step) return;
    after = IDBKeyRange.lowerBound(keyOf(last), true);
  }
}

/** The average size of a snapshot's products, from its first few; null if it has none. */
export async function averageProductSize(
  db: StoreScanDb,
  snapshotId: string,
  sample = 50,
): Promise<number | null> {
  const tx = db.transaction(['snapshotProducts', 'productRecords']);
  const rows = await tx
    .objectStore('snapshotProducts')
    .getAll(IDBKeyRange.bound([snapshotId], [snapshotId, []]), sample);
  let size = 0;
  for (const row of rows) {
    size += sizeOf(row) + sizeOf((await tx.objectStore('productRecords').get(row.hash)) ?? '');
  }
  return rows.length === 0 ? null : size / rows.length;
}

export async function measureSaved(db: StoreScanDb): Promise<SavedSizes> {
  let total = 0;
  const stores = new Map<string, number>();
  const frees = new Map<string, number>();
  const storeOf = new Map<string, string>();
  const add = (to: Map<string, number>, key: string, size: number): void =>
    void to.set(key, (to.get(key) ?? 0) + size);
  /** A row of one snapshot alone. */
  const own = (snapshotId: string, size: number): void => {
    const storeKey = storeOf.get(snapshotId);
    if (storeKey === undefined) return;
    total += size;
    add(stores, storeKey, size);
    add(frees, snapshotId, size);
  };

  // One at a time: a profile snapshot holds its pages' app signals, tens of kilobytes (V364).
  let header = await db.transaction('snapshots').store.openCursor();
  while (header !== null) {
    storeOf.set(header.value.id, header.value.storeKey);
    own(header.value.id, sizeOf(header.value));
    header = await header.continue();
  }

  /** Which snapshots hold a record. */
  const holders = new Map<string, string[]>();
  const products = inSteps(
    (after) => db.getAll('snapshotProducts', after, ROWS),
    (row) => [row.snapshotId, row.productId],
    ROWS,
  );
  for await (const rows of products) {
    for (const row of rows) {
      own(row.snapshotId, sizeOf(row));
      const known = holders.get(row.hash);
      if (known === undefined) holders.set(row.hash, [row.snapshotId]);
      else known.push(row.snapshotId);
    }
  }
  const members = inSteps(
    (after) => db.getAll('memberships', after, ROWS),
    (row) => [row.snapshotId, row.collectionId, row.productId],
    ROWS,
  );
  for await (const rows of members) for (const row of rows) own(row.snapshotId, sizeOf(row));
  const lists = inSteps(
    (after) => db.getAll('collections', after, RECORDS),
    (row) => [row.snapshotId, row.collectionId],
    RECORDS,
  );
  for await (const rows of lists) for (const row of rows) own(row.snapshotId, sizeOf(row));

  const records = inSteps(
    (after) => db.getAll('productRecords', after, RECORDS),
    (row) => row.hash,
    RECORDS,
  );
  for await (const rows of records) {
    for (const row of rows) {
      const size = sizeOf(row);
      const held = holders.get(row.hash) ?? [];
      total += size;
      const of = new Set(held.flatMap((id) => storeOf.get(id) ?? []));
      for (const storeKey of of) add(stores, storeKey, size);
      const [only] = held;
      if (only !== undefined && held.length === 1) add(frees, only, size);
    }
  }
  return { total, stores, frees };
}
