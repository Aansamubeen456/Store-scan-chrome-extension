// What the panel and the export worker say to each other (docs/DESIGN.md §4.5, §8.1).
import type { ExportContent, ExportCounts } from './build';

export interface ExportRequest {
  snapshotId: string;
  /** The products to write, in this order; null for every one, in store order. */
  productIds: readonly string[] | null;
  content: ExportContent;
}

export type ExportMessage =
  /** Products written so far. */
  | { kind: 'progress'; done: number }
  /** The whole file, complete: a download starts only from this (§8.1 step 6). */
  | { kind: 'done'; file: Blob; counts: ExportCounts }
  /** The database or the writer failed: an error's name, never store data (§11.7). */
  | { kind: 'failed'; errorName: string };
