// The polite limiter, one per host (docs/DESIGN.md §5.4, §5.2; SRS F5, P4). It decides how many
// requests may be in flight, how long to wait after a 429, when to stop waiting and pause, and how
// often to retry a server error or a network error. Clocks, sleeping and locks are passed in, so
// the rules are tested without waiting (and run unchanged in a worker).
import {
  BACKOFF_FIRST_MS,
  BACKOFF_JITTER,
  BACKOFF_MAX_MS,
  CDN_REQUESTS_MAX,
  CDN_REQUESTS_START,
  LIMITED_IN_A_ROW_MAX,
  LIMITER_GROWTH_AFTER,
  OTHER_REQUESTS_MAX,
  OTHER_REQUESTS_START,
  RETRIES_MAX,
  RETRY_AFTER_DEFAULT_MS,
  RETRY_AFTER_PAUSE_MS,
  STORE_REQUESTS_MAX,
  STORE_REQUESTS_START,
} from '../../shared/limits';
import type { Answer } from './answer';

/** §5.4's three limiters: the connected store, Shopify's CDN, each other host. */
export type LimiterKind = 'store' | 'cdn' | 'other';

const START: Record<LimiterKind, number> = {
  store: STORE_REQUESTS_START,
  cdn: CDN_REQUESTS_START,
  other: OTHER_REQUESTS_START,
};
export const HARD_MAX: Record<LimiterKind, number> = {
  store: STORE_REQUESTS_MAX,
  cdn: CDN_REQUESTS_MAX,
  other: OTHER_REQUESTS_MAX,
};

const clampCeiling = (kind: LimiterKind, ceiling: number): number =>
  Math.max(1, Math.min(HARD_MAX[kind], Math.floor(ceiling)));

/** What every window must respect for a host after a 429: shared between panels (§5.2). */
export interface SharedHostLimits {
  target: number;
  waitUntil: number;
}

export type LimitedDecision = { kind: 'wait'; until: number } | { kind: 'pause'; until: number };

export class HostLimiter {
  private readonly kind: LimiterKind;
  private max: number;
  target: number;
  waitUntil = 0;
  private successes = 0;
  private limitedInARow = 0;

  /** `ceiling`: the user's setting (F14), never above the hard maximum. */
  constructor(kind: LimiterKind, ceiling: number = HARD_MAX[kind]) {
    this.kind = kind;
    this.max = clampCeiling(kind, ceiling);
    this.target = Math.min(START[kind], this.max);
  }

  get ceiling(): number {
    return this.max;
  }

  /**
   * A changed ceiling (F14, R254): a lower one applies at once, to requests already waiting too; a
   * higher one only lets the target grow again with successes.
   */
  setCeiling(ceiling: number): void {
    this.max = clampCeiling(this.kind, ceiling);
    this.target = Math.min(this.target, this.max);
  }

  /** +1 after 20 successes in a row, up to the ceiling. */
  succeeded(): void {
    this.limitedInARow = 0;
    this.successes += 1;
    if (this.successes >= LIMITER_GROWTH_AFTER) {
      this.successes = 0;
      this.target = Math.min(this.target + 1, this.max);
    }
  }

  /**
   * A 429: halve (at least 1) and wait for `Retry-After`. A wait over 5 minutes, or the third 429 in
   * a row while already at one request at a time, pauses instead.
   */
  limited(retryAfterMs: number, now: number): LimitedDecision {
    const atOne = this.target === 1;
    this.successes = 0;
    this.target = Math.max(1, Math.floor(this.target / 2));
    this.limitedInARow = atOne ? this.limitedInARow + 1 : 0;
    const until = now + Math.max(0, retryAfterMs);
    this.waitUntil = Math.max(this.waitUntil, until);
    const pause = retryAfterMs > RETRY_AFTER_PAUSE_MS || this.limitedInARow >= LIMITED_IN_A_ROW_MAX;
    return { kind: pause ? 'pause' : 'wait', until: this.waitUntil };
  }

  shared(): SharedHostLimits {
    return { target: this.target, waitUntil: this.waitUntil };
  }

  /** Another window's 429: the lower target and the later wait win. */
  merge(other: SharedHostLimits): void {
    this.target = Math.max(1, Math.min(this.target, Math.floor(other.target)));
    this.waitUntil = Math.max(this.waitUntil, other.waitUntil);
  }
}

/** 1, 2, 4 … 60 s, ±20 %. `retry` counts from 1. */
export function backoffMs(retry: number, random: () => number): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** (retry - 1));
  return Math.round(base * (1 + (random() * 2 - 1) * BACKOFF_JITTER));
}

/** How a request ended once the limiter's rules are spent. */
export type Outcome =
  | Answer
  /** A long wait from the host, or 429s that don't clear: stop, resume at `until` (§5.4). */
  | { kind: 'paused'; until: number }
  /** Chrome says the computer is offline: retries aren't used up (§5.4). */
  | { kind: 'offline' }
  /** The click's access to the store has ended: a failed request means that, not a network fault (§12.3). */
  | { kind: 'access-ended' }
  /** Server errors, network errors or timeouts, five retries later. */
  | { kind: 'failed'; last: 'server-error' | 'network-error' | 'timeout' };

export interface LimitedRequestDeps {
  limiter: HostLimiter;
  /** One request, run while holding one of the host's request slots (§5.2). */
  attempt(): Promise<Answer>;
  /** False for a JSON answer of the wrong shape: retried once, then "unexpected answer" (§5.4). */
  accept?(value: unknown): boolean;
  /** True for a JSON answer that is the host's "slow down" inside a 200 (GraphQL `THROTTLED`, §6.3). */
  throttled?(value: unknown): boolean;
  now(): number;
  /** One try: a failure isn't asked about again (a headless store's Storefront API, R209). */
  once?: boolean;
  /** Resolves false if the request was cancelled while waiting. */
  sleep(ms: number): Promise<boolean>;
  random(): number;
  online(): boolean;
  /** Whether the click's access to this store has ended (§12.3); absent → never. */
  accessEnded?(): boolean;
  /** Tells every window about a 429 (§5.2). */
  share?(limits: SharedHostLimits): void;
  /** Before each wait: the host asked us to wait, or a failed request is about to be retried. */
  onWait?(reason: 'limited' | 'retry', until: number): void;
}

export async function limitedRequest(deps: LimitedRequestDeps): Promise<Outcome> {
  const { limiter } = deps;
  let retries = 0;
  let retriedUnexpected = false;
  for (;;) {
    const wait = limiter.waitUntil - deps.now();
    if (wait > 0) {
      deps.onWait?.('limited', limiter.waitUntil);
      if (!(await deps.sleep(wait))) return { kind: 'cancelled' };
    }

    let answer = await deps.attempt();
    if (answer.kind === 'json' && deps.throttled?.(answer.value) === true) {
      answer = { kind: 'rate-limited', retryAfterMs: RETRY_AFTER_DEFAULT_MS };
    } else if (answer.kind === 'json' && deps.accept !== undefined && !deps.accept(answer.value)) {
      answer = { kind: 'unexpected-answer' };
    }
    switch (answer.kind) {
      case 'rate-limited': {
        const decision = limiter.limited(answer.retryAfterMs, deps.now());
        deps.share?.(limiter.shared());
        if (decision.kind === 'pause') return { kind: 'paused', until: decision.until };
        continue;
      }
      case 'server-error':
      case 'network-error':
      case 'timeout': {
        if (!deps.online()) return { kind: 'offline' };
        if (answer.kind === 'network-error' && deps.accessEnded?.() === true) {
          return { kind: 'access-ended' };
        }
        retries += 1;
        if (retries > RETRIES_MAX || deps.once === true)
          return { kind: 'failed', last: answer.kind };
        const delay = backoffMs(retries, deps.random);
        deps.onWait?.('retry', deps.now() + delay);
        if (!(await deps.sleep(delay))) return { kind: 'cancelled' };
        continue;
      }
      case 'unexpected-answer':
      case 'unexpected-page':
        if (!retriedUnexpected && deps.once !== true) {
          retriedUnexpected = true;
          continue;
        }
        return answer;
      case 'json':
      case 'html':
      case 'xml':
      case 'image':
      case 'image-file':
      case 'not-available':
        limiter.succeeded();
        return answer;
      default:
        return answer;
    }
  }
}

/**
 * Runs `work` holding one of the host's request slots, `req:<host>:<n>` with n below the current
 * target (§5.2): a free one if any, otherwise waits in Chrome's lock queue for one. Slot names never
 * reach the hard maximum, so every window together stays under it.
 */
export async function withRequestSlot<T>(
  locks: LockManager,
  host: string,
  target: number,
  work: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const slots = Math.max(1, target);
  for (let n = 0; n < slots; n += 1) {
    let ran = false;
    const result = await locks.request(`req:${host}:${n}`, { ifAvailable: true }, async (lock) => {
      if (lock === null) return undefined;
      ran = true;
      return work();
    });
    if (ran) return result as T;
  }
  const n = Math.floor(Math.random() * slots);
  return locks.request(`req:${host}:${n}`, signal === undefined ? {} : { signal }, work);
}
