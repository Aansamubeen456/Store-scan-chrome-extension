// Saving one finished file through Chrome's downloads (SRS F11; docs/DESIGN.md §9.6; V60, V127), with a
// stand-in for Chrome's API: the end-to-end tests save real files.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveFile } from '../../src/platform/downloads';

type Listener = (delta: chrome.downloads.DownloadDelta) => void;

let listeners: Set<Listener>;
let asked: chrome.downloads.DownloadOptions[];
let cancelled: number[];
/** What each download does, in turn: complete, end with a reason, never end, or not start. */
let plan: (string | null | 'hang' | 'refuse')[];

beforeEach(() => {
  listeners = new Set();
  asked = [];
  cancelled = [];
  let url = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++url}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.stubGlobal('chrome', {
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
      search: ({ id }: { id: number }) =>
        Promise.resolve([{ filename: `C:\\Users\\me\\Downloads\\StoreScan\\a\\file (${id}).csv` }]),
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
  });
});
