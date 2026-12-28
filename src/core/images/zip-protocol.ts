// What the panel and the ZIP worker say to each other (docs/DESIGN.md §4.5, §9.3): one request at a
// time, each answered once.

export type ZipRequest =
  /** First, for a chosen folder: the ZIP is written into this file as it grows (§9.4). */
  | { kind: 'open'; file: FileSystemFileHandle }
  /** The same bytes under each of these paths; the buffer moves to the worker, not copied. */
  | { kind: 'add'; paths: readonly string[]; bytes: Uint8Array<ArrayBuffer> }
  | { kind: 'add-text'; path: string; text: string }
  /** Ends the ZIP and hands it over, unless it was written into a file. */
  | { kind: 'close' };

export type ZipAnswer =
  | { kind: 'done' }
  | { kind: 'closed'; file: Blob | null }
  /** An error's name, never a file's (§11.7). */
  | { kind: 'failed'; errorName: string };
