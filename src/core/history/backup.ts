// The history backup's file (SRS F13; docs/DESIGN.md §7.5): a ZIP of `history.json`, which names one
// file for each saved store, and those files, one JSON value per line. A store's file starts with the
// store; each snapshot in it is a line of its own, followed by what it holds:
//
//   {"store": …}
//   {"snapshot": …}
//   {"product": …, "record": …}     the record only where the file names its hash first
//   {"collection": …}
//   {"member": …}
//
// Rows leave out the id of their snapshot: it is the one above them.
import {
  BACKUP_ENTRIES_MAX,
  BACKUP_FILE_MAX_BYTES,
  BACKUP_RATIO_FROM_BYTES,
  BACKUP_RATIO_MAX,
  BACKUP_UNPACKED_MAX_BYTES,
} from '../../shared/limits';
import { namePart } from '../export/names';
import { isRecord } from '../shopify/convert';
import { count, exactly, listOf, readOrNull, shape, text } from './shape';

/** Grows with every change an earlier Store Scan couldn't read. */
export const BACKUP_FORMAT = 1;
export const BACKUP_INDEX = 'history.json';
const KIND = 'store-scan-history';

/** The file isn't one of ours, or was cut short, or is made to do harm. */
export class NotABackup extends Error {
  override name = 'NotABackup';
}

/** A later Store Scan made it. */
export class NewerBackup extends Error {
  override name = 'NewerBackup';
}

export interface BackupStore {
  /** Its file in the ZIP. */
  file: string;
  storeKey: string;
}

export interface BackupIndex {
  extensionVersion: string;
  exportedAt: string;
  stores: BackupStore[];
}

/** Numbered, since two hosts can come out as one name. */
export const storeFiles = (storeKeys: readonly string[]): BackupStore[] =>
  storeKeys.map((storeKey, i) => ({
    file: `stores/${String(i + 1).padStart(3, '0')}_${namePart(storeKey)}.ndjson`,
    storeKey,
  }));

export const indexText = ({ extensionVersion, exportedAt, stores }: BackupIndex): string =>
  `${JSON.stringify({ kind: KIND, formatVersion: BACKUP_FORMAT, extensionVersion, exportedAt, stores }, null, 2)}\n`;

const index = shape<BackupIndex & { kind: string; formatVersion: number }>({
  kind: exactly(KIND),
  formatVersion: exactly(BACKUP_FORMAT),
  extensionVersion: text,
  exportedAt: text,
  stores: listOf(shape<BackupStore>({ file: text, storeKey: text })),
});

export function readIndex(json: string): BackupIndex {
  const value = parsed(json);
  if (isRecord(value) && value.kind === KIND) {
    const format = readOrNull(count, value.formatVersion);
    if (format !== null && format > BACKUP_FORMAT) throw new NewerBackup();
  }
  const read = readOrNull(index, value);
  if (read === null) throw new NotABackup();
  return read;
}

/** One line of a store's file. What it holds is checked where it is saved. */
export type BackupLine =
  | { kind: 'store' | 'snapshot' | 'collection' | 'member'; row: unknown }
  | { kind: 'product'; row: unknown; record: unknown };

export function readLine(line: string): BackupLine {
  const value = parsed(line);
  if (!isRecord(value)) throw new NotABackup();
  if (value.product !== undefined) {
    return { kind: 'product', row: value.product, record: value.record };
  }
  for (const kind of ['member', 'collection', 'snapshot', 'store'] as const) {
    if (value[kind] !== undefined) return { kind, row: value[kind] };
  }
  throw new NotABackup();
}

function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    throw new NotABackup();
  }
}

/** Cuts a file into its lines as it is unpacked, holding no more than one of them. */
export class Lines {
  private readonly decoder = new TextDecoder('utf-8', { fatal: true });
  private rest = '';

  constructor(private readonly maxChars: number) {}

  push(chunk: Uint8Array): string[] {
    return this.cut(this.decoded(chunk));
  }

  /** The last line, if the file doesn't end with a line break. */
  end(): string[] {
    const lines = this.cut(this.decoded(null));
    if (this.rest !== '') lines.push(this.rest);
    this.rest = '';
    return lines;
  }

  private decoded(chunk: Uint8Array | null): string {
    try {
      return chunk === null ? this.decoder.decode() : this.decoder.decode(chunk, { stream: true });
    } catch {
      throw new NotABackup();
    }
  }

  private cut(piece: string): string[] {
    const lines = piece.split('\n');
    lines[0] = this.rest + (lines[0] ?? '');
    this.rest = lines.pop() ?? '';
    if (this.rest.length > this.maxChars || lines.some(({ length }) => length > this.maxChars)) {
      throw new NotABackup();
    }
    return lines.filter((line) => line !== '');
  }
}

/** What unpacking may come to: checked at every piece, before the next is asked for. */
export class UnpackLimits {
  private entries = 0;
  private unpacked = 0;

  constructor(private readonly packed: number) {
    if (packed > BACKUP_FILE_MAX_BYTES) throw new NotABackup();
  }

  entry(): void {
    this.entries += 1;
    if (this.entries > BACKUP_ENTRIES_MAX) throw new NotABackup();
  }

  add(bytes: number): void {
    this.unpacked += bytes;
    const tooWell =
      this.unpacked > BACKUP_RATIO_FROM_BYTES && this.unpacked > this.packed * BACKUP_RATIO_MAX;
    if (tooWell || this.unpacked > BACKUP_UNPACKED_MAX_BYTES) throw new NotABackup();
  }
}
