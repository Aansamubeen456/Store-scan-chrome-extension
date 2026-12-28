// F5's fallback loads as jobs (SRS F5-FB, R261–R265; docs/DESIGN.md §5.3, §6.3, §6.6, V242–V251): (a) Storefront GraphQL,
// page by page by cursor, and (b) the sitemap's product addresses, then each product's `.js`. Each
// makes a snapshot like a `products.json` load, and asks before it goes past 50 requests (the
// fallback cost rule): it pauses with its estimate, and the user's Continue is the agreement.
import {
  approved,
  askFor,
  fallbackReport,
  firstGraphqlCursor,
  firstSitemapCursor,
  graphqlPagesLeft,
  mustAsk,
  readFallbackCursor,
  settleGraphqlPage,
  settleItem,
  withMoreVariants,
  type FallbackAsk,
  type GraphqlCursor,
  type GraphqlPageRead,
  type ItemFailure,
  type SettledItem,
  type SitemapCursor,
} from '../core/catalog/fallback';
import { isComplete, type CatalogReport, type CatalogScope } from '../core/catalog/load';
import type { ProductSource, VariantRecord } from '../core/catalog/record';
import { addError, type JobProgress } from '../core/jobs/job';
import type { Warnings } from '../core/shopify/convert';
import {
  DEFAULT_MARKET,
  graphqlProblem,
  graphqlUrl,
  isGraphqlAnswer,
  isThrottled,
  productsQueryBody,
  readGraphqlProductsPage,
  readGraphqlVariantsPage,
  smallerPageSize,
  variantsQueryBody,
  type GraphqlProduct,
} from '../core/shopify/graphql';
import { isProductJs, productJsUrl, readProductJs } from '../core/shopify/product-js';
import {
  productSitemapFiles,
  readProductsSitemap,
  sitemapIndexUrl,
  type SitemapProduct,
} from '../core/shopify/sitemap';
import { STOREFRONT_API_VERSION } from '../core/shopify/versions';
import { sitemapItemsFrom, type SitemapItemRow } from '../db/catalog';
import { logDiagnostic } from '../platform/diagnostics';
import { STORE_REQUESTS_MAX } from '../shared/limits';
import type { JobContext, JobOutcome } from './jobs';
import {
  PAUSED,
  SnapshotLoad,
  turnReaderOff,
  type CatalogDeps,
  type ProductToSave,
  type Step,
} from './snapshot-load';

/** A GraphQL answer the load can read; errors alone are an "unexpected answer", retried once (§6.3). */
const acceptGraphql = (value: unknown): boolean =>
  isGraphqlAnswer(value) && graphqlProblem(value) !== 'errors-only';

/** How a step that isn't an answer ends the load, or null for an answer or a failure. */
type Halt = { outcome: JobOutcome } | null;

/** Shared by both fallbacks: the cost rule's pause, the header flag, the report. */
abstract class FallbackLoad<C extends GraphqlCursor | SitemapCursor> extends SnapshotLoad<C> {
  /** How many requests the job may make before it asks (F14), as it was when the job started. */
  protected get askAbove(): number {
    return this.ctx.job.settings.askBeforeRequests;
  }

  protected report(cursor: C): CatalogReport {
    return fallbackReport(this.scope, cursor);
  }

  protected complete(report: CatalogReport): boolean {
    return isComplete(report);
  }

  protected override marked(cursor: C, headerSaved: boolean): C {
    return { ...cursor, saved: headerSaved };
  }

  /** Saves the estimate and pauses: the user's Continue is the agreement (F5-FB). */
  protected async askFirst(ask: FallbackAsk): Promise<JobOutcome> {
    await this.save({ ...this.cursor, ask });
    return this.pause('needs-approval', null);
  }

  /** A resumed cursor: a load paused to ask is resumed only by the user's Continue click. */
  protected resumed(cursor: C): C {
    return cursor.ask === null ? cursor : approved(cursor);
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

  /** Pauses, cancels and stops: how they end the load. */
  protected async halt(step: Step, where: string): Promise<Halt> {
    switch (step.kind) {
      case 'cancelled':
        return { outcome: PAUSED };
      case 'pause':
        return { outcome: await this.pause(step.reason, step.until) };
      case 'stopped-by-store':
        return { outcome: await this.stoppedByStore(where) };
      default:
        return null;
    }
  }
}

/** What reading one product's further variants came to. */
type MoreVariants =
  | { kind: 'read'; variants: VariantRecord[]; currencies: string[]; complete: boolean }
  | { kind: 'ask' }
  | { kind: 'halt'; outcome: JobOutcome };

/** F5-FB (a): the tokenless Storefront API, by cursor (§6.3). */
export class GraphqlLoad extends FallbackLoad<GraphqlCursor> {
  protected readonly sources: ProductSource[] = ['storefront-graphql'];
  private versionNoted = false;

  constructor(
    deps: CatalogDeps,
    ctx: JobContext,
    scope: CatalogScope,
    snapshotId: string,
    own: AbortSignal,
  ) {
    super(deps, ctx, scope, snapshotId, own, firstGraphqlCursor());
  }

  private get market() {
    return this.scope.market ?? DEFAULT_MARKET;
  }

  /** One query. */
  private async query(jsonBody: string): Promise<Step> {
    const step = await this.timed(() =>
      this.ask(graphqlUrl(this.scope.origin), {
        expect: 'json',
        accept: acceptGraphql,
        throttled: isThrottled,
        jsonBody,
      }),
    );
    if (step.kind === 'json') this.noteVersion(step.apiVersion);
    return step;
  }

  /**
   * Shopify answers a version it no longer offers with a newer one, without an error (§6.3). The load
   * goes on, guarded by the shape checks (§6.7); the log says so, once a load.
   */
  private noteVersion(answered: string | undefined): void {
    if (this.versionNoted || answered === undefined || answered === STOREFRONT_API_VERSION) return;
    this.versionNoted = true;
    logDiagnostic({
      area: 'catalog',
      code: 'graphql.other-version',
      storeDomain: new URL(this.scope.origin).hostname,
    });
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
      );
      const halted = await this.halt(step, `page ${page}`);
      if (halted !== null) return halted.outcome;

      if (step.kind !== 'json') {
        const reason = step.kind === 'failed' ? step.reason : 'unexpected-answer';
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
        const more = await this.moreVariants(product, warnings);
        if (more.kind === 'halt') return more.outcome;
        if (more.kind === 'ask') {
          // The page is read again after the OK: its cursor hasn't moved.
          const left = graphqlPagesLeft(this.cursor, this.scope.reported);
          return this.askFirst(askFor(this.cursor, 'pages', left, this.cursor.first));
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
      const toSave: ProductToSave[] = added.flatMap(({ index, fetchIndex }) => {
        const product = products[index];
        return product === undefined ? [] : [{ record: product.record, fetchIndex, page }];
      });
      const { records, rows } = await this.rowsFor(toSave, 'storefront-graphql');
      await this.save(cursor, records, rows);
    }
    return this.outcome();
  }

  private async moreVariants(product: GraphqlProduct, warnings: Warnings): Promise<MoreVariants> {
    const optionNames = product.record.options.map((option) => option.name);
    const variants: VariantRecord[] = [];
    const currencies: string[] = [];
    let after = product.moreVariants;
    while (after !== null) {
      if (mustAsk(this.cursor, 1, this.askAbove)) return { kind: 'ask' };
      const step = await this.query(variantsQueryBody(product.record.id, after ?? '', this.market));
      const halted = await this.halt(step, `product ${product.record.handle}`);
      if (halted !== null) return { kind: 'halt', outcome: halted.outcome };
      if (step.kind !== 'json' || graphqlProblem(step.value) !== null) {
        return { kind: 'read', variants, currencies, complete: false };
      }
      const read = readGraphqlVariantsPage(step.value, optionNames);
      variants.push(...read.variants);
      currencies.push(...read.currencies);
      for (const [kind, count] of Object.entries(read.warnings)) {
        const key = kind as keyof Warnings;
        warnings[key] = (warnings[key] ?? 0) + (count ?? 0);
      }
      after = read.after;
    }
    return { kind: 'read', variants, currencies, complete: true };
  }
}

/** F5-FB (b): the sitemap's product addresses, then each product's `.js` (§6.6, §6.1). */
export class SitemapLoad extends FallbackLoad<SitemapCursor> {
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
    return this.readProducts();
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
    const step = await this.timed(() =>
      this.ask(sitemapIndexUrl(this.scope.origin), { expect: 'xml', accept: () => true }),
    );
    const halted = await this.halt(step, 'sitemap');
    if (halted !== null) return halted.outcome;
    const xml = step.kind === 'xml' ? (this.deps.parseSitemap?.(step.text) ?? null) : null;
    const files =
      xml === null || xml.root !== 'index'
        ? []
        : productSitemapFiles(xml, this.scope.origin, this.scope.prefix).files;
    if (files.length === 0) {
      this.errors = addError(this.errors, 'no-product-sitemap', 'sitemap');
      return this.fail({ ...this.cursor, stop: 'pages-failing' }, 'sitemap-unavailable');
    }
    await this.save({ ...this.cursor, phase: 'files', files });
    return null;
  }

  /** Every product file, then the products they name, written once as the job's items. */
  private async readFiles(): Promise<JobOutcome | null> {
    if (mustAsk(this.cursor, this.cursor.files.length, this.askAbove)) {
      return this.askFirst(askFor(this.cursor, 'sitemap-files', this.cursor.files.length, null));
    }
    const seen = new Set<string>();
    const products: SitemapProduct[] = [];
    let failedFiles = 0;
    for (const file of this.cursor.files) {
      const step = await this.timed(() => this.ask(file, { expect: 'xml', accept: () => true }));
      const halted = await this.halt(step, 'sitemap');
      if (halted !== null) return halted.outcome;
      const xml = step.kind === 'xml' ? (this.deps.parseSitemap?.(step.text) ?? null) : null;
      if (xml === null || xml.root !== 'urlset') {
        failedFiles += 1;
        this.errors = addError(this.errors, 'unexpected-answer', new URL(file).pathname);
        continue;
      }
      for (const product of readProductsSitemap(xml, this.scope.origin).products) {
        if (seen.has(product.handle)) continue;
        seen.add(product.handle);
        products.push(product);
      }
    }
    if (failedFiles === this.cursor.files.length) {
      return this.fail({ ...this.cursor, stop: 'pages-failing' }, 'sitemap-unavailable');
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
    await this.save(next, [], [], items);
    return null;
  }

  private async readProducts(): Promise<JobOutcome> {
    if (this.cursor.stop !== null) return this.outcome();
    const left = this.cursor.listed - this.cursor.nextItem;
    if (mustAsk(this.cursor, left, this.askAbove))
      return this.askFirst(askFor(this.cursor, 'products', left, null));

    const items = new Map(
      (await sitemapItemsFrom(this.deps.db, this.ctx.job.id, this.cursor.nextItem)).map((item) => [
        item.seq,
        item,
      ]),
    );
    // A handle that would leave the store's origin or prefix is never requested (§6.4).
    const ask = (item: SitemapItemRow): Promise<Step | null> => {
      const url = productJsUrl(this.scope.origin, this.scope.prefix, item.handle);
      return url === null
        ? Promise.resolve(null)
        : this.ask(url, { expect: 'ajax', accept: isProductJs });
    };
    // Up to four out at once, as the host's limiter allows; settled strictly in the sitemap's order.
    const out = new Map<number, Promise<Step | null>>();
    let issued = this.cursor.nextItem;

    while (this.cursor.stop === null) {
      while (issued < this.cursor.listed && out.size < STORE_REQUESTS_MAX) {
        const item = items.get(issued);
        if (item === undefined) break;
        out.set(issued, ask(item));
        issued += 1;
      }
      const seq = this.cursor.nextItem;
      const item = items.get(seq);
      const pending = out.get(seq);
      if (item === undefined || pending === undefined) break;
      const step = await pending;
      out.delete(seq);
      if (step !== null) {
        const halted = await this.halt(step, `product ${item.handle}`);
        if (halted !== null) return halted.outcome;
      }

      const result: SettledItem =
        step === null
          ? { kind: 'failed', reason: 'unusable-handle' }
          : step.kind === 'json'
            ? { kind: 'read', ...readProductJs(step.value, 'two-decimals') }
            : {
                kind: 'failed',
                reason: step.kind === 'failed' ? step.reason : 'unexpected-answer',
              };
      const ended = await this.settle(item, result, step !== null);
      if (ended !== null) return ended;
    }
    return this.outcome();
  }

  private async settle(
    item: SitemapItemRow,
    result: SettledItem,
    requested: boolean,
  ): Promise<JobOutcome | null> {
    const counted: SitemapCursor = requested
      ? { ...this.cursor, requests: this.cursor.requests + 1 }
      : this.cursor;
    const { cursor, add } = settleItem(counted, this.seen, result);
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
    if (!this.headerSaved && add === null && cursor.stop === 'pages-failing') {
      return this.fail(cursor, 'catalog-unavailable');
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
    await this.save(cursor, records, rows, [done]);
    return null;
  }
}
