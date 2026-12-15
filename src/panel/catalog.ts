// The panel's job engine and catalog jobs, for the views that start or list jobs (SRS F5; docs/
// DESIGN.md §5). Null outside a ready panel: those views then show nothing to start.
import { createContext } from 'react';
import type { CatalogJobs } from '../app/catalog';
import type { JobEngine } from '../app/jobs';
import type { StoreScanDb } from '../db/open';

export interface CatalogTools {
  db: StoreScanDb;
  engine: JobEngine;
  catalog: CatalogJobs;
}

export const CatalogContext = createContext<CatalogTools | null>(null);
