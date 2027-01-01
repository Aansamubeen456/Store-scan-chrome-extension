// The rules of the check for products a load missed (SRS F5 step 7; docs/DESIGN.md §6.6, §7.2): which
// loads can be checked, what each answer adds, when a load counts as complete, and what its report then
// says. The jobs are in `tests/browser/sitemap-check.test.ts`. Every value here is made up.
import { describe, expect, it } from 'vitest';
import {
  canCheck,
  checkCursor,
  firstMissedCursor,
  isFailing,
  isSameCurrency,
  isStillMissing,
  readMissedCursor,
  settleMissed,
  withFound,
  withLeft,
  type CheckedLoad,
  type MissedResult,
  type SitemapCheck,
} from '../../src/core/catalog/check';
import type { BeyondReport } from '../../src/core/catalog/beyond';
import { catalogLines, completeLine } from '../../src/core/catalog/lines';
import {
  catalogReport,
  firstCursor,
  isComplete,
  type CatalogReport,
  type CatalogStop,
} from '../../src/core/catalog/load';
import { catalogReport as savedReport } from '../../src/core/history/backup-checks';
import { readProductJs } from '../../src/core/shopify/product-js';
import { CHECK_WINDOW_MS, MISSING_NAMED_MAX } from '../../src/shared/limits';
import { STRINGS } from '../../src/shared/strings';

const C = STRINGS.catalog;
const K = C.check;

/** A load of five products read to its last page, with what a test changes. */
const report = (more: Partial<CatalogReport> = {}): CatalogReport => ({
  ...catalogReport(
    { origin: 'https://shop.example', prefix: '/', reported: 5 },
    { ...firstCursor('PKR'), nextPage: 2, received: 5, stop: 'last-page' },
  ),
  ...more,
});
const found = (more: Partial<SitemapCheck> = {}): SitemapCheck => ({
  at: 1,
  jobId: 'check',
  listed: 7,
  failedFiles: 0,
  missing: 0,
  named: [],
  added: 0,
  known: 0,
  gone: 0,
  ...more,
});
const beyond = (more: Partial<BeyondReport> = {}): BeyondReport => ({
  listed: 10,
  failedFiles: 0,
  fromCollections: 0,
  fromProducts: 6,
  collectionsUnread: 0,
  missing: 4,
  named: ['a', 'b', 'c', 'd'],
  done: true,
  ...more,
});

const product = (id: number, variants = 1): MissedResult => {
  const { product: read } = readProductJs(
    {
      id,
      handle: `product-${id}`,
      title: `Product ${id}`,
      variants: Array.from({ length: variants }, (_, n) => ({ id: id * 1_000 + n, price: 100 })),
    },
    'two-decimals',
  );
  if (read === null) throw new Error('unreadable');
  return { kind: 'read', product: read };
};
const failed = (reason: 'server-error' | 'not-available' | 'unusable-handle'): MissedResult => ({
  kind: 'failed',
  reason,
});

describe('which loads can be checked (F5 step 7)', () => {
  const NOW = 10 * CHECK_WINDOW_MS;
  const load = (more: Partial<CheckedLoad> = {}): CheckedLoad => ({
    status: 'complete',
    source: ['products.json'],
    finishedAt: NOW - 1_000,
    report: report(),
    ...more,
  });

  it('[F5] [D92] any finished list with products, for a day', () => {
    expect(canCheck(load(), NOW)).toBe(true);
    expect(canCheck(load({ status: 'incomplete' }), NOW)).toBe(true);
    expect(canCheck(load({ source: ['storefront-graphql'] }), NOW)).toBe(true);
    expect(canCheck(load({ finishedAt: NOW - CHECK_WINDOW_MS }), NOW)).toBe(true);
    expect(canCheck(load({ finishedAt: NOW - CHECK_WINDOW_MS - 1 }), NOW)).toBe(false);
    expect(canCheck(load({ status: 'in-progress' }), NOW)).toBe(false);
    expect(canCheck(load({ status: 'deleting' }), NOW)).toBe(false);
    expect(canCheck(load({ report: report({ received: 0 }) }), NOW)).toBe(false);
  });

  it('[F5] not one read from the sitemap, or already compared with it', () => {
    expect(canCheck(load({ source: ['product.js'] }), NOW)).toBe(false);
    const past = (more: Partial<BeyondReport>) =>
      load({ report: report({ stop: 'page-cap', beyond: beyond(more) }) });
    expect(canCheck(past({ missing: 0, named: [] }), NOW)).toBe(false);
    expect(canCheck(past({}), NOW)).toBe(true);
    expect(canCheck(past({ missing: 0, named: [], failedFiles: 1 }), NOW)).toBe(true);
  });

  it('[F5] one that was cut short is loaded again instead', () => {
    const stops: [CatalogStop | null, boolean][] = [
      [null, false],
      ['stopped-by-store', false],
      ['format-changed', false],
      ['pages-failing', true],
      ['ignored-paging', true],
      ['refused', true],
      ['product-too-large', true],
    ];
    for (const [stop, can] of stops) {
      expect(canCheck(load({ report: report({ stop }) }), NOW), String(stop)).toBe(can);
    }
  });
});

describe('what a check and each missed product come to', () => {
  it('[F5] names the first of the missing, and starts its own counts afresh', () => {
    const many = Array.from({ length: 25 }, (_, n) => `p-${n}`);
    const before = report({ check: found({ added: 3, known: 1, gone: 2, missing: 1 }) });
    const { check } = withFound(before, { at: 9, jobId: 'j', listed: 30, failedFiles: 1 }, many);
    expect(check).toEqual({
      at: 9,
      jobId: 'j',
      listed: 30,
      failedFiles: 1,
      missing: 25,
      named: many.slice(0, MISSING_NAMED_MAX),
      // Those are in the load since: that stays true.
      added: 3,
      known: 0,
      gone: 0,
    });
  });

  it('[F5] added, known, gone or failed', () => {
    const seen = new Set(['1', '2']);
    const start = firstMissedCursor(4, 'two-decimals');
    const first = report({ received: 2, check: found({ missing: 4 }) });

    const added = settleMissed(start, first, seen, product(3));
    expect(added).toMatchObject({
      end: 'added',
      cursor: { nextItem: 1 },
      report: { received: 3, check: { added: 1 } },
    });
    expect(seen.has('3')).toBe(true);
    const again = settleMissed(added.cursor, added.report, seen, product(3));
    expect(again).toMatchObject({ end: 'known', report: { received: 3, check: { known: 1 } } });
    const gone = settleMissed(again.cursor, again.report, seen, failed('not-available'));
    expect(gone).toMatchObject({ end: 'gone', report: { received: 3, check: { gone: 1 } } });
    const cut = settleMissed(gone.cursor, gone.report, seen, product(4, 250));
    expect(cut.report.variantsMayBeCut).toEqual(['4']);
  });

  it('[F5] two failures in a row stop it; a 404 or a handle never asked for is none', () => {
    const run = (results: MissedResult[]) =>
      results.reduce(
        (cursor, result) => settleMissed(cursor, report(), new Set(), result).cursor,
        firstMissedCursor(9, 'whole'),
      );
    const bad = failed('server-error');
    expect(isFailing(run([bad, bad]))).toBe(true);
    expect(isFailing(run([bad, product(1), bad]))).toBe(false);
    expect(isFailing(run([bad, failed('not-available'), bad]))).toBe(false);
    expect(isFailing(run([failed('unusable-handle'), failed('unusable-handle')]))).toBe(false);
    expect(isFailing(run([bad, failed('unusable-handle'), bad]))).toBe(true);
  });

  it('[F5] what is left is counted by name; a gone product is never asked for again', () => {
    const left = new Map([
      ['x', 1],
      ['y', 2],
    ]);
    const next = withLeft(report({ check: found({ missing: 5 }) }), left, 'reading', 7);
    expect(next.check).toMatchObject({ missing: 2, named: ['x', 'y'], jobId: 'reading', at: 7 });
    expect(withLeft(report(), left, 'reading', 7).check).toBeUndefined();
    expect(isStillMissing({ status: 'planned' })).toBe(true);
    expect(isStillMissing({ status: 'failed', reason: 'server-error' })).toBe(true);
    expect(isStillMissing({ status: 'failed', reason: 'not-available' })).toBe(false);
    expect(isStillMissing({ status: 'saved' })).toBe(false);
  });

  it('[P8] only prices surely in the load’s own currency', () => {
    expect(isSameCurrency('PKR', 'PKR')).toBe(true);
    expect(isSameCurrency('PKR', 'USD')).toBe(false);
    expect(isSameCurrency('PKR', null)).toBe(false);
    // Never confirmed for the load either: it says so.
    expect(isSameCurrency(null, 'USD')).toBe(true);
  });
});

describe('the saved cursors', () => {
  it('[F5] the check keeps only the user’s OK', () => {
    expect(checkCursor(null)).toMatchObject({ approved: false, requests: 0 });
    const first = checkCursor(null);
    const ask = { unit: 'check-files' as const, requests: 60, perRequest: null, timeMs: null };
    expect(checkCursor({ ...first, requests: 1, ask })).toMatchObject({
      approved: true,
      requests: 0,
      ask: null,
    });
    expect(checkCursor({ ...first, approved: true }).approved).toBe(true);
    expect(checkCursor({ ...first, requests: 3 }).approved).toBe(false);
    expect(checkCursor({ ...first, v: 9, ask }).approved).toBe(false);
  });

  it('[R220] the reading one is read back only as this version wrote it', () => {
    const cursor = firstMissedCursor(3, 'whole');
    expect(readMissedCursor(cursor)).toEqual(cursor);
    expect(readMissedCursor(null)).toBeNull();
    for (const wrong of [{ v: 9 }, { listed: '3' }, { nextItem: -1 }, { style: 'cents' }]) {
      expect(readMissedCursor({ ...cursor, ...wrong }), JSON.stringify(wrong)).toBeNull();
    }
  });
});

describe('what the load then says (P2)', () => {
  it('[P2] [D92] a product the sitemap names is a gap; none missing makes up for a failed page', () => {
    expect(isComplete(report())).toBe(true);
    expect(isComplete(report({ check: found({ missing: 1 }) }))).toBe(false);
    const gaps: Partial<CatalogReport>[] = [
      { failedPages: [{ page: 2, reason: 'server-error' }] },
      { stop: 'pages-failing' },
      { failedProducts: 2 },
      { otherCurrency: 1 },
      { stop: 'page-cap', beyond: beyond() },
    ];
    for (const gap of gaps) {
      const of = JSON.stringify(gap);
      expect(isComplete(report(gap)), of).toBe(false);
      expect(isComplete(report({ ...gap, check: found() })), of).toBe(true);
      // A file that couldn't be read: nobody knows.
      expect(isComplete(report({ ...gap, check: found({ failedFiles: 1 }) })), of).toBe(false);
    }
    // Products aren't all: their variants count too.
    expect(isComplete(report({ variantsMayBeCut: ['1'], check: found() }))).toBe(false);
    expect(isComplete(report({ variantsUnread: ['1'], check: found() }))).toBe(false);
  });

  it('[P2] in words, once: missing, added, known, gone and unread files', () => {
    expect(completeLine(report())).toBe(C.complete);
    expect(completeLine(report({ check: found() }))).toBe(K.complete);
    const fewer = { failedPages: [{ page: 2, reason: 'timeout' as const }], reported: 6 };
    const said = catalogLines(report({ ...fewer, check: found() }), 'PKR');
    expect(said[0]).toBe(K.countDiffers);
    expect(said.join()).not.toContain('Every page was read');
    // The load's own line says that nothing is missing.
    expect(catalogLines(report({ check: found() }), 'PKR')).toEqual([]);
    expect(catalogLines(report({ variantsMayBeCut: ['1'], check: found() }), 'PKR')).toEqual([
      K.none,
      C.variantsCut(1),
    ]);
    const all = found({
      missing: 2,
      named: ['x', 'y'],
      added: 1,
      known: 1,
      gone: 3,
      failedFiles: 1,
    });
    expect(catalogLines(report({ check: all }), 'PKR')).toEqual([
      K.missing(2, ['x', 'y']),
      K.added(1),
      K.known(1),
      K.gone(3),
      C.failedFiles(1),
    ]);
    expect(K.missing(23, ['x', 'y'])).toContain('Possibly missed: 23.');
    expect(K.missing(23, ['x', 'y'])).toContain('x, y and 21 more');
  });

  it('[P2] past 25,000 products, a later check says what is missing, not the load’s own look', () => {
    const past = { stop: 'page-cap' as const, beyond: beyond({ failedFiles: 1 }) };
    const said = catalogLines(
      report({ ...past, check: found({ missing: 1, named: ['d'] }) }),
      null,
    );
    expect(said).toEqual([C.beyond.limit, C.beyond.read(0, 6), K.missing(1, ['d'])]);
  });

  it('[F13] a backup keeps it', () => {
    const checked = report({ check: found({ missing: 1, named: ['x'] }) });
    expect(savedReport(checked)).toEqual(checked);
  });
});
