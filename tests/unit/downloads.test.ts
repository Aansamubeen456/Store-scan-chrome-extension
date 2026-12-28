// Saving one finished file through Chrome's downloads (SRS F11; docs/DESIGN.md §9.6; V60, V127), with a
// stand-in for Chrome's API: the end-to-end tests save real files.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteDownloaded,
  downloadOutcome,
  saveAddress,
  saveFile,
} from '../../src/platform/downloads';

type Listener = (delta: chrome.downloads.DownloadDelta) => void;

/** The id of a download made before the panel came back. */
const EARLIER = 99;

let listeners: Set<Listener>;
let asked: chrome.downloads.DownloadOptions[];
let cancelled: number[];
let removed: number[];
/** What Chrome says of a download made earlier; null when it knows none. */
let earlier: Partial<chrome.downloads.DownloadItem> | null;
/** What each download does, in turn: complete, end with a reason, never end, or not start. */
let plan: (string | null | 'hang' | 'refuse')[];

beforeEach(() => {
  listeners = new Set();
  asked = [];
  cancelled = [];
  removed = [];
  earlier = null;
  let url = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++url}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.stubGlobal('chrome', {
    runtime: { id: 'store-scan' },
    downloads: {
      onChanged: {
        addListener: (listener: Listener) => listeners.add(listener),
        removeListener: (listener: Listener) => listeners.delete(listener),
      },
      download: (options: chrome.downloads.DownloadOptions) => {
        asked.push(options);
        const id = asked.length;
        const next = plan.shift() ?? null;
        if (next === 'refuse') return Promise.reject(new Error('Downloads are blocked'));
        if (next !== 'hang') {
          // Before the id is known: a small file can be done that soon.
          for (const listener of listeners) {
            listener(
              next === null
                ? { id, state: { current: 'complete' } }
                : { id, state: { current: 'interrupted' }, error: { current: next } },
            );
          }
        }
        return Promise.resolve(id);
      },
      cancel: (id: number) => {
        cancelled.push(id);
        return Promise.resolve();
      },
      removeFile: (id: number) => {
        if (removed.includes(id)) return Promise.reject(new Error('Download file already deleted'));
        removed.push(id);
        return Promise.resolve();
      },
      search: ({ id }: { id: number }) => {
        if (id === EARLIER) return Promise.resolve(earlier === null ? [] : [earlier]);
        return Promise.resolve([
          { filename: `C:\\Users\\me\\Downloads\\StoreScan\\a\\file (${id}).csv` },
        ]);
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const save = (signal = new AbortController().signal) =>
  saveFile(new Blob(['x']), 'StoreScan/a/file.csv', signal);

describe('saving a file (DESIGN §9.6)', () => {
  it('[F8] reports the name Chrome really used, never overwrites, and stops listening', async () => {
    plan = [null];
    expect(await save()).toEqual({ kind: 'saved', name: 'file (1).csv' });
    expect(asked).toEqual([
      { url: 'blob:1', filename: 'StoreScan/a/file.csv', conflictAction: 'uniquify' },
    ]);
    expect(listeners.size).toBe(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  });

  it('[F8] an interrupted or refused download is tried once more, with a fresh address', async () => {
    plan = ['FILE_FAILED', null];
    expect(await save()).toMatchObject({ kind: 'saved' });
    expect(asked.map(({ url }) => url)).toEqual(['blob:1', 'blob:2']);
    plan = ['FILE_FAILED', 'FILE_FAILED'];
    expect(await save()).toEqual({ kind: 'interrupted', reason: 'FILE_FAILED' });
    plan = ['refuse', 'refuse'];
    expect(await save()).toEqual({ kind: 'interrupted', reason: 'NOT_STARTED' });
  });

  it('[F8] the user’s own cancel and a full disk aren’t tried again', async () => {
    for (const reason of ['USER_CANCELED', 'FILE_NO_SPACE']) {
      asked = [];
      plan = [reason, null];
      expect(await save()).toEqual({ kind: 'interrupted', reason });
      expect(asked).toHaveLength(1);
    }
  });

  it('[F8] cancelling the job cancels the download; closing the panel lets Chrome finish it', async () => {
    const ended = async (reason: string): Promise<number[]> => {
      asked = [];
      cancelled = [];
      plan = ['hang'];
      const controller = new AbortController();
      const saving = save(controller.signal);
      await vi.waitFor(() => expect(asked).toHaveLength(1));
      controller.abort(reason);
      expect(await saving).toEqual({ kind: 'cancelled' });
      return cancelled;
    };
    expect(await ended('user-cancelled')).toEqual([1]);
    expect(await ended('panel-closed')).toEqual([]);
    // A paused image job's ZIP is whole already (F9): Resume finds it.
    expect(await ended('user-paused')).toEqual([]);
  });

  it('[F9] [D49] the download’s id is known as soon as Chrome starts it', async () => {
    plan = ['FILE_FAILED', null];
    const ids: number[] = [];
    const { signal } = new AbortController();
    await saveFile(new Blob(['x']), 'StoreScan/a/file.zip', signal, (id) => ids.push(id));
    expect(ids).toEqual([1, 2]);
  });
});

describe('an address Chrome downloads itself (DESIGN §9.6)', () => {
  const get = (signal = new AbortController().signal, onStart?: (id: number) => void) =>
    saveAddress('https://img.example/a.png', 'StoreScan/a/a.png', signal, onStart);

  it('[F11] says what Chrome made of it: its name, its declared type and its size', async () => {
    plan = [null];
    const found = {
      filename: 'C:\\Downloads\\StoreScan\\a\\a.jpg',
      mime: 'image/jpeg',
      fileSize: 9,
    };
    vi.spyOn(chrome.downloads, 'search').mockImplementation(() =>
      Promise.resolve([found as chrome.downloads.DownloadItem]),
    );
    const ids: number[] = [];
    expect(await get(undefined, (id) => ids.push(id))).toEqual({
      kind: 'saved',
      name: 'a.jpg',
      type: 'image/jpeg',
      bytes: 9,
    });
    expect(ids).toEqual([1]);
    expect(asked).toEqual([
      {
        url: 'https://img.example/a.png',
        filename: 'StoreScan/a/a.png',
        conflictAction: 'uniquify',
      },
    ]);
  });

  it('[F11] is asked for once: another site isn’t pressed with a second try', async () => {
    plan = ['SERVER_FORBIDDEN', null];
    expect(await get()).toEqual({ kind: 'interrupted', reason: 'SERVER_FORBIDDEN' });
    plan = ['refuse', null];
    expect(await get()).toEqual({ kind: 'interrupted', reason: 'NOT_STARTED' });
    expect(asked).toHaveLength(2);
    expect(await get(AbortSignal.abort())).toEqual({ kind: 'cancelled' });
    expect(asked).toHaveLength(2);
  });

  it('[F11] only a file of our own is deleted, and one that is gone already is no error', async () => {
    earlier = { byExtensionId: 'store-scan' };
    expect(await deleteDownloaded(EARLIER)).toBe(true);
    expect(await deleteDownloaded(EARLIER)).toBe(false);
    earlier = { byExtensionId: 'another' };
    removed = [];
    expect(await deleteDownloaded(EARLIER)).toBe(false);
    expect(removed).toEqual([]);
  });
});

describe('a download made before the panel came back (DESIGN §9.6)', () => {
  const mine = {
    byExtensionId: 'store-scan',
    filename: 'C:\\Downloads\\StoreScan\\a\\x_part1.zip',
  };
  const outcome = (signal = new AbortController().signal) => downloadOutcome(EARLIER, signal);

  it('[F9] [D49] one that finished meanwhile is on the disk; one that failed, or is gone, isn’t', async () => {
    earlier = { ...mine, state: 'complete' };
    expect(await outcome()).toEqual({ kind: 'saved', name: 'x_part1.zip' });
    earlier = { ...mine, state: 'interrupted', error: 'FILE_NO_SPACE' };
    expect(await outcome()).toEqual({ kind: 'interrupted', reason: 'FILE_NO_SPACE' });
    earlier = null;
    expect(await outcome()).toEqual({ kind: 'interrupted', reason: 'UNKNOWN' });
    // Ids start again with a new profile: another program's download isn't ours.
    earlier = { ...mine, state: 'complete', byExtensionId: 'another' };
    expect(await outcome()).toEqual({ kind: 'interrupted', reason: 'UNKNOWN' });
    expect(listeners.size).toBe(0);
  });

  it('[F9] one still running is followed to its end', async () => {
    earlier = { ...mine, state: 'in_progress' };
    const found = outcome();
    await vi.waitFor(() => expect(listeners.size).toBe(1));
    earlier = { ...mine, state: 'complete' };
    for (const listener of listeners) listener({ id: EARLIER, state: { current: 'complete' } });
    expect(await found).toEqual({ kind: 'saved', name: 'x_part1.zip' });
  });

  it('[F9] one that ends just as it is looked up isn’t waited for', async () => {
    const states = ['in_progress', 'complete'] as const;
    let at = 0;
    vi.spyOn(chrome.downloads, 'search').mockImplementation(() =>
      Promise.resolve([
        { ...mine, state: states[Math.min(at++, 1)] } as chrome.downloads.DownloadItem,
      ]),
    );
    expect(await outcome()).toEqual({ kind: 'saved', name: 'x_part1.zip' });
    expect(cancelled).toEqual([]);
  });

  it('[F9] cancelling its job stops it, unless it is on the disk already', async () => {
    const stop = AbortSignal.abort('user-cancelled');
    earlier = { ...mine, state: 'in_progress' };
    expect(await outcome(stop)).toEqual({ kind: 'cancelled' });
    expect(cancelled).toEqual([EARLIER]);
    earlier = { ...mine, state: 'complete' };
    expect(await outcome(stop)).toMatchObject({ kind: 'saved' });
  });
});
