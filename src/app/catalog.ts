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
  type CatalogReport,
  type CatalogScope,
  type FallbackReader,
  type SettledPage,
} from '../core/catalog/load';
import type { ProductSource } from '../core/catalog/record';
import { addError, type JobReason } from '../core/jobs/job';
import { storeConcurrency, type Settings } from '../core/settings/schema';
import type { GraphqlMarket } from '../core/shopify/graphql';
import { isRoot } from '../core/shopify/prefix';
import { isProductsPage, productsPageUrl, readProductsPage } from '../core/shopify/products';
import { whenOnline } from '../platform/online';
import { STORE_REQUESTS_MAX } from '../shared/limits';
import { GraphqlLoad, SitemapLoad } from './catalog-fallback';
import type { JobContext, JobEngine, JobOutcome, JobRun, StartResult } from './jobs';
import { pinStoreCeiling } from './net';
import { PAUSED, SnapshotLoad, turnReaderOff, type CatalogDeps, type Step } from './snapshot-load';

export type { CatalogDeps } from './snapshot-load';
export { isProductsReaderOff, isReaderOff } from './snapshot-load';

const READERS: readonly FallbackReader[] = ['storefront-graphql', 'sitemap'];

/** `@inContext`'s values, checked again: they come back from the database (§6.3). */
function readMarket(value: unknown): GraphqlMarket | null {
  if (typeof value !== 'object' || value === null) return null;
  const { country, language } = value as Record<string, unknown>;
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country)) return null;
  if (
    language !== null &&
    (typeof language !== 'string' || !/^[A-Z]{2,3}(_[A-Z]{2})?$/.test(language))
  ) {
    return null;
  }
  return { country, language };
}

/** A job's scope as saved, checked before use: it comes back from the database. */
export function readCatalogScope(value: unknown): CatalogScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const { origin, prefix, reported, reader, market } = value as Record<string, unknown>;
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
  const scope: CatalogScope = { origin, prefix, reported };
  if (reader !== undefined) {
    if (!READERS.includes(reader as FallbackReader)) return null;
    scope.reader = reader as FallbackReader;
  }
  if (market !== undefined) {
    const checked = readMarket(market);
    if (checked === null || scope.reader !== 'storefront-graphql') return null;
    scope.market = checked;
  }
  return scope;
}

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
      const load =
        scope.reader === 'storefront-graphql'
          ? new GraphqlLoad(deps, ctx, scope, snapshotId, own.signal)
          : scope.reader === 'sitemap'
            ? new SitemapLoad(deps, ctx, scope, snapshotId, own.signal)
            : new PagesLoad(deps, ctx, scope, snapshotId, own.signal);
      return await load.run();
    } finally {
      own.abort();
      unpin();
    }
  };
}

/** F5's primary path: `products.json` page by page. */
class PagesLoad extends SnapshotLoad<CatalogCursor> {
  protected readonly sources: ProductSource[] = ['products.json'];

  constructor(
    deps: CatalogDeps,
    ctx: JobContext,
    scope: CatalogScope,
    snapshotId: string,
    own: AbortSignal,
  ) {
    super(deps, ctx, scope, snapshotId, own, firstCursor(null));
  }

  protected report(cursor: CatalogCursor): CatalogReport {
    return catalogReport(this.scope, cursor);
  }

  protected complete(report: CatalogReport): boolean {
    return isComplete(report);
  }

  protected async load(): Promise<JobOutcome> {
    if (this.ctx.job.cursor === null) {
      // Step 0: the currency of `products.json` prices, from `/cart.js` in the same request mode.
      const checked = await this.cartCurrency();
      if (!('currency' in checked)) return checked;
      this.cursor = firstCursor(checked.currency);
    } else {
      const cursor = readCatalogCursor(this.ctx.job.cursor);
      if (cursor === null) return { state: 'completed_with_gaps', reason: 'older-version' };
      const resumed = await this.restore(cursor, true);
      if (resumed !== null) return resumed;
    }
    return this.readPages();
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
          this.ask(productsPageUrl(this.scope.origin, this.scope.prefix, issued), {
            expect: 'json',
            accept: isProductsPage,
          }),
        );
      }
      const page = this.cursor.nextPage;
      const step = await (out.get(page) as Promise<Step>);
      out.delete(page);

      if (step.kind === 'cancelled') return PAUSED;
      if (step.kind === 'pause') return this.pause(step.reason, step.until);
      if (step.kind === 'stopped-by-store') return this.stoppedByStore(`page ${page}`);

      const settled: SettledPage =
        step.kind === 'json'
          ? { kind: 'read', page: readProductsPage(step.value) }
          : { kind: 'failed', reason: step.kind === 'xml' ? 'unexpected-answer' : step.reason };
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
      turnReaderOff('products.json', this.scope.origin, 'products.format-changed');
    }

    // Nothing usable from the first page: no snapshot is made (§5.6 "failed").
    if (
      !this.headerSaved &&
      added.length === 0 &&
      next.stop !== null &&
      next.stop !== 'last-page'
    ) {
      return this.fail(
        next,
        next.stop === 'format-changed' ? 'format-changed' : 'catalog-unavailable',
      );
    }

    const products =
      settled.kind === 'read'
        ? added.flatMap(({ index, fetchIndex }) => {
            const product = settled.page.products[index];
            return product === undefined
              ? []
              : [
                  {
                    record: product.record,
                    fetchIndex,
                    page,
                    variantsMayBeCut: product.variantsMayBeCut,
                  },
                ];
          })
        : [];
    const { records, rows } = await this.rowsFor(products, 'products.json');
    await this.save(next, records, rows);
    return null;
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
  /** A fallback's reader (F5-FB); absent for `products.json`. */
  reader?: FallbackReader;
  /** GraphQL, viewing prefix only: the visit's country and language (§6.3). */
  market?: GraphqlMarket;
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
    if (input.reader !== undefined) scope.reader = input.reader;
    if (input.reader === 'storefront-graphql' && input.market !== undefined) {
      scope.market = input.market;
    }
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
