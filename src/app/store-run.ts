// What every run that asks a store shares (SRS F5, F5-FB; docs/DESIGN.md §5.1 V242, §5.3, §5.6, §6.6, §12.3):
// one answer as a run sees it, pausing itself, `/cart.js` for the currency, asking the user before many
// more requests (the fallback cost rule), and reading the sitemap and single products. A load of a new
// snapshot builds on it (`app/snapshot-load.ts`), and so does the check for missed products
// (`app/sitemap-check.ts`).
import { approved, type AskingCursor, type FallbackAsk } from '../core/catalog/asking';
import type { PageFailure } from '../core/catalog/load';
import type { ProductSource } from '../core/catalog/record';
import { addError, type ErrorSummary, type JobReason } from '../core/jobs/job';
import type { Outcome } from '../core/net/limiter';
import type { Expect } from '../core/net/request';
import { storeConcurrency } from '../core/settings/schema';
import { isProductJs, productJsUrl } from '../core/shopify/product-js';
import { cartCurrency, cartUrl, isCartAnswer } from '../core/shopify/products';
import {
  productSitemapFiles,
  readProductsSitemap,
  sitemapIndexUrl,
  type ParseSitemap,
  type SitemapProduct,
} from '../core/shopify/sitemap';
import { SnapshotGone, type SitemapItemRow } from '../db/catalog';
import type { StoreScanDb } from '../db/open';
import { logDiagnostic } from '../platform/diagnostics';
import type { DiagnosticCode } from '../shared/diagnostics';
import { STORE_REQUESTS_MAX } from '../shared/limits';
import { isQuotaError } from '../shared/quota';
import type { JobContext, JobOutcome } from './jobs';
import { pinCeiling, storeRequest, type StoreRequestOptions } from './net';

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

/** A reader: of products, or of the collection list (F6). */
export type ReaderName = ProductSource | 'collections.json';

/** Readers turned off by a changed format stay off until the panel reopens (§6.7, D41). */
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
/** How a step that isn't an answer ends the run, or null for an answer or a failure. */
export type Halt = { outcome: JobOutcome } | null;

/** The store, and the market prefix pinned for the whole run (P8). */
export interface StoreScope {
  origin: string;
  prefix: string;
}

/**
 * Runs `work` with as many requests at once as the job's settings allow. The signal it gets stops the
 * run's own requests once it has settled, even while others are still out.
 */
export async function askingStore(
  deps: CatalogDeps,
  ctx: JobContext,
  origin: string,
  work: (own: AbortSignal) => Promise<JobOutcome>,
): Promise<JobOutcome> {
  const { host } = new URL(origin);
  const unpin = (deps.pinCeiling ?? pinCeiling)(host, storeConcurrency(ctx.job.settings));
  const own = new AbortController();
  try {
    return await work(own.signal);
  } finally {
    own.abort();
    unpin();
  }
}

export abstract class StoreRun<C extends AskingCursor, S extends StoreScope = StoreScope> {
  protected readonly now: () => number;
  private readonly request: NonNullable<CatalogDeps['request']>;
  protected readonly signal: AbortSignal;
  protected errors: ErrorSummary;
  /** This run's answers and how long they took: the pace a question's time is told by (V244). */
  protected readonly answered = { requests: 0, ms: 0 };

  constructor(
    protected readonly deps: CatalogDeps,
    protected readonly ctx: JobContext,
    protected readonly scope: S,
    own: AbortSignal,
    protected cursor: C,
  ) {
    this.now = deps.now ?? Date.now;
    this.request = deps.request ?? storeRequest;
    this.signal = AbortSignal.any([ctx.signal, own]);
    this.errors = ctx.job.errorSummary;
  }

  protected abstract load(): Promise<JobOutcome>;
  /** Saves the cursor, with whatever the run saves beside it, in one checkpoint. */
  protected abstract save(next: C): Promise<void>;
  /** S5, S6 or a refusal: how the run ends, keeping what it saved. */
  protected abstract stopped(
    why: 'stopped-by-store' | 'refused',
    where: string,
  ): Promise<JobOutcome>;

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

  /** How many requests the job may make before it asks (F14), as it was when the job started. */
  protected get askAbove(): number {
    return this.ctx.job.settings.askBeforeRequests;
  }

  /** Saves the estimate and pauses: the user's Continue is the agreement (F5-FB). */
  protected async askFirst(ask: FallbackAsk): Promise<JobOutcome> {
    const { requests, ms } = this.answered;
    // Before the first request of its kind, the load's own pages tell the pace.
    const timeMs =
      ask.timeMs ??
      (ask.requests === null || requests === 0 ? null : Math.round((ms / requests) * ask.requests));
    await this.save({ ...this.cursor, ask: { ...ask, timeMs } });
    return this.pause('needs-approval', null);
  }

  /** A resumed cursor: a load paused to ask is resumed only by the user's Continue click. */
  protected resumed(cursor: C): C {
    return cursor.ask === null ? cursor : approved(cursor);
  }

  /** The next kind of request is counted and asked about by itself: an OK covers what it showed. */
  protected freshCount(cursor: C): C {
    return { ...cursor, requests: 0, waitedMs: 0, approved: false, ask: null };
  }

  /** An answer's wait, counted for the time estimate. */
  protected async timed(step: () => Promise<Step>): Promise<Step> {
    const started = this.now();
    const result = await step();
    const waited = Math.max(0, this.now() - started);
    this.cursor = {
      ...this.cursor,
      requests: this.cursor.requests + 1,
      waitedMs: this.cursor.waitedMs + waited,
    };
    return result;
  }

  /** Pauses, cancels and stops: how they end the load. A refusal is the caller's to judge. */
  protected async halt(step: Step, where: string): Promise<Halt> {
    switch (step.kind) {
      case 'cancelled':
        return { outcome: PAUSED };
      case 'pause':
        return { outcome: await this.pause(step.reason, step.until) };
      case 'stopped-by-store':
        return { outcome: await this.stopped('stopped-by-store', where) };
      default:
        return null;
    }
  }

  /** `/sitemap.xml`: the product files to read (§6.6); empty when it couldn't be read. */
  protected async sitemapFiles(): Promise<string[] | { outcome: JobOutcome }> {
    const step = await this.timed(() =>
      this.ask(sitemapIndexUrl(this.scope.origin), { expect: 'xml', accept: () => true }),
    );
    const halted = await this.halt(step, 'sitemap');
    if (halted !== null) return halted;
    const xml = step.kind === 'xml' ? (this.deps.parseSitemap?.(step.text) ?? null) : null;
    const files =
      xml === null || xml.root !== 'index'
        ? []
        : productSitemapFiles(xml, this.scope.origin, this.scope.prefix).files;
    if (files.length === 0) this.errors = addError(this.errors, 'no-product-sitemap', 'sitemap');
    return files;
  }

  /** The products the sitemap's files name, each once, in their order (§6.6). */
  protected async sitemapProducts(
    files: readonly string[],
  ): Promise<{ products: SitemapProduct[]; failedFiles: number } | { outcome: JobOutcome }> {
    const seen = new Set<string>();
    const products: SitemapProduct[] = [];
    let failedFiles = 0;
    for (const file of files) {
      const step = await this.timed(() => this.ask(file, { expect: 'xml', accept: () => true }));
      const halted = await this.halt(step, 'sitemap');
      if (halted !== null) return halted;
      const xml = step.kind === 'xml' ? (this.deps.parseSitemap?.(step.text) ?? null) : null;
      if (xml === null || xml.root !== 'urlset') {
        failedFiles += 1;
        const reason = step.kind === 'xml' ? 'unexpected-answer' : failureOf(step);
        this.errors = addError(this.errors, reason, new URL(file).pathname);
        continue;
      }
      for (const product of readProductsSitemap(xml, this.scope.origin).products) {
        if (seen.has(product.handle)) continue;
        seen.add(product.handle);
        products.push(product);
      }
    }
    return { products, failedFiles };
  }

  /**
   * Each item's `.js`, up to four out at once as the host's limiter allows, settled strictly in the
   * items' order. `settle` gets null for a handle that would leave the store's origin or prefix: it is
   * never requested (§6.4). It ends the reading with an outcome, or with `stop`.
   */
  protected async readEach(
    items: readonly SitemapItemRow[],
    settle: (item: SitemapItemRow, step: Step | null) => Promise<JobOutcome | 'stop' | null>,
  ): Promise<JobOutcome | null> {
    const out: { item: SitemapItemRow; step: Promise<Step | null> }[] = [];
    let issued = 0;
    for (;;) {
      while (issued < items.length && out.length < STORE_REQUESTS_MAX) {
        const item = items[issued] as SitemapItemRow;
        const url = productJsUrl(this.scope.origin, this.scope.prefix, item.handle);
        const step =
          url === null
            ? Promise.resolve(null)
            : this.ask(url, { expect: 'ajax', accept: isProductJs });
        out.push({ item, step });
        issued += 1;
      }
      const next = out.shift();
      if (next === undefined) return null;
      const step = await next.step;
      if (step !== null) {
        const halted = await this.halt(step, `product ${next.item.handle}`);
        if (halted !== null) return halted.outcome;
        this.cursor = { ...this.cursor, requests: this.cursor.requests + 1 };
      }
      const ended = await settle(next.item, step);
      if (ended === 'stop') return null;
      if (ended !== null) return ended;
    }
  }
}
