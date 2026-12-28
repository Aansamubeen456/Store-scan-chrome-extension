// A backup of the saved history, and history from one (SRS F13; docs/DESIGN.md §7.5). The worker does
// both; like a comparison this is no job: it asks no store anything and lives as long as History does.
import { backupName } from '../core/export/names';
import type {
  BackupMessage,
  BackupProgress,
  BackupRequest,
  ExportedCounts,
  ImportedCounts,
} from '../core/history/backup-protocol';
import type { StoreScanDb } from '../db/open';
import { countStores } from '../db/profiles';
import { logDiagnostic } from '../platform/diagnostics';
import { saveFile } from '../platform/downloads';
import { errorName } from '../shared/diagnostics';
import type { SaveFile } from './export-files';
import { finishDeletes } from './history';
import { hold } from './locks';

/** One backup or import at a time, in every window (§4.5). */
const WORKER_LOCK = 'backup-worker';

type Unfinished = { kind: 'stopped' } | { kind: 'disk-full' } | { kind: 'failed' };

export type SaveBackupEnd =
  | { kind: 'saved'; name: string; counts: ExportedCounts }
  /** No store is saved. */
  | { kind: 'nothing' }
  | Unfinished;

export type ImportBackupEnd =
  | { kind: 'imported'; counts: ImportedCounts }
  | { kind: 'not-a-backup' }
  /** A later Store Scan made it. */
  | { kind: 'newer' }
  | Unfinished;

const startBackupWorker = (): Worker =>
  new Worker(new URL('../workers/backup.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-backup',
  });

type Answer = Exclude<BackupMessage, { kind: 'progress' }>;

/** Runs the worker to its answer; Cancel ends it at once. */
function ask(
  request: BackupRequest,
  signal: AbortSignal,
  onProgress: (progress: BackupProgress) => void,
  start: () => Worker,
): Promise<Answer> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = start();
    const end = (settle: () => void): void => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      settle();
    };
    const stop = (): void => end(() => reject(new DOMException('Stopped', 'AbortError')));
    signal.addEventListener('abort', stop);
    worker.addEventListener('message', ({ data }: MessageEvent<BackupMessage>) => {
      if (data.kind === 'progress') onProgress(data);
      else end(() => resolve(data));
    });
    const crashed = (name: string) => (): void =>
      end(() => resolve({ kind: 'failed', errorName: name }));
    worker.addEventListener('error', crashed('WorkerError'));
    worker.addEventListener('messageerror', crashed('MessageError'));
    worker.postMessage(request);
  });
}

/** Alone in every window; what stops it early is an answer, not an error. */
async function alone<End>(
  signal: AbortSignal,
  work: () => Promise<End>,
): Promise<End | Unfinished> {
  try {
    const lock = await hold(WORKER_LOCK, 'exclusive', signal);
    try {
      return await work();
    } finally {
      lock.release();
    }
  } catch (error) {
    return signal.aborted ? { kind: 'stopped' } : failed(errorName(error));
  }
}

function failed(name: string): Unfinished {
  if (name === 'QuotaExceededError') return { kind: 'disk-full' };
  logDiagnostic({ area: 'db', code: 'backup.failed', detail: name });
  return { kind: 'failed' };
}

export interface BackupDeps {
  db: StoreScanDb;
  start?: () => Worker;
}

/** Writes every saved store into one file, which goes to the Downloads folder. */
export async function saveBackup(
  {
    db,
    start = startBackupWorker,
    version,
    save = saveFile,
  }: BackupDeps & {
    /** This version of Store Scan, for the file. */
    version: string;
    save?: SaveFile;
  },
  signal: AbortSignal,
  onProgress: (progress: BackupProgress) => void,
): Promise<SaveBackupEnd> {
  const at = Date.now();
  const written = await alone(signal, async () =>
    (await countStores(db)) === 0
      ? ({ kind: 'nothing' } as const)
      : ask({ kind: 'export', extensionVersion: version, at }, signal, onProgress, start),
  );
  switch (written.kind) {
    case 'nothing':
    case 'stopped':
    case 'disk-full':
      return written;
    case 'exported':
      break;
    case 'failed':
      return 'errorName' in written ? failed(written.errorName) : written;
    default:
      return failed('UnexpectedAnswer');
  }
  const outcome = await save(written.file, backupName(at), signal);
  if (outcome.kind === 'saved')
    return { kind: 'saved', name: outcome.name, counts: written.counts };
  // Closing Chrome's "Save as" is a change of mind, not a failure.
  if (outcome.kind === 'cancelled' || outcome.reason === 'USER_CANCELED')
    return { kind: 'stopped' };
  if (outcome.reason === 'FILE_NO_SPACE') return { kind: 'disk-full' };
  logDiagnostic({ area: 'db', code: 'backup.save-failed', detail: outcome.reason });
  return { kind: 'failed' };
}

/**
 * Saves what a backup holds as history. It adds all of it that isn't here, or nothing: what is already
 * saved is never changed, and an import that ends early is cleared away.
 */
export async function importBackup(
  { db, start = startBackupWorker }: BackupDeps,
  file: Blob,
  signal: AbortSignal,
  onProgress: (progress: BackupProgress) => void,
): Promise<ImportBackupEnd> {
  return alone(signal, async (): Promise<ImportBackupEnd> => {
    // One half deleted would count as here, and then go.
    await finishDeletes(db);
    try {
      const end = await ask({ kind: 'import', file }, signal, onProgress, start);
      if (end.kind === 'failed') return failed(end.errorName);
      return end.kind === 'exported' ? failed('UnexpectedAnswer') : end;
    } finally {
      await finishDeletes(db).catch(() => undefined);
    }
  });
}
