// The check for products a load missed (SRS F5 step 7; docs/DESIGN.md §5.1, §6.6, §7.2, D92). A store
// that changes while its list is read shifts the pages, and a product can slip between two of them:
// nothing in the pages shows it. The store's sitemap names every product, so comparing the two does.
// What the load lacks is then read one by one, on the user's click, into the same load. Pure: the jobs
// in `app/sitemap-check.ts` make the requests.
import { CHECK_WINDOW_MS } from '../../shared/limits';
import { CURSOR_VERSIONS, type JobCursor } from '../jobs/job';
import type { ConvertedProduct, PriceStyle } from '../shopify/convert';
import { NOTHING_ASKED, type AskingCursor } from './asking';
import { firstNamed } from './beyond';
import type { CatalogReport, CatalogStop, PageFailure } from './load';
import type { ProductSource } from './record';

/** What the latest check of a load found, and what was read since; kept in the load's report. */
export interface SitemapCheck {
  /** When it was last saved. */
  at: number;
  /** The job whose items are the products it found: the check's own, then the one that reads them. */
  jobId: string;
  /** Products the sitemap's files name. */
  listed: number;
  /** Product files of the sitemap that couldn't be read: nobody knows what they name. */
  failedFiles: number;
  /** Of `listed`, the ones this load still lacks, and the first of those by handle. */
  missing: number;
  named: string[];
  /** Read one by one and added to the load, by every check of it together. */
  added: number;
  /** Of this check's: in the load already, under another address. */
  known: number;
  /** Of this check's: no longer in the store (a 404), though its sitemap still names them. */
  gone: number;
}

/** What a load's header says that decides whether it can be checked. */
export interface CheckedLoad {
  status: 'in-progress' | 'complete' | 'incomplete' | 'deleting';
  source: readonly ProductSource[];
  finishedAt: number;
  report: CatalogReport;
}

/**
 * Products read now belong with a load that ended a short while ago: after a day, as for resuming one,
 * old and new data would mix (F5 step 6).
 */
export const isTooOld = (load: Pick<CheckedLoad, 'finishedAt'>, now: number): boolean =>
  now - load.finishedAt > CHECK_WINDOW_MS;

/** Whether `check` found every product the sitemap names in the load. */
export const nothingMissed = (check: SitemapCheck | undefined): boolean =>
  check !== undefined && check.missing === 0 && check.failedFiles === 0;

/** A load that ended for these reasons isn't the store's list: it is loaded again, not completed. */
const NOT_THE_LIST: readonly (CatalogStop | null)[] = [null, 'stopped-by-store', 'format-changed'];

/** Whether checking this load can tell anything, and may still add to it. */
export function canCheck(load: CheckedLoad, now: number): boolean {
  const { report } = load;
  if (load.status !== 'complete' && load.status !== 'incomplete') return false;
  if (isTooOld(load, now) || report.received === 0) return false;
  // Read from the sitemap itself, or already compared with it past 25,000 products.
  if (load.source.includes('product.js')) return false;
  const { beyond } = report;
  if (beyond?.done === true && beyond.missing === 0 && beyond.failedFiles === 0) return false;
  return !NOT_THE_LIST.includes(report.stop);
}

/** The check's own cursor: only what the cost rule needs, since it always runs from its start. */
export interface CheckCursor extends AskingCursor {
  v: number;
}

/** A check that starts, or starts again: only the user's OK, once given, is kept (§5.1 "re-run"). */
export function checkCursor(saved: JobCursor | null): CheckCursor {
  const cursor: CheckCursor = { v: CURSOR_VERSIONS.verify, ...NOTHING_ASKED };
  if (saved === null || saved.v !== CURSOR_VERSIONS.verify) return cursor;
  // It paused to ask: only the user's Continue starts it again.
  const agreed = saved.approved === true || (typeof saved.ask === 'object' && saved.ask !== null);
  return { ...cursor, approved: agreed };
}

/** The report with what this check found: `missing` holds the handles the load lacks, in order. */
export function withFound(
  report: CatalogReport,
  found: Pick<SitemapCheck, 'at' | 'jobId' | 'listed' | 'failedFiles'>,
  missing: readonly string[],
): CatalogReport {
  const check: SitemapCheck = {
    ...found,
    missing: missing.length,
    named: firstNamed(missing),
    added: report.check?.added ?? 0,
    known: 0,
    gone: 0,
  };
  return { ...report, check };
}

/** The cursor of the job that reads the missed products. */
export interface MissedCursor extends AskingCursor {
  v: number;
  /** The products to read: the job's items, in the sitemap's order. */
  listed: number;
  nextItem: number;
  /** How the load's list writes its prices, which each product's `.js` is converted to (§6.2). */
  style: PriceStyle;
  failedInARow: number;
}

export const firstMissedCursor = (listed: number, style: PriceStyle): MissedCursor => ({
  v: CURSOR_VERSIONS.missed,
  listed,
  nextItem: 0,
  style,
  failedInARow: 0,
  ...NOTHING_ASKED,
});

const isCount = (value: unknown): boolean =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Reads a saved cursor back; null if it isn't one this version wrote. */
export function readMissedCursor(value: JobCursor | null): MissedCursor | null {
  if (value === null || value.v !== CURSOR_VERSIONS.missed) return null;
  const cursor = value as Partial<MissedCursor>;
  const counts = [cursor.listed, cursor.nextItem, cursor.failedInARow, cursor.requests];
  if (!counts.every(isCount) || typeof cursor.approved !== 'boolean') return null;
  if (cursor.style !== 'whole' && cursor.style !== 'two-decimals') return null;
  return value as MissedCursor;
}

/** One missed product's answer. */
export type MissedResult =
  | { kind: 'read'; product: ConvertedProduct }
  /** `unusable-handle`: it was never asked for. */
  | { kind: 'failed'; reason: PageFailure | 'unusable-handle' };

/**
 * What came of it: `added` to the load; `known`, in it already under another address; `gone`, a 404,
 * which is the store's answer and no fault; or `failed`, and so still missing.
 */
export type MissedEnd = 'added' | 'known' | 'gone' | 'failed';

/** Two failures in a row: the store stopped serving its products (D71, D72). */
export const isFailing = (cursor: MissedCursor): boolean => cursor.failedInARow >= 2;

/** Settles one product. `seen` holds the ids the load has, and gains a new one. */
export function settleMissed(
  cursor: MissedCursor,
  report: CatalogReport,
  seen: Set<string>,
  result: MissedResult,
): { cursor: MissedCursor; report: CatalogReport; end: MissedEnd } {
  const at = { ...cursor, nextItem: cursor.nextItem + 1 };
  if (result.kind === 'failed') {
    if (result.reason === 'not-available') {
      return { cursor: { ...at, failedInARow: 0 }, report: counted(report, 'gone'), end: 'gone' };
    }
    // One that can't be asked for says nothing about the store.
    const failedInARow = cursor.failedInARow + (result.reason === 'unusable-handle' ? 0 : 1);
    return { cursor: { ...at, failedInARow }, report, end: 'failed' };
  }
  const next = { ...at, failedInARow: 0 };
  const { record, variantsMayBeCut } = result.product;
  if (seen.has(record.id)) {
    return { cursor: next, report: counted(report, 'known'), end: 'known' };
  }
  seen.add(record.id);
  const added = counted(report, 'added');
  return {
    cursor: next,
    report: {
      ...added,
      received: report.received + 1,
      variantsMayBeCut: variantsMayBeCut
        ? [...report.variantsMayBeCut, record.id]
        : report.variantsMayBeCut,
    },
    end: 'added',
  };
}

const counted = (report: CatalogReport, what: 'added' | 'known' | 'gone'): CatalogReport =>
  report.check === undefined
    ? report
    : { ...report, check: { ...report.check, [what]: report.check[what] + 1 } };

/** The report once `left` are the handles still missing, saved by `jobId`, whose items they are. */
export function withLeft(
  report: CatalogReport,
  left: { readonly size: number; keys(): Iterable<string> },
  jobId: string,
  at: number,
): CatalogReport {
  if (report.check === undefined) return report;
  const { check } = report;
  return {
    ...report,
    check: { ...check, at, jobId, missing: left.size, named: firstNamed(left.keys()) },
  };
}

/** Whether a check's item is still to be had: neither in the load nor gone from the store. */
export const isStillMissing = (item: { status: string; reason?: string }): boolean =>
  item.status !== 'saved' && item.reason !== 'not-available';

/**
 * Whether the products' prices are in the load's currency (P8). A load whose own currency was never
 * confirmed says so already; one that has a currency takes nothing that may be in another.
 */
export const isSameCurrency = (load: string | null, now: string | null): boolean =>
  load === null || load === now;
