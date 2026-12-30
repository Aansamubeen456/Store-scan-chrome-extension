// Barcode and weight enrichment (SRS F5 "Enrichment"; docs/DESIGN.md §5.1, §6.2, §7.2; D78): after a
// catalog load, each chosen product's `/products/{handle}.js` fills what the load left blank —
// barcodes, weights, and who tracks the stock — in that catalog snapshot's own products. Another
// source only fills a blank, never overwrites (§6.2); `.js` prices are only compared, and a
// difference is reported while the list's price stays (SRS R213). Pure: no I/O.
import { VARIANTS_CUT_AT } from '../../shared/limits';
import { CURSOR_VERSIONS, type JobCursor } from '../jobs/job';
import { priceStyleOf } from '../shopify/product-js';
import type { PriceStyle } from '../shopify/convert';
import type { FallbackAsk } from './asking';
import type { PageFailure } from './load';
import type { ProductRecord, VariantRecord } from './record';

/** The fields enrichment may fill, as each enriched row records them (P8). */
export const ENRICHED_FIELDS = ['barcode', 'grams', 'inventoryManagement'] as const;
export type EnrichedField = (typeof ENRICHED_FIELDS)[number];

/** Why a run stopped before its last product. */
export type EnrichStop = 'last-product' | 'products-failing' | 'stopped-by-store' | 'refused';

/** What a run counts, for its report. */
export interface EnrichCounts {
  /** Products whose `.js` was read and compared. */
  checked: number;
  /** Of those, products where at least one blank was filled. */
  filledProducts: number;
  /** Variants given a value, per field. */
  barcode: number;
  grams: number;
  inventoryManagement: number;
  /** Products with a variant whose `.js` price isn't the list's (the list's price stays). */
  priceDiffers: number;
  /** Products whose variants aren't the ones the load saw: changed since. */
  changed: number;
  /** The handle now names another product: nothing taken from it. */
  replaced: number;
  /** A 404: no longer in the store, or not under this market. */
  notFound: number;
  /** Couldn't be read (after the limiter's own retries), or answered in another shape. */
  failed: number;
}

export interface EnrichCursor extends JobCursor {
  v: number;
  /** Products chosen: the job's items, in order. */
  listed: number;
  nextItem: number;
  counts: EnrichCounts;
  failedInARow: number;
  requests: number;
  waitedMs: number;
  approved: boolean;
  ask: FallbackAsk | null;
  stop: EnrichStop | null;
}

const NO_COUNTS: EnrichCounts = {
  checked: 0,
  filledProducts: 0,
  barcode: 0,
  grams: 0,
  inventoryManagement: 0,
  priceDiffers: 0,
  changed: 0,
  replaced: 0,
  notFound: 0,
  failed: 0,
};

export function firstEnrichCursor(listed: number): EnrichCursor {
  return {
    v: CURSOR_VERSIONS.enrich,
    listed,
    nextItem: 0,
    counts: { ...NO_COUNTS },
    failedInARow: 0,
    requests: 0,
    waitedMs: 0,
    approved: false,
    ask: null,
    stop: listed === 0 ? 'last-product' : null,
  };
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Reads a saved cursor back; null if it isn't one this version wrote. */
export function readEnrichCursor(value: JobCursor | null): EnrichCursor | null {
  if (value === null || value.v !== CURSOR_VERSIONS.enrich) return null;
  const cursor = value as Partial<EnrichCursor>;
  const counts = cursor.counts as Partial<EnrichCounts> | undefined;
  if (typeof counts !== 'object' || counts === null) return null;
  if (!Object.keys(NO_COUNTS).every((key) => isCount(counts[key as keyof EnrichCounts]))) {
    return null;
  }
  const numbers = [
    cursor.listed,
    cursor.nextItem,
    cursor.failedInARow,
    cursor.requests,
    cursor.waitedMs,
  ];
  if (!numbers.every(isCount) || typeof cursor.approved !== 'boolean') return null;
  return value as EnrichCursor;
}

/** A resumed cursor: a run paused to ask is resumed only by the user's Continue click. */
export function approvedEnrich(cursor: EnrichCursor): EnrichCursor {
  return cursor.ask === null ? cursor : { ...cursor, approved: true, ask: null };
}

/**
 * Whether the run must ask before its next request (SRS F5): more products than the setting allows
 * without asking, and no Continue yet. The setting is pinned when the job starts (F14).
 */
export function mustAskEnrich(cursor: EnrichCursor, askAbove: number): boolean {
  return !cursor.approved && cursor.stop === null && cursor.listed > askAbove;
}

/** The question: one request per product left, with the time at the pace so far if there is one. */
export function enrichAsk(cursor: EnrichCursor): FallbackAsk {
  const left = cursor.listed - cursor.nextItem;
  const pace = cursor.requests > 0 ? cursor.waitedMs / cursor.requests : null;
  return {
    unit: 'enrichment',
    requests: left,
    perRequest: null,
    timeMs: pace === null ? null : Math.round(pace * left),
  };
}

/** How the list writes this product's prices, so `.js` integers convert to the same text (§6.2). */
export function priceStyleOfRecord(record: ProductRecord): PriceStyle {
  return priceStyleOf(record.variants.flatMap((variant) => variant.price ?? [])) ?? 'two-decimals';
}

/** One product's `.js`, set against the saved record. */
export type Enriched =
  | { kind: 'other-product' }
  | {
      kind: 'compared';
      /** The record with its blanks filled; the same object when nothing was filled. */
      record: ProductRecord;
      fields: EnrichedField[];
      /** Variants given a value, per field. */
      filled: Record<EnrichedField, number>;
      priceDiffers: boolean;
      /** The variants aren't the ones the load saw. */
      changed: boolean;
    };

const hasValue = (value: string | number | undefined): value is string | number =>
  value !== undefined && value !== '';

/**
 * Fills the record's blanks from the product's `.js`, variant by variant (matched by id): a barcode,
 * a weight in grams, who tracks the stock. A value the record already has is never replaced (§6.2),
 * and an empty barcode isn't one. Prices are compared on the same text (SRS R213).
 */
export function enrichRecord(record: ProductRecord, js: ProductRecord): Enriched {
  if (js.id !== record.id) return { kind: 'other-product' };
  const byId = new Map(js.variants.map((variant) => [variant.id, variant]));
  const filled: Record<EnrichedField, number> = { barcode: 0, grams: 0, inventoryManagement: 0 };
  let priceDiffers = false;
  let matched = 0;
  const variants = record.variants.map((variant): VariantRecord => {
    const other = byId.get(variant.id);
    if (other === undefined) return variant;
    matched += 1;
    if (hasValue(variant.price) && hasValue(other.price) && variant.price !== other.price) {
      priceDiffers = true;
    }
    let next = variant;
    for (const field of ENRICHED_FIELDS) {
      const value = other[field];
      if (hasValue(variant[field]) || !hasValue(value)) continue;
      next = { ...next, [field]: value };
      filled[field] += 1;
    }
    return next;
  });
  const fields = ENRICHED_FIELDS.filter((field) => filled[field] > 0);
  // The `.js` stops at 250 variants (F5 step 2b): the ones past them aren't gone from the store.
  const expected =
    js.variants.length === VARIANTS_CUT_AT
      ? Math.min(record.variants.length, VARIANTS_CUT_AT)
      : record.variants.length;
  return {
    kind: 'compared',
    record: fields.length === 0 ? record : { ...record, variants },
    fields,
    filled,
    priceDiffers,
    changed: matched !== expected || matched !== js.variants.length,
  };
}

/** One chosen product's result. */
export type EnrichResult =
  | { kind: 'compared'; enriched: Extract<Enriched, { kind: 'compared' }> }
  | { kind: 'other-product' }
  | { kind: 'failed'; reason: PageFailure | 'unusable-handle' | 'not-saved' };

/**
 * Counts one product and moves on. A 404 (`not-available`) is the store's answer, not a fault; any
 * other failure counts toward two in a row, which stop the run, as the sitemap load does (F5-FB).
 */
export function settleEnrichItem(cursor: EnrichCursor, result: EnrichResult): EnrichCursor {
  const nextItem = cursor.nextItem + 1;
  const counts = { ...cursor.counts };
  let failedInARow = 0;
  if (result.kind === 'failed') {
    if (result.reason === 'not-available') {
      counts.notFound += 1;
    } else {
      counts.failed += 1;
      // A handle that can't be asked for, or a product no longer saved, isn't the store failing.
      failedInARow =
        result.reason === 'unusable-handle' || result.reason === 'not-saved'
          ? cursor.failedInARow
          : cursor.failedInARow + 1;
    }
  } else if (result.kind === 'other-product') {
    counts.replaced += 1;
  } else {
    const { enriched } = result;
    counts.checked += 1;
    if (enriched.fields.length > 0) counts.filledProducts += 1;
    for (const field of ENRICHED_FIELDS) counts[field] += enriched.filled[field];
    if (enriched.priceDiffers) counts.priceDiffers += 1;
    if (enriched.changed) counts.changed += 1;
  }
  const stop: EnrichStop | null =
    failedInARow >= 2 ? 'products-failing' : nextItem >= cursor.listed ? 'last-product' : null;
  return { ...cursor, nextItem, counts, failedInARow, stop };
}

/** The store stopped answering (S5, S6) or refuses its products: the run ends, keeping what it filled. */
export function stopEnrich(
  cursor: EnrichCursor,
  why: 'stopped-by-store' | 'refused',
): EnrichCursor {
  return { ...cursor, stop: why };
}

/** A run's report, kept on the catalog snapshot it enriched (§7.2, D78). */
export interface EnrichmentReport extends EnrichCounts {
  jobId: string;
  /** The products chosen. */
  listed: number;
  /** When it last saved. */
  at: number;
  stop: EnrichStop | null;
}

export function enrichmentReport(
  jobId: string,
  cursor: EnrichCursor,
  at: number,
): EnrichmentReport {
  return { ...cursor.counts, jobId, listed: cursor.listed, at, stop: cursor.stop };
}

/** Every chosen product was read and compared. */
export function isEnrichComplete(report: EnrichmentReport): boolean {
  return report.stop === 'last-product' && report.checked === report.listed;
}
