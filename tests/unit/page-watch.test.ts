// The panel's page watcher with Chrome, the network and the database replaced (SRS F1, F2, B5;
// docs/DESIGN.md §4.2): which tab it reads, when, which answers it drops, when it asks the store,
// and which profile it shows and saves.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClickAccess } from '../../src/app/access';
import { watchPage, type PageDeps, type PageState, type PageWatch } from '../../src/app/page';
import type { StoreRequestOptions } from '../../src/app/net';
import type { Outcome } from '../../src/core/net/limiter';
import type { StoreScanDb } from '../../src/db/open';
import type { ProfileVisit, SavedVisit } from '../../src/db/profiles';
import type { ProfileSnapshotRow } from '../../src/db/schema';
import type { ConnectHandoff } from '../../src/shared/connect';
import type { ProbeOutcome } from '../../src/platform/probe';
import type { TabEvents, TabStatus } from '../../src/platform/tabs';
import { STORE_CHECKS_KEPT } from '../../src/shared/limits';

const chrome = vi.hoisted(() => ({
  windowId: 7 as number | null,
  active: 1 as number | null,
  status: new Map<number, TabStatus>(),
  events: null as TabEvents | null,
  onHandoff: null as ((handoff: ConnectHandoff) => void) | null,
  probe: vi.fn<(tabId: number, timeoutMs: number) => Promise<ProbeOutcome>>(),
  log: vi.fn(),
  request: vi.fn<(url: string, options: StoreRequestOptions) => Promise<Outcome>>(),
  onOnline: null as (() => void) | null,
  keepHistory: true,
  latest: vi.fn<(db: unknown, storeKey: string) => Promise<ProfileSnapshotRow | null>>(),
  save: vi.fn<(db: unknown, visit: ProfileVisit) => Promise<SavedVisit>>(),
}));

vi.mock('../../src/platform/tabs', () => ({
  currentWindowId: () => Promise.resolve(chrome.windowId),
  activeTabId: () => Promise.resolve(chrome.active),
  tabStatus: (tabId: number) => Promise.resolve(chrome.status.get(tabId) ?? 'complete'),
  followTabs: (_windowId: number, events: TabEvents) => {
    chrome.events = events;
    return () => {
      chrome.events = null;
    };
  },
}));
vi.mock('../../src/platform/probe', () => ({
  runProbe: (tabId: number, timeoutMs: number) => chrome.probe(tabId, timeoutMs),
}));
vi.mock('../../src/platform/connect', () => ({
  followConnectHandoff: (onHandoff: (handoff: ConnectHandoff) => void) => {
    chrome.onHandoff = onHandoff;
    return () => {
      chrome.onHandoff = null;
    };
  },
}));
vi.mock('../../src/platform/diagnostics', () => ({ logDiagnostic: chrome.log }));
vi.mock('../../src/app/net', () => ({
  storeRequest: (url: string, options: StoreRequestOptions) => chrome.request(url, options),
}));
vi.mock('../../src/app/settings', () => ({
  readSettings: () => Promise.resolve({ keepHistory: chrome.keepHistory }),
}));
vi.mock('../../src/db/profiles', () => ({
  latestProfile: (db: unknown, storeKey: string) => chrome.latest(db, storeKey),
  saveProfile: (db: unknown, visit: ProfileVisit) => chrome.save(db, visit),
}));
vi.mock('../../src/platform/storage', () => ({ extensionVersion: () => '0.0.1' }));
vi.mock('../../src/platform/online', () => ({
  isOnline: () => true,
  whenOnline: (onOnline: () => void) => {
    chrome.onOnline = onOnline;
    return () => {
      chrome.onOnline = null;
    };
  },
}));

const META = { name: 'Fixture Shop', myshopify_domain: 'shop1.myshopify.com', currency: 'EUR' };

const storePage = (tabId: number): ProbeOutcome => ({
  kind: 'read',
  value: {
    v: 1,
    origin: `https://shop${tabId}.example`,
    path: '/',
    contentType: 'text/html',
    readyState: 'complete',
    shopify: { shop: `shop${tabId}.myshopify.com`, consentApi: false },
    resources: [],
    shopDomains: [],
    truncated: false,
  },
});

const SAVED: SavedVisit = { kind: 'added', snapshotId: 's1', startedAt: 1, seenBefore: null };

/** The panel's HTML parser, stood in for by "the whole page is one script". */
const DEPS: PageDeps = {
  db: {} as StoreScanDb,
  inlineScripts: (html) => [html],
  fingerprintVersion: 7,
};

let states: PageState[];
let watch: PageWatch;
const last = (): PageState | undefined => states.at(-1);
const shopOf = (state: PageState | undefined): string | null =>
  state?.kind === 'store' && state.status.kind === 'checked' ? state.reading.shop : null;

beforeEach(() => {
  chrome.windowId = 7;
  chrome.active = 1;
  chrome.status.clear();
  chrome.probe.mockReset();
  chrome.probe.mockImplementation((tabId) => Promise.resolve(storePage(tabId)));
  chrome.log.mockReset();
  chrome.request.mockReset();
  chrome.request.mockResolvedValue({ kind: 'json', value: META, poweredBy: 'Shopify' });
  chrome.onOnline = null;
  chrome.keepHistory = true;
  chrome.latest.mockReset();
  chrome.latest.mockResolvedValue(null);
  chrome.save.mockReset();
  chrome.save.mockResolvedValue(SAVED);
  states = [];
});

afterEach(() => {
  watch.stop();
  vi.useRealTimers();
});

describe('watchPage', () => {
  it('[F1] reads the active tab of its window when it starts', async () => {
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    expect(chrome.probe).toHaveBeenCalledWith(1, 2_000);
  });

  it('[F1] shows S1 when the window has no active tab', async () => {
    chrome.active = null;
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(last()).toEqual({ kind: 'not-connected', tabId: null }));
  });

  it('[F1] shows S1 when Chrome names no window, and nothing once it is stopped', async () => {
    chrome.windowId = null;
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(last()).toEqual({ kind: 'not-connected', tabId: null }));
    expect(chrome.events).toBeNull();
    watch.scanAnyway();
    watch.recheck();
    states = [];
    watch = watchPage((state) => states.push(state), DEPS);
    watch.stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(states).toEqual([]);
    expect(chrome.probe).not.toHaveBeenCalled();
  });

  it('[F1] says a PDF can’t be read, whatever site it is on', async () => {
    const page = storePage(1);
    if (page.kind !== 'read') throw new Error('not a page');
    const value = { ...(page.value as object), contentType: 'application/pdf' };
    chrome.probe.mockResolvedValue({ kind: 'read', value });
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(last()).toEqual({ kind: 'restricted', tabId: 1, pdf: true }));
    expect(chrome.request).not.toHaveBeenCalled();
  });

  it('[D56] a store tab in the background is read only to notice that its access ended', async () => {
    const access = new ClickAccess(() => Promise.resolve(false));
    watch = watchPage((state) => states.push(state), { ...DEPS, access });
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    chrome.events?.activated(2);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop2.myshopify.com'));
    const shown = states.length;
    // Still on the store, and slow to answer: neither says that anything ended.
    for (const outcome of [storePage(1), { kind: 'timeout' } as const]) {
      chrome.probe.mockResolvedValueOnce(outcome);
      chrome.events?.status(1, 'complete');
      await vi.waitFor(() => expect(chrome.probe).toHaveBeenLastCalledWith(1, 2_000));
      chrome.probe.mockClear();
    }
    expect(access.hasEnded('https://shop1.example')).toBe(false);
    // The tab moved to a page that can't be read: the store is out of reach, the panel stays put.
    chrome.probe.mockResolvedValueOnce({ kind: 'refused', message: 'Cannot access a page.' });
    chrome.events?.status(1, 'complete');
    await vi.waitFor(() => expect(access.hasEnded('https://shop1.example')).toBe(true));
    chrome.events?.closed?.(2);
    await vi.waitFor(() => expect(access.hasEnded('https://shop2.example')).toBe(true));
    expect(states).toHaveLength(shown);
  });

  it('[F1] maps refusals and a slow page to their states', async () => {
    const outcomes: ProbeOutcome[] = [
      { kind: 'refused', message: 'Cannot access a chrome:// URL' },
      { kind: 'refused', message: 'Cannot access contents of the page.' },
      { kind: 'timeout' },
      { kind: 'read', value: { v: 9 } },
    ];
    const expected: PageState[] = [
      { kind: 'restricted', tabId: 1, pdf: false },
      { kind: 'not-connected', tabId: 1 },
      { kind: 'no-answer', tabId: 1 },
      { kind: 'unreadable', tabId: 1 },
    ];
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(chrome.events).not.toBeNull());
    for (const [index, outcome] of outcomes.entries()) {
      chrome.probe.mockResolvedValueOnce(outcome);
      chrome.events?.status(1, 'complete');
      await vi.waitFor(() => expect(last()).toEqual(expected[index]));
    }
    // Diagnostics carry only a code: never the page's address or Chrome's message.
    expect(chrome.log.mock.calls).toEqual([
      [{ area: 'page', code: 'probe.timeout' }],
      [{ area: 'page', code: 'probe.malformed' }],
    ]);
  });

  it('[F1] follows the active tab when the bound tab is gone', async () => {
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    chrome.active = 2;
    chrome.probe.mockResolvedValueOnce({ kind: 'refused', message: 'No tab with id: 1.' });
    chrome.events?.status(1, 'complete');
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop2.myshopify.com'));
    chrome.active = 3;
    chrome.events?.left(2);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop3.myshopify.com'));
  });

  it('[F1] follows tab switches, and drops the answer for a tab it left', async () => {
    let answerTab1: (outcome: ProbeOutcome) => void = () => undefined;
    chrome.probe.mockImplementationOnce(
      () => new Promise<ProbeOutcome>((resolve) => (answerTab1 = resolve)),
    );
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(last()).toEqual({ kind: 'reading', tabId: 1 }));
    chrome.events?.activated(2);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop2.myshopify.com'));
    answerTab1(storePage(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(shopOf(last())).toBe('shop2.myshopify.com');
    // Another tab's load is not ours to read.
    const calls = chrome.probe.mock.calls.length;
    chrome.events?.status(5, 'complete');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chrome.probe.mock.calls.length).toBe(calls);
  });

  it('[F1] waits for a loading page, and offers "Scan anyway" after 20 s', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    chrome.status.set(1, 'loading');
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() =>
      expect(last()).toEqual({ kind: 'waiting', tabId: 1, canScanAnyway: false }),
    );
    expect(chrome.probe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(last()).toEqual({ kind: 'waiting', tabId: 1, canScanAnyway: true });
    watch.scanAnyway();
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
  });

  it('[F1] a page still refused right after its click is restricted, not "click the icon"', async () => {
    const generic =
      'Cannot access contents of the page. Extension manifest must request permission.';
    chrome.probe.mockResolvedValue({ kind: 'refused', message: generic });
    watch = watchPage((state) => states.push(state), DEPS);
    // Followed, never clicked: the user may still click.
    await vi.waitFor(() => expect(last()).toEqual({ kind: 'not-connected', tabId: 1 }));
    // Clicked once it had loaded: the click gave all the access Chrome allows (a blank tab).
    chrome.onHandoff?.({ tabId: 1, windowId: 7, at: Date.now() + 1 });
    await vi.waitFor(() => expect(last()).toEqual({ kind: 'restricted', tabId: 1, pdf: false }));
  });

  it('[F1] a click on a page still loading waits, and is not taken as a refusal later', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    chrome.status.set(1, 'loading');
    chrome.probe.mockResolvedValue({
      kind: 'refused',
      message: 'Cannot access contents of the page.',
    });
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(last()?.kind).toBe('waiting'));
    chrome.onHandoff?.({ tabId: 1, windowId: 7, at: Date.now() + 1 });
    await vi.advanceTimersByTimeAsync(1);
    chrome.status.set(1, 'complete');
    chrome.events?.status(1, 'complete');
    await vi.waitFor(() => expect(last()).toEqual({ kind: 'not-connected', tabId: 1 }));
  });

  it('[F1] notices a finished load even when Chrome’s event was missed', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    chrome.status.set(1, 'loading');
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(last()?.kind).toBe('waiting'));
    chrome.status.set(1, 'complete');
    // No status event: the once-a-second check finds it.
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
  });

  it('[F1] asks a store page’s /meta.json once, with no cookies, and shows S3', async () => {
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    expect(states.map((state) => state.kind)).toEqual(['reading', 'store', 'store']);
    expect(chrome.request).toHaveBeenCalledTimes(1);
    const [url, options] = chrome.request.mock.calls[0] ?? [];
    expect(url).toBe('https://shop1.example/meta.json');
    expect(options?.expect).toBe('json');
    const final = last();
    expect(final?.kind === 'store' && final.status).toMatchObject({
      kind: 'checked',
      check: {
        state: 'online',
        meta: { name: 'Fixture Shop', myshopifyDomain: 'shop1.myshopify.com', currency: 'EUR' },
        problem: null,
        warnings: [],
      },
    });
  });

  it('[F1] no request for a page without a Shopify signal (S2)', async () => {
    chrome.probe.mockResolvedValue({
      kind: 'read',
      value: { v: 1, origin: 'https://blog.example', path: '/', resources: [], shopDomains: [] },
    });
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() =>
      expect(last()).toEqual({
        kind: 'read',
        tabId: 1,
        origin: 'https://blog.example',
        reading: { kind: 'not-shopify', truncated: false },
      }),
    );
    expect(chrome.request).not.toHaveBeenCalled();
  });

  it('[F1] [D69] the store’s password page is S5 with no request, and nothing is kept', async () => {
    // Shopify's generic password page (store matrix row 6): its /meta.json would still answer
    // with the store's details, so it must not be asked.
    const passwordPage: ProbeOutcome = {
      kind: 'read',
      value: {
        v: 1,
        origin: 'https://shop1.example',
        path: '/password',
        resources: [],
        shopDomains: [],
        passwordForm: { formType: false },
        shopifyMeta: true,
      },
    };
    chrome.probe.mockResolvedValue(passwordPage);
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() =>
      expect(last()).toMatchObject({
        kind: 'store',
        status: { kind: 'checked', check: { state: 'password' }, profile: null },
      }),
    );
    expect(states.map((state) => state.kind)).toEqual(['reading', 'store']);
    expect(chrome.request).not.toHaveBeenCalled();
    expect(chrome.save).not.toHaveBeenCalled();

    // A click on the password page asks nothing either.
    chrome.onHandoff?.({ tabId: 1, windowId: 7, at: Date.now() + 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chrome.request).not.toHaveBeenCalled();

    // Unlocked: the next page of the store is checked, not taken from the password page.
    chrome.probe.mockImplementation((tabId) => Promise.resolve(storePage(tabId)));
    chrome.events?.status(1, 'complete');
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    expect(chrome.request).toHaveBeenCalledTimes(1);
  });

  it('[P4] moving around a store reuses its check; a click and "Try again" ask afresh', async () => {
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    chrome.events?.status(1, 'complete');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chrome.probe).toHaveBeenCalledTimes(2);
    expect(chrome.request).toHaveBeenCalledTimes(1);
    chrome.onHandoff?.({ tabId: 1, windowId: 7, at: Date.now() + 1 });
    await vi.waitFor(() => expect(chrome.request).toHaveBeenCalledTimes(2));
    watch.recheck();
    await vi.waitFor(() => expect(chrome.request).toHaveBeenCalledTimes(3));
  });

  it('[P4] keeps the checks of the latest stores only: an old one is asked again', async () => {
    watch = watchPage((state) => states.push(state), DEPS);
    const visit = async (tabId: number): Promise<void> => {
      chrome.events?.activated(tabId);
      await vi.waitFor(() => expect(shopOf(last())).toBe(`shop${tabId}.myshopify.com`));
    };
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    for (let tabId = 2; tabId <= STORE_CHECKS_KEPT + 1; tabId += 1) await visit(tabId);
    expect(chrome.request).toHaveBeenCalledTimes(STORE_CHECKS_KEPT + 1);
    await visit(2);
    expect(chrome.request).toHaveBeenCalledTimes(STORE_CHECKS_KEPT + 1);
    await visit(1);
    expect(chrome.request).toHaveBeenCalledTimes(STORE_CHECKS_KEPT + 2);
  });

  it('[F1] shows the wait the store asked for, then its state', async () => {
    let answer: (outcome: Outcome) => void = () => undefined;
    chrome.request.mockImplementationOnce((_url, options) => {
      options.onWait?.('limited', 1_000);
      return new Promise<Outcome>((resolve) => (answer = resolve));
    });
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() =>
      expect(last()?.kind === 'store' && last()).toMatchObject({
        status: { kind: 'checking', wait: { reason: 'limited', until: 1_000 } },
      }),
    );
    answer({ kind: 'paused', until: 9_000 });
    await vi.waitFor(() =>
      expect(last()).toMatchObject({
        status: {
          kind: 'checked',
          check: { state: 'limited', reason: 'rate-limited', until: 9_000 },
        },
      }),
    );
  });

  it('[F1] offline: says so, and checks again by itself once back online', async () => {
    chrome.request.mockResolvedValueOnce({ kind: 'offline' });
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() =>
      expect(last()).toMatchObject({
        status: { kind: 'checked', check: { state: 'unchecked', reason: 'offline' } },
      }),
    );
    expect(chrome.onOnline).not.toBeNull();
    chrome.onOnline?.();
    await vi.waitFor(() =>
      expect(last()).toMatchObject({ status: { kind: 'checked', check: { state: 'online' } } }),
    );
    expect(chrome.request).toHaveBeenCalledTimes(2);
  });

  it('[F1] stops the check of a page it left', async () => {
    let signal: AbortSignal | undefined;
    chrome.request.mockImplementationOnce((_url, options) => {
      signal = options.signal;
      return new Promise<Outcome>(() => undefined);
    });
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(signal).toBeDefined());
    chrome.events?.activated(2);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop2.myshopify.com'));
    expect(signal?.aborted).toBe(true);
  });

  it('[F2] a changed /meta.json format is logged by code and host only', async () => {
    chrome.request.mockResolvedValueOnce({ kind: 'unexpected-answer' });
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() =>
      expect(last()).toMatchObject({
        status: { kind: 'checked', check: { state: 'online', meta: null, problem: 'changed' } },
      }),
    );
    expect(chrome.log.mock.calls).toEqual([
      [{ area: 'store', code: 'meta.changed', storeDomain: 'shop1.example' }],
    ]);
  });

  it('[D35] a click after the panel opened connects to that tab; older or repeated ones do not', async () => {
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    const now = Date.now();
    // The click that opened the panel: already covered by the active tab.
    chrome.onHandoff?.({ tabId: 8, windowId: 7, at: now - 60_000 });
    chrome.onHandoff?.({ tabId: 4, windowId: 7, at: now + 1 });
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop4.myshopify.com'));
    const calls = chrome.probe.mock.calls.length;
    // The stored copy of the same click, then an older click read late from storage.
    chrome.onHandoff?.({ tabId: 4, windowId: 7, at: now + 1 });
    chrome.onHandoff?.({ tabId: 6, windowId: 7, at: now });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chrome.probe.mock.calls.length).toBe(calls);
    expect(shopOf(last())).toBe('shop4.myshopify.com');
    // A second click on the same tab reads it again (it may now have access).
    chrome.onHandoff?.({ tabId: 4, windowId: 7, at: now + 2 });
    await vi.waitFor(() => expect(chrome.probe.mock.calls.length).toBe(calls + 1));
  });

  it('[F2] a saved profile that can’t be read is noted by host only; the store still shows', async () => {
    chrome.latest.mockRejectedValue(new TypeError('made up'));
    watch = watchPage((state) => states.push(state), DEPS);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    expect(chrome.log.mock.calls).toEqual([
      [
        {
          area: 'store',
          code: 'profile.read-failed',
          storeDomain: 'shop1.example',
          detail: 'TypeError',
        },
      ],
    ]);
  });

  describe('store profile (F2)', () => {
    const profileOf = (state: PageState | undefined) =>
      state?.kind === 'store' && state.status.kind === 'checked' ? state.status.profile : null;

    /** A page whose `window.Shopify` gave no store name: the consent API only (headless signal). */
    const unnamedPage: ProbeOutcome = {
      kind: 'read',
      value: {
        v: 1,
        origin: 'https://shop1.example',
        path: '/',
        shopify: { consentApi: true },
        resources: [],
        shopDomains: [],
      },
    };

    const HOME =
      '<script>Shopify.shop = "shop1.myshopify.com"; Shopify.locale = "fr";' +
      'Shopify.currency = {"active":"CAD","rate":"1.0"};' +
      'Shopify.theme = {"name":"Copy of Dawn","schema_name":"Dawn","theme_store_id":887};</script>';

    it('[F2] builds the profile from the page and /meta.json, naming each source', async () => {
      chrome.probe.mockResolvedValue({
        kind: 'read',
        value: {
          v: 1,
          origin: 'https://shop1.example',
          path: '/',
          shopify: {
            shop: 'shop1.myshopify.com',
            locale: 'en',
            country: 'PK',
            currency: { active: 'PKR', rate: '1.0' },
            consentApi: false,
          },
          resources: [],
          shopDomains: [],
        },
      });
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() => expect(profileOf(last())).not.toBeNull());
      expect(profileOf(last())).toEqual({
        name: { value: 'Fixture Shop', source: 'meta' },
        myshopifyDomain: { value: 'shop1.myshopify.com', source: 'meta' },
        marketCountry: { value: 'PK', source: 'page' },
        baseCurrency: { value: 'EUR', source: 'meta' },
        viewingCurrency: { value: 'PKR', source: 'page' },
        locale: { value: 'en', source: 'page' },
      });
      // The page had its own Shopify object: the home page isn't asked.
      expect(chrome.request).toHaveBeenCalledTimes(1);
    });

    it('[F2] reads the home page when /meta.json answered but the page gave no store name', async () => {
      chrome.probe.mockResolvedValue(unnamedPage);
      chrome.request.mockImplementation((url) =>
        Promise.resolve(
          url.endsWith('/meta.json')
            ? { kind: 'json', value: META, poweredBy: 'Shopify' }
            : { kind: 'html', text: HOME, poweredBy: 'Shopify' },
        ),
      );
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() => expect(profileOf(last())).not.toBeNull());
      expect(chrome.request.mock.calls.map(([url, options]) => [url, options.expect])).toEqual([
        ['https://shop1.example/meta.json', 'json'],
        ['https://shop1.example/', 'html'],
      ]);
      expect(profileOf(last())).toMatchObject({
        viewingCurrency: { value: 'CAD', source: 'home' },
        locale: { value: 'fr', source: 'home' },
        theme: { value: { name: 'Copy of Dawn', schemaName: 'Dawn', themeStoreId: 887 } },
      });
    });

    it('[D66] the home page is asked under the market prefix of the page being viewed', async () => {
      chrome.probe.mockResolvedValue({
        ...unnamedPage,
        value: { ...(unnamedPage as { value: object }).value, path: '/en-pk/products/hat' },
      } as ProbeOutcome);
      chrome.request.mockImplementation((url) =>
        Promise.resolve(
          url.endsWith('/meta.json')
            ? { kind: 'json', value: META, poweredBy: 'Shopify' }
            : { kind: 'html', text: HOME, poweredBy: 'Shopify' },
        ),
      );
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() => expect(profileOf(last())).not.toBeNull());
      expect(chrome.request.mock.calls.map(([url]) => url)).toEqual([
        'https://shop1.example/meta.json',
        'https://shop1.example/en-pk/',
      ]);
    });

    it('[F2] a headless store’s home page isn’t asked: none in the store matrix had the object', async () => {
      chrome.probe.mockResolvedValue(unnamedPage);
      chrome.request.mockResolvedValue({
        kind: 'not-available',
        status: 404,
        poweredBy: 'Shopify, Oxygen, Hydrogen',
      });
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() =>
        expect(last()).toMatchObject({ status: { kind: 'checked', check: { state: 'headless' } } }),
      );
      expect(chrome.request).toHaveBeenCalledTimes(1);
      expect(profileOf(last())).toBeNull();
      expect(chrome.save).not.toHaveBeenCalled();
    });

    it('[F2] [F13] a revisit shows the saved profile at once, then saves the fresh one', async () => {
      const savedProfile = { name: { value: 'Old Name', source: 'meta' as const } };
      chrome.latest.mockResolvedValue({ profile: savedProfile, lastSeenAt: 1_000 } as never);
      let answer: (outcome: Outcome) => void = () => undefined;
      chrome.request.mockImplementationOnce(() => new Promise<Outcome>((r) => (answer = r)));
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() =>
        expect(last()).toMatchObject({
          status: { kind: 'checking' },
          saved: { profile: savedProfile, lastSeenAt: 1_000 },
        }),
      );
      expect(chrome.latest).toHaveBeenCalledWith(DEPS.db, 'shop1.example');
      answer({ kind: 'json', value: META, poweredBy: 'Shopify' });
      await vi.waitFor(() => expect(chrome.save).toHaveBeenCalledTimes(1));
      const [db, visit] = chrome.save.mock.calls[0] ?? [];
      expect(db).toBe(DEPS.db);
      expect(visit).toMatchObject({
        storeKey: 'shop1.example',
        origin: 'https://shop1.example',
        profile: { name: { value: 'Fixture Shop', source: 'meta' } },
        extensionVersion: '0.0.1',
        fingerprintVersion: 7,
      });
      expect(visit?.finishedAt).toBeGreaterThanOrEqual(visit?.startedAt ?? Infinity);
    });

    it('[F13] a kept check saves nothing; a click saves the visit', async () => {
      const visitOf = (state: PageState | undefined) =>
        state?.kind === 'store' && state.status.kind === 'checked' ? state.status.visit : null;
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() => expect(chrome.save).toHaveBeenCalledTimes(1));
      const first = visitOf(last());
      expect(await first?.saved).toEqual(SAVED);
      chrome.events?.status(1, 'complete');
      await vi.waitFor(() => expect(chrome.probe).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(profileOf(last())).not.toBeNull());
      expect(chrome.save).toHaveBeenCalledTimes(1);
      // The next page of the store belongs to the same visit; a click starts another.
      expect(visitOf(last())).toBe(first);
      chrome.onHandoff?.({ tabId: 1, windowId: 7, at: Date.now() + 1 });
      await vi.waitFor(() => expect(chrome.save).toHaveBeenCalledTimes(2));
      expect(visitOf(last())).not.toBe(first);
    });

    it('[F13] with history off, nothing is read from or written to history', async () => {
      chrome.keepHistory = false;
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() => expect(profileOf(last())).not.toBeNull());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(chrome.latest).not.toHaveBeenCalled();
      expect(chrome.save).not.toHaveBeenCalled();
    });

    it('[F2] S6 keeps the saved profile on screen; nothing new is saved', async () => {
      chrome.latest.mockResolvedValue({
        profile: { name: { value: 'Old Name', source: 'meta' } },
        lastSeenAt: 1_000,
      } as never);
      chrome.request.mockResolvedValue({ kind: 'blocked' });
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() =>
        expect(last()).toMatchObject({
          status: { kind: 'checked', check: { state: 'limited' }, profile: null },
          saved: { lastSeenAt: 1_000 },
        }),
      );
      expect(chrome.save).not.toHaveBeenCalled();
    });

    it('[F13] a failed save is shown and logged by error name and host only', async () => {
      chrome.save.mockRejectedValue(
        Object.assign(new Error('disk full'), { name: 'QuotaExceededError' }),
      );
      watch = watchPage((state) => states.push(state), DEPS);
      await vi.waitFor(() => expect(last()).toMatchObject({ status: { saveFailed: true } }));
      const state = last();
      const status = state?.kind === 'store' ? state.status : null;
      expect(status?.kind === 'checked' ? await status.visit.saved : 'none').toBeNull();
      expect(chrome.log.mock.calls).toEqual([
        [
          {
            area: 'store',
            code: 'profile.save-failed',
            storeDomain: 'shop1.example',
            detail: 'QuotaExceededError',
          },
        ],
      ]);
    });
  });
});
