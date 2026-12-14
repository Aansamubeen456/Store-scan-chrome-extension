// Requests to the connected store, through its shared limiter (docs/DESIGN.md §5.2, §5.4; SRS F5
// "shared limiter"). One limiter per host in this panel; its lowered target and its wait after a
// 429 are shared with every window, and each request holds one of the host's slot locks.
import { readAnswer } from '../core/net/answer';
import { HostLimiter, limitedRequest, withRequestSlot, type Outcome } from '../core/net/limiter';
import { request, type Expect } from '../core/net/request';
import { storeConcurrency } from '../core/settings/schema';
import { followHostLimits, readHostLimits, shareHostLimits } from '../platform/limits';
import { isOnline } from '../platform/online';
import { readSettings } from './settings';

const limiters = new Map<string, Promise<HostLimiter>>();
let followingOthers = false;

function storeLimiter(host: string): Promise<HostLimiter> {
  let limiter = limiters.get(host);
  if (limiter === undefined) {
    limiter = (async () => {
      // The user's setting is read when the limiter is made (F14; a changed setting applies to
      // the next panel — jobs in M2 follow settings as they change).
      const created = new HostLimiter('store', storeConcurrency(await readSettings()));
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
  signal?: AbortSignal;
  /** The reader's shape check (§6.7). */
  accept?(value: unknown): boolean;
  onWait?(reason: 'limited' | 'retry', until: number): void;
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
              await request(url, { expect: options.expect, signal }),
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
    onWait: options.onWait,
    now: Date.now,
    sleep: (ms) => sleep(ms, signal),
    random: Math.random,
    online: isOnline,
    share: (limits) => shareHostLimits(host, limits),
  });
}
