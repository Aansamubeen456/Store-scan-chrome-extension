// What is still here of a store that can't be asked for more now — it stops us, has a password page,
// or there is no internet (SRS B5 S5 and S6 "keep partial data"; docs/DESIGN.md §12.5): its saved loads
// and its unfinished jobs, so that their tabs stay.
import { use, useEffect, useState } from 'react';
import { FINAL_STATES } from '../core/jobs/job';
import { catalogSnapshotsOf } from '../db/catalog';
import { collectionSnapshotsOf, listSnapshotsOf } from '../db/collections';
import { CatalogContext, type CatalogTools } from './catalog';
import { sectionOfJob } from './job-sections';

export type KeptSection = 'products' | 'collections';

const NOTHING: ReadonlySet<KeptSection> = new Set();

async function keptOf(
  { db, engine }: CatalogTools,
  storeKey: string,
): Promise<ReadonlySet<KeptSection>> {
  const [jobs, catalogs, lists, collections] = await Promise.all([
    engine.jobsOf(storeKey),
    catalogSnapshotsOf(db, storeKey),
    listSnapshotsOf(db, storeKey),
    collectionSnapshotsOf(db, storeKey),
  ]);
  const unfinished = new Set(
    jobs.filter((job) => !FINAL_STATES.has(job.state)).map((job) => sectionOfJob(job)),
  );
  const kept = new Set<KeptSection>();
  if (catalogs.length > 0 || unfinished.has('products')) kept.add('products');
  if (lists.length + collections.length > 0 || unfinished.has('collections')) {
    kept.add('collections');
  }
  return kept;
}

/** Followed only while `wanted`: a store that answers has its tabs anyway. */
export function useKeptData(storeKey: string, wanted: boolean): ReadonlySet<KeptSection> {
  const tools = use(CatalogContext);
  const [found, setFound] = useState({ of: '', kept: NOTHING });
  useEffect(() => {
    if (tools === null || !wanted) return;
    let live = true;
    const refresh = (): void =>
      void keptOf(tools, storeKey).then(
        (kept) => {
          if (live) setFound({ of: storeKey, kept });
        },
        () => undefined,
      );
    refresh();
    const stop = tools.engine.follow(refresh);
    return () => {
      live = false;
      stop();
    };
  }, [tools, storeKey, wanted]);
  return wanted && found.of === storeKey ? found.kept : NOTHING;
}
