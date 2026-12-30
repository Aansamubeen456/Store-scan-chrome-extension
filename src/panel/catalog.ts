// The panel's job engine and catalog jobs, for the views that start or list jobs (SRS F5; docs/
// DESIGN.md §5). Null outside a ready panel: those views then show nothing to start.
import { createContext } from 'react';
import type { ClickAccess } from '../app/access';
import type { CatalogJobs } from '../app/catalog';
import type { ExportJobs } from '../app/export';
import type { FullWidthResults } from '../app/full-width-panel';
import type { PageImages } from '../app/page-images';
import type { ImageJobs } from '../app/product-images';
import type { JobEngine } from '../app/jobs';
import type { Screenshots } from '../app/shots';
import type { SiteAccess } from '../app/site-access';
import type { StoreScanDb } from '../db/open';

export interface CatalogTools {
  db: StoreScanDb;
  engine: JobEngine;
  catalog: CatalogJobs;
  exports: ExportJobs;
  images: ImageJobs;
  /** The images found on each tab's page (F10). */
  pages: PageImages;
  /** Screenshots of each tab's page (F12). */
  shots: Screenshots;
  /** Those that are taken while the panel is closed (D65). */
  fullWidth: FullWidthResults;
  /** Access to other sites, which image jobs may ask for (F11, §12.2). */
  sites: SiteAccess;
  /** The click's store access (§12.3): images the panel reads itself need it (§9.8). */
  access: Pick<ClickAccess, 'hasEnded'>;
}

export const CatalogContext = createContext<CatalogTools | null>(null);

/**
 * Whether the store can be asked for more. False for one that stops us, is behind a password or can't be
 * reached: its saved loads show without anything that would send it a request (SRS B5, §12.5).
 */
export const CanAskContext = createContext(true);
