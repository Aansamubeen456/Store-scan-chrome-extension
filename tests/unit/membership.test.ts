// The membership run's rules (SRS F6 step 4; docs/DESIGN.md §5.1, §7.2; D77). Collections and
// products are made up.
import { describe, expect, it } from 'vitest';
import { firstListCursor } from '../../src/core/catalog/collections';
import { askOf } from '../../src/core/catalog/fallback';
import {
  approvedMembers,
  firstMembershipCursor,
  isMembershipComplete,
  membershipAsk,
  membershipReport,
  membershipRequestsLeft,
  mustAskMembers,
  readMembershipCursor,
  settleMemberPage,
  startMembers,
  stopMembers,
  type MemberCollection,
  type MembershipCursor,
} from '../../src/core/catalog/membership';

const shirts: MemberCollection = { collectionId: '11', handle: 'shirts', productsCountReported: 5 };
const big: MemberCollection = { collectionId: '22', handle: 'big', productsCountReported: 600 };
const hidden: MemberCollection = { collectionId: '33', handle: 'hidden' };

const listDone = { ...firstListCursor(), nextPage: 2, received: 3, stop: 'last-page' as const };
const members = (): MembershipCursor => startMembers(firstMembershipCursor(), listDone);
const ids = (from: number, n: number): string[] =>
  Array.from({ length: n }, (_, i) => String(from + i));
const page = (list: string[]) => ({
  kind: 'read' as const,
  ids: list,
  listed: list.length,
  formatChanged: false,
});

describe('reading each collection’s members (SRS F6 step 4, D77)', () => {
  it('[D77] keeps the collection’s order, each product once; a short page ends it', () => {
    const seen = new Set<string>();
    const { cursor, added } = settleMemberPage(members(), shirts, seen, page(['5', '4', '5', '3']));
    expect(added).toEqual([
      { productId: '5', position: 0 },
      { productId: '4', position: 1 },
      { productId: '3', position: 2 },
    ]);
    expect(cursor).toMatchObject({ at: 1, page: 1, position: 0, members: 3, read: 1, gaps: [] });
  });

  it('[D77] reads a full page’s next page, positions going on from where it stopped', () => {
    let cursor: MembershipCursor = { ...members(), at: 1 };
    const seen = new Set<string>();
    const first = settleMemberPage(cursor, big, seen, page(ids(1000, 250)));
    cursor = first.cursor;
    expect(cursor).toMatchObject({ at: 1, page: 2, position: 250 });
    const second = settleMemberPage(cursor, big, seen, page(ids(2000, 3)));
    expect(second.added[0]).toEqual({ productId: '2000', position: 250 });
    expect(second.cursor).toMatchObject({ at: 2, read: 1, members: 253 });
  });

  it('[D77] a 404 on a first page is a collection not published: no members, no gap', () => {
    const { cursor } = settleMemberPage(members(), hidden, new Set(), {
      kind: 'failed',
      reason: 'not-available',
    });
    expect(cursor).toMatchObject({ at: 1, notPublished: 1, gaps: [], failedInARow: 0 });
  });

  it('[D77] a failed page is skipped once; two in a row end the collection with a gap', () => {
    let cursor: MembershipCursor = { ...members(), at: 1 };
    const seen = new Set<string>();
    cursor = settleMemberPage(cursor, big, seen, page(ids(1000, 250))).cursor;
    cursor = settleMemberPage(cursor, big, seen, { kind: 'failed', reason: 'timeout' }).cursor;
    expect(cursor).toMatchObject({ at: 1, page: 3 });
    // The page after the failed one reads, short: the collection ends, with the gap kept.
    const ended = settleMemberPage(cursor, big, seen, page(ids(3000, 2))).cursor;
    expect(ended.gaps).toEqual([{ collectionId: '22', handle: 'big', reason: 'timeout' }]);
    expect(ended).toMatchObject({ at: 2, read: 0 });
    const twice = settleMemberPage(cursor, big, seen, { kind: 'failed', reason: 'server-error' });
    expect(twice.cursor.gaps).toEqual([
      { collectionId: '22', handle: 'big', reason: 'server-error' },
    ]);
    expect(twice.cursor.at).toBe(2);
  });

  it('[D77] paging ignored and page 100 are gaps; two collections failing in a row stop the run', () => {
    const seen = new Set(ids(1000, 250));
    const ignored = settleMemberPage(
      { ...members(), page: 2, position: 250 },
      big,
      seen,
      page(ids(1000, 250)),
    );
    expect(ignored.cursor.gaps[0]?.reason).toBe('ignored-paging');
    const capped = settleMemberPage(
      { ...members(), page: 100 },
      big,
      new Set(),
      page(ids(5000, 250)),
    );
    expect(capped.cursor.gaps[0]?.reason).toBe('page-cap');

    let cursor = settleMemberPage(members(), shirts, new Set(), {
      kind: 'failed',
      reason: 'timeout',
    }).cursor;
    expect(cursor).toMatchObject({ at: 1, failedInARow: 1, stop: null });
    cursor = settleMemberPage(cursor, big, new Set(), { kind: 'failed', reason: 'timeout' }).cursor;
    expect(cursor).toMatchObject({ at: 2, failedInARow: 2, stop: 'pages-failing' });
  });

  it('[D77] a changed format stops the run; the collection it was reading is a gap', () => {
    const { cursor } = settleMemberPage(members(), shirts, new Set(), {
      kind: 'read',
      ids: [],
      listed: 3,
      formatChanged: true,
    });
    expect(cursor).toMatchObject({ at: 1, stop: 'format-changed' });
    expect(cursor.gaps).toEqual([{ collectionId: '11', handle: 'shirts', reason: 'stopped' }]);
  });
});

describe('the cost rule and the report (SRS F6 step 4, D77)', () => {
  const all = [shirts, big, hidden];

  it('[D77] estimates one request per 250 reported products, at least one per collection', () => {
    expect(membershipRequestsLeft(members(), all)).toBe(1 + 3 + 1);
    // Two pages of `big` asked already: one more is planned, and always at least one.
    expect(membershipRequestsLeft({ ...members(), at: 1, page: 3 }, all)).toBe(1 + 1);
    expect(membershipRequestsLeft({ ...members(), at: 1, page: 9 }, all)).toBe(1 + 1);
  });

  it('[D77] [F14] asks before going past the number allowed; the user’s Continue is the agreement', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      collectionId: String(i),
      handle: `c${i}`,
    }));
    const start = { ...members(), requests: 1, waitedMs: 400 };
    expect(mustAskMembers(start, membershipRequestsLeft(start, many), 50)).toBe(true);
    expect(mustAskMembers(start, membershipRequestsLeft(start, all), 50)).toBe(false);
    const ask = membershipAsk(start, many);
    expect(ask).toEqual({
      unit: 'collections',
      requests: 60,
      perRequest: null,
      timeMs: 24_000,
      collections: 60,
    });
    // Saved with the cursor, read back by the panel; resumed, the run asks no more.
    expect(askOf({ ...start, ask })).toEqual(ask);
    const agreed = approvedMembers({ ...start, ask });
    expect(agreed).toMatchObject({ approved: true, ask: null });
    expect(mustAskMembers(agreed, 1000, 50)).toBe(false);
    // Counts that were too low: still asked once the requests made go past 50.
    expect(mustAskMembers({ ...members(), requests: 50 }, 0, 50)).toBe(true);
    // The user's own number (F14).
    expect(mustAskMembers({ ...members(), requests: 1 }, 2, 3)).toBe(false);
    expect(mustAskMembers({ ...members(), requests: 1 }, 3, 3)).toBe(true);
  });

  it('[D77] the report counts what was read, not published, missing and not reached', () => {
    let cursor = settleMemberPage(members(), shirts, new Set(), page(['1', '2'])).cursor;
    cursor = stopMembers(cursor, big, 'stopped-by-store');
    const report = membershipReport(cursor, 3, true);
    expect(report).toEqual({
      collections: 3,
      read: 1,
      notPublished: 0,
      notReached: 1,
      members: 2,
      gaps: [{ collectionId: '22', handle: 'big', reason: 'stopped' }],
      stop: 'stopped-by-store',
      done: true,
    });
    const listReport = {
      reported: null,
      received: 3,
      pagesRead: 1,
      failedPages: [],
      duplicates: 0,
      warnings: {},
      stop: 'last-page' as const,
    };
    expect(isMembershipComplete(listReport, report)).toBe(false);
    let whole = settleMemberPage(members(), shirts, new Set(), page(['1'])).cursor;
    whole = settleMemberPage(whole, big, new Set(), page(['2'])).cursor;
    whole = settleMemberPage(whole, hidden, new Set(), {
      kind: 'failed',
      reason: 'not-available',
    }).cursor;
    expect(isMembershipComplete(listReport, membershipReport(whole, 3, true))).toBe(true);
    // Not done yet: never complete.
    expect(isMembershipComplete(listReport, membershipReport(whole, 3, false))).toBe(false);
  });

  it('[D77] a saved cursor is read back only in the format this version writes', () => {
    const cursor = members();
    expect(readMembershipCursor(JSON.parse(JSON.stringify(cursor)))).toEqual(cursor);
    expect(readMembershipCursor({ ...cursor, v: 99 })).toBeNull();
    expect(readMembershipCursor({ ...cursor, phase: 'later' })).toBeNull();
    expect(readMembershipCursor({ ...cursor, at: -1 })).toBeNull();
    expect(readMembershipCursor({ ...cursor, list: null })).toBeNull();
  });
});
