// Turns for the panel's image loads (SRS F7 thumbnails; docs/DESIGN.md §9.8, V65). The browser
// loads an `<img>` by itself, outside the request limiter (§5.4): scrolling fast through 25,000
// products would fire hundreds of requests, and a store's "slow down" would go unseen. So the
// panel hands out turns instead:
// - none while the list is scrolling — a turn starts once it has been still for 150 ms;
// - no more loads at once from a host than its limiter allows, and none while the host has asked
//   us to wait (a 429's `Retry-After`);
// - an image whose row leaves the screen before its turn gives its place up.
// Pure: the clock and the timer are passed in, so the rules are tested without waiting.
import { IMAGE_SCROLL_QUIET_MS } from '../../shared/limits';

/** What a host allows now: loads at once, and the time before which none may start. */
export interface HostAllowance {
  target: number;
  waitUntil: number;
}

export interface ImageQueueDeps {
  now(): number;
  /** Runs `run` once after `ms`; returns a function that cancels it. */
  later(run: () => void, ms: number): () => void;
  allowance(host: string): HostAllowance;
  quietMs?: number;
}

interface Entry {
  host: string;
  start: () => void;
  state: 'waiting' | 'loading' | 'done';
}

export class ImageQueue {
  private readonly waiting: Entry[] = [];
  private readonly loading = new Map<string, number>();
  private readonly quietMs: number;
  private quietUntil = 0;
  private cancelTimer: (() => void) | null = null;
  private timerAt = Infinity;
  private pumping = false;
  private pumpAgain = false;

  constructor(private readonly deps: ImageQueueDeps) {
    this.quietMs = deps.quietMs ?? IMAGE_SCROLL_QUIET_MS;
  }

  /**
   * Asks for a turn to load an image from `host`; `start` is called when the load may begin.
   * The returned function ends the turn: before it started, the image gives its place up; after,
   * its load is over (loaded, failed, or its row left the screen). Calling it again does nothing.
   */
  take(host: string, start: () => void): () => void {
    const entry: Entry = { host, start, state: 'waiting' };
    this.waiting.push(entry);
    this.pump();
    return () => this.end(entry);
  }

  /** The list scrolled: no turn starts until it has been still for a moment. */
  scrolled(): void {
    this.quietUntil = this.deps.now() + this.quietMs;
    this.wakeAt(this.quietUntil);
  }

  /** Loads under way from `host`, for tests and the diagnostics of a slow list. */
  loadingFrom(host: string): number {
    return this.loading.get(host) ?? 0;
  }

  /** Images waiting for a turn. */
  get waitingCount(): number {
    return this.waiting.length;
  }

  private end(entry: Entry): void {
    if (entry.state === 'done') return;
    if (entry.state === 'waiting') {
      const index = this.waiting.indexOf(entry);
      if (index >= 0) this.waiting.splice(index, 1);
    } else {
      const busy = (this.loading.get(entry.host) ?? 1) - 1;
      if (busy <= 0) this.loading.delete(entry.host);
      else this.loading.set(entry.host, busy);
    }
    entry.state = 'done';
    this.pump();
  }

  private pump(): void {
    // A `start` that ends its own turn at once calls back in here: the loop below runs again.
    if (this.pumping) {
      this.pumpAgain = true;
      return;
    }
    this.pumping = true;
    try {
      do {
        this.pumpAgain = false;
        this.handOut();
      } while (this.pumpAgain);
    } finally {
      this.pumping = false;
    }
  }

  private handOut(): void {
    const now = this.deps.now();
    if (now < this.quietUntil) {
      this.wakeAt(this.quietUntil);
      return;
    }
    let nextAt = Infinity;
    for (const entry of [...this.waiting]) {
      if (entry.state !== 'waiting') continue;
      const { target, waitUntil } = this.deps.allowance(entry.host);
      if (waitUntil > now) {
        nextAt = Math.min(nextAt, waitUntil);
        continue;
      }
      const busy = this.loading.get(entry.host) ?? 0;
      if (busy >= Math.max(1, Math.floor(target))) continue;
      this.waiting.splice(this.waiting.indexOf(entry), 1);
      entry.state = 'loading';
      this.loading.set(entry.host, busy + 1);
      entry.start();
    }
    if (nextAt < Infinity) this.wakeAt(nextAt);
  }

  /** One timer at a time, for the earliest moment something may start. */
  private wakeAt(at: number): void {
    if (this.cancelTimer !== null && this.timerAt <= at) return;
    this.cancelTimer?.();
    this.timerAt = at;
    this.cancelTimer = this.deps.later(
      () => {
        this.cancelTimer = null;
        this.timerAt = Infinity;
        this.pump();
      },
      Math.max(0, at - this.deps.now()),
    );
  }
}
