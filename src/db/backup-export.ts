// The saved history as the lines of a backup (SRS F13; docs/DESIGN.md §7.5), for the backup worker: a
// store, then each of its visits and loads with what it holds, a step of rows at a time.
//
// Not in it: what is kept for a day only because history was off (D44), what is being deleted, and a
// load something is being saved in at that moment. Rows come in the order of their ids; the import
// counts on that.
import type { ExportedCounts } from '../core/history/backup-protocol';
import { snapshotLockName } from '../core/jobs/job';
import { tryHold } from '../shared/locks';
import type { StoreScanDb } from './open';
import { SCHEMA_V1, type SnapshotProductRow, type SnapshotRow, type StoreScanDB } from './schema';

/** Products carry their records, about 5 KB each; the other rows are small. */
const PRODUCTS = 100;
const ROWS = 2_000;

const isHistory = (row: SnapshotRow): boolean =>
  row.status !== 'deleting' && row.deleteAfter === undefined;

const line = (value: object): string => `${JSON.stringify(value)}\n`;

export const savedStoreKeys = (db: StoreScanDb): Promise<string[]> => db.getAllKeys('stores');

type RowTable = 'snapshotProducts' | 'collections' | 'memberships';

/** A snapshot's rows in the order of their ids. */
async function* rowsOf<Table extends RowTable>(
  db: StoreScanDb,
  table: Table,
  snapshotId: string,
  step: number,
): AsyncGenerator<StoreScanDB[Table]['value'][], void, undefined> {
  type Row = StoreScanDB[Table]['value'];
  const keyPath = SCHEMA_V1[table].keyPath as (keyof Row)[];
  let after: IDBValidKey[] = [snapshotId];
  for (;;) {
    const range = IDBKeyRange.bound(after, [snapshotId, []], true);
    const rows: Row[] = await db.getAll(table, range, step);
    if (rows.length > 0) yield rows;
    const last = rows.at(-1);
    if (last === undefined || rows.length < step) return;
    after = keyPath.map((field) => last[field] as string);
  }
}

/** `written`: the hashes this file has named, each with its record. */
async function productLines(
  db: StoreScanDb,
  rows: readonly SnapshotProductRow[],
  written: Set<string>,
): Promise<string> {
  const { store } = db.transaction('productRecords');
  const records = await Promise.all(
    rows.map(({ hash }) => (written.has(hash) ? undefined : store.get(hash))),
  );
  return rows
    .map(({ snapshotId: _above, ...product }, i) => {
      const record = records[i]?.product;
      if (record === undefined || written.has(product.hash)) return line({ product });
      written.add(product.hash);
      return line({ product, record });
    })
    .join('');
}

/** Nothing at all for a store that was deleted since the backup began. */
export async function* storeLines(
  db: StoreScanDb,
  storeKey: string,
  counts: ExportedCounts,
  onProducts: (products: number) => void,
): AsyncGenerator<string, void, undefined> {
  const store = await db.get('stores', storeKey);
  if (store === undefined) return;
  counts.stores += 1;
  yield line({ store });
  const ids = await db.getAllKeysFromIndex(
    'snapshots',
    'storeKindFinished',
    IDBKeyRange.bound([storeKey], [storeKey, []]),
  );
  const written = new Set<string>();
  for (const id of ids) {
    // Taken only if free: a scan can hold it for minutes (D46).
    const lock = await tryHold(snapshotLockName(id), 'shared');
    try {
      const row = await db.get('snapshots', id);
      if (row === undefined || !isHistory(row)) continue;
      if (lock === null) {
        counts.inUse += 1;
        continue;
      }
      counts[row.kind === 'profile' ? 'visits' : 'loads'] += 1;
      yield line({ snapshot: row });
      if (row.kind === 'profile') continue;
      for await (const rows of rowsOf(db, 'snapshotProducts', id, PRODUCTS)) {
        yield await productLines(db, rows, written);
        onProducts(rows.length);
      }
      for await (const rows of rowsOf(db, 'collections', id, PRODUCTS)) {
        yield rows.map(({ snapshotId: _above, ...collection }) => line({ collection })).join('');
      }
      for await (const rows of rowsOf(db, 'memberships', id, ROWS)) {
        yield rows.map(({ snapshotId: _above, ...member }) => line({ member })).join('');
      }
    } finally {
      lock?.release();
    }
  }
}
