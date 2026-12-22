// The panel's job engine and catalog jobs, for the views that start or list jobs (SRS F5; docs/
// DESIGN.md §5). Null outside a ready panel: those views then show nothing to start.
import { createContext } from 'react';
import type { ClickAccess } from '../app/access';
import type { CatalogJobs } from '../app/catalog';
import type { ExportJobs } from '../app/export';
import type { JobEngine } from '../app/jobs';
import type { StoreScanDb } from '../db/open';

export interface CatalogTools {
  db: StoreScanDb;
  engine: JobEngine;
  catalog: CatalogJobs;
  exports: ExportJobs;
  /** The click's store access (§12.3): images the panel reads itself need it (§9.8). */
  access: Pick<ClickAccess, 'hasEnded'>;
}

export const CatalogContext = createContext<CatalogTools | null>(null);
