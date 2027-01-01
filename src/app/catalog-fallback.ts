// F5's fallback loads as jobs (SRS F5-FB, R261–R265; docs/DESIGN.md §5.3, §6.3, §6.6, V242–V251): (a) Storefront GraphQL,
// page by page by cursor, and (b) the sitemap's product addresses, then each product's `.js`. Each
// makes a snapshot like a `products.json` load, and asks before it goes past 50 requests (the
// fallback cost rule): it pauses with its estimate, and the user's Continue is the agreement.
import { askFor, mustAsk } from '../core/catalog/asking';
import {
  fallbackReport,
  firstGraphqlCursor,
  firstSitemapCursor,
  graphqlPagesLeft,
  readFallbackCursor,
  settleGraphqlPage,
  settleItem,
  withMoreVariants,
  type GraphqlCursor,
  type GraphqlPageRead,
  type ItemFailure,
  type SettledItem,
  type SitemapCursor,
} from '../core/catalog/fallback';
import { isComplete, type CatalogReport, type CatalogScope } from '../core/catalog/load';
import type { ProductSource } from '../core/catalog/record';
import { addError, type JobProgress, type JobReason } from '../core/jobs/job';
import type { Warnings } from '../core/shopify/convert';
import {
  DEFAULT_MARKET,
  graphqlProblem,
  productsQueryBody,
  readGraphqlProductsPage,
  smallerPageSize,
  type GraphqlProduct,
} from '../core/shopify/graphql';
import { readProductJs } from '../core/shopify/product-js';
import { sitemapItemsFrom, type SitemapItemRow } from '../db/catalog';
import { HEADLESS_TRIES } from '../shared/limits';
import { AskingLoad, VariantsLoad } from './asking-load';
import type { JobContext, JobOutcome } from './jobs';
import type { ProductToSave } from './snapshot-load';
import { failureOf, turnReaderOff, type CatalogDeps } from './store-run';

/** A cursor that records whether the snapshot's header exists (§5.3). */
const saved = <C extends GraphqlCursor | SitemapCursor>(cursor: C, headerSaved: boolean): C => ({
  ...cursor,
  saved: headerSaved,
});

/** F5-FB (a): the tokenless Storefront API, by cursor (§6.3). */
export class GraphqlLoad extends AskingLoad<GraphqlCursor> {
  protected readonly sources: ProductSource[] = ['storefront-graphql'];

  constructor(
    deps: CatalogDeps,
    ctx: JobContext,
    scope: CatalogScope,
    snapshotId: string,
    own: AbortSignal,
  ) {
    super(deps, ctx, scope, snapshotId, own, firstGraphqlCursor());
  }

  protected report(cursor: GraphqlCursor): CatalogReport {
    return fallbackReport(this.scope, cursor);
  }

  protected complete(report: CatalogReport): boolean {
    return isComplete(report);
  }

  protected override marked(cursor: GraphqlCursor, headerSaved: boolean): GraphqlCursor {
    return saved(cursor, headerSaved);
  }

  private get market() {
    return this.scope.market ?? DEFAULT_MARKET;
  }

  protected async load(): Promise<JobOutcome> {
    if (this.ctx.job.cursor !== null) {
      const cursor = readFallbackCursor(this.ctx.job.cursor, 'storefront-graphql');
      if (cursor === null || cursor.reader !== 'storefront-graphql') {
        return { state: 'completed_with_gaps', reason: 'older-version' };
      }
      const resumed = await this.restore(this.resumed(cursor), cursor.saved);
      if (resumed !== null) return resumed;
    }
    return this.readPages();
  }

  private async readPages(): Promise<JobOutcome> {
    while (this.cursor.stop === null) {
      // The fallback cost rule, from the first page's answer on: its cost sizes the estimate.
      if (this.cursor.pages > 0 || this.cursor.requests >= Math.max(1, this.askAbove)) {
        const left = graphqlPagesLeft(this.cursor, this.scope.reported);
        if (mustAsk(this.cursor, left, this.askAbove)) {
          return this.askFirst(askFor(this.cursor, 'pages', left, this.cursor.first));
        }
      }
      const page = this.cursor.pages + 1;
      const step = await this.query(
        productsQueryBody(this.cursor.first, this.cursor.after, this.market),
        // A headless store's is asked once: any failure goes on to its sitemap (R209).
        this.scope.headless === true && !this.headerSaved,
      );
      const halted = await this.halt(step, `page ${page}`);
      if (halted !== null) return halted.outcome;
      if (step.kind === 'refused' && this.headerSaved) {
        return this.stopped('refused', `page ${page}`);
      }

      if (step.kind !== 'json') {
        const reason = failureOf(step);
        this.errors = addError(this.errors, reason, `page ${page}`);
        // A cursor can't skip a page: the load stops at the first one that keeps failing.
        const next: GraphqlCursor = {
          ...this.cursor,
          failedPages: [...this.cursor.failedPages, { page, reason }],
          stop: 'pages-failing',
        };
        if (!this.headerSaved) return this.fail(next, 'graphql-unavailable');
        await this.save(next);
        return this.outcome();
      }

      if (graphqlProblem(step.value) === 'too-complex') {
        const smaller = smallerPageSize(this.cursor.first);
        if (smaller === null) {
          const next: GraphqlCursor = { ...this.cursor, stop: 'product-too-large' };
          if (!this.headerSaved) return this.fail(next, 'graphql-unavailable');
          await this.save(next);
          return this.outcome();
        }
        this.cursor = { ...this.cursor, first: smaller };
        continue;
      }

      const read = readGraphqlProductsPage(step.value);
      if (read.formatChanged) {
        turnReaderOff('storefront-graphql', this.scope.origin, 'graphql.format-changed');
        const next: GraphqlCursor = { ...this.cursor, stop: 'format-changed' };
        if (!this.headerSaved) return this.fail(next, 'format-changed');
        await this.save(next);
        return this.outcome();
      }

      // Products with more than 100 variants: the rest by their own cursor (F5-FB).
      const products: GraphqlProduct[] = [];
      const unread = new Set<string>();
      const warnings: Warnings = { ...read.warnings };
      for (const product of read.products) {
        if (product.moreVariants === null) {
          products.push(product);
          continue;
        }
        let ask = false;
        const more = await this.variantsAfter(
          product.record,
          product.moreVariants,
          this.market,
          warnings,
          () => {
            ask = mustAsk(this.cursor, 1, this.askAbove);
            return !ask;
          },
        );
        if (more.kind === 'halt') return more.outcome;
        if (ask) {
          // The page is read again after the OK: its cursor hasn't moved.
          const left = graphqlPagesLeft(this.cursor, this.scope.reported);
          return this.askFirst(askFor(this.cursor, 'pages', left, this.cursor.first));
        }
        if (more.kind === 'refused') {
          products.push(product);
          unread.add(product.record.id);
          continue;
        }
        products.push(withMoreVariants(product, more.variants, more.currencies));
        if (!more.complete) unread.add(product.record.id);
      }

      const pageRead: GraphqlPageRead = {
        products,
        failed: read.failed,
        after: read.after,
        cost: read.cost,
        warnings,
        unread,
      };
      const { cursor, added } = settleGraphqlPage(this.cursor, this.seen, pageRead);
      // An empty list says nothing about a headless store: its products may only be elsewhere (P1).
      if (this.scope.headless === true && !this.headerSaved && added.length === 0) {
        return this.fail({ ...cursor, stop: 'pages-failing' }, 'graphql-unavailable');
      }
      const toSave: ProductToSave[] = added.flatMap(({ index, fetchIndex }) => {
        const product = products[index];
        return product === undefined ? [] : [{ record: product.record, fetchIndex, page }];
      });
      const { records, rows } = await this.rowsFor(toSave, 'storefront-graphql');
      await this.save(cursor, records, rows);
    }
    return this.outcome();
  }
}

/** F5-FB (b): the sitemap's product addresses, then each product's `.js` (§6.6, §6.1). */
export class SitemapLoad extends VariantsLoad<SitemapCursor> {
  protected readonly sources: ProductSource[] = ['product.js'];

  constructor(
    deps: CatalogDeps,
    ctx: JobContext,
    scope: CatalogScope,
    snapshotId: string,
    own: AbortSignal,
  ) {
    super(deps, ctx, scope, snapshotId, own, firstSitemapCursor(null, []));
  }

  protected report(cursor: SitemapCursor): CatalogReport {
    return fallbackReport(this.scope, cursor);
  }

  protected complete(report: CatalogReport): boolean {
    return isComplete(report);
  }

  protected override marked(cursor: SitemapCursor, headerSaved: boolean): SitemapCursor {
    return saved(cursor, headerSaved);
  }

  protected override progress(cursor: SitemapCursor): JobProgress {
    const progress: JobProgress = { done: cursor.received, unit: 'products' };
    if (cursor.phase === 'products') progress.total = cursor.listed;
    else if (this.scope.reported !== null) progress.total = this.scope.reported;
    return progress;
  }

  protected async load(): Promise<JobOutcome> {
    if (this.deps.parseSitemap === undefined) return { state: 'failed', reason: 'nothing-saved' };
    if (this.ctx.job.cursor === null) {
      const started = await this.readIndex();
      if (started !== null) return started;
    } else {
      const cursor = readFallbackCursor(this.ctx.job.cursor, 'sitemap');
      if (cursor === null || cursor.reader !== 'sitemap') {
        return { state: 'completed_with_gaps', reason: 'older-version' };
      }
      const resumed = await this.restore(this.resumed(cursor), cursor.saved);
      if (resumed !== null) return resumed;
    }
    if (this.cursor.phase === 'files') {
      const listed = await this.readFiles();
      if (listed !== null) return listed;
    }
    const ended = await this.readProducts();
    if (ended !== null) return ended;
    // A headless store's Storefront API gave nothing a moment ago: it isn't asked again (R209).
    const further = this.scope.headless === true ? null : await this.readFurtherVariants();
    return further ?? this.outcome();
  }

  /** `/cart.js` for the currency, then `/sitemap.xml`: which product files to read (§6.6). */
  private async readIndex(): Promise<JobOutcome | null> {
    const started = this.now();
    const checked = await this.cartCurrency();
    if (!('currency' in checked)) return checked;
    // Counted like every other request, for the cost rule and the pace.
    this.cursor = {
      ...this.cursor,
      currency: checked.currency,
      requests: 1,
      waitedMs: Math.max(0, this.now() - started),
    };
    const files = await this.sitemapFiles();
    if (!Array.isArray(files)) return files.outcome;
    if (files.length === 0) return this.fail(this.failing(), this.unavailable('sitemap'));
    await this.save({ ...this.cursor, phase: 'files', files });
    return null;
  }

  private failing(): SitemapCursor {
    return { ...this.cursor, stop: 'pages-failing' };
  }

  /** Why the load ended with nothing saved; a headless store had no other way left (R209). */
  private unavailable(what: 'sitemap' | 'products'): JobReason {
    if (this.scope.headless === true) return 'headless-unavailable';
    return what === 'sitemap' ? 'sitemap-unavailable' : 'catalog-unavailable';
  }

  /** Every product file, then the products they name, written once as the job's items. */
  private async readFiles(): Promise<JobOutcome | null> {
    const { files } = this.cursor;
    if (mustAsk(this.cursor, files.length, this.askAbove)) {
      return this.askFirst(askFor(this.cursor, 'sitemap-files', files.length, null));
    }
    const named = await this.sitemapProducts(files);
    if ('outcome' in named) return named.outcome;
    const { products, failedFiles } = named;
    const nothing = failedFiles === files.length;
    // A headless store whose sitemap names no product: there is nothing to load.
    if (nothing || (this.scope.headless === true && products.length === 0)) {
      return this.fail(this.failing(), this.unavailable('sitemap'));
    }
    const jobId = this.ctx.job.id;
    const items: SitemapItemRow[] = products.map((product, seq) => {
      const item: SitemapItemRow = { jobId, seq, handle: product.handle, status: 'planned' };
      if (product.lastmod !== undefined) item.lastmod = product.lastmod;
      return item;
    });
    // An OK given for the files covered those only: the products' own count is asked about next.
    const next: SitemapCursor = {
      ...this.cursor,
      phase: 'products',
      files: [],
      failedFiles,
      listed: items.length,
      approved: false,
      stop: items.length === 0 ? 'last-page' : null,
    };
    await this.save(next, [], [], { items });
    return null;
  }

  private async readProducts(): Promise<JobOutcome | null> {
    // A headless store may name its products and give none: the first few show it (R209).
    if (this.scope.headless === true && this.cursor.received === 0) {
      const tried = await this.readItems(HEADLESS_TRIES);
      if (tried !== null) return tried;
      if (this.cursor.received === 0)
        return this.fail(this.failing(), this.unavailable('products'));
    }
    if (this.cursor.stop !== null) return null;
    const left = this.cursor.listed - this.cursor.nextItem;
    if (mustAsk(this.cursor, left, this.askAbove)) {
      return this.askFirst(askFor(this.cursor, 'products', left, null));
    }
    return await this.readItems(this.cursor.listed);
  }

  /** The products before item `to`, in the sitemap's order. */
  private async readItems(to: number): Promise<JobOutcome | null> {
    if (this.cursor.stop !== null) return null;
    const items = await sitemapItemsFrom(this.deps.db, this.ctx.job.id, this.cursor.nextItem);
    return await this.readEach(
      items.filter((item) => item.seq < to),
      async (item, step) => {
        if (step?.kind === 'refused') return this.stopped('refused', `product ${item.handle}`);
        const result: SettledItem =
          step === null
            ? { kind: 'failed', reason: 'unusable-handle' }
            : step.kind === 'json'
              ? { kind: 'read', ...readProductJs(step.value, 'two-decimals') }
              : { kind: 'failed', reason: failureOf(step) };
        const ended = await this.settle(item, result);
        return ended ?? (this.cursor.stop === null ? null : 'stop');
      },
    );
  }

  private async settle(item: SitemapItemRow, result: SettledItem): Promise<JobOutcome | null> {
    const { cursor, add } = settleItem(this.cursor, this.seen, result);
    const failure: ItemFailure | null =
      result.kind === 'failed'
        ? result.reason
        : result.product === null
          ? 'unexpected-answer'
          : null;
    if (failure !== null) {
      this.errors = addError(this.errors, failure, `product ${item.handle}`);
    }
    const done: SitemapItemRow = {
      ...item,
      status: failure === null ? 'saved' : 'failed',
      ...(failure === null ? {} : { reason: failure }),
    };

    // The first products all failing: no snapshot is made (§5.6 "failed").
    const nothing = !this.headerSaved && add === null;
    if (
      nothing &&
      (cursor.stop === 'pages-failing' || (this.scope.headless === true && cursor.stop !== null))
    ) {
      return this.fail(cursor, this.unavailable('products'));
    }
    const toSave: ProductToSave[] =
      add !== null && result.kind === 'read' && result.product !== null
        ? [
            {
              record: result.product.record,
              fetchIndex: add.fetchIndex,
              page: item.seq + 1,
              variantsMayBeCut: result.product.variantsMayBeCut,
            },
          ]
        : [];
    const { records, rows } = await this.rowsFor(toSave, 'product.js');
    await this.save(cursor, records, rows, { items: [done] });
    return null;
  }
}
