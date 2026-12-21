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
import { addError, type JobProgress, type JobReason } from '../core/jobs/job';
import { storeConcurrency, type Settings } from '../core/settings/schema';
import type { GraphqlMarket } from '../core/shopify/graphql';
import { readCollectionRef, type CollectionRef } from '../core/catalog/collections';
import { collectionProductsUrl } from '../core/shopify/collections';
import { isRoot } from '../core/shopify/prefix';
import { isProductsPage, productsPageUrl, readProductsPage } from '../core/shopify/products';
import { whenOnline } from '../platform/online';
import { STORE_REQUESTS_MAX } from '../shared/limits';
import { GraphqlLoad, SitemapLoad } from './catalog-fallback';
import { collectionsListRun } from './collections';
import { enrichRun } from './enrich';
import { membershipRun } from './membership';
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
  const { origin, prefix, reported, reader, market, collection } = value as Record<string, unknown>;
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
  if (collection !== undefined) {
    const checked = readCollectionRef(collection);
    // A collection is read from its own `products.json` only (F6 step 2).
    if (checked === null || scope.reader !== undefined) return null;
    scope.collection = checked;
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

/**
 * F5's primary path: `products.json` page by page; or, for a `collection` job, the collection's own
 * `products.json` in its order (F6 step 2) — the same pages, rules and converter.
 */
class PagesLoad extends SnapshotLoad<CatalogCursor> {
  protected readonly sources: ProductSource[];
  private readonly source: ProductSource;
  private readonly collection: CollectionRef | undefined;

  constructor(
    deps: CatalogDeps,
    ctx: JobContext,
    scope: CatalogScope,
    snapshotId: string,
    own: AbortSignal,
  ) {
    super(deps, ctx, scope, snapshotId, own, firstCursor(null));
    this.collection = scope.collection;
    this.source = this.collection === undefined ? 'products.json' : 'collection-products.json';
    this.sources = [this.source];
  }

  protected report(cursor: CatalogCursor): CatalogReport {
    // A collection's `products_count` is a hint only (F6 step 1): its report trusts no count, and
    // the hint stays with the collection on the snapshot.
    return catalogReport(
      this.collection === undefined ? this.scope : { ...this.scope, reported: null },
      cursor,
    );
  }

  protected override progress(cursor: CatalogCursor): JobProgress {
    if (this.collection === undefined) return super.progress(cursor);
    return { done: cursor.received, unit: 'products' };
  }

  private pageUrl(page: number): string {
    const { origin, prefix } = this.scope;
    return this.collection === undefined
      ? productsPageUrl(origin, prefix, page)
      : collectionProductsUrl(origin, prefix, this.collection.handle, page);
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
    // A collection's hint only plans how many pages to ask for at once, never when to stop.
    const planned = plannedPages(this.collection?.productsCountReported ?? this.scope.reported);
    // Page 1 first, alone: it shows results fast and tells whether the list exists (F5 step 1).
    let limit = this.cursor.nextPage === 1 ? 1 : Math.max(this.cursor.nextPage, planned);
    let issued = this.cursor.nextPage - 1;
    const out = new Map<number, Promise<Step>>();

    while (this.cursor.stop === null) {
      while (issued < limit && out.size < STORE_REQUESTS_MAX) {
        issued += 1;
        out.set(
          issued,
          this.ask(this.pageUrl(issued), {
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
    // A collection's page changing turns off collections only: the product list may still work.
    if (next.stop === 'format-changed') {
      turnReaderOff(this.source, this.scope.origin, 'products.format-changed');
    }

    // Nothing usable from the first page: no snapshot is made (§5.6 "failed").
    if (
      !this.headerSaved &&
      added.length === 0 &&
      next.stop !== null &&
      next.stop !== 'last-page'
    ) {
      return this.fail(next, this.unavailable(next, settled));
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
    const { records, rows } = await this.rowsFor(products, this.source);
    await this.save(next, records, rows);
    return null;
  }

  /** Why a load ended with nothing saved. */
  private unavailable(next: CatalogCursor, settled: SettledPage): JobReason {
    if (next.stop === 'format-changed') return 'format-changed';
    if (this.collection === undefined) return 'catalog-unavailable';
    // A 404 for a collection: it isn't published to the online store (F6), not a fault.
    return settled.kind === 'failed' && settled.reason === 'not-available'
      ? 'collection-not-published'
      : 'collection-unavailable';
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

/** What the panel knows when the user loads the collection list (F6 step 1, P8). */
export interface CollectionsStart {
  storeKey: string;
  origin: string;
  prefix: string;
  /** The store-reported collection count (F2), or null: a hint only. */
  reported: number | null;
}

/** What the panel knows when the user adds barcodes and weights (F5, D78). */
export interface EnrichStart {
  storeKey: string;
  /** The catalog snapshot whose products are enriched. */
  snapshotId: string;
  origin: string;
  /** The catalog's own market prefix. */
  prefix: string;
  /** The chosen products, in the list's order. */
  products: readonly { id: string; handle: string }[];
}

/**
 * The panel's catalog jobs — the product list, its fallbacks, the collection list, a single
 * collection's products and the membership run: start, resume, pause, cancel. A job that paused itself resumes by itself
 * while this panel stays open: on the `online` event, or once when the store's wait is over (§5.4,
 * §5.6). A Resume, Pause or Cancel click cancels that.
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
    const withPause: CatalogDeps = {
      ...deps,
      onSelfPause: (jobId, reason, until) => this.resumeLater(jobId, reason, until),
    };
    const catalog = catalogRun(withPause);
    const list = collectionsListRun(withPause);
    const membership = membershipRun(withPause);
    const enrich = enrichRun(withPause);
    // One run for every type, so Resume works without knowing which kind of job it is.
    this.run = (ctx) => {
      switch (ctx.job.type) {
        case 'collections-list':
          return list(ctx);
        case 'membership':
          return membership(ctx);
        case 'enrich':
          return enrich(ctx);
        default:
          return catalog(ctx);
      }
    };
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

  /** Loads the store's collection list (F6 step 1). */
  async startCollections(input: CollectionsStart, settings: Settings): Promise<StartResult> {
    const { result } = await this.engine.start(
      {
        type: 'collections-list',
        storeKey: input.storeKey,
        scope: { origin: input.origin, prefix: input.prefix, reported: input.reported },
        settings,
        unit: 'collections',
        snapshotId: crypto.randomUUID(),
      },
      this.run,
      'write',
    );
    return result;
  }

  /**
   * Reads which products every collection holds (F6 step 4, D77): the list again, then each
   * collection's products. Past 50 requests it pauses for the user's OK.
   */
  async startMembership(input: CollectionsStart, settings: Settings): Promise<StartResult> {
    const { result } = await this.engine.start(
      {
        type: 'membership',
        storeKey: input.storeKey,
        scope: { origin: input.origin, prefix: input.prefix, reported: input.reported },
        settings,
        unit: 'collections',
        snapshotId: crypto.randomUUID(),
      },
      this.run,
      'write',
    );
    return result;
  }

  /**
   * Adds barcodes and weights to the chosen products of a catalog snapshot (F5, D78): one `.js`
   * each, under the catalog's own market. Above the setting's number of products it pauses for the
   * user's OK first. It takes the snapshot's write lock, so a delete waits for it (D46).
   */
  async startEnrich(input: EnrichStart, settings: Settings): Promise<StartResult> {
    const { result } = await this.engine.start(
      {
        type: 'enrich',
        storeKey: input.storeKey,
        scope: { snapshotId: input.snapshotId, origin: input.origin, prefix: input.prefix },
        settings,
        unit: 'products',
        snapshotId: input.snapshotId,
        items: input.products.map(({ id, handle }) => ({
          productId: id,
          handle,
          status: 'planned',
        })),
      },
      this.run,
      'write',
    );
    return result;
  }

  /** Loads one collection's products, in its own order (F6 step 2). */
  async startCollection(
    input: Omit<CollectionsStart, 'reported'> & { collection: CollectionRef },
    settings: Settings,
  ): Promise<StartResult> {
    const scope: CatalogScope = {
      origin: input.origin,
      prefix: input.prefix,
      reported: null,
      collection: input.collection,
    };
    const { result } = await this.engine.start(
      {
        type: 'collection',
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
