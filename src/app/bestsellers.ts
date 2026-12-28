// The store's best-selling order (SRS F7b; docs/DESIGN.md §6.5): its page of all products, sorted by
// best-selling, read only when the user asks, one page for each press. Shopify's own robots rules keep
// crawlers off sorted pages, so nothing here reads several in a row. The order is kept for that store
// while the panel is open (P4): it is no job, and nothing is saved (V493).
import {
  bestSellingUrl,
  readRanking,
  type ListingPage,
  type RankedBy,
  type Ranking,
} from '../core/shopify/bestsellers';
import type { Outcome } from '../core/net/limiter';
import { STORE_CHECKS_KEPT } from '../shared/limits';
import { storeRequest } from './net';
import { missedReason, type MissedReason } from './other-pages';

export type RankingMissed =
  | Exclude<MissedReason, 'no-link'>
  /** The page came, and neither its data nor its links name a product. */
  | 'no-products';

export interface FoundRanking extends Ranking {
  /** Pages read, and when the last one was. */
  pages: number;
  at: number;
  /** How many products the first page listed: about what another one adds. */
  perPage: number;
  /** The last page added nothing: that is all the store lists. */
  end: boolean;
}

export interface BestsellersState {
  found: FoundRanking | null;
  /** Why the last page asked for wasn't read. */
  missed: RankingMissed | null;
  /** A page is being read now; `wait`: why nothing is happening for the moment. */
  reading: { wait: 'limited' | 'retry' | null } | null;
}

export interface BestsellersDeps {
  /** The panel's HTML parser (§6.5, D28). */
  parseListing(html: string, url: string): ListingPage;
  /** Whether the click's access to the store has ended (§12.3). */
  accessEnded(origin: string): boolean;
}

/** These say the store has no such page: asking again would say the same (F7b: hide it, and why). */
const NOT_OFFERED: ReadonlySet<RankingMissed> = new Set(['redirected', 'not-there', 'no-products']);
export const isOffered = ({ found, missed }: BestsellersState): boolean =>
  found !== null || missed === null || !NOT_OFFERED.has(missed);

/** One store's order, under one market's prefix. */
export class Bestsellers {
  private current: BestsellersState = { found: null, missed: null, reading: null };
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly origin: string,
    /** The viewing prefix (D66). */
    private readonly root: string,
  ) {}

  readonly state = (): BestsellersState => this.current;

  readonly follow = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The user asked: the first page, or the next one. True if it was read. */
  async read(deps: BestsellersDeps): Promise<boolean> {
    const { reading, found } = this.current;
    if (reading !== null || found?.end === true) return false;
    this.change({ reading: { wait: null } });
    const url = bestSellingUrl(this.origin, this.root, (found?.pages ?? 0) + 1);
    let missed: RankingMissed | null = 'failed';
    try {
      const outcome = await storeRequest(url, {
        expect: 'html',
        accessEnded: () => deps.accessEnded(this.origin),
        onWait: (wait) => this.change({ reading: { wait } }),
      });
      missed = this.take(outcome, url, deps);
    } finally {
      this.change({ missed, reading: null });
    }
    return missed === null;
  }

  private take(outcome: Outcome, url: string, deps: BestsellersDeps): RankingMissed | null {
    if (outcome.kind !== 'html') {
      return outcome.kind === 'cancelled' ? 'failed' : missedReason(outcome);
    }
    const { found } = this.current;
    const { by, keys } = readRanking(deps.parseListing(outcome.text, url), this.origin, found?.by);
    if (found === null && keys.length === 0) return 'no-products';
    this.change({ found: added(found, by, keys) });
    return null;
  }

  private change(change: Partial<BestsellersState>): void {
    this.current = { ...this.current, ...change };
    for (const listener of this.listeners) listener();
  }
}

/** A store that takes no notice of the page number answers with the same products: that is the end. */
function added(before: FoundRanking | null, by: RankedBy, keys: readonly string[]): FoundRanking {
  const at = Date.now();
  if (before === null) {
    return { by, keys, pages: 1, at, perPage: keys.length, end: false };
  }
  const all = [...new Set([...before.keys, ...keys])];
  return {
    ...before,
    keys: all,
    pages: before.pages + 1,
    at,
    end: all.length === before.keys.length,
  };
}

const kept = new Map<string, Bestsellers>();

export function bestsellersOf(origin: string, root: string): Bestsellers {
  const key = `${origin}${root}`;
  const known = kept.get(key) ?? new Bestsellers(origin, root);
  kept.delete(key);
  kept.set(key, known);
  for (const oldest of kept.keys()) {
    if (kept.size <= STORE_CHECKS_KEPT) break;
    kept.delete(oldest);
  }
  return known;
}
