// Requests to the connected store through its shared limiter (docs/DESIGN.md §5.2, §5.4; F14, R254,
// V220), with real Web Locks and BroadcastChannels. `fetch` and `chrome` are stand-ins: nothing
// leaves the page. Each window is its own copy of the module, as each panel page is.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tryHold, type HeldLock } from '../../src/app/locks';
import type * as Net from '../../src/app/net';
import { readSettings, writeSetting } from '../../src/app/settings';
import { fakeChrome, json, type FakeChrome } from './support';

let chrome: FakeChrome;
let copies = 0;
const held: HeldLock[] = [];
const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  chrome = fakeChrome();
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
});

afterEach(async () => {
  for (const lock of held.splice(0)) {
    lock.release();
    await lock.freed();
  }
  vi.unstubAllGlobals();
});

async function openWindow(): Promise<typeof Net> {
  copies += 1;
  return (await import(/* @vite-ignore */ `/src/app/net.ts?window=${copies}`)) as typeof Net;
}

const HOST = 'shop.example';
const URL = `https://${HOST}/products.json`;
const answer = (status: number, headers: Record<string, string> = {}): Response =>
  new Response('{"products":[]}', {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

describe('a request to the store', () => {
  it('[D36] holds one of the store’s request slots while it is out', async () => {
    const { storeRequest } = await openWindow();
    fetched.mockImplementation(async () => {
      expect(await tryHold(`req:${HOST}:0`)).toBeNull();
      return answer(200);
    });
    expect(await storeRequest(URL, { expect: 'json' })).toEqual(json({ products: [] }));
    expect(fetched).toHaveBeenCalledOnce();
    const free = await tryHold(`req:${HOST}:0`);
    expect(free).not.toBeNull();
    if (free !== null) held.push(free);
  });

  it('[D36] stopped while it waits for a slot, it is never sent', async () => {
    const { storeRequest } = await openWindow();
    for (let slot = 0; slot < 4; slot += 1) {
      const lock = await tryHold(`req:${HOST}:${slot}`);
      if (lock !== null) held.push(lock);
    }
    const stop = new AbortController();
    const waiting = storeRequest(URL, { expect: 'json', signal: stop.signal });
    await new Promise((resolve) => setTimeout(resolve, 30));
    stop.abort();
    expect(await waiting).toEqual({ kind: 'cancelled' });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('[F5] waits as long as the store asks, then asks again', async () => {
    const { storeRequest } = await openWindow();
    fetched.mockResolvedValueOnce(answer(429, { 'retry-after': '1' }));
    fetched.mockResolvedValueOnce(answer(200));
    const onWait = vi.fn();
    const from = Date.now();
    expect(await storeRequest(URL, { expect: 'json', onWait })).toMatchObject({ kind: 'json' });
    expect(Date.now() - from).toBeGreaterThanOrEqual(950);
    expect(onWait).toHaveBeenCalledWith('limited', expect.any(Number));
  });

  it('[F5] a wait can be stopped; one of more than five minutes isn’t waited out', async () => {
    const { storeRequest } = await openWindow();
    fetched.mockResolvedValueOnce(answer(429, { 'retry-after': '200' }));
    const stop = new AbortController();
    const onWait = (): void => void setTimeout(() => stop.abort(), 10);
    expect(await storeRequest(URL, { expect: 'json', signal: stop.signal, onWait })).toEqual({
      kind: 'cancelled',
    });
    // Already stopped: the wait still due doesn't start.
    expect(await storeRequest(URL, { expect: 'json', signal: stop.signal })).toEqual({
      kind: 'cancelled',
    });
    fetched.mockResolvedValueOnce(answer(429, { 'retry-after': '900' }));
    expect(await storeRequest('https://other.example/', { expect: 'json' })).toMatchObject({
      kind: 'paused',
    });
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});

describe('how many requests at once (SRS F14, R254)', () => {
  it('[F14] the setting, or the lowest a running job started with', async () => {
    const { limiterOf, pinCeiling } = await openWindow();
    const limiter = await limiterOf(HOST);
    const ceiling = (expected: number) => vi.waitFor(() => expect(limiter.ceiling).toBe(expected));
    await ceiling(4);
    const first = pinCeiling(HOST, 3);
    const second = pinCeiling(HOST, 1);
    await ceiling(1);
    second();
    await ceiling(3);
    // Letting go twice doesn't let go of another job's.
    second();
    await writeSetting('storeConcurrency', 2);
    await ceiling(2);
    await writeSetting('storeConcurrency', 4);
    await ceiling(3);
    first();
    await ceiling(4);
    pinCeiling('unread.example', 1)();
  });

  it('[F9] Shopify’s image host has a limiter of its own; a store’s own address uses the store’s', async () => {
    const { limiterOf, asOtherSite, concurrencyFor } = await openWindow();
    const cdn = await limiterOf('cdn.shopify.com');
    expect(await limiterOf('cdn.shopify.com')).toBe(cdn);
    expect(cdn.ceiling).toBe(6);
    const store = await limiterOf(HOST);
    expect(store).not.toBe(cdn);
    expect(await limiterOf(HOST)).toBe(store);
    // Each follows its own setting (F14).
    // Another site images are read from has a setting, and a limit, of its own (F11).
    asOtherSite('img.example');
    const other = await limiterOf('img.example');
    expect(other.ceiling).toBe(4);
    await writeSetting('otherSiteConcurrency', 1);
    await vi.waitFor(() => expect(other.ceiling).toBe(1));
    // A store stays one, whatever a job says of it.
    asOtherSite(HOST);
    expect(concurrencyFor(HOST, await readSettings())).toBe(store.ceiling);
    await writeSetting('cdnConcurrency', 2);
    await vi.waitFor(() => expect(cdn.ceiling).toBe(2));
    expect(store.ceiling).toBe(4);
  });

  it('[D36] slowed down in one window, every window slows down', async () => {
    const [one, two] = [await openWindow(), await openWindow()];
    const other = await two.limiterOf(HOST);
    const before = other.target;
    fetched.mockResolvedValueOnce(answer(429, { 'retry-after': '900' }));
    await one.storeRequest(URL, { expect: 'json' });
    await vi.waitFor(() => expect(other.waitUntil).toBeGreaterThan(Date.now()));
    expect(other.target).toBeLessThan(before);
    // A window opened later reads it from the session's memory.
    expect(chrome.session.has(`limits:${HOST}`)).toBe(true);
    const later = await (await openWindow()).limiterOf(HOST);
    expect(later.waitUntil).toBe(other.waitUntil);
  });
});
