// What the panel and the backup worker say to each other (docs/DESIGN.md §4.5, §7.5).

export type BackupRequest =
  { kind: 'export'; extensionVersion: string; at: number } | { kind: 'import'; file: Blob };

export interface BackupProgress {
  /** The store being written or read, from 1, and how many there are. */
  store: number;
  stores: number;
  /** Products so far, of every store. */
  products: number;
}

export interface ExportedCounts {
  stores: number;
  visits: number;
  loads: number;
  /** Loads left out: something was being saved in them. */
  inUse: number;
}

export interface ImportedCounts {
  /** Stores that got something they hadn't. */
  stores: number;
  visits: number;
  loads: number;
  /** Visits and loads that were here already. */
  known: number;
  /** Visits and loads left out: the file's data of them is damaged. */
  damaged: number;
  /** Products left out of loads that were taken. */
  products: number;
}

export type BackupMessage =
  | ({ kind: 'progress' } & BackupProgress)
  | { kind: 'exported'; file: Blob; counts: ExportedCounts }
  | { kind: 'imported'; counts: ImportedCounts }
  | { kind: 'not-a-backup' }
  | { kind: 'newer' }
  /** An error's name, never store data (§11.7). */
  | { kind: 'failed'; errorName: string };
