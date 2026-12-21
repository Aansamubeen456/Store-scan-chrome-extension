// Requests to the connected store, through its shared limiter (docs/DESIGN.md §5.2, §5.4; SRS F5
// "shared limiter"). One limiter per host in this panel; its lowered target and its wait after a
// 429 are shared with every window, and each request holds one of the host's slot locks.
//
// A host's ceiling is the lowest of the current setting and the settings pinned by the jobs running
// on it (F14, R254, V220): a lowered setting applies at once, a raised one from the next job.
import { readAnswer } from '../core/net/answer';
import { HostLimiter, limitedRequest, withRequestSlot, type Outcome } from '../core/net/limiter';
import { request, type Expect } from '../core/net/request';
import { storeConcurrency } from '../core/settings/schema';
import { SHOPIFY_IMAGE_CDN } from '../core/shopify/images';
import { followHostLimits, readHostLimits, shareHostLimits } from '../platform/limits';
import { isOnline } from '../platform/online';
import { followSettings, readSettings } from './settings';

const limiters = new Map<string, Promise<HostLimiter>>();
let followingOthers = false;
/** The current setting, once read; followed while the panel is open. */
let setting: Promise<number> | null = null;
/** The settings pinned by running jobs, per host. */
const pins = new Map<string, number[]>();

function currentSetting(): Promise<number> {
  if (setting === null) {
    setting = readSettings().then(storeConcurrency);
    followSettings((settings) => {
      setting = Promise.resolve(storeConcurrency(settings));
      for (const host of limiters.keys()) void applyCeiling(host);
    });
  }
  return setting;
}

async function ceilingOf(host: string): Promise<number> {
  return Math.min(await currentSetting(), ...(pins.get(host) ?? []));
}

async function applyCeiling(host: string): Promise<void> {
  const limiter = await limiters.get(host);
  limiter?.setCeiling(await ceilingOf(host));
}

/**
 * A running job pins the setting it started with on its store's host, until the returned function
 * is called (V220).
 */
export function pinStoreCeiling(host: string, ceiling: number): () => void {
  pins.set(host, [...(pins.get(host) ?? []), ceiling]);
  void applyCeiling(host);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = [...(pins.get(host) ?? [])];
    left.splice(left.indexOf(ceiling), 1);
    if (left.length === 0) pins.delete(host);
    else pins.set(host, left);
    void applyCeiling(host);
  };
}

function storeLimiter(host: string): Promise<HostLimiter> {
  let limiter = limiters.get(host);
  if (limiter === undefined) {
    limiter = (async () => {
      const created = new HostLimiter('store', await ceilingOf(host));
      const shared = await readHostLimits(host);
      if (shared !== null) created.merge(shared);
      return created;
    })();
    limiters.set(host, limiter);
  }
  if (!followingOthers) {
    followingOthers = true;
    followHostLimits((other, limits) => void limiters.get(other)?.then((l) => l.merge(limits)));
  }
  return limiter;
}

let cdnLimiter: HostLimiter | null = null;

/**
 * The limiter an image host's loads follow (§5.4, §9.8): Shopify's image CDN has its own, up to 6
 * at once (SRS F9); any other host — the store's own `/cdn/shop/` address — the store's.
 */
export function imageLimiter(host: string): Promise<HostLimiter> {
  if (host === SHOPIFY_IMAGE_CDN) {
    cdnLimiter ??= new HostLimiter('cdn');
    return Promise.resolve(cdnLimiter);
  }
  return storeLimiter(host);
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) return resolve(false);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface StoreRequestOptions {
  expect: Expect;
  /** A Storefront GraphQL query, sent with POST (§6.3). */
  jsonBody?: string;
  signal?: AbortSignal;
  /** The reader's shape check (§6.7). */
  accept?(value: unknown): boolean;
  /** GraphQL's `THROTTLED` inside a 200: treated like a 429 (§6.3). */
  throttled?(value: unknown): boolean;
  onWait?(reason: 'limited' | 'retry', until: number): void;
  /** A job's requests: whether the click's access to the store has ended (§12.3). */
  accessEnded?(): boolean;
}

/** A request to the connected store's own host. Never throws. */
export async function storeRequest(url: string, options: StoreRequestOptions): Promise<Outcome> {
  const { signal } = options;
  const host = new URL(url).host;
  const limiter = await storeLimiter(host);
  return limitedRequest({
    limiter,
    attempt: async () => {
      try {
        return await withRequestSlot(
          navigator.locks,
          host,
          limiter.target,
          async () =>
            readAnswer(
              await request(url, { expect: options.expect, jsonBody: options.jsonBody, signal }),
              Date.now(),
              options.expect,
            ),
          signal,
        );
      } catch {
        // Only waiting for a slot can throw: the request was cancelled meanwhile.
        return { kind: 'cancelled' };
      }
    },
    accept: options.accept,
    throttled: options.throttled,
    onWait: options.onWait,
    now: Date.now,
    sleep: (ms) => sleep(ms, signal),
    random: Math.random,
    online: isOnline,
    accessEnded: options.accessEnded,
    share: (limits) => shareHostLimits(host, limits),
  });
}
