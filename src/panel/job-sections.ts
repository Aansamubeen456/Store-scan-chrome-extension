// Which section of the store's view a job belongs to: its row stands there, and that section's tab
// says it is running (docs/DESIGN.md §12.5).
import { isCollectionsExport } from '../app/export';
import { isCollectionImages } from '../app/product-images';
import type { JobRecord } from '../core/jobs/job';
import type { SectionId } from './sections';

export function sectionOfJob(job: JobRecord): SectionId {
  switch (job.type) {
    case 'page-images':
      return 'images';
    case 'export':
      return isCollectionsExport(job) ? 'collections' : 'products';
    case 'product-images':
      return isCollectionImages(job) ? 'collections' : 'products';
    case 'collections-list':
    case 'collection':
    case 'membership':
      return 'collections';
    default:
      return 'products';
  }
}
