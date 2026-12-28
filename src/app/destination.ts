// Where a job's files go (SRS F11 "Where files go"; docs/DESIGN.md §9.4, §9.6): a folder of its own
// under Chrome's Downloads, or inside the folder the user chose. Either way a file is complete or
// not there: Chrome shows a download, and a written file, under its name only once it is finished.
import { Budget } from '../core/images/budget';
import { saveFile, type SaveOutcome } from '../platform/downloads';
import { DOWNLOADS_MAX } from '../shared/limits';

export interface Destination {
  /** The job's folder, as the report and the job's row name it. */
  readonly folder: string;
  /** Saves a complete file at a path inside the job's folder. */
  save(
    file: Blob,
    path: string,
    signal: AbortSignal,
    onStart?: (downloadId: number) => void,
  ): Promise<SaveOutcome>;
  /** A file to write into bit by bit; null where files can only be handed over complete. */
  open(path: string): Promise<FileSystemFileHandle | null>;
  /** Takes away a file that was opened and never finished. */
  discard(path: string): Promise<void>;
}

/** Shared by every job of the panel (F11: at most 3 downloads at once). */
const downloads = new Budget(DOWNLOADS_MAX);

/** Runs one of Chrome's downloads in its turn. */
export async function inDownloadTurn(
  signal: AbortSignal,
  download: () => Promise<SaveOutcome>,
): Promise<SaveOutcome> {
  const turn = await downloads.take(1, signal);
  if (turn === null) return { kind: 'cancelled' };
  try {
    return await download();
  } finally {
    turn.release();
  }
}

export function downloadsFolder(folder: string, save: typeof saveFile = saveFile): Destination {
  return {
    folder: `Downloads/${folder}`,
    save: (file, path, signal, onStart) =>
      inDownloadTurn(signal, () => save(file, `${folder}/${path}`, signal, onStart)),
    open: () => Promise.resolve(null),
    discard: () => Promise.resolve(),
  };
}

/**
 * Why a file couldn't be written, in the words Chrome's downloads use where they have one; ours
 * start with `FOLDER_`.
 */
export function folderReason(errorName: string): string {
  switch (errorName) {
    case 'QuotaExceededError':
      return 'FILE_NO_SPACE';
    case 'NotAllowedError':
    case 'SecurityError':
      return 'FOLDER_ACCESS';
    case 'NotFoundError':
      return 'FOLDER_GONE';
    case 'NoModificationAllowedError':
      return 'FILE_ACCESS_DENIED';
    case 'TypeError':
    case 'TypeMismatchError':
      return 'FILE_NAME_REFUSED';
    default:
      return 'UNKNOWN';
  }
}

const DISCARD_TRIES = 5;
const DISCARD_WAIT_MS = 100;

const isMissing = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'NotFoundError';

/** The folders down to a path's last part, made where they are missing. */
async function enter(
  from: FileSystemDirectoryHandle,
  parts: readonly string[],
): Promise<FileSystemDirectoryHandle> {
  let at = from;
  for (const part of parts) at = await at.getDirectoryHandle(part, { create: true });
  return at;
}

/**
 * A job's folder under the chosen one that nothing is in yet: another job of the same minute gets
 * `-2`. Nothing there is ever written over, unlike in Downloads, where Chrome sees to that itself.
 */
export async function newFolder(root: FileSystemDirectoryHandle, wanted: string): Promise<string> {
  const parts = wanted.split('/');
  const last = parts.pop() ?? '';
  const parent = await enter(root, parts);
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? last : `${last}-${n}`;
    try {
      await parent.getDirectoryHandle(name);
    } catch (error) {
      if (!isMissing(error)) throw error;
      await parent.getDirectoryHandle(name, { create: true });
      return [...parts, name].join('/');
    }
  }
}

/** An empty file in a folder under the chosen one, by a name nothing has yet: `-2` before its ending. */
export async function newFile(
  root: FileSystemDirectoryHandle,
  folder: string,
  wanted: string,
): Promise<string> {
  const parent = await enter(root, folder.split('/'));
  const dot = wanted.lastIndexOf('.');
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? wanted : `${wanted.slice(0, dot)}-${n}${wanted.slice(dot)}`;
    try {
      await parent.getFileHandle(name);
    } catch (error) {
      // A folder may have the name.
      if (error instanceof DOMException && error.name === 'TypeMismatchError') continue;
      if (!isMissing(error)) throw error;
      await parent.getFileHandle(name, { create: true });
      return name;
    }
  }
}

export function chosenFolder(root: FileSystemDirectoryHandle, folder: string): Destination {
  const known = new Map<string, Promise<FileSystemDirectoryHandle>>();
  const directory = (path: string): Promise<FileSystemDirectoryHandle> => {
    let found = known.get(path);
    if (found === undefined) {
      found = enter(root, path.split('/'));
      known.set(path, found);
      // Asked again next time: it may be back by then.
      found.catch(() => known.delete(path));
    }
    return found;
  };
  const split = (path: string): { inside: string; name: string } => {
    const whole = `${folder}/${path}`;
    const at = whole.lastIndexOf('/');
    return { inside: whole.slice(0, at), name: whole.slice(at + 1) };
  };
  const open = async (path: string): Promise<FileSystemFileHandle> => {
    const { inside, name } = split(path);
    return (await directory(inside)).getFileHandle(name, { create: true });
  };
  return {
    folder: `${root.name}/${folder}`,
    open,
    async save(file, path, signal) {
      if (signal.aborted) return { kind: 'cancelled' };
      try {
        const writable = await (await open(path)).createWritable();
        try {
          await writable.write(file);
          await writable.close();
        } catch (error) {
          await writable.abort().catch(() => undefined);
          throw error;
        }
        return { kind: 'saved', name: split(path).name };
      } catch (error) {
        const name = error instanceof Error ? error.name : '';
        return { kind: 'interrupted', reason: folderReason(name) };
      }
    },
    async discard(path) {
      const { inside, name } = split(path);
      const parent = await directory(inside);
      // Chrome lets go of the file a moment after the worker writing it has ended.
      for (let left = DISCARD_TRIES; ; left -= 1) {
        try {
          return await parent.removeEntry(name);
        } catch (error) {
          if (left <= 1 || isMissing(error)) throw error;
          await new Promise((resolve) => setTimeout(resolve, DISCARD_WAIT_MS));
        }
      }
    },
  };
}
