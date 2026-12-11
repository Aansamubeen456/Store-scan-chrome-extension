// Numbered upgrade steps (docs/DESIGN.md §7.3). Steps change only the layout — tables and
// indexes — because the upgrade transaction can't wait on anything else. Data changes run
// afterwards as resumable steps. Step N takes a database from version N-1 to N.
import type { IDBPDatabase, IDBPTransaction, StoreNames } from 'idb';
import { SCHEMA_V1, type StoreName, type StoreScanDB } from './schema';

type UpgradeTransaction = IDBPTransaction<StoreScanDB, StoreNames<StoreScanDB>[], 'versionchange'>;
type UpgradeStep = (db: IDBPDatabase<StoreScanDB>, tx: UpgradeTransaction) => void;

const step1: UpgradeStep = (db) => {
  for (const [name, table] of Object.entries(SCHEMA_V1) as [
    StoreName,
    (typeof SCHEMA_V1)[StoreName],
  ][]) {
    const store =
      table.keyPath === null
        ? db.createObjectStore(name)
        : db.createObjectStore(name, { keyPath: table.keyPath });
    for (const [index, keyPath] of Object.entries(table.indexes)) {
      // Typed loosely here: the table above is the one source for every store's indexes.
      (store as unknown as IDBObjectStore).createIndex(index, keyPath);
    }
  }
};

/** UPGRADES[n - 1] takes the database to version n. */
export const UPGRADES: readonly UpgradeStep[] = [step1];

export function runUpgrades(
  db: IDBPDatabase<StoreScanDB>,
  oldVersion: number,
  newVersion: number,
  tx: UpgradeTransaction,
): void {
  for (let version = oldVersion + 1; version <= newVersion; version += 1) {
    const step = UPGRADES[version - 1];
    if (step === undefined) throw new Error(`No upgrade step to database version ${version}`);
    step(db, tx);
  }
}
