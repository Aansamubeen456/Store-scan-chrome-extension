// How many products each listed collection was found to hold (SRS F6 "Collections export"; docs/
// DESIGN.md §7.2, §8.4): from its own load, or from the latest membership run (D77). Read under the
// same market prefix as the list only: another market may list other products (P8).
import type { CollectionReading } from '../core/export/collections';
import { collectionSnapshotsOf } from './collections';
import { newestMembership, readRun, RUN_STORES } from './membership';
import type { StoreScanDb } from './open';
import type { CollectionListSnapshotRow } from './schema';

/** A reading in full beats one with pages missing; otherwise the latest one counts. */
const better = (one: CollectionReading, than: CollectionReading): boolean =>
  one.complete === than.complete ? one.at > than.at : one.complete;

/** The readings of a list's collections, by collection id; none for those never loaded. */
export async function collectionReadings(
  db: StoreScanDb,
  list: CollectionListSnapshotRow,
  now: number = Date.now(),
): Promise<Map<string, CollectionReading>> {
  const readings = new Map<string, CollectionReading>();
  const add = (collectionId: string, reading: CollectionReading): void => {
    const known = readings.get(collectionId);
    if (known === undefined || better(reading, known)) readings.set(collectionId, reading);
  };

  for (const load of await collectionSnapshotsOf(db, list.storeKey, now)) {
    const { id } = load.collection;
    // Still loading, or paused: its number isn't one to compare yet.
    if (id === undefined || load.market !== list.market || load.status === 'in-progress') continue;
    add(id, {
      products: load.report.received,
      complete: load.status === 'complete',
      at: load.finishedAt,
    });
  }

  const newest = await newestMembership(db, list.storeKey, list.market, now);
  if (newest === null) return readings;
  const tx = db.transaction(RUN_STORES, 'readonly');
  const run = await readRun(tx, newest.id);
  await tx.done;
  for (const { row, products, complete } of run?.reached ?? []) {
    add(row.collectionId, { products, complete, at: run?.header.finishedAt ?? 0 });
  }
  return readings;
}
