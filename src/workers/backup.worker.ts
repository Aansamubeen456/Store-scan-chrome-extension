// The backup worker (docs/DESIGN.md §4.5, §7.5; SRS F13): writes the saved history into a ZIP, or saves
// one as history again. It reads and writes the database itself, a step at a time, and is ended after
// its one answer, or at once by Cancel. The ZIP library's "custom" entry has no WebAssembly and no
// worker of its own (V373): packing and unpacking are Chrome's own.
import {
  BlobWriter,
  configure,
  Reader,
  TextReader,
  ZipReader,
  ZipWriter,
  type FileEntry,
} from '@zip.js/zip.js/lib/zip-core-custom.js';
import {
  BACKUP_INDEX,
  indexText,
  Lines,
  NewerBackup,
  NotABackup,
  readIndex,
  readLine,
  storeFiles,
  UnpackLimits,
} from '../core/history/backup';
import type { BackupMessage, BackupRequest, ExportedCounts } from '../core/history/backup-protocol';
import { savedStoreKeys, storeLines } from '../db/backup-export';
import { HistoryImport } from '../db/backup-import';
import { openExact, type StoreScanDb } from '../db/open';
import { errorName } from '../shared/diagnostics';
import {
  BACKUP_FILE_MAX_BYTES,
  BACKUP_INDEX_MAX_CHARS,
  BACKUP_LINE_MAX_CHARS,
  BACKUP_PIECE_MAX_BYTES,
  BACKUP_READ_BYTES,
  BACKUP_UNPACKED_MAX_BYTES,
} from '../shared/limits';

configure({ useWebWorkers: false, chunkSize: BACKUP_READ_BYTES });

type Answer = Extract<BackupMessage, { kind: 'exported' | 'imported' }>;
type ExportRequest = Extract<BackupRequest, { kind: 'export' }>;

const say = (message: BackupMessage): void => self.postMessage(message);

/** Says which store it is at, and the products so far. */
class Progress {
  private store = 0;
  private products = 0;

  constructor(private readonly stores: number) {}

  next(): void {
    this.store += 1;
    this.say();
  }

  readonly add = (products: number): void => {
    this.products += products;
    this.say();
  };

  private say(): void {
    const { store, stores, products } = this;
    say({ kind: 'progress', store, stores, products });
  }
}

/** A larger one couldn't be imported again. */
class TooLarge extends Error {
  override name = 'BackupTooLarge';
}

async function save(db: StoreScanDb, { extensionVersion, at }: ExportRequest): Promise<Answer> {
  const counts: ExportedCounts = { stores: 0, visits: 0, loads: 0, inUse: 0 };
  const stores = storeFiles(await savedStoreKeys(db));
  const progress = new Progress(stores.length);
  const zip = new ZipWriter(new BlobWriter('application/zip'));
  const exportedAt = new Date(at).toISOString();
  await zip.add(BACKUP_INDEX, new TextReader(indexText({ extensionVersion, exportedAt, stores })));
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const { file, storeKey } of stores) {
    progress.next();
    const lines = storeLines(db, storeKey, counts, progress.add);
    await zip.add(
      file,
      new ReadableStream<Uint8Array>({
        async pull(controller) {
          const { done, value } = await lines.next();
          if (done === true) {
            controller.close();
            return;
          }
          const piece = encoder.encode(value);
          bytes += piece.length;
          if (bytes > BACKUP_UNPACKED_MAX_BYTES) throw new TooLarge();
          controller.enqueue(piece);
        },
        async cancel() {
          await lines.return();
        },
      }),
    );
  }
  const file = await zip.close();
  if (file.size > BACKUP_FILE_MAX_BYTES) throw new TooLarge();
  return { kind: 'exported', file, counts };
}

/** The packed file, never a large piece at once, whatever it says about itself. */
class PackedFile extends Reader<Blob> {
  constructor(private readonly file: Blob) {
    super(file);
    this.size = file.size;
  }

  override async readUint8Array(index: number, length: number): Promise<Uint8Array> {
    if (length > BACKUP_PIECE_MAX_BYTES) throw new NotABackup();
    return new Uint8Array(await this.file.slice(index, index + length).arrayBuffer());
  }
}

/** What the library can't read isn't one of ours. */
const unreadable = (): never => {
  throw new NotABackup();
};

async function entriesOf(file: Blob, limits: UnpackLimits): Promise<Map<string, FileEntry>> {
  const entries = new Map<string, FileEntry>();
  const all = new ZipReader(new PackedFile(file)).getEntriesGenerator();
  for (;;) {
    const { done, value } = await all.next().catch(unreadable);
    if (done === true) return entries;
    limits.entry();
    if (value.directory) continue;
    if (entries.has(value.filename)) throw new NotABackup();
    entries.set(value.filename, value);
  }
}

async function eachLine(
  entry: FileEntry | undefined,
  limits: UnpackLimits,
  onLine: (line: string) => Promise<void> | void,
): Promise<void> {
  if (entry === undefined) throw new NotABackup();
  const lines = new Lines(BACKUP_LINE_MAX_CHARS);
  /** Ours, rather than what the library makes of it. */
  let failure: unknown = null;
  const out = new WritableStream<Uint8Array>({
    async write(chunk) {
      try {
        limits.add(chunk.length);
        for (const line of lines.push(chunk)) await onLine(line);
      } catch (error) {
        failure ??= error;
        throw error;
      }
    },
  });
  try {
    await entry.getData(out);
  } catch {
    throw failure ?? new NotABackup();
  }
  for (const line of lines.end()) await onLine(line);
}

async function load(db: StoreScanDb, file: Blob): Promise<Answer> {
  const limits = new UnpackLimits(file.size);
  const entries = await entriesOf(file, limits);
  let json = '';
  await eachLine(entries.get(BACKUP_INDEX), limits, (line) => {
    json += line;
    if (json.length > BACKUP_INDEX_MAX_CHARS) throw new NotABackup();
  });
  const { stores } = readIndex(json);
  const progress = new Progress(stores.length);
  const history = new HistoryImport(db, progress.add);
  try {
    for (const { file: name, storeKey } of stores) {
      progress.next();
      history.startStore(storeKey);
      await eachLine(entries.get(name), limits, (line) =>
        history.line(readLine(line), line.length),
      );
      await history.endStore();
    }
    await history.commit();
  } finally {
    history.release();
  }
  return { kind: 'imported', counts: history.counts };
}

async function answer(request: BackupRequest): Promise<Answer> {
  const db = await openExact();
  try {
    return await (request.kind === 'export' ? save(db, request) : load(db, request.file));
  } finally {
    db.close();
  }
}

function told(error: unknown): BackupMessage {
  if (error instanceof NotABackup) return { kind: 'not-a-backup' };
  if (error instanceof NewerBackup) return { kind: 'newer' };
  return { kind: 'failed', errorName: errorName(error) };
}

self.addEventListener('message', ({ data }: MessageEvent<BackupRequest>) => {
  answer(data).then(say, (error: unknown) => say(told(error)));
});
