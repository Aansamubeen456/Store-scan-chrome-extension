// A screenshot at the window's full width (SRS F12; docs/DESIGN.md §10.5, D65): the service worker's part,
// both ends of its port to the offscreen document, and the panel's part, with the real screenshot worker
// and real `blob:` addresses. Chrome is made up here; the end-to-end tests have the real one, with its
// real side panel.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FullWidth, type FullWidthShot } from '../../src/app/full-width';
import { FullWidthResults } from '../../src/app/full-width-panel';
import { startShotWorker } from '../../src/app/shot-painter';
import { isOver, Screenshots, type ShotDeps } from '../../src/app/shots';
import type { HelperEvents } from '../../src/platform/helper';
import { serveShotWorkers } from '../../src/platform/far-worker';
import { FULL_WIDTH_KEY, type FullWidthOrder } from '../../src/shared/full-width';
import { PROTOCOL_VERSION } from '../../src/shared/protocol';
import { STRINGS } from '../../src/shared/strings';

const S = STRINGS.screenshots;
const ID = 'store-scan';
const TAB = 7;
const WINDOW = 3;
const SCREEN = 100;
const TOTAL = 250;
const NARROW = 30;
const WIDE = 60;
const ORDER: FullWidthOrder = {
  tabId: TAB,
  windowId: WINDOW,
  whole: true,
  format: 'png',
  oneX: false,
  caption: false,
  hideFixed: false,
  screens: 100,
};

type Listener<Args extends unknown[]> = (...args: Args) => void;

class Heard<Args extends unknown[]> {
  readonly all = new Set<Listener<Args>>();
  addListener = (listener: Listener<Args>): void => void this.all.add(listener);
  removeListener = (listener: Listener<Args>): void => void this.all.delete(listener);
  say = (...args: Args): void => {
    for (const listener of [...this.all]) listener(...args);
  };
}

/** One end of a port, as Chrome has them: messages arrive later, as JSON. */
class End {
  readonly onMessage = new Heard<[unknown]>();
  readonly onDisconnect = new Heard<[]>();
  other: End | null = null;
  constructor(
    readonly name: string,
    readonly sender?: { id: string; tab?: object },
  ) {}
  postMessage = (message: unknown): void => {
    if (this.other === null) throw new Error('Attempting to use a disconnected port object');
    const text = JSON.stringify(message);
    if (text.length > chromeNow.largest) throw new Error('Message exceeded maximum allowed size');
    const { other } = this;
    queueMicrotask(() => {
      if (this.other !== null) other.onMessage.say(JSON.parse(text));
    });
  };
  disconnect = (): void => {
    const { other } = this;
    this.other = null;
    if (other === null) return;
    other.other = null;
    other.onDisconnect.say();
  };
}

class MadeUpChrome {
  largest = 64 * 1024 * 1024;
  width = NARROW;
  /** What Chrome was asked for, in order. */
  readonly did: string[] = [];
  readonly saved: { name: string; url: string; file: Blob }[] = [];
  readonly icons: string[] = [];
  title = '';
  /** Of the screenshots, by `over()`. */
  ended = 0;
  readonly records: FullWidthShot[] = [];
  readonly session: Record<string, unknown> = {};
  closes: () => void = () => {
    // A moment after Chrome says so.
    setTimeout(() => (this.width = WIDE), 80);
  };
  onDownload: () => Promise<string | null> = () => Promise.resolve(null);
  tabs = new Set([TAB]);
  startWorker: () => Worker = startShotWorker;
  private document: End[] | null = null;
  private readonly connected = new Heard<[End]>();
  private readonly changed = new Heard<[Record<string, unknown>, string]>();
  private readonly downloaded = new Heard<[object]>();

  get hasDocument(): boolean {
    return this.document !== null;
  }

  private store(value: unknown): void {
    const newValue =
      value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown);
    if (newValue === undefined) delete this.session[FULL_WIDTH_KEY];
    else {
      this.session[FULL_WIDTH_KEY] = newValue;
      this.records.push(newValue as FullWidthShot);
    }
    this.changed.say({ [FULL_WIDTH_KEY]: { newValue } }, 'session');
  }

  readonly api = {
    runtime: {
      id: ID,
      onConnect: this.connected,
      getPlatformInfo: () => Promise.resolve({}),
      connect: ({ name }: { name: string }) => {
        const here = new End(name);
        const there = new End(name, { id: ID });
        here.other = there;
        there.other = here;
        this.document?.push(there);
        this.connected.say(there);
        return here;
      },
      sendMessage: (message: { type: string }): Promise<unknown> => {
        this.did.push(message.type);
        return Promise.resolve('busy');
      },
    },
    offscreen: {
      Reason: { WORKERS: 'WORKERS', BLOBS: 'BLOBS' },
      createDocument: () => {
        if (this.document !== null) return Promise.reject(new Error('Only a single one'));
        this.did.push('document');
        this.document = [];
        this.connected.all.clear();
        serveShotWorkers(() => this.startWorker());
        return Promise.resolve();
      },
      closeDocument: () => {
        if (this.document === null) return Promise.reject(new Error('No current one'));
        this.did.push('no document');
        // Its page is gone: it hears nothing of that.
        for (const end of this.document) {
          if (end.name !== 'storescan-offscreen') end.disconnect();
        }
        this.document = null;
        return Promise.resolve();
      },
    },
    sidePanel: {
      close: ({ windowId }: { windowId: number }) => {
        this.did.push(`close ${windowId}`);
        this.closes();
        return Promise.resolve();
      },
    },
    action: {
      setBadgeBackgroundColor: () => Promise.resolve(),
      setBadgeTextColor: () => Promise.resolve(),
      setBadgeText: ({ text }: { text: string }) => {
        if (this.icons.at(-1) !== text) this.icons.push(text);
        return Promise.resolve();
      },
      setTitle: ({ title }: { title: string }) => {
        this.title = title;
        return Promise.resolve();
      },
    },
    storage: {
      onChanged: this.changed,
      session: {
        get: (key: string) => Promise.resolve({ [key]: this.session[key] }),
        set: (values: Record<string, unknown>) => {
          this.store(values[FULL_WIDTH_KEY]);
          return Promise.resolve();
        },
        remove: () => {
          this.store(undefined);
          return Promise.resolve();
        },
      },
    },
    tabs: {
      get: (id: number) =>
        this.tabs.has(id)
          ? Promise.resolve({ width: this.width, status: 'complete' })
          : Promise.reject(new Error('No tab')),
      getZoom: () => Promise.resolve(1),
    },
    downloads: {
      onChanged: this.downloaded,
      download: async ({ url, filename }: { url: string; filename: string }) => {
        const file = await (await fetch(url)).blob();
        const reason = await this.onDownload();
        const id = this.saved.push({ name: filename, url, file });
        const state = { current: reason === null ? 'complete' : 'interrupted' };
        this.downloaded.say({
          id,
          state,
          ...(reason === null ? {} : { error: { current: reason } }),
        });
        return id;
      },
      search: ({ id }: { id: number }) =>
        Promise.resolve([{ filename: `C:\\Downloads\\${this.saved[id - 1]?.name ?? ''}` }]),
    },
  };
}

let chromeNow: MadeUpChrome;

/** The page and Chrome's camera, as wide as the page is laid out at that moment. */
class Page {
  open = 0;
  top = 0;
  heard: HelperEvents | null = null;
  readonly asked: Record<string, unknown>[] = [];
  /** Instead of an answer. */
  answers: (message: Record<string, unknown>) => boolean = () => true;
  meanwhile: (n: number) => void = () => undefined;
  private taken = 0;

  readonly deps: Partial<ShotDeps> = {
    open: (_tab, heard) => {
      this.open += 1;
      this.heard = heard;
      return Promise.resolve({
        kind: 'open',
        port: {
          send: (message) => queueMicrotask(() => this.answer(message)),
          close: () => {
            this.open -= 1;
          },
        },
      });
    },
    capture: async () => {
      this.taken += 1;
      this.meanwhile(this.taken);
      return { kind: 'taken', picture: await this.picture() };
    },
    waitFor: () => Promise.resolve(),
  };

  answer(message: Record<string, unknown>): void {
    this.asked.push(message);
    if (!this.answers(message)) return;
    const { id, type } = message;
    const { width } = chromeNow;
    const size = { width, height: SCREEN, left: 0, contentWidth: width, contentHeight: SCREEN };
    const where = { url: 'https://shop.example/a', title: 'A', pinch: 1, ratio: 1 };
    if (type === 'view') this.heard?.message({ type, id, ...size, ...where });
    if (type === 'still') this.heard?.message({ type, id, top: this.top });
    if (type !== 'step') return;
    this.top = Math.max(0, Math.min(Number(message['top']), TOTAL - SCREEN));
    const box = { boxLeft: 0, boxTop: 0, boxWidth: width, boxHeight: SCREEN, inner: false };
    const now = { top: this.top, total: TOTAL, shift: 0, unloaded: 0 };
    this.heard?.message({ type, id, ...size, ...where, ...box, ...now });
  }

  private async picture(): Promise<string> {
    const canvas = new OffscreenCanvas(chromeNow.width, SCREEN);
    const pen = canvas.getContext('2d');
    if (pen === null) throw new Error('no canvas');
    for (let y = 0; y < SCREEN; y += 1) {
      pen.fillStyle = `rgb(${this.top + y}, 0, 77)`;
      pen.fillRect(0, y, chromeNow.width, 1);
    }
    const file = await canvas.convertToBlob({ type: 'image/png' });
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
  }
}

/** Its width, and the red of each row. */
async function look(file: Blob | undefined): Promise<{ width: number; rows: number[] }> {
  const picture = await createImageBitmap(file ?? new Blob());
  const { width, height } = picture;
  const pen = new OffscreenCanvas(width, height).getContext('2d');
  pen?.drawImage(picture, 0, 0);
  const { data = [] } = pen?.getImageData(0, 0, 1, height) ?? {};
  return { width, rows: Array.from({ length: height }, (_, y) => data[4 * y] ?? -1) };
}

const isGone = (url: string): Promise<boolean> =>
  fetch(url).then(
    () => false,
    () => true,
  );

const last = (): FullWidthShot | undefined => chromeNow.records.at(-1);
/** How the next one ends. */
const over = async (): Promise<FullWidthShot['state'] | undefined> => {
  const { ended } = chromeNow;
  const now = await vi.waitFor(() => {
    const found = chromeNow.records.filter(({ state }) => isOver(state))[ended];
    if (found === undefined) throw new Error('not over yet');
    return found;
  }, 5_000);
  chromeNow.ended += 1;
  return now.state;
};

beforeEach(() => {
  chromeNow = new MadeUpChrome();
  vi.stubGlobal('chrome', chromeNow.api);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('in the service worker', () => {
  it('[F12] [D65] closes the panel, waits for the page to have its room, and saves all of it', async () => {
    const page = new Page();
    const full = new FullWidth(page.deps);
    expect(full.begin(ORDER)).toBe(true);
    const state = await over();
    expect(state).toMatchObject({
      kind: 'done',
      pageWidth: WIDE,
      width: WIDE,
      height: TOTAL,
      fullWidth: true,
      long: { ended: 'whole', screens: 3 },
      saved: { folder: 'Downloads/StoreScan/shop.example/screenshots' },
    });
    const [saved] = chromeNow.saved;
    expect(chromeNow.saved).toHaveLength(1);
    expect(saved?.name).toMatch(/^StoreScan\/shop\.example\/screenshots\/shop\.example_A_.*\.png$/);
    const { width, rows } = await look(saved?.file);
    expect(width).toBe(WIDE);
    expect(rows).toEqual(Array.from({ length: TOTAL }, (_, y) => y));
    // One screen after another, and nothing before the page was as wide as it gets.
    expect(chromeNow.did).toEqual(['document', `close ${WINDOW}`, 'no document']);
    expect(chromeNow.icons).toEqual(['…', '33%', '66%', '99%', '…', 'done']);
    expect(chromeNow.title).toBe(S.icon.doneTitle);
    expect(page.open).toBe(0);
    // Its file isn't held any longer than it takes to save it.
    expect(await isGone(saved?.url ?? '')).toBe(true);
    expect(last()).toMatchObject({ tabId: TAB, windowId: WINDOW });
  });

  it('[F12] saves what is shown, once the page has loaded what goes with its new width', async () => {
    const page = new Page();
    new FullWidth(page.deps).begin({ ...ORDER, whole: false });
    expect(await over()).toMatchObject({ kind: 'done', width: WIDE, height: SCREEN, long: null });
    expect(page.asked).toMatchObject([{ type: 'view', loaded: true }]);
    // Its worker is gone by the time the file is saved.
    expect((await look(chromeNow.saved[0]?.file)).rows).toHaveLength(SCREEN);
    expect(chromeNow.icons).toEqual(['…', 'done']);
  });

  it('[F12] goes on where there was no panel beside the page', async () => {
    const page = new Page();
    chromeNow.closes = () => undefined;
    new FullWidth(page.deps).begin({ ...ORDER, whole: false });
    expect(await over()).toMatchObject({ kind: 'done', width: NARROW });
  });

  it('[F12] takes one at a time', async () => {
    const page = new Page();
    const full = new FullWidth(page.deps);
    expect(full.begin(ORDER)).toBe(true);
    expect(full.begin({ ...ORDER, tabId: 8 })).toBe(false);
    await over();
    expect(full.begin({ ...ORDER, whole: false })).toBe(true);
    await over();
    expect(chromeNow.saved).toHaveLength(2);
  });

  it('[F12] the panel is opened in its window: what there is by then is kept', async () => {
    const page = new Page();
    const full = new FullWidth(page.deps);
    page.meanwhile = (n) => {
      if (n === 1) full.panelOpens(WINDOW + 1);
      if (n === 2) full.panelOpens(WINDOW);
    };
    full.begin(ORDER);
    expect(await over()).toMatchObject({
      kind: 'done',
      height: SCREEN,
      long: { ended: 'stopped', screens: 1 },
    });
    expect(chromeNow.saved[0]?.name).toMatch(/_incomplete\.png$/);
    expect(chromeNow.icons.at(-1)).toBe('done');
  });

  it('[F12] opened before there is anything: nothing was taken', async () => {
    for (const whole of [true, false]) {
      const page = new Page();
      const full = new FullWidth(page.deps);
      full.begin({ ...ORDER, whole });
      full.panelOpens(WINDOW);
      expect(await over()).toEqual({ kind: 'failed', why: 'stopped' });
      expect(page.asked).toEqual([]);
    }
    expect(chromeNow.icons.at(-1)).toBe('!');
    expect(chromeNow.title).toBe(S.icon.failedTitle);
    expect(chromeNow.saved).toEqual([]);
  });

  it('[F12] a page that isn’t shown any more is waited for, but not for ever', async () => {
    const page = new Page();
    page.answers = ({ type, id, first }) => {
      if (type !== 'step' || first === true) return true;
      page.heard?.message({ type: 'waiting', id });
      return false;
    };
    new FullWidth({ ...page.deps, unshownMs: 300 }).begin(ORDER);
    expect(await over()).toMatchObject({ kind: 'done', long: { ended: 'not-shown', screens: 1 } });
    // It said so meanwhile.
    expect(chromeNow.records.some(({ state }) => 'waiting' in state && state.waiting)).toBe(true);
  });

  it('[F12] a file that can’t be saved is tried once more, and then said', async () => {
    const page = new Page();
    const reasons = ['FILE_FAILED', 'FILE_FAILED'];
    chromeNow.onDownload = () => Promise.resolve(reasons.shift() ?? null);
    new FullWidth(page.deps).begin({ ...ORDER, whole: false });
    expect(await over()).toEqual({ kind: 'failed', why: 'not-saved', code: 'FILE_FAILED' });
    expect(chromeNow.saved).toHaveLength(2);
    expect(chromeNow.icons.at(-1)).toBe('!');
  });

  it('[F12] a screen that is more than Chrome carries, a worker that breaks, a document that won’t open', async () => {
    const page = new Page();
    chromeNow.largest = 300;
    new FullWidth(page.deps).begin(ORDER);
    expect(await over()).toMatchObject({ kind: 'failed', why: 'failed' });

    chromeNow = new MadeUpChrome();
    vi.stubGlobal('chrome', chromeNow.api);
    chromeNow.startWorker = () =>
      new Worker(URL.createObjectURL(new Blob(['throw new Error("broken")'])));
    new FullWidth(page.deps).begin(ORDER);
    expect(await over()).toMatchObject({ kind: 'failed', why: 'failed' });

    chromeNow = new MadeUpChrome();
    vi.stubGlobal('chrome', chromeNow.api);
    chromeNow.api.offscreen.createDocument = () => Promise.reject(new Error('No'));
    new FullWidth(page.deps).begin(ORDER);
    expect(await over()).toMatchObject({ kind: 'failed', why: 'failed' });
    // The panel is still there, and says so.
    expect(chromeNow.did).toEqual([]);
    expect(page.open).toBe(0);
  });

  it('[D65] one that Chrome ended with the service worker is said to be over', async () => {
    const left = (state: object): void => {
      chromeNow.session[FULL_WIDTH_KEY] = { tabId: TAB, windowId: WINDOW, state };
    };
    await new FullWidth().recover();
    expect(chromeNow.records).toEqual([]);
    left({ kind: 'done' });
    await new FullWidth().recover();
    expect(chromeNow.records).toEqual([]);
    left({ kind: 'scrolling', done: 2, of: 9 });
    await chromeNow.api.offscreen.createDocument();
    await new FullWidth().recover();
    expect(last()?.state).toEqual({ kind: 'failed', why: 'interrupted' });
    expect(chromeNow.icons).toEqual(['!']);
    expect(chromeNow.hasDocument).toBe(false);
    // The next one is begun while it looks: that one is alive.
    left({ kind: 'taking' });
    chromeNow.ended = chromeNow.records.length;
    const full = new FullWidth(new Page().deps);
    const looking = full.recover();
    full.begin({ ...ORDER, whole: false });
    await looking;
    expect(await over()).toMatchObject({ kind: 'done' });
  });
});

describe('the offscreen document', () => {
  const connect = (name: string, sender: { id: string; tab?: object }) => {
    const [here, there] = [new End(name), new End(name, sender)];
    here.other = there;
    there.other = here;
    chromeNow.api.runtime.onConnect.say(there);
    return here;
  };

  it('[D54] [D65] serves the service worker alone, and goes when that does', () => {
    const started = vi.fn(startShotWorker);
    const close = vi.spyOn(self, 'close').mockImplementation(() => undefined);
    serveShotWorkers(started);
    connect('storescan-shot', { id: 'another' });
    connect('storescan-shot', { id: ID, tab: { id: TAB } });
    connect('storescan-offscreen', { id: ID, tab: { id: TAB } }).disconnect();
    expect(started).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    connect('storescan-shot', { id: ID }).disconnect();
    expect(started).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    connect('storescan-offscreen', { id: ID }).disconnect();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('[D65] a message of another build is left alone', async () => {
    const seen: unknown[] = [];
    const worker = { postMessage: (it: unknown) => seen.push(it), addEventListener: vi.fn() };
    serveShotWorkers(() => worker as unknown as Worker);
    const port = connect('storescan-shot', { id: ID });
    port.postMessage({ v: PROTOCOL_VERSION + 1, request: { kind: 'finish' } });
    port.postMessage('finish');
    port.postMessage({ v: PROTOCOL_VERSION, request: { kind: 'finish' } });
    await vi.waitFor(() => expect(seen).toEqual([{ kind: 'finish' }]));
  });
});

describe('in the panel', () => {
  const DONE = { kind: 'done', fullWidth: true, saved: { names: ['a.png'], folder: 'Downloads' } };
  const store = (state: object, tabId = TAB) =>
    chromeNow.api.storage.session.set({ [FULL_WIDTH_KEY]: { tabId, windowId: WINDOW, state } });
  const panel = () => {
    const copyPicture = vi.fn(() => Promise.resolve(true));
    const shots = new Screenshots({ copyPicture, ...new Page().deps });
    return { shots, copyPicture, results: new FullWidthResults(shots) };
  };

  it('[F12] [P3] shows how it went, and then nothing outside the panel knows it', async () => {
    await store(DONE);
    chromeNow.icons.push('done');
    const { shots, results } = panel();
    await vi.waitFor(() => expect(shots.of(TAB)).toEqual(DONE));
    // Another tab's page is on the screen: it stays to be seen.
    expect(results.shown(TAB + 1)).toBe(false);
    expect(chromeNow.session).toHaveProperty([FULL_WIDTH_KEY]);
    expect(results.shown(TAB)).toBe(true);
    expect(chromeNow.session).toEqual({});
    expect(chromeNow.icons.at(-1)).toBe('');
    expect(chromeNow.title).toBe(STRINGS.appName);
    // Once: it is no news any more, and still there to read.
    expect(results.shown(TAB)).toBe(false);
    expect(shots.of(TAB)).toEqual(DONE);
  });

  it('[F12] while one is taken, the panel shows it, takes no other of that page, and can end it', async () => {
    const { shots, copyPicture, results } = panel();
    await store({ kind: 'scrolling', part: false, done: 1, of: 9, leftMs: 5_000 });
    await vi.waitFor(() => expect(shots.isBusy(TAB)).toBe(true));
    await shots.copy(TAB, {
      rules: { format: 'png', oneX: false },
      caption: false,
      hideFixed: false,
    });
    expect(copyPicture).not.toHaveBeenCalled();
    await results.order(ORDER);
    expect(chromeNow.did).toEqual([]);
    expect(results.shown(TAB)).toBe(false);
    results.stop(TAB + 1);
    results.stop(TAB);
    expect(chromeNow.did).toEqual(['full-width-stop']);
    await store(DONE);
    expect(shots.isBusy(TAB)).toBe(false);
    results.stop(TAB);
    expect(chromeNow.did).toEqual(['full-width-stop']);
  });

  it('[F12] says when another one is still being taken, or the service worker doesn’t answer', async () => {
    const { shots, results } = panel();
    await results.order(ORDER);
    expect(shots.of(TAB)).toEqual({ kind: 'failed', why: 'busy' });
    chromeNow.api.runtime.sendMessage = () => Promise.reject(new Error('gone'));
    await results.order(ORDER);
    expect(shots.of(TAB)).toEqual({ kind: 'failed', why: 'failed' });
    chromeNow.api.runtime.sendMessage = () => Promise.resolve('begun');
    await results.order({ ...ORDER, tabId: 8 });
    expect(shots.of(8)).toBeNull();
  });

  it('[F12] a tab that is closed takes its result with it', async () => {
    const { results } = panel();
    await store(DONE);
    results.closed(TAB + 1);
    expect(chromeNow.session).not.toEqual({});
    results.closed(TAB);
    expect(chromeNow.session).toEqual({});
    // Closed before any panel was there.
    chromeNow.tabs.clear();
    await store(DONE);
    await vi.waitFor(() => expect(chromeNow.session).toEqual({}));
    expect(chromeNow.icons.at(-1)).toBe('');
  });
});
