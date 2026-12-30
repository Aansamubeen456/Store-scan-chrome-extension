// What a load does beyond reading its own list (SRS F5-FB; docs/DESIGN.md §5.3, §6.3, §6.6): it asks the
// user before it makes many more requests (the fallback cost rule), queries the Storefront API, reads the
// sitemap and single products, and fetches the variants past 250 that Shopify's list leaves out (F5 step
// 2b). `app/pages-load.ts` and `app/catalog-fallback.ts` build on it.
import { approved, type AskingCursor, type FallbackAsk } from '../core/catalog/asking';
import { recordHash, type ProductRecord, type VariantRecord } from '../core/catalog/record';
import {
  addVariants,
  askForVariants,
  sameMarket,
  settleVariants,
  variantMarkets,
  variantsPending,
  type VariantsCursor,
} from '../core/catalog/variants';
import { addError } from '../core/jobs/job';
import type { Warnings } from '../core/shopify/convert';
import {
  graphqlProblem,
  graphqlUrl,
  isGraphqlAnswer,
  isThrottled,
  readGraphqlVariantsPage,
  variantsQueryBody,
  type GraphqlMarket,
} from '../core/shopify/graphql';
import { isProductJs, productJsUrl } from '../core/shopify/product-js';
import {
  productSitemapFiles,
  readProductsSitemap,
  sitemapIndexUrl,
  type SitemapProduct,
} from '../core/shopify/sitemap';
import { STOREFRONT_API_VERSION } from '../core/shopify/versions';
import { readSavedProduct, type SavedProduct } from '../db/browse';
import type { SitemapItemRow } from '../db/catalog';
import type { SnapshotProductRow } from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import { STORE_REQUESTS_MAX, VARIANT_PAGES_MAX } from '../shared/limits';
import type { JobOutcome } from './jobs';
import {
  failureOf,
  isReaderOff,
  PAUSED,
  SnapshotLoad,
  type LoadCursor,
  type Step,
} from './snapshot-load';

/** A GraphQL answer the load can read; errors alone are an "unexpected answer", retried once (§6.3). */
const acceptGraphql = (value: unknown): boolean =>
  isGraphqlAnswer(value) && graphqlProblem(value) !== 'errors-only';

/** How a step that isn't an answer ends the load, or null for an answer or a failure. */
export type Halt = { outcome: JobOutcome } | null;

/** What reading one product's variants came to. */
export type VariantsRead =
  | { kind: 'read'; variants: VariantRecord[]; currencies: string[]; complete: boolean }
  | { kind: 'refused' }
  | { kind: 'halt'; outcome: JobOutcome };

/** The cost rule's pause, and every way in beside the store's own list. */
export abstract class AskingLoad<C extends LoadCursor & AskingCursor> extends SnapshotLoad<C> {
  private versionNoted = false;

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

  /** One Storefront API query (§6.3). */
  protected async query(jsonBody: string, once = false): Promise<Step> {
    const step = await this.timed(() =>
      this.ask(graphqlUrl(this.scope.origin), {
        expect: 'json',
        accept: acceptGraphql,
        throttled: isThrottled,
        jsonBody,
        once,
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

  /**
   * A product's variants after `from` (null: from the first), page by page. `go` is asked before each
   * page, with what was read so far: false leaves the rest unread.
   */
  protected async variantsAfter(
    product: Pick<ProductRecord, 'id' | 'handle' | 'options'>,
    from: string | null,
    market: GraphqlMarket,
    warnings: Warnings,
    go: (variants: VariantRecord[], currencies: string[]) => boolean,
  ): Promise<VariantsRead> {
    const optionNames = product.options.map((option) => option.name);
    const variants: VariantRecord[] = [];
    const currencies: string[] = [];
    let after = from;
    do {
      if (!go(variants, currencies)) return { kind: 'read', variants, currencies, complete: false };
      const step = await this.query(variantsQueryBody(product.id, after, market));
      const halted = await this.halt(step, `product ${product.handle}`);
      if (halted !== null) return { kind: 'halt', outcome: halted.outcome };
      if (step.kind === 'refused') return { kind: 'refused' };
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
    } while (after !== null);
    return { kind: 'read', variants, currencies, complete: true };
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

/** A load whose source cuts a product at 250 variants: it asks for the rest (F5 step 2b). */
export abstract class VariantsLoad<
  C extends LoadCursor & AskingCursor & VariantsCursor,
> extends AskingLoad<C> {
  /** The market whose prices were the list's last time: asked first for the next product. */
  private fits = 0;

  protected override leftOff(cursor: C): C {
    return { ...cursor, variantsToRead: [] };
  }

  /**
   * The variants past 250 of every product listed with exactly 250, one product at a time, each saved
   * with the cursor. A product whose further variants can't be had stays as listed, and marked.
   */
  protected async readFurtherVariants(): Promise<JobOutcome | null> {
    if (!variantsPending(this.cursor)) return null;
    if (this.cursor.variantsToRead === null) {
      this.cursor = {
        ...this.freshCount(this.cursor),
        variantsToRead: this.cursor.variantsMayBeCut,
      };
    }
    let failedInARow = 0;
    for (;;) {
      const productId = this.cursor.variantsToRead?.[0];
      if (productId === undefined) return null;
      const off = isReaderOff('storefront-graphql');
      if (off || failedInARow >= 2) {
        await this.save(this.leftOff(this.cursor));
        return null;
      }
      const ask = askForVariants(this.cursor, this.askAbove);
      if (ask !== null) return this.askFirst(ask);

      const saved = await readSavedProduct(this.deps.db, this.snapshotId, productId);
      if (saved === null) {
        await this.save(settleVariants(this.cursor, productId, 'unread'));
        continue;
      }
      const result = await this.furtherOf(saved);
      if (result === 'refused') {
        this.errors = addError(this.errors, 'refused', `product ${saved.product.handle}`);
        await this.save(this.leftOff(this.cursor));
        return null;
      }
      if ('outcome' in result) return result.outcome;
      failedInARow = result.failed ? failedInARow + 1 : 0;
      const { record, added } = result;
      if (record === null) {
        this.errors = addError(this.errors, 'variants-unread', `product ${saved.product.handle}`);
        await this.save(settleVariants(this.cursor, productId, 'unread'));
        continue;
      }
      const { variantsMayBeCut: _cut, ...kept } = saved.row;
      const hash = added === 0 ? kept.hash : await recordHash(record);
      const row: SnapshotProductRow = {
        ...kept,
        hash,
        moreVariants: { source: 'storefront-graphql', at: this.now(), added },
      };
      await this.save(
        settleVariants(this.cursor, productId, added === 0 ? 'whole' : 'added'),
        added === 0 ? [] : [{ hash, product: record }],
        [row],
        { replaced: hash === kept.hash ? [] : [kept.hash] },
      );
    }
  }

  /** One product, asked for in the markets its prices may be of; `record` null: left as listed. */
  private async furtherOf(
    saved: SavedProduct,
  ): Promise<
    | { record: ProductRecord | null; added: number; failed: boolean }
    | 'refused'
    | { outcome: JobOutcome }
  > {
    const { product } = saved;
    const { currency } = this.cursor;
    const markets = variantMarkets(this.scope.prefix, this.scope.market);
    let failed = false;
    for (let n = 0; n < markets.length; n += 1) {
      const at = (this.fits + n) % markets.length;
      const market = markets[at] as GraphqlMarket;
      let pages = 0;
      const read = await this.variantsAfter(product, null, market, {}, (variants, currencies) => {
        pages += 1;
        return (
          pages <= VARIANT_PAGES_MAX && sameMarket(product, currency, { variants, currencies })
        );
      });
      if (read.kind === 'refused') return 'refused';
      if (read.kind === 'halt') return read;
      if (!read.complete) {
        // Another market's prices: the next one is tried. Anything else is the API failing.
        if (sameMarket(product, currency, read)) {
          failed = true;
          break;
        }
        continue;
      }
      const more = addVariants(product, currency, read);
      if (more.kind === 'complete') {
        this.fits = at;
        return { record: more.record, added: more.added, failed: false };
      }
      if (more.kind === 'changed') break;
    }
    return { record: null, added: 0, failed };
  }
}
