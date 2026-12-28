// Saving a finished file through Chrome's downloads (SRS F11; docs/DESIGN.md §9.6): needs no site
// access, and Chrome owns the download from its start, so it outlives the panel.
import type { FarFile } from '../shared/full-width';

export type SaveOutcome =
  /**
   * `name` is the file name Chrome really used: it renames a file that already exists, and gives one
   * it downloaded itself the ending its declared type has. `type` and `bytes`: as Chrome saw them.
   */
  | { kind: 'saved'; name: string; type?: string; bytes?: number }
  /** Chrome's own reason (`USER_CANCELED`, `FILE_NO_SPACE`, …): a fixed code, never store data. */
  | { kind: 'interrupted'; reason: string }
  | { kind: 'cancelled' };

/** Nothing to gain from trying these again at once: the user or the disk said no. */
const FINAL_REASONS: ReadonlySet<string> = new Set(['USER_CANCELED', 'FILE_NO_SPACE']);

/**
 * Abort reasons that leave Chrome's download running: a closing panel (`JobEngine.stopAll`) and a
 * paused job. Chrome has read the file by then and finishes saving it (V60, V127).
 */
const GOES_ON: ReadonlySet<unknown> = new Set(['panel-closed', 'user-paused']);

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

function savedAs(item: chrome.downloads.DownloadItem): SaveOutcome {
  return {
    kind: 'saved',
    name: baseName(item.filename),
    ...(item.mime ? { type: item.mime } : {}),
    ...(item.fileSize >= 0 ? { bytes: item.fileSize } : {}),
  };
}

/**
 * Follows one download to its end: the one `start` makes, or one made earlier. Aborting `signal`
 * cancels it, unless the reason leaves it running.
 */
async function follow(
  start: () => Promise<number>,
  filename: string,
  signal: AbortSignal,
): Promise<SaveOutcome> {
  const ended = new Map<number, string | null>();
  let wake = (): void => undefined;
  // Listening before the download starts: a small file can be saved before its id arrives here.
  const onChanged = (delta: chrome.downloads.DownloadDelta): void => {
    const state = delta.state?.current;
    if (state === 'complete') ended.set(delta.id, null);
    else if (state === 'interrupted') ended.set(delta.id, delta.error?.current ?? 'UNKNOWN');
    wake();
  };
  const onAbort = (): void => wake();
  chrome.downloads.onChanged.addListener(onChanged);
  signal.addEventListener('abort', onAbort);
  try {
    const id = await start();
    while (!ended.has(id)) {
      if (signal.aborted) {
        if (!GOES_ON.has(signal.reason)) await cancelDownload(id);
        return { kind: 'cancelled' };
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    const reason = ended.get(id) ?? null;
    if (reason !== null) return { kind: 'interrupted', reason };
    const [item] = await chrome.downloads.search({ id });
    return item === undefined ? { kind: 'saved', name: baseName(filename) } : savedAs(item);
  } finally {
    chrome.downloads.onChanged.removeListener(onChanged);
    signal.removeEventListener('abort', onAbort);
  }
}

export async function cancelDownload(id: number): Promise<void> {
  await chrome.downloads.cancel(id).catch(() => undefined);
}

/**
 * What became of a download this extension started earlier, followed to its end if it is still
 * running (§9.6). One Chrome no longer knows counts as interrupted: its file is saved again.
 */
export async function downloadOutcome(id: number, signal: AbortSignal): Promise<SaveOutcome> {
  const gone: SaveOutcome = { kind: 'interrupted', reason: 'UNKNOWN' };
  const find = async (): Promise<chrome.downloads.DownloadItem | null> => {
    const [item] = await chrome.downloads.search({ id });
    return item?.byExtensionId === chrome.runtime.id ? item : null;
  };
  const settled = (item: chrome.downloads.DownloadItem | null): SaveOutcome | null => {
    if (item === null) return gone;
    if (item.state === 'complete') return savedAs(item);
    return item.state === 'interrupted'
      ? { kind: 'interrupted', reason: item.error ?? 'UNKNOWN' }
      : null;
  };
  const now = settled(await find());
  if (now !== null) return now;
  let late: SaveOutcome | null = null;
  const watched = new AbortController();
  const both = AbortSignal.any([signal, watched.signal]);
  const outcome = await follow(
    async () => {
      // It may have ended between the first look and the listener's start.
      late = settled(await find());
      if (late !== null) watched.abort('panel-closed');
      return id;
    },
    '',
    both,
  );
  return late ?? outcome;
}

/**
 * Saves a complete file under Chrome's Downloads folder. A download that ends `interrupted` is
 * tried once more with a fresh address (spike 4, V127). `onStart`: the download's id, for a job
 * that looks it up when its panel comes back (§9.6).
 */
export async function saveFile(
  file: Blob,
  filename: string,
  signal: AbortSignal,
  onStart?: (id: number) => void,
): Promise<SaveOutcome> {
  const anew = (): MadeAddress => {
    const url = URL.createObjectURL(file);
    return { url, letGo: () => URL.revokeObjectURL(url) };
  };
  return saveMade(anew, filename, signal, onStart);
}

/** The same for a file in the offscreen document (§10.5), which gave it the one address it has. */
export async function saveFarFile(
  { url, release }: FarFile,
  filename: string,
  signal: AbortSignal,
): Promise<SaveOutcome> {
  try {
    return await saveMade(() => ({ url, letGo: () => undefined }), filename, signal);
  } finally {
    release();
  }
}

interface MadeAddress {
  url: string;
  letGo(): void;
}

async function saveMade(
  address: () => MadeAddress,
  filename: string,
  signal: AbortSignal,
  onStart?: (id: number) => void,
): Promise<SaveOutcome> {
  for (let attempt = 1; ; attempt += 1) {
    if (signal.aborted) return { kind: 'cancelled' };
    const { url, letGo } = address();
    try {
      const start = async (): Promise<number> => {
        const id = await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' });
        onStart?.(id);
        return id;
      };
      const outcome = await follow(start, filename, signal);
      if (outcome.kind !== 'interrupted' || attempt > 1 || FINAL_REASONS.has(outcome.reason)) {
        return outcome;
      }
    } catch {
      // Chrome refused to start it, e.g. downloads are blocked by a policy.
      if (attempt > 1) return { kind: 'interrupted', reason: 'NOT_STARTED' };
    } finally {
      letGo();
    }
  }
}

/**
 * Has Chrome download an address itself, as right-click "Save image as" does (§9.6): no site access
 * is needed, redirects are followed, and Chrome sends the site's `SameSite=None` and `Lax` cookies
 * (spike 3). What it is can only be read afterwards, from the outcome's `type`: listening for
 * `onDeterminingFilename` to look sooner makes Chrome drop the names that we, and other extensions,
 * ask for (V395).
 */
export async function saveAddress(
  url: string,
  filename: string,
  signal: AbortSignal,
  onStart?: (id: number) => void,
): Promise<SaveOutcome> {
  if (signal.aborted) return { kind: 'cancelled' };
  try {
    return await follow(
      async () => {
        const id = await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' });
        onStart?.(id);
        return id;
      },
      filename,
      signal,
    );
  } catch {
    return { kind: 'interrupted', reason: 'NOT_STARTED' };
  }
}

/** Deletes a file one of our own downloads made; false if it is gone already or isn't ours. */
export async function deleteDownloaded(id: number): Promise<boolean> {
  const [item] = await chrome.downloads.search({ id });
  if (item?.byExtensionId !== chrome.runtime.id) return false;
  return chrome.downloads.removeFile(id).then(
    () => true,
    () => false,
  );
}
