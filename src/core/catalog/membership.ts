// Which products each collection holds, in its order (SRS F6 step 4, F7 collection filter and
// "Collection order"; docs/DESIGN.md §5.1, §7.2; D77). A `membership` job reads the collection
// list, then every listed collection's `products.json`, one request at a time, and saves only
// membership rows — collection, product, position — on its own collection-list snapshot. It
// copies no product data, so it needs no currency and asks no `/cart.js` (R282).
//
// Pure: `app/membership.ts` makes the requests; this module decides what each answer adds, when
// the user must be asked first (more than 50 requests, the fallback cost rule), and the report.
// Each collection follows the catalog's paging rules (F5 step 2, D71): a short page ends it, a
// page adding no new id means paging was ignored, page 100 is the cap, two failed pages in a row
// end it. A 404 on its first page means "not published to the online store": no members, no gap.
// Two collections in a row whose first page fails stop the run: the store isn't serving them.
import { PRODUCTS_PAGE_SIZE, PRODUCTS_PAGES_MAX } from '../../shared/limits';
import { CURSOR_VERSIONS, type JobCursor } from '../jobs/job';
import {
  firstListCursor,
  readListCursor,
  type CollectionsListCursor,
  type CollectionsListReport,
} from './collections';
import type { FallbackAsk } from './asking';
import type { PageFailure } from './load';

/** Why a collection's members weren't all read. */
export type MembershipGapReason =
  | PageFailure
  /** Page 100 was full: there may be more than 25,000 members. */
  | 'page-cap'
  /** A page added no new product: the store ignored `page=`. */
  | 'ignored-paging'
  /** The run stopped while reading it. */
  | 'stopped';

export interface MembershipGap {
  collectionId: string;
  handle: string;
  reason: MembershipGapReason;
}

/** Why the run stopped before going through every collection. */
export type MembershipStop =
  /** A password page, a challenge or a 430 (S5, S6). */
  | 'stopped-by-store'
  /** A plain 403 (§5.4). */
  | 'refused'
  /** Products listed but none usable: Shopify's format changed (§6.7). */
  | 'format-changed'
  /** Two collections in a row couldn't be read at all. */
  | 'pages-failing';

/** What the run needs of each listed collection. */
export interface MemberCollection {
  collectionId: string;
  handle: string;
  /** `products_count`: plans the estimate only, never trusted (F6 step 1). */
  productsCountReported?: number;
}

export interface MembershipCursor extends JobCursor {
  v: number;
  /** `list`: reading `collections.json`; `members`: each collection's products. */
  phase: 'list' | 'members';
  list: CollectionsListCursor;
  /** Members phase: the list index of the collection being read. */
  at: number;
  /** Its next page. */
  page: number;
  /** Its members saved so far: the next one's position. */
  position: number;
  /** Its pages that failed after the limiter's retries. */
  failedPages: { page: number; reason: PageFailure }[];
  /** Membership rows saved in all. */
  members: number;
  /** Collections read to their last page with no page missing. */
  read: number;
  /** Collections whose products answered 404: not published to the online store (F6). */
  notPublished: number;
  gaps: MembershipGap[];
  /** Collections in a row whose first page failed. */
  failedInARow: number;
  /** Requests made, retries not counted: the cost rule counts these. */
  requests: number;
  waitedMs: number;
  /** The user agreed to go past 50 requests. */
  approved: boolean;
  /** Paused for that agreement: what the rest needs, as estimated then. */
  ask: FallbackAsk | null;
  stop: MembershipStop | null;
}

export function firstMembershipCursor(): MembershipCursor {
  return {
    v: CURSOR_VERSIONS.membership,
    phase: 'list',
    list: firstListCursor(),
    at: 0,
    page: 1,
    position: 0,
    failedPages: [],
    members: 0,
    read: 0,
    notPublished: 0,
    gaps: [],
    failedInARow: 0,
    requests: 0,
    waitedMs: 0,
    approved: false,
    ask: null,
    stop: null,
  };
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Reads a saved cursor back; null if it isn't one this version wrote. */
export function readMembershipCursor(value: JobCursor | null): MembershipCursor | null {
  if (value === null || value.v !== CURSOR_VERSIONS.membership) return null;
  const cursor = value as Partial<MembershipCursor>;
  if (cursor.phase !== 'list' && cursor.phase !== 'members') return null;
  if (readListCursor((cursor.list ?? null) as JobCursor | null) === null) return null;
  const counts = [
    cursor.at,
    cursor.page,
    cursor.position,
    cursor.members,
    cursor.read,
    cursor.notPublished,
    cursor.failedInARow,
    cursor.requests,
    cursor.waitedMs,
  ];
  if (!counts.every(isCount) || !Array.isArray(cursor.failedPages) || !Array.isArray(cursor.gaps)) {
    return null;
  }
  return value as MembershipCursor;
}

/** The list is read: the members phase starts with the first collection. */
export function startMembers(
  cursor: MembershipCursor,
  list: CollectionsListCursor,
): MembershipCursor {
  return { ...cursor, phase: 'members', list, at: 0, page: 1, position: 0, failedPages: [] };
}

/** One answer for page `cursor.page` of collection `cursor.at`. */
export type SettledMemberPage =
  | {
      kind: 'read';
      /** The page's product ids, in its order. */
      ids: string[];
      /** How many products the page listed, usable or not. */
      listed: number;
      formatChanged: boolean;
    }
  | { kind: 'failed'; reason: PageFailure };

export interface SettledMembers {
  cursor: MembershipCursor;
  /** The members to save, with their position in the collection. */
  added: { productId: string; position: number }[];
}

/** The next collection, from the first page. */
function next(cursor: MembershipCursor): MembershipCursor {
  return { ...cursor, at: cursor.at + 1, page: 1, position: 0, failedPages: [] };
}

function gap(
  cursor: MembershipCursor,
  collection: MemberCollection,
  reason: MembershipGapReason,
): MembershipCursor {
  return {
    ...cursor,
    gaps: [
      ...cursor.gaps,
      { collectionId: collection.collectionId, handle: collection.handle, reason },
    ],
  };
}

/**
 * Settles one page of `collection` (the one at `cursor.at`). `seen` holds the ids saved for this
 * collection so far and gains this page's; the caller starts it afresh for each collection.
 */
export function settleMemberPage(
  cursor: MembershipCursor,
  collection: MemberCollection,
  seen: Set<string>,
  result: SettledMemberPage,
): SettledMembers {
  const { page } = cursor;
  if (result.kind === 'failed') {
    if (page === 1 && result.reason === 'not-available') {
      // Not published to the online store (F6): nothing to read, and nothing missing.
      return {
        cursor: next({ ...cursor, notPublished: cursor.notPublished + 1, failedInARow: 0 }),
        added: [],
      };
    }
    if (page === 1) {
      const failedInARow = cursor.failedInARow + 1;
      const ended = next(gap({ ...cursor, failedInARow }, collection, result.reason));
      return {
        cursor: failedInARow >= 2 ? { ...ended, stop: 'pages-failing' } : ended,
        added: [],
      };
    }
    const previousFailed = cursor.failedPages.some((failed) => failed.page === page - 1);
    if (previousFailed || page >= PRODUCTS_PAGES_MAX) {
      return { cursor: next(gap(cursor, collection, result.reason)), added: [] };
    }
    return {
      cursor: {
        ...cursor,
        page: page + 1,
        failedPages: [...cursor.failedPages, { page, reason: result.reason }],
      },
      added: [],
    };
  }

  if (result.formatChanged) {
    return { cursor: stopMembers(cursor, collection, 'format-changed'), added: [] };
  }
  const added: SettledMembers['added'] = [];
  for (const productId of result.ids) {
    if (seen.has(productId)) continue;
    seen.add(productId);
    added.push({ productId, position: cursor.position + added.length });
  }
  const after: MembershipCursor = {
    ...cursor,
    position: cursor.position + added.length,
    members: cursor.members + added.length,
    failedInARow: 0,
  };
  // A short page ends the collection: read in full unless a page went missing.
  if (result.listed < PRODUCTS_PAGE_SIZE) {
    const failed = after.failedPages[0];
    return {
      cursor:
        failed === undefined
          ? next({ ...after, read: after.read + 1 })
          : next(gap(after, collection, failed.reason)),
      added,
    };
  }
  if (added.length === 0) return { cursor: next(gap(after, collection, 'ignored-paging')), added };
  if (page >= PRODUCTS_PAGES_MAX)
    return { cursor: next(gap(after, collection, 'page-cap')), added };
  return { cursor: { ...after, page: page + 1 }, added };
}

/** The run stops while reading `collection`: it is a gap, and the ones after it aren't reached. */
export function stopMembers(
  cursor: MembershipCursor,
  collection: MemberCollection,
  stop: MembershipStop,
): MembershipCursor {
  return { ...next(gap(cursor, collection, 'stopped')), stop };
}

/** Pages a collection's reported count plans for: at least one, an empty collection's too. */
const pagesFor = (count: number | undefined): number =>
  count === undefined || count <= 0 ? 1 : Math.ceil(count / PRODUCTS_PAGE_SIZE);

/** Requests still needed, as the collections' reported counts plan them (a hint, F6 step 1). */
export function membershipRequestsLeft(
  cursor: MembershipCursor,
  collections: readonly MemberCollection[],
): number {
  if (cursor.stop !== null) return 0;
  let left = 0;
  for (let at = cursor.at; at < collections.length; at += 1) {
    const planned = pagesFor(collections[at]?.productsCountReported);
    // The collection being read: its pages asked so far are done, and one more is always needed.
    left += at === cursor.at ? Math.max(1, planned - (cursor.page - 1)) : planned;
  }
  return left;
}

/** Whether the next request needs the user's OK first (the fallback cost rule, SRS F6). */
export function mustAskMembers(
  cursor: MembershipCursor,
  left: number,
  /** The user's own number (`askBeforeRequests`, F14): at most 50. */
  askAbove: number,
): boolean {
  return !cursor.approved && cursor.requests + Math.max(1, left) > askAbove;
}

/** The question to ask: requests and collections left, and the time at the pace so far. */
export function membershipAsk(
  cursor: MembershipCursor,
  collections: readonly MemberCollection[],
): FallbackAsk {
  const left = membershipRequestsLeft(cursor, collections);
  const pace = cursor.requests > 0 ? cursor.waitedMs / cursor.requests : null;
  return {
    unit: 'collections',
    requests: left,
    perRequest: null,
    timeMs: pace === null ? null : Math.round(pace * left),
    collections: Math.max(0, collections.length - cursor.at),
  };
}

/** The membership run's report (P2), kept on its snapshot beside the list's own. */
export interface MembershipReport {
  /** Collections listed: the ones the run set out to read. */
  collections: number;
  read: number;
  notPublished: number;
  /** Collections not reached: the run stopped first. */
  notReached: number;
  members: number;
  gaps: MembershipGap[];
  stop: MembershipStop | null;
  /** The run is over: every collection was read, or it stopped. */
  done: boolean;
}

export function membershipReport(
  cursor: MembershipCursor,
  collections: number,
  done: boolean,
): MembershipReport {
  const reached = cursor.phase === 'list' ? 0 : Math.min(cursor.at, collections);
  return {
    collections,
    read: cursor.read,
    notPublished: cursor.notPublished,
    notReached: done ? collections - reached : 0,
    members: cursor.members,
    gaps: cursor.gaps,
    stop: cursor.stop,
    done,
  };
}

/** Every listed collection read in full, from a complete list. */
export function isMembershipComplete(
  list: CollectionsListReport,
  report: MembershipReport,
): boolean {
  return (
    list.stop === 'last-page' &&
    list.failedPages.length === 0 &&
    report.done &&
    report.stop === null &&
    report.gaps.length === 0 &&
    report.notReached === 0
  );
}

/** A cursor that asked, once the user's Continue resumed it: no more questions for this run. */
export function approvedMembers(cursor: MembershipCursor): MembershipCursor {
  return cursor.ask === null ? cursor : { ...cursor, approved: true, ask: null };
}
