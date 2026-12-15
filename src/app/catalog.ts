// The catalog load as a job (SRS F5 steps 0–5; docs/DESIGN.md §5, §6.1, §6.4, §6.7, §12.3; D56).
// The currency first (`/cart.js`), then `products.json` page 1, then the rest with up to four
// requests out at once — the host's limiter decides how many really run (§5.4). Answers are settled
// strictly in page order, each page saved with the cursor in one checkpoint (§5.3), so a resumed
// load ends exactly like an uninterrupted one.
import {
  catalogReport,
  firstCursor,
  isComplete,
  plannedPages,
  readCatalogCursor,
  settlePage,
  type CatalogCursor,
  type CatalogScope,
  type PageFailure,
  type SettledPage,
} from '../core/catalog/load';
import { recordHash, type ProductSource } from '../core/catalog/record';
import { addError, type ErrorSummary, type JobProgress, type JobReason } from '../core/jobs/job';
import type { Outcome } from '../core/net/limiter';
import { storeConcurrency, type Settings } from '../core/settings/schema';
import { isRoot } from '../core/shopify/prefix';
import {
  cartCurrency,
  cartUrl,
  isCartAnswer,
  isProductsPage,
  productsPageUrl,
  readProductsPage,
} from '../core/shopify/products';
import {
  CATALOG_PAGE_STORES,
  getCatalogSnapshot,
  SnapshotGone,
  snapshotProductIds,
  writeCatalogPage,
  type CatalogPageWrite,
} from '../db/catalog';
import type { StoreScanDb } from '../db/open';
import type { CatalogSnapshotRow, ProductRecordRow, SnapshotProductRow } from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import { whenOnline } from '../platform/online';
import { RESUME_WINDOW_MS, STORE_REQUESTS_MAX } from '../shared/limits';
import type { JobContext, JobEngine, JobOutcome, JobRun, StartResult } from './jobs';
import { pinStoreCeiling, storeRequest, type StoreRequestOptions } from './net';

const SOURCE: ProductSource = 'products.json';

export interface CatalogDeps {
  db: StoreScanDb;
  /** The panel's record of the click's store access (§12.3). */
  access: { hasEnded(origin: string): boolean };
  extensionVersion: string;
  /** Tests pass their own; the panel's is `storeRequest`. */
  request?: (url: string, options: StoreRequestOptions) => Promise<Outcome>;
  pinCeiling?: (host: string, ceiling: number) => () => void;
  now?: () => number;
  /** A run paused itself: the panel may resume it once by itself (§5.6). */
  onSelfPause?(jobId: string, reason: JobReason, until: number | null): void;
}

/** A job's scope as saved, checked before use: it comes back from the database. */
export function readCatalogScope(value: unknown): CatalogScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const { origin, prefix, reported } = value as Record<string, unknown>;
  if (typeof origin !== 'string' || typeof prefix !== 'string' || !isRoot(prefix)) return null;
  try {
    const url = new URL(origin);
    if (url.origin !== origin || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
      return null;
    }
  } catch {
    return null;
  }
  if (reported !== null && (typeof reported !== 'number' || !Number.isSafeInteger(reported))) {
    return null;
  }
  return { origin, prefix, reported };
}

/** Readers turned off by a changed format stay off until the panel reopens (§6.7, D41). */
let productsReaderOff = false;

export function isProductsReaderOff(): boolean {
  return productsReaderOff;
}

/** One answer, as the load sees it. */
type Step =
  | { kind: 'json'; value: unknown }
  | { kind: 'pause'; reason: JobReason; until: number | null }
  | { kind: 'stopped-by-store' }
  | { kind: 'failed'; reason: PageFailure }
  | { kind: 'cancelled' };

function stepOf(outcome: Outcome, now: number): Step {
  switch (outcome.kind) {
    case 'json':
      return { kind: 'json', value: outcome.value };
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
    case 'refused':
      return { kind: 'stopped-by-store' };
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
    case 'unexpected-answer':
    case 'unexpected-page':
    case 'html':
      return { kind: 'failed', reason: 'unexpected-answer' };
  }
}

/** What the run returns once it has paused itself: the engine records the pause, not this. */
const PAUSED: JobOutcome = { state: 'completed_with_gaps', reason: 'finished-with-gaps' };

const isQuotaError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'QuotaExceededError';

export function catalogRun(deps: CatalogDeps): JobRun {
  return async (ctx) => {
    const scope = readCatalogScope(ctx.job.scope);
    const snapshotId = ctx.job.snapshotId;
    if (scope === null || snapshotId === undefined) {
      return { state: 'failed', reason: 'nothing-saved' };
    }
    const host = new URL(scope.origin).host;
    const unpin = (deps.pinCeiling ?? pinStoreCeiling)(host, storeConcurrency(ctx.job.settings));
    // Stops this run's own requests once it has settled, even while others are still out.
    const own = new AbortController();
    try {
      return await new CatalogLoad(deps, ctx, scope, snapshotId, own.signal).run();
    } finally {
      own.abort();
      unpin();
    }
  };
}

class CatalogLoad {
  private readonly now: () => number;
  private readonly request: NonNullable<CatalogDeps['request']>;
  private readonly signal: AbortSignal;
  private cursor: CatalogCursor = firstCursor(null);
  private seen = new Set<string>();
  private headerSaved = false;
  private startedAt: number;
  private errors: ErrorSummary;

  constructor(
    private readonly deps: CatalogDeps,
    private readonly ctx: JobContext,
    private readonly scope: CatalogScope,
    private readonly snapshotId: string,
    own: AbortSignal,
  ) {
    this.now = deps.now ?? Date.now;
    this.request = deps.request ?? storeRequest;
    this.signal = AbortSignal.any([ctx.signal, own]);
    this.startedAt = ctx.job.startedAt ?? this.now();
    this.errors = ctx.job.errorSummary;
  }

  async run(): Promise<JobOutcome> {
    try {
      if (this.ctx.job.cursor === null) {
        const started = await this.checkCurrency();
        if (started !== null) return started;
      } else {
        const resumed = await this.restore();
        if (resumed !== null) return resumed;
      }
      return await this.readPages();
    } catch (error) {
      if (error instanceof SnapshotGone) return { state: 'failed', reason: 'data-deleted' };
      // A full disk rolls the whole page back; the job pauses (§7.4).
      if (isQuotaError(error)) return this.pause('disk-full', null);
      // `JobNotRunning` (paused or cancelled meanwhile) and our own faults: the engine decides.
      throw error;
    }
  }

  private accessEnded = (): boolean => this.deps.access.hasEnded(this.scope.origin);

  private async ask(
    url: string,
    accept: (value: unknown) => boolean,
    expect: 'json' | 'ajax' = 'json',
  ): Promise<Step> {
    const outcome = await this.request(url, {
      expect,
      signal: this.signal,
      accept,
      accessEnded: this.accessEnded,
    });
    return stepOf(outcome, this.now());
  }

  private async pause(reason: JobReason, until: number | null): Promise<JobOutcome> {
    await this.ctx.pause(reason);
    this.deps.onSelfPause?.(this.ctx.job.id, reason, until);
    return PAUSED;
  }

  /** Step 0: the currency of `products.json` prices, from `/cart.js` in the same request mode. */
  private async checkCurrency(): Promise<JobOutcome | null> {
    // `/cart.js` needs the click's access: most stores don't let other pages read it (§12.3).
    if (this.accessEnded()) return this.pause('access-ended', null);
    const step = await this.ask(
      cartUrl(this.scope.origin, this.scope.prefix),
      isCartAnswer,
      'ajax',
    );
    switch (step.kind) {
      case 'json':
        this.cursor = firstCursor(cartCurrency(step.value));
        return null;
      case 'pause':
        return this.pause(step.reason, step.until);
      case 'cancelled':
        return PAUSED;
      case 'stopped-by-store':
        return { state: 'failed', reason: 'stopped-by-store' };
      case 'failed':
        // Not fatal: the prices are labelled "Currency not confirmed" (F5 step 0).
        this.cursor = firstCursor(null);
        return null;
    }
  }

  private async restore(): Promise<JobOutcome | null> {
    const cursor = readCatalogCursor(this.ctx.job.cursor);
    if (cursor === null) return { state: 'completed_with_gaps', reason: 'older-version' };
    const header = await getCatalogSnapshot(this.deps.db, this.snapshotId);
    if (header === null || header.status === 'deleting') {
      return { state: 'failed', reason: 'data-deleted' };
    }
    this.cursor = cursor;
    this.headerSaved = true;
    this.startedAt = header.startedAt;
    this.seen = new Set(await snapshotProductIds(this.deps.db, this.snapshotId));
    return null;
  }

  private async readPages(): Promise<JobOutcome> {
    const planned = plannedPages(this.scope.reported);
    // Page 1 first, alone: it shows results fast and tells whether the list exists (F5 step 1).
    let limit = this.cursor.nextPage === 1 ? 1 : Math.max(this.cursor.nextPage, planned);
    let issued = this.cursor.nextPage - 1;
    const out = new Map<number, Promise<Step>>();

    while (this.cursor.stop === null) {
      while (issued < limit && out.size < STORE_REQUESTS_MAX) {
        issued += 1;
        out.set(
          issued,
          this.ask(productsPageUrl(this.scope.origin, this.scope.prefix, issued), isProductsPage),
        );
      }
      const page = this.cursor.nextPage;
      const step = await (out.get(page) as Promise<Step>);
      out.delete(page);

      if (step.kind === 'cancelled') return PAUSED;
      if (step.kind === 'pause') return this.pause(step.reason, step.until);
      if (step.kind === 'stopped-by-store') return this.stoppedByStore();

      const settled: SettledPage =
        step.kind === 'failed'
          ? { kind: 'failed', reason: step.reason }
          : { kind: 'read', page: readProductsPage(step.value) };
      const ended = await this.settle(page, settled);
      if (ended !== null) return ended;
      if (this.cursor.stop === null) limit = Math.max(limit, page + 1, planned);
    }
    return this.outcome();
  }

  /** Settles one page and saves it with the cursor. Returns an outcome if the load ended early. */
  private async settle(page: number, settled: SettledPage): Promise<JobOutcome | null> {
    const firstPageFailed = page === 1 && settled.kind === 'failed';
    const { cursor, added } = settlePage(this.cursor, this.seen, settled);
    const next: CatalogCursor = firstPageFailed ? { ...cursor, stop: 'pages-failing' } : cursor;
    if (settled.kind === 'failed') {
      this.errors = addError(this.errors, settled.reason, `page ${page}`);
    }
    if (next.stop === 'format-changed') {
      productsReaderOff = true;
      logDiagnostic({
        area: 'catalog',
        code: 'products.format-changed',
        storeDomain: new URL(this.scope.origin).hostname,
      });
    }

    // Nothing usable from the first page: no snapshot is made (§5.6 "failed").
    if (
      !this.headerSaved &&
      added.length === 0 &&
      next.stop !== null &&
      next.stop !== 'last-page'
    ) {
      await this.ctx.checkpoint([], () => undefined, this.update(next));
      this.cursor = next;
      if (next.stop === 'format-changed') return { state: 'failed', reason: 'format-changed' };
      return { state: 'failed', reason: 'catalog-unavailable' };
    }

    // Prepared before the transaction: it may wait on nothing but the database (§7.2, V40).
    const fetchedAt = this.now();
    const records: ProductRecordRow[] = [];
    const rows: SnapshotProductRow[] = [];
    if (settled.kind === 'read') {
      for (const { index, fetchIndex } of added) {
        const product = settled.page.products[index];
        if (product === undefined) continue;
        const hash = await recordHash(product.record);
        records.push({ hash, product: product.record });
        const row: SnapshotProductRow = {
          snapshotId: this.snapshotId,
          productId: product.record.id,
          hash,
          fetchIndex,
          page,
          source: SOURCE,
          fetchedAt,
        };
        if (product.variantsMayBeCut) row.variantsMayBeCut = true;
        rows.push(row);
      }
    }
    await this.save(next, records, rows);
    return null;
  }

  private async save(
    next: CatalogCursor,
    records: ProductRecordRow[],
    rows: SnapshotProductRow[],
  ): Promise<void> {
    const write: CatalogPageWrite = {
      header: this.header(next),
      headerSaved: this.headerSaved,
      records,
      rows,
      store: this.ctx.job.settings.keepHistory
        ? { storeKey: this.ctx.job.storeKey, origin: this.scope.origin, at: this.now() }
        : null,
    };
    await this.ctx.checkpoint(
      CATALOG_PAGE_STORES,
      (tx) => writeCatalogPage(tx, write),
      this.update(next),
    );
    this.cursor = next;
    this.headerSaved = true;
  }

  private header(cursor: CatalogCursor): CatalogSnapshotRow {
    const now = this.now();
    const report = catalogReport(this.scope, cursor);
    const header: CatalogSnapshotRow = {
      id: this.snapshotId,
      storeKey: this.ctx.job.storeKey,
      kind: 'catalog',
      origin: this.scope.origin,
      market: this.scope.prefix,
      currency: cursor.currency,
      currencyConfirmed: cursor.currency !== null,
      requestMode: 'public',
      source: [SOURCE],
      jobId: this.ctx.job.id,
      extensionVersion: this.deps.extensionVersion,
      startedAt: this.startedAt,
      finishedAt: now,
      status: cursor.stop === null ? 'in-progress' : isComplete(report) ? 'complete' : 'incomplete',
      pinned: 0,
      report,
    };
    // History off: kept for 24 h after its last use, then gone (F13, D44).
    if (!this.ctx.job.settings.keepHistory) header.deleteAfter = now + RESUME_WINDOW_MS;
    return header;
  }

  private update(cursor: CatalogCursor): {
    cursor: CatalogCursor;
    progress: JobProgress;
    errorSummary: ErrorSummary;
  } {
    const progress: JobProgress = { done: cursor.received, unit: 'products' };
    if (this.scope.reported !== null) progress.total = this.scope.reported;
    return { cursor, progress, errorSummary: this.errors };
  }

  /** S5 or S6 mid-load: stop at once and keep what was saved, marked incomplete (§5.6). */
  private async stoppedByStore(): Promise<JobOutcome> {
    const next: CatalogCursor = { ...this.cursor, stop: 'stopped-by-store' };
    this.errors = addError(this.errors, 'stopped-by-store', `page ${this.cursor.nextPage}`);
    if (!this.headerSaved) {
      await this.ctx.checkpoint([], () => undefined, this.update(next));
      return { state: 'failed', reason: 'stopped-by-store' };
    }
    await this.save(next, [], []);
    return { state: 'completed_with_gaps', reason: 'stopped-by-store' };
  }

  private outcome(): JobOutcome {
    const report = catalogReport(this.scope, this.cursor);
    return isComplete(report)
      ? { state: 'completed' }
      : { state: 'completed_with_gaps', reason: 'finished-with-gaps' };
  }
}

/** What the panel knows when the user starts a load (F5, P8). */
export interface CatalogStart {
  storeKey: string;
  origin: string;
  /** The market prefix chosen in the panel: as viewing, or the root (F5). */
  prefix: string;
  /** The store-reported product count (F2), or null. */
  reported: number | null;
}

/**
 * The panel's catalog jobs: start, resume, pause, cancel. A job that paused itself resumes by
 * itself while this panel stays open: on the `online` event, or once when the store's wait is
 * over (§5.4, §5.6). A Resume, Pause or Cancel click cancels that.
 */
export class CatalogJobs {
  private readonly run: JobRun;
  private readonly waits = new Map<string, () => void>();
  /** When a job waiting on the store resumes by itself, for the jobs list. */
  private readonly resumesAt = new Map<string, number>();
  /** Jobs already resumed once after a store's wait: limited again, they wait for a click. */
  private readonly resumedAfterWait = new Set<string>();

  constructor(
    private readonly engine: JobEngine,
    deps: Omit<CatalogDeps, 'onSelfPause'>,
  ) {
    this.run = catalogRun({
      ...deps,
      onSelfPause: (jobId, reason, until) => this.resumeLater(jobId, reason, until),
    });
  }

  async start(input: CatalogStart, settings: Settings): Promise<StartResult> {
    const scope: CatalogScope = {
      origin: input.origin,
      prefix: input.prefix,
      reported: input.reported,
    };
    const { result } = await this.engine.start(
      {
        type: 'catalog',
        storeKey: input.storeKey,
        scope,
        settings,
        unit: 'products',
        snapshotId: crypto.randomUUID(),
      },
      this.run,
      'write',
    );
    return result;
  }

  resume(jobId: string): Promise<StartResult> {
    this.forget(jobId);
    return this.engine.resume(jobId, this.run, 'write');
  }

  pause(jobId: string): Promise<boolean> {
    this.forget(jobId);
    return this.engine.pause(jobId);
  }

  cancel(jobId: string): Promise<boolean> {
    this.forget(jobId);
    return this.engine.cancel(jobId);
  }

  /** When a job paused by the store's wait resumes by itself, or null. */
  resumeTime(jobId: string): number | null {
    return this.resumesAt.get(jobId) ?? null;
  }

  close(): void {
    for (const stop of this.waits.values()) stop();
    this.waits.clear();
    this.resumesAt.clear();
  }

  private forget(jobId: string): void {
    this.waits.get(jobId)?.();
    this.waits.delete(jobId);
    this.resumesAt.delete(jobId);
  }

  private resumeLater(jobId: string, reason: JobReason, until: number | null): void {
    this.forget(jobId);
    const resume = (): void => {
      this.waits.delete(jobId);
      this.resumesAt.delete(jobId);
      void this.engine.resume(jobId, this.run, 'write');
    };
    if (reason === 'offline') {
      this.waits.set(jobId, whenOnline(resume));
    } else if (reason === 'store-limiting' && until !== null) {
      if (this.resumedAfterWait.has(jobId)) return;
      this.resumedAfterWait.add(jobId);
      const timer = setTimeout(resume, Math.max(0, until - Date.now()));
      this.waits.set(jobId, () => clearTimeout(timer));
      this.resumesAt.set(jobId, until);
    }
  }
}
