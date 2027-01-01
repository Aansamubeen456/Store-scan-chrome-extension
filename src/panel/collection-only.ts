// The products only a collection showed, for the latest load's report (SRS F5 step 7): read once the
// load is over, and again when a collection or a membership run was read since.
import { use, useEffect, useState } from 'react';
import { collectionSources, readCollectionOnly, type CollectionOnly } from '../app/collection-only';
import type { CatalogSnapshotRow } from '../db/schema';
import { CatalogContext } from './catalog';

/** Null while the load runs, while they are read, and when there are none. */
export function useCollectionOnly(
  snapshot: CatalogSnapshotRow,
  most: number,
): CollectionOnly | null {
  const tools = use(CatalogContext);
  const { id, storeKey, market, finishedAt } = snapshot;
  // Products a check found missing may be read into the load later.
  const { received } = snapshot.report;
  const over = snapshot.status !== 'in-progress';
  const [found, setFound] = useState<CollectionOnly | null>(null);
  useEffect(() => {
    if (tools === null || !over) return;
    const { db, engine } = tools;
    let current = true;
    let shown: string | null = null;
    let reading = false;
    // A job change while a read is under way: read again once it ends, or the last one is missed.
    let again = false;
    const read = async (): Promise<void> => {
      const sources = await collectionSources(db, { storeKey, market });
      if (sources.key === shown || !current) return;
      const only = sources.key === '' ? null : await readCollectionOnly(db, id, sources, most);
      shown = sources.key;
      if (current) setFound(only);
    };
    const refresh = (): void => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      again = false;
      void read()
        .catch(() => undefined)
        .finally(() => {
          reading = false;
          if (again && current) refresh();
        });
    };
    refresh();
    const stop = engine.follow(refresh);
    return () => {
      current = false;
      stop();
    };
  }, [tools, id, storeKey, market, finishedAt, received, over, most]);
  return over && found !== null && found.total > 0 ? found : null;
}
