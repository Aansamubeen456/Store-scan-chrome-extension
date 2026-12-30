// Requests to the connected store, through its shared limiter (docs/DESIGN.md §5.2, §5.4; SRS F5
// "shared limiter"). One limiter per host in this panel; its lowered target and its wait after a
// 429 are shared with every window, and each request holds one of the host's slot locks.
//
// A host's ceiling is the lowest of the current setting and the settings pinned by the jobs running
// on it (F14, R254, V220): a lowered setting applies at once, a raised one from the next job.
import { readAnswer } from '../core/net/answer';
import { HostLimiter, limitedRequest, withRequestSlot, type Outcome } from '../core/net/limiter';
import { request, type Expect } from '../core/net/request';
import { storeConcurrency, type Settings } from '../core/settings/schema';
import { SHOPIFY_IMAGE_CDN } from '../core/shopify/images';
import { followHostLimits, readHostLimits, shareHostLimits } from '../platform/limits';
import { isOnline } from '../platform/online';
import { followSettings, readSettings } from './settings';

const limiters = new Map<string, Promise<HostLimiter>>();
let followingOthers = false;
/** The current settings, once read; followed while the panel is open. */
let setting: Promise<Settings> | null = null;
/** The settings pinned by running jobs, per host. */
const pins = new Map<string, number[]>();

function currentSetting(): Promise<Settings> {
  if (setting === null) {
    setting = readSettings();
    followSettings((settings) => {
      setting = Promise.resolve(settings);
      for (const host of limiters.keys()) void applyCeiling(host);
    });
  }
  return setting;
}

/** Hosts of images on other sites (F11): each its own limiter, gentler than a store's. */
const otherSites = new Set<string>();

/** From now on this host is asked as "another site" (§5.4), unless it already is a store here. */
export function asOtherSite(host: string): void {
  if (!limiters.has(host)) otherSites.add(host);
}

/** What a host's setting allows (F14): Shopify's image CDN and other sites have their own. */
export function concurrencyFor(host: string, settings: Settings): number {
  if (host === SHOPIFY_IMAGE_CDN) return settings.cdnConcurrency;
  return otherSites.has(host) ? settings.otherSiteConcurrency : storeConcurrency(settings);
}

async function ceilingOf(host: string): Promise<number> {
  return Math.min(concurrencyFor(host, await currentSetting()), ...(pins.get(host) ?? []));
}

async function applyCeiling(host: string): Promise<void> {
  const limiter = await limiters.get(host);
  limiter?.setCeiling(await ceilingOf(host));
}

/**
 * A running job pins the setting it started with on a host it asks, until the returned function is
 * called (V220).
 */
export function pinCeiling(host: string, ceiling: number): () => void {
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

/**
 * A host's limiter (§5.4, §9.8): Shopify's image CDN has its own, up to 6 at once (SRS F9); so has
 * another site an image job asks (F11). Any other host — the store, its own `/cdn/shop/` address
 * included — is the store's kind.
 */
export function limiterOf(host: string): Promise<HostLimiter> {
  let limiter = limiters.get(host);
  if (limiter === undefined) {
    limiter = (async () => {
      const kind = host === SHOPIFY_IMAGE_CDN ? 'cdn' : otherSites.has(host) ? 'other' : 'store';
      const created = new HostLimiter(kind, await ceilingOf(host));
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
  /** Fewer bytes than the usual limit (F14 "Ask before a file larger than"). */
  maxBytes?: number;
  /** The reader's shape check (§6.7). */
  accept?(value: unknown): boolean;
  /** GraphQL's `THROTTLED` inside a 200: treated like a 429 (§6.3). */
  throttled?(value: unknown): boolean;
  /** One try, whatever goes wrong (R209). */
  once?: boolean;
  onWait?(reason: 'limited' | 'retry', until: number): void;
  /** A job's requests: whether the click's access to the store has ended (§12.3). */
  accessEnded?(): boolean;
}

/**
 * A request to the connected store's own host, or for a product's image to Shopify's CDN: each
 * through its host's limiter. Never throws.
 */
export async function storeRequest(url: string, options: StoreRequestOptions): Promise<Outcome> {
  const { signal } = options;
  const host = new URL(url).host;
  const limiter = await limiterOf(host);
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
              await request(url, {
                expect: options.expect,
                jsonBody: options.jsonBody,
                maxBytes: options.maxBytes,
                signal,
              }),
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
    once: options.once,
    onWait: options.onWait,
    now: Date.now,
    sleep: (ms) => sleep(ms, signal),
    random: Math.random,
    online: isOnline,
    accessEnded: options.accessEnded,
    share: (limits) => shareHostLimits(host, limits),
  });
}
