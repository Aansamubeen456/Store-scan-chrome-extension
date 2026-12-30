// What every catalog load shares (SRS F5, F5-FB; docs/DESIGN.md §5.1 V242, §5.3, §5.6, §7.2, §12.3): one answer
// as a load sees it, pausing itself, `/cart.js` for the currency, and saving each settled piece with
// the cursor in one checkpoint. `app/pages-load.ts` reads `products.json` pages; `app/catalog-fallback.ts`
// reads Storefront GraphQL or the sitemap's products; `app/asking-load.ts` is what they do beyond that.
import type { CatalogReport, CatalogScope, CatalogStop, PageFailure } from '../core/catalog/load';
import { recordHash, type ProductRecord, type ProductSource } from '../core/catalog/record';
import {
  addError,
  type ErrorSummary,
  type JobCursor,
  type JobProgress,
  type JobReason,
} from '../core/jobs/job';
import type { Outcome } from '../core/net/limiter';
import type { Expect } from '../core/net/request';
import { cartCurrency, cartUrl, isCartAnswer } from '../core/shopify/products';
import type { ParseSitemap } from '../core/shopify/sitemap';
import {
  CATALOG_PAGE_STORES,
  getProductsSnapshot,
  SnapshotGone,
  snapshotProductIds,
  writeCatalogPage,
  type CatalogPageWrite,
  type JobItemRow,
} from '../db/catalog';
import type { StoreScanDb } from '../db/open';
import type {
  CatalogSnapshotRow,
  ProductRecordRow,
  ProductsSnapshotRow,
  SnapshotProductRow,
} from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import type { DiagnosticCode } from '../shared/diagnostics';
import { RESUME_WINDOW_MS } from '../shared/limits';
import { isQuotaError } from '../shared/quota';
import type { JobContext, JobOutcome } from './jobs';
import { storeRequest, type StoreRequestOptions } from './net';

export interface CatalogDeps {
  db: StoreScanDb;
  /** The panel's record of the click's store access (§12.3). */
  access: { hasEnded(origin: string): boolean };
  extensionVersion: string;
  /** The panel's XML parser (§6.5): only the panel has a DOM. A sitemap load fails without it. */
  parseSitemap?: ParseSitemap;
  /** Tests pass their own; the panel's is `storeRequest`. */
  request?: (url: string, options: StoreRequestOptions) => Promise<Outcome>;
  pinCeiling?: (host: string, ceiling: number) => () => void;
  now?: () => number;
  /** A run paused itself: the panel may resume it once by itself (§5.6). */
  onSelfPause?(jobId: string, reason: JobReason, until: number | null): void;
}

/** Readers turned off by a changed format stay off until the panel reopens (§6.7, D41). */
/** A reader: of products, or of the collection list (F6). */
export type ReaderName = ProductSource | 'collections.json';

const readersOff = new Set<ReaderName>();

export function isProductsReaderOff(): boolean {
  return readersOff.has('products.json');
}

export function isReaderOff(source: ReaderName): boolean {
  return readersOff.has(source);
}

/** A reader's answers changed shape: off for this panel, and noted in the diagnostics log. */
export function turnReaderOff(source: ReaderName, origin: string, code: DiagnosticCode): void {
  readersOff.add(source);
  logDiagnostic({ area: 'catalog', code, storeDomain: new URL(origin).hostname });
}

/** One answer, as a load sees it. */
export type Step =
  | { kind: 'json'; value: unknown; apiVersion?: string }
  | { kind: 'xml'; text: string }
  | { kind: 'pause'; reason: JobReason; until: number | null }
  | { kind: 'stopped-by-store' }
  /** A plain 403: this address is refused, and asked no more; another way in may work (§5.4). */
  | { kind: 'refused' }
  | { kind: 'failed'; reason: PageFailure }
  | { kind: 'cancelled' };

/** Why a step that isn't the answer hoped for gave nothing, for a report. */
export function failureOf(step: Step): PageFailure {
  if (step.kind === 'failed') return step.reason;
  return step.kind === 'refused' ? 'not-available' : 'unexpected-answer';
}

export function stepOf(outcome: Outcome, now: number): Step {
  switch (outcome.kind) {
    case 'json':
      return outcome.apiVersion === undefined
        ? { kind: 'json', value: outcome.value }
        : { kind: 'json', value: outcome.value, apiVersion: outcome.apiVersion };
    case 'xml':
      return { kind: 'xml', text: outcome.text };
    case 'paused':
      return { kind: 'pause', reason: 'store-limiting', until: outcome.until };
    case 'rate-limited':
      // limitedRequest waits or pauses on a 429; this is only reached if it is bypassed.
      return { kind: 'pause', reason: 'store-limiting', until: now + outcome.retryAfterMs };
    case 'offline':
      return { kind: 'pause', reason: 'offline', until: null };
    case 'access-ended':
      return { kind: 'pause', reason: 'access-ended', until: null };
    case 'cancelled':
      return { kind: 'cancelled' };
    // S5 and S6: stop at once, no automatic retry (F5 step 1, B5).
    case 'password':
    case 'challenge':
    case 'blocked':
      return { kind: 'stopped-by-store' };
    case 'refused':
      return { kind: 'refused' };
    case 'failed':
      return { kind: 'failed', reason: outcome.last };
    case 'server-error':
    case 'network-error':
    case 'timeout':
    case 'too-large':
    case 'redirected':
      return { kind: 'failed', reason: outcome.kind };
    case 'not-available':
      return { kind: 'failed', reason: 'not-available' };
    // A load never asks for an image: neither kind can answer it.
    case 'unexpected-answer':
    case 'unexpected-page':
    case 'html':
    case 'image':
    case 'image-file':
      return { kind: 'failed', reason: 'unexpected-answer' };
  }
}

/** What the run returns once it has paused itself: the engine records the pause, not this. */
export const PAUSED: JobOutcome = { state: 'completed_with_gaps', reason: 'finished-with-gaps' };

export interface AskOptions {
  expect: Expect;
  accept(value: unknown): boolean;
  jsonBody?: string;
  throttled?(value: unknown): boolean;
  /** One try, whatever goes wrong (R209). */
  once?: boolean;
}

/** What every load's cursor holds. */
export interface LoadCursor extends JobCursor {
  currency: string | null;
  received: number;
  stop: CatalogStop | null;
}

/** A product to save, with its place in the load (§7.2). */
export interface ProductToSave {
  record: ProductRecord;
  fetchIndex: number;
  page: number;
  variantsMayBeCut?: boolean;
}

/** What a checkpoint writes beside its new products. */
export interface AlsoSaved {
  /** The job's items with their result: a sitemap's products, a load's missing ones. */
  items?: JobItemRow[];
  /** Records a row no longer points at: gone when no other row does (V41). */
  replaced?: string[];
}

/** One load of one snapshot: the piece every reader's load builds on. */
export abstract class SnapshotLoad<C extends LoadCursor> {
  protected readonly now: () => number;
  private readonly request: NonNullable<CatalogDeps['request']>;
  protected readonly signal: AbortSignal;
  protected seen = new Set<string>();
  protected headerSaved = false;
  protected startedAt: number;
  protected errors: ErrorSummary;
  /** This run's answers and how long they took: the pace a question's time is told by (V244). */
  protected readonly answered = { requests: 0, ms: 0 };

  constructor(
    protected readonly deps: CatalogDeps,
    protected readonly ctx: JobContext,
    protected readonly scope: CatalogScope,
    protected readonly snapshotId: string,
    own: AbortSignal,
    protected cursor: C,
  ) {
    this.now = deps.now ?? Date.now;
    this.request = deps.request ?? storeRequest;
    this.signal = AbortSignal.any([ctx.signal, own]);
    this.startedAt = ctx.job.startedAt ?? this.now();
    this.errors = ctx.job.errorSummary;
  }

  /** The sources the snapshot's header lists (P8). */
  protected abstract readonly sources: ProductSource[];
  protected abstract load(): Promise<JobOutcome>;
  protected abstract report(cursor: C): CatalogReport;
  protected abstract complete(report: CatalogReport): boolean;

  async run(): Promise<JobOutcome> {
    try {
      return await this.load();
    } catch (error) {
      if (error instanceof SnapshotGone) return { state: 'failed', reason: 'data-deleted' };
      // A full disk rolls the whole piece back; the job pauses (§7.4).
      if (isQuotaError(error)) return this.pause('disk-full', null);
      // `JobNotRunning` (paused or cancelled meanwhile) and our own faults: the engine decides.
      throw error;
    }
  }

  /** For a job that goes on with another way in: what failed so far (R209). */
  get errorsSoFar(): ErrorSummary {
    return this.errors;
  }

  protected accessEnded = (): boolean => this.deps.access.hasEnded(this.scope.origin);

  protected async ask(url: string, options: AskOptions): Promise<Step> {
    const started = this.now();
    const outcome = await this.ctx.watch((onWait) =>
      this.request(url, {
        expect: options.expect,
        signal: this.signal,
        accept: options.accept,
        accessEnded: this.accessEnded,
        onWait,
        ...(options.jsonBody === undefined ? {} : { jsonBody: options.jsonBody }),
        ...(options.throttled === undefined ? {} : { throttled: options.throttled }),
        ...(options.once === true ? { once: true } : {}),
      }),
    );
    this.answered.requests += 1;
    this.answered.ms += Math.max(0, this.now() - started);
    return stepOf(outcome, this.now());
  }

  protected async pause(reason: JobReason, until: number | null): Promise<JobOutcome> {
    await this.ctx.pause(reason);
    this.deps.onSelfPause?.(this.ctx.job.id, reason, until);
    return PAUSED;
  }

  /**
   * F5 step 0: the currency of the store's Ajax prices, from `/cart.js` in the same request mode.
   * Null when it couldn't be read: "Currency not confirmed". An outcome when the load ends here.
   */
  protected async cartCurrency(): Promise<{ currency: string | null } | JobOutcome> {
    // `/cart.js` needs the click's access: most stores don't let other pages read it (§12.3).
    if (this.accessEnded()) return this.pause('access-ended', null);
    const step = await this.ask(cartUrl(this.scope.origin, this.scope.prefix), {
      expect: 'ajax',
      accept: isCartAnswer,
    });
    switch (step.kind) {
      case 'json':
        return { currency: cartCurrency(step.value) };
      case 'pause':
        return this.pause(step.reason, step.until);
      case 'cancelled':
        return PAUSED;
      case 'stopped-by-store':
        return { state: 'failed', reason: 'stopped-by-store' };
      // A refused cart says nothing about the products (§5.4): they load, "Currency not confirmed".
      case 'refused':
      case 'xml':
      case 'failed':
        return { currency: null };
    }
  }

  /**
   * Carries on from a saved cursor: its snapshot must still be there if one was written, and the
   * products it holds are the ones already seen.
   */
  protected async restore(cursor: C, headerExpected: boolean): Promise<JobOutcome | null> {
    if (headerExpected) {
      const header = await getProductsSnapshot(this.deps.db, this.snapshotId);
      if (header === null || header.status === 'deleting') {
        return { state: 'failed', reason: 'data-deleted' };
      }
      this.headerSaved = true;
      this.startedAt = header.startedAt;
      this.seen = new Set(await snapshotProductIds(this.deps.db, this.snapshotId));
    }
    this.cursor = cursor;
    return null;
  }

  /** Records and rows for the products to save, prepared before the transaction (§7.2, V40). */
  protected async rowsFor(
    products: ProductToSave[],
    source: ProductSource,
  ): Promise<{ records: ProductRecordRow[]; rows: SnapshotProductRow[] }> {
    const fetchedAt = this.now();
    const records: ProductRecordRow[] = [];
    const rows: SnapshotProductRow[] = [];
    for (const product of products) {
      const hash = await recordHash(product.record);
      records.push({ hash, product: product.record });
      const row: SnapshotProductRow = {
        snapshotId: this.snapshotId,
        productId: product.record.id,
        hash,
        fetchIndex: product.fetchIndex,
        page: product.page,
        source,
        fetchedAt,
      };
      if (product.variantsMayBeCut === true) row.variantsMayBeCut = true;
      rows.push(row);
    }
    return { records, rows };
  }

  /**
   * Saves a settled piece with the cursor in one checkpoint. The snapshot's header is written once
   * there is something to show — a product, or the load's end — and kept up to date after that
   * (§7.2, V249).
   */
  protected async save(
    next: C,
    records: ProductRecordRow[] = [],
    rows: SnapshotProductRow[] = [],
    { items = [], replaced = [] }: AlsoSaved = {},
  ): Promise<void> {
    const withHeader = this.headerSaved || records.length > 0 || next.stop !== null;
    const update = this.update(next, withHeader);
    if (!withHeader) {
      await this.ctx.checkpoint(
        ['jobItems'],
        async (tx) => {
          await Promise.all(items.map((item) => tx.objectStore('jobItems').put(item)));
        },
        update,
      );
      this.cursor = update.cursor;
      return;
    }
    const write: CatalogPageWrite = {
      header: this.header(update.cursor),
      headerSaved: this.headerSaved,
      records,
      rows,
      replaced,
      store: this.ctx.job.settings.keepHistory
        ? { storeKey: this.ctx.job.storeKey, origin: this.scope.origin, at: this.now() }
        : null,
    };
    await this.ctx.checkpoint(
      [...CATALOG_PAGE_STORES, 'jobItems'],
      async (tx) => {
        await writeCatalogPage(tx, write);
        await Promise.all(items.map((item) => tx.objectStore('jobItems').put(item)));
      },
      update,
    );
    this.cursor = update.cursor;
    this.headerSaved = true;
  }

  /** Ends the load before anything usable was saved: no snapshot is made (§5.6 "failed"). */
  protected async fail(next: C, reason: JobReason): Promise<JobOutcome> {
    await this.ctx.checkpoint([], () => undefined, this.update(next, false));
    this.cursor = next;
    return { state: 'failed', reason };
  }

  private header(cursor: C): ProductsSnapshotRow {
    const now = this.now();
    const report = this.report(cursor);
    const fields: Omit<CatalogSnapshotRow, 'kind'> = {
      id: this.snapshotId,
      storeKey: this.ctx.job.storeKey,
      origin: this.scope.origin,
      market: this.scope.prefix,
      currency: cursor.currency,
      currencyConfirmed: cursor.currency !== null,
      requestMode: 'public',
      source: this.sources,
      jobId: this.ctx.job.id,
      extensionVersion: this.deps.extensionVersion,
      startedAt: this.startedAt,
      finishedAt: now,
      status:
        cursor.stop === null ? 'in-progress' : this.complete(report) ? 'complete' : 'incomplete',
      pinned: 0,
      report,
    };
    // A single collection's products are its own kind of snapshot (F6 step 2, F13).
    const collection = this.scope.collection;
    const header: ProductsSnapshotRow =
      collection === undefined
        ? { ...fields, kind: 'catalog' }
        : { ...fields, kind: 'collection', collection };
    // History off: kept for 24 h after its last use, then gone (F13, D44).
    if (!this.ctx.job.settings.keepHistory) header.deleteAfter = now + RESUME_WINDOW_MS;
    return header;
  }

  /** What a checkpoint saves on the job. */
  protected update(
    cursor: C,
    withHeader: boolean,
  ): { cursor: C; progress: JobProgress; errorSummary: ErrorSummary } {
    const next = this.marked(cursor, withHeader || this.headerSaved);
    return { cursor: next, progress: this.progress(next), errorSummary: this.errors };
  }

  /** A cursor that records whether the snapshot's header exists: fallback cursors do (§5.3). */
  protected marked(cursor: C, _headerSaved: boolean): C {
    return cursor;
  }

  protected progress(cursor: C): JobProgress {
    const progress: JobProgress = { done: cursor.received, unit: 'products' };
    if (this.scope.reported !== null) progress.total = this.scope.reported;
    return progress;
  }

  /**
   * S5, S6 or a refusal mid-load: stop at once and keep what was saved, marked incomplete (§5.6). Once
   * the list itself was read, only what would have followed is left out.
   */
  protected async stopped(why: 'stopped-by-store' | 'refused', where: string): Promise<JobOutcome> {
    this.errors = addError(this.errors, why, where);
    const next: C =
      this.cursor.stop === null ? { ...this.cursor, stop: why } : this.leftOff(this.cursor);
    if (!this.headerSaved) return this.fail(next, why);
    await this.save(next);
    return { state: 'completed_with_gaps', reason: why };
  }

  /** The cursor with nothing more to ask for after the list. */
  protected leftOff(cursor: C): C {
    return cursor;
  }

  protected outcome(): JobOutcome {
    return this.complete(this.report(this.cursor))
      ? { state: 'completed' }
      : { state: 'completed_with_gaps', reason: 'finished-with-gaps' };
  }
}
