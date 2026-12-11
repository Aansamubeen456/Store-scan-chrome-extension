// The panel's page watcher with Chrome and the network replaced (SRS F1, B5; docs/DESIGN.md §4.2):
// which tab it reads, when, which answers it drops, and when it asks the store.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchPage, type PageState, type PageWatch } from '../../src/app/page';
import type { StoreRequestOptions } from '../../src/app/net';
import type { Outcome } from '../../src/core/net/limiter';
import type { ConnectHandoff } from '../../src/shared/connect';
import type { ProbeOutcome } from '../../src/platform/probe';
import type { TabEvents, TabStatus } from '../../src/platform/tabs';

const chrome = vi.hoisted(() => ({
  active: 1 as number | null,
  status: new Map<number, TabStatus>(),
  events: null as TabEvents | null,
  onHandoff: null as ((handoff: ConnectHandoff) => void) | null,
  probe: vi.fn<(tabId: number, timeoutMs: number) => Promise<ProbeOutcome>>(),
  log: vi.fn(),
  request: vi.fn<(url: string, options: StoreRequestOptions) => Promise<Outcome>>(),
  onOnline: null as (() => void) | null,
}));

vi.mock('../../src/platform/tabs', () => ({
  currentWindowId: () => Promise.resolve(7),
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

let states: PageState[];
let watch: PageWatch;
const last = (): PageState | undefined => states.at(-1);
const shopOf = (state: PageState | undefined): string | null =>
  state?.kind === 'store' && state.status.kind === 'checked' ? state.reading.shop : null;

beforeEach(() => {
  chrome.active = 1;
  chrome.status.clear();
  chrome.probe.mockReset();
  chrome.probe.mockImplementation((tabId) => Promise.resolve(storePage(tabId)));
  chrome.log.mockReset();
  chrome.request.mockReset();
  chrome.request.mockResolvedValue({ kind: 'json', value: META, poweredBy: 'Shopify' });
  chrome.onOnline = null;
  states = [];
});

afterEach(() => {
  watch.stop();
  vi.useRealTimers();
});

describe('watchPage', () => {
  it('[F1] reads the active tab of its window when it starts', async () => {
    watch = watchPage((state) => states.push(state));
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    expect(chrome.probe).toHaveBeenCalledWith(1, 2_000);
  });

  it('[F1] shows S1 when the window has no active tab', async () => {
    chrome.active = null;
    watch = watchPage((state) => states.push(state));
    await vi.waitFor(() => expect(last()).toEqual({ kind: 'not-connected', tabId: null }));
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
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
    await vi.waitFor(() => expect(last()?.kind).toBe('waiting'));
    chrome.status.set(1, 'complete');
    // No status event: the once-a-second check finds it.
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
  });

  it('[F1] asks a store page’s /meta.json once, with no cookies, and shows S3', async () => {
    watch = watchPage((state) => states.push(state));
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop1.myshopify.com'));
    expect(states.map((state) => state.kind)).toEqual(['reading', 'store', 'store']);
    expect(chrome.request).toHaveBeenCalledTimes(1);
    const [url, options] = chrome.request.mock.calls[0] ?? [];
    expect(url).toBe('https://shop1.example/meta.json');
    expect(options?.expect).toBe('json');
    const final = last();
    expect(final?.kind === 'store' && final.status).toEqual({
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
    watch = watchPage((state) => states.push(state));
    await vi.waitFor(() =>
      expect(last()).toEqual({
        kind: 'read',
        tabId: 1,
        reading: { kind: 'not-shopify', truncated: false },
      }),
    );
    expect(chrome.request).not.toHaveBeenCalled();
  });

  it('[P4] moving around a store reuses its check; a click and "Try again" ask afresh', async () => {
    watch = watchPage((state) => states.push(state));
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

  it('[F1] shows the wait the store asked for, then its state', async () => {
    let answer: (outcome: Outcome) => void = () => undefined;
    chrome.request.mockImplementationOnce((_url, options) => {
      options.onWait?.('limited', 1_000);
      return new Promise<Outcome>((resolve) => (answer = resolve));
    });
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
    await vi.waitFor(() => expect(signal).toBeDefined());
    chrome.events?.activated(2);
    await vi.waitFor(() => expect(shopOf(last())).toBe('shop2.myshopify.com'));
    expect(signal?.aborted).toBe(true);
  });

  it('[F2] a changed /meta.json format is logged by code and host only', async () => {
    chrome.request.mockResolvedValueOnce({ kind: 'unexpected-answer' });
    watch = watchPage((state) => states.push(state));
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
    watch = watchPage((state) => states.push(state));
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
});
