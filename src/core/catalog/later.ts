// What a product load does once its own list is read (SRS F5-FB; docs/DESIGN.md §5.6): for the job's row,
// whose count of products then stands still or passes the store's own.
import type { JobRecord } from '../jobs/job';
import { beyondPending, type BeyondCursor } from './beyond';
import type { CatalogStop } from './load';
import { variantsPending } from './variants';

export type LaterStep = 'beyond' | 'variants';

export function laterStep(job: Pick<JobRecord, 'type' | 'cursor'>): LaterStep | null {
  if ((job.type !== 'catalog' && job.type !== 'collection') || job.cursor === null) return null;
  const { stop, beyond, variantsMayBeCut, variantsToRead } = job.cursor as {
    stop?: CatalogStop | null;
    beyond?: BeyondCursor | null;
    variantsMayBeCut?: string[];
    variantsToRead?: string[] | null;
  };
  // The sitemap's and the Storefront API's loads have no such limit, a single collection's none to pass.
  if (job.type === 'catalog' && beyondPending({ stop: stop ?? null, beyond: beyond ?? null })) {
    return 'beyond';
  }
  const pending = { stop: stop ?? null, variantsMayBeCut, variantsToRead };
  return variantsPending(pending) ? 'variants' : null;
}
