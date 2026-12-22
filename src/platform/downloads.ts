// Saving a finished file through Chrome's downloads (SRS F11; docs/DESIGN.md §9.6): needs no site
// access, and Chrome owns the download from its start, so it outlives the panel.

export type SaveOutcome =
  /** `name` is the file name Chrome really used: it renames a file that already exists. */
  | { kind: 'saved'; name: string }
  /** Chrome's own reason (`USER_CANCELED`, `FILE_NO_SPACE`, …): a fixed code, never store data. */
  | { kind: 'interrupted'; reason: string }
  | { kind: 'cancelled' };

/** Nothing to gain from trying these again at once: the user or the disk said no. */
const FINAL_REASONS: ReadonlySet<string> = new Set(['USER_CANCELED', 'FILE_NO_SPACE']);

/** The abort reason of a closing panel (`JobEngine.stopAll`). */
const PANEL_CLOSED = 'panel-closed';

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/**
 * Follows one download to its end. Aborting `signal` cancels it, except when the panel is closing:
 * Chrome has read the file by then and finishes saving it (V60, V127).
 */
async function follow(url: string, filename: string, signal: AbortSignal): Promise<SaveOutcome> {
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
    const id = await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' });
    while (!ended.has(id)) {
      if (signal.aborted) {
        if (signal.reason !== PANEL_CLOSED) {
          await chrome.downloads.cancel(id).catch(() => undefined);
        }
        return { kind: 'cancelled' };
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    const reason = ended.get(id) ?? null;
    if (reason !== null) return { kind: 'interrupted', reason };
    const [item] = await chrome.downloads.search({ id });
    return { kind: 'saved', name: baseName(item?.filename ?? filename) };
  } finally {
    chrome.downloads.onChanged.removeListener(onChanged);
    signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Saves a complete file under Chrome's Downloads folder. A download that ends `interrupted` is
 * tried once more with a fresh address (spike 4, V127).
 */
export async function saveFile(
  file: Blob,
  filename: string,
  signal: AbortSignal,
): Promise<SaveOutcome> {
  for (let attempt = 1; ; attempt += 1) {
    if (signal.aborted) return { kind: 'cancelled' };
    const url = URL.createObjectURL(file);
    try {
      const outcome = await follow(url, filename, signal);
      if (outcome.kind !== 'interrupted' || attempt > 1 || FINAL_REASONS.has(outcome.reason)) {
        return outcome;
      }
    } catch {
      // Chrome refused to start it, e.g. downloads are blocked by a policy.
      if (attempt > 1) return { kind: 'interrupted', reason: 'NOT_STARTED' };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
