// The parts of a screenshot at the window's full width that need no browser (SRS F12; docs/DESIGN.md
// §10.5, D65): what the service worker accepts, what is told on the icon, saving a file that another
// document holds, and what the service worker is made of.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveFarFile } from '../../src/platform/downloads';
import {
  followFullWidthOrders,
  followFullWidthRecord,
  keepAwake,
} from '../../src/platform/full-width';
import {
  FULL_WIDTH_KEY,
  isFullWidthRecord,
  readFullWidthMessage,
  type FullWidthOrder,
} from '../../src/shared/full-width';
import { PROTOCOL_VERSION } from '../../src/shared/protocol';

const ORDER: FullWidthOrder = {
  tabId: 7,
  windowId: 3,
  whole: true,
  format: 'jpeg',
  oneX: true,
  caption: false,
  hideFixed: true,
  screens: 100,
};
const MESSAGE = { v: PROTOCOL_VERSION, type: 'full-width', ...ORDER };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the order', () => {
  it('[F12] [D65] is read as it was given, and nothing else of the message', () => {
    expect(readFullWidthMessage({ ...MESSAGE, more: 1 })).toEqual(MESSAGE);
    expect(
      readFullWidthMessage({ v: PROTOCOL_VERSION, type: 'full-width-stop', tabId: 1 }),
    ).toEqual({
      v: PROTOCOL_VERSION,
      type: 'full-width-stop',
    });
    expect(readFullWidthMessage({ ...MESSAGE, whole: 'yes', oneX: undefined })).toMatchObject({
      whole: false,
      oneX: false,
    });
  });

  it.each([
    ['nothing', null],
    ['text', 'full-width'],
    ['another build’s', { ...MESSAGE, v: PROTOCOL_VERSION + 1 }],
    ['another message', { ...MESSAGE, type: 'connect' }],
    ['no tab', { ...MESSAGE, tabId: undefined }],
    ['a window that can’t be', { ...MESSAGE, windowId: -1 }],
    ['a file type we don’t make', { ...MESSAGE, format: 'gif' }],
    ['no length', { ...MESSAGE, screens: 0 }],
  ])('[D54] is refused: %s', (_, value) => {
    expect(readFullWidthMessage(value)).toBeNull();
  });

  it('[D54] is taken from our own pages only', () => {
    let hear: (message: unknown, sender: object, answer: (now: unknown) => void) => void = () =>
      undefined;
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'store-scan',
        getURL: (path: string) => `chrome-extension://store-scan/${path}`,
        onMessage: { addListener: (listener: typeof hear) => (hear = listener) },
      },
    });
    const begin = vi.fn(() => true);
    const stop = vi.fn();
    followFullWidthOrders({ begin, stop });
    const panel = { id: 'store-scan', url: 'chrome-extension://store-scan/panel/index.html' };
    const answer = vi.fn();
    hear(MESSAGE, { ...panel, id: 'another' }, answer);
    // Our helper in a store's page, or what got the better of it.
    hear(MESSAGE, { ...panel, url: 'https://shop.example/' }, answer);
    hear(MESSAGE, { id: 'store-scan' }, answer);
    hear({ type: 'connect' }, panel, answer);
    expect(begin).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
    hear(MESSAGE, panel, answer);
    expect(begin).toHaveBeenCalledWith(expect.objectContaining(ORDER));
    expect(answer).toHaveBeenLastCalledWith('begun');
    begin.mockReturnValueOnce(false);
    hear(MESSAGE, panel, answer);
    expect(answer).toHaveBeenLastCalledWith('busy');
    hear({ v: PROTOCOL_VERSION, type: 'full-width-stop' }, panel, answer);
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe('what is left for the next panel', () => {
  it('[F12] is read only if it can be one', () => {
    expect(isFullWidthRecord({ tabId: 1, windowId: 2, state: { kind: 'done' } })).toBe(true);
    for (const bad of [
      null,
      1,
      {},
      { tabId: 1, windowId: 2 },
      { tabId: 1, windowId: 2, state: {} },
    ]) {
      expect(isFullWidthRecord(bad)).toBe(false);
    }
  });

  it('[F12] what comes while the panel reads what there was is newer', async () => {
    const [old, next] = ['taking', 'done'].map((kind) => ({
      tabId: 1,
      windowId: 2,
      state: { kind },
    }));
    let change: (changes: object, area: string) => void = () => undefined;
    let read: (value: object) => void = () => undefined;
    const removeListener = vi.fn();
    vi.stubGlobal('chrome', {
      storage: {
        onChanged: {
          addListener: (listener: typeof change) => (change = listener),
          removeListener,
        },
        session: { get: () => new Promise((resolve) => (read = resolve)) },
      },
    });
    const heard: unknown[] = [];
    const stop = followFullWidthRecord((record) => heard.push(record));
    change({ [FULL_WIDTH_KEY]: { newValue: next } }, 'local');
    change({ other: { newValue: next } }, 'session');
    change({ [FULL_WIDTH_KEY]: { newValue: next } }, 'session');
    change({ [FULL_WIDTH_KEY]: {} }, 'session');
    read({ [FULL_WIDTH_KEY]: old });
    await new Promise((resolve) => setTimeout(resolve));
    expect(heard).toEqual([next]);
    stop();
    expect(removeListener).toHaveBeenCalledWith(change);
  });
});

describe('the service worker', () => {
  it('[D65] calls Chrome often enough to be kept, and only while it takes one', () => {
    vi.useFakeTimers();
    const getPlatformInfo = vi.fn(() => Promise.resolve({}));
    vi.stubGlobal('chrome', { runtime: { getPlatformInfo } });
    const stop = keepAwake();
    // Chrome waits 30 seconds.
    vi.advanceTimersByTime(29_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(3);
    stop();
    vi.advanceTimersByTime(60_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(3);
  });

  it('[D30] [D65] is made of nothing that opens the database, draws the panel or runs in a page', () => {
    const files = new Set<string>();
    const follow = (file: string): void => {
      if (files.has(file)) return;
      files.add(file);
      const text = readFileSync(file, 'utf8');
      // What is only a type isn't in the build.
      for (const [, path = ''] of text.matchAll(
        /^(?:import|export)\s+(?!type\b)[^;]*?from '(\.[^']+)';/gm,
      )) {
        const at = join(dirname(file), path);
        const found = [at, `${at}.ts`, `${at}.tsx`].find(
          (one) => /\.\w+$/.test(one) && existsSync(one),
        );
        if (found === undefined) throw new Error(`${file} imports ${path}`);
        follow(found);
      }
    };
    follow(join('src', 'sw', 'sw.ts'));
    const layers = new Set([...files].map((file) => file.split(/[\\/]/)[1]));
    expect(files.size).toBeGreaterThan(10);
    expect([...layers].sort()).toEqual(['app', 'core', 'platform', 'shared', 'sw']);
  });
});

describe('a file in the offscreen document', () => {
  const chromeThat = (reasons: (string | null)[]) => {
    const asked: string[] = [];
    let hear: (delta: object) => void = () => undefined;
    vi.stubGlobal('chrome', {
      downloads: {
        onChanged: {
          addListener: (listener: typeof hear) => (hear = listener),
          removeListener: () => undefined,
        },
        download: ({ url }: { url: string }) => {
          const id = asked.push(url);
          const reason = reasons.shift() ?? null;
          hear(
            reason === null
              ? { id, state: { current: 'complete' } }
              : { id, state: { current: 'interrupted' }, error: { current: reason } },
          );
          return Promise.resolve(id);
        },
        search: () => Promise.resolve([{ filename: 'C:\\Downloads\\a (1).png' }]),
      },
    });
    return asked;
  };

  it('[F11] [D65] is saved from the one address it has, twice at most, and then let go of', async () => {
    const release = vi.fn();
    const file = { url: 'blob:far', size: 3, release };
    const { signal } = new AbortController();
    let asked = chromeThat(['FILE_FAILED', null]);
    expect(await saveFarFile(file, 'a.png', signal)).toEqual({ kind: 'saved', name: 'a (1).png' });
    expect(asked).toEqual(['blob:far', 'blob:far']);
    expect(release).toHaveBeenCalledTimes(1);
    asked = chromeThat(['FILE_NO_SPACE']);
    expect(await saveFarFile(file, 'a.png', signal)).toEqual({
      kind: 'interrupted',
      reason: 'FILE_NO_SPACE',
    });
    expect(asked).toHaveLength(1);
    expect(release).toHaveBeenCalledTimes(2);
  });
});
