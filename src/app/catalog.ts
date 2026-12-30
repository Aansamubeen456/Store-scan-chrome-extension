// The catalog load as a job (SRS F5; docs/DESIGN.md §5): which way its scope says to load
// (`app/pages-load.ts`, `app/catalog-fallback.ts`), and the panel's start, resume, pause and cancel.
import type { CatalogScope, FallbackReader } from '../core/catalog/load';
import { storeConcurrency, type Settings } from '../core/settings/schema';
import type { GraphqlMarket } from '../core/shopify/graphql';
import { readCollectionRef, type CollectionRef } from '../core/catalog/collections';
import { isRoot } from '../core/shopify/prefix';
import { GraphqlLoad, SitemapLoad } from './catalog-fallback';
import { collectionsListRun } from './collections';
import { enrichRun } from './enrich';
import { membershipRun } from './membership';
import type { JobContext, JobEngine, JobOutcome, JobRun, StartResult } from './jobs';
import { pinCeiling } from './net';
import { PagesLoad } from './pages-load';
import { SelfResume } from './self-resume';
import type { CatalogDeps } from './snapshot-load';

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
  const { origin, prefix, reported, reader, market, collection, headless } = value as Record<
    string,
    unknown
  >;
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
    if (checked === null) return null;
    scope.market = checked;
  }
  if (headless !== undefined) {
    // Its one job tries both other ways by itself (R209).
    if (headless !== true || scope.reader !== undefined || collection !== undefined) return null;
    scope.headless = true;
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
    const unpin = (deps.pinCeiling ?? pinCeiling)(host, storeConcurrency(ctx.job.settings));
    // Stops this run's own requests once it has settled, even while others are still out.
    const own = new AbortController();
    try {
      if (scope.headless === true)
        return await headlessRun(deps, ctx, scope, snapshotId, own.signal);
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
 * A store without the Online Store (S4; F5-FB, R209): its Storefront API, tried once, and when that gives
 * no product at all, its sitemap — in the same job, which carries on where its cursor says.
 */
async function headlessRun(
  deps: CatalogDeps,
  ctx: JobContext,
  scope: CatalogScope,
  snapshotId: string,
  own: AbortSignal,
): Promise<JobOutcome> {
  const { cursor } = ctx.job;
  let { errorSummary } = ctx.job;
  if (cursor?.reader === 'sitemap') {
    return await new SitemapLoad(deps, ctx, scope, snapshotId, own).run();
  }
  // Paused after the API gave nothing and before the sitemap's first answer was saved: on to that.
  const apiDone = cursor !== null && cursor.saved === false && typeof cursor.stop === 'string';
  if (!apiDone) {
    const api = new GraphqlLoad(deps, ctx, scope, snapshotId, own);
    const outcome = await api.run();
    const gaveNothing =
      outcome.state === 'failed' &&
      (outcome.reason === 'graphql-unavailable' || outcome.reason === 'format-changed');
    if (!gaveNothing) return outcome;
    errorSummary = api.errorsSoFar;
  }
  const next: JobContext = { ...ctx, job: { ...ctx.job, cursor: null, errorSummary } };
  return await new SitemapLoad(deps, next, scope, snapshotId, own).run();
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
  /** The visit's country and language, for the Storefront API (§6.3). */
  market?: GraphqlMarket;
  /** A store without the Online Store (S4): the other ways in, in one job (R209). */
  headless?: true;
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
  private readonly waits: SelfResume;

  constructor(
    private readonly engine: JobEngine,
    deps: Omit<CatalogDeps, 'onSelfPause'>,
  ) {
    this.waits = new SelfResume((jobId) => this.engine.resume(jobId, this.run, 'write'));
    const withPause: CatalogDeps = { ...deps, onSelfPause: this.waits.later };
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
    if (input.market !== undefined) scope.market = input.market;
    if (input.headless === true) scope.headless = true;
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
    input: Omit<CollectionsStart, 'reported'> & {
      collection: CollectionRef;
      market?: GraphqlMarket;
    },
    settings: Settings,
  ): Promise<StartResult> {
    const scope: CatalogScope = {
      origin: input.origin,
      prefix: input.prefix,
      reported: null,
      collection: input.collection,
    };
    if (input.market !== undefined) scope.market = input.market;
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
    this.waits.forget(jobId);
    return this.engine.resume(jobId, this.run, 'write');
  }

  pause(jobId: string): Promise<boolean> {
    this.waits.forget(jobId);
    return this.engine.pause(jobId);
  }

  cancel(jobId: string): Promise<boolean> {
    this.waits.forget(jobId);
    return this.engine.cancel(jobId);
  }

  /** When a job paused by the store's wait resumes by itself, or null. */
  resumeTime(jobId: string): number | null {
    return this.waits.timeOf(jobId);
  }

  close(): void {
    this.waits.close();
  }
}
