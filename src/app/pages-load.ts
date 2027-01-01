// F5's primary path (SRS F5 steps 0–5; docs/DESIGN.md §5, §6.1, §6.4, §6.7, §12.3; D56): `products.json`
// page by page; or, for a `collection` job, the collection's own `products.json` in its order (F6 step
// 2) — the same pages, rules and converter. The currency first (`/cart.js`), then page 1, then the rest
// with up to four requests out at once — the host's limiter decides how many really run (§5.4). Answers
// are settled strictly in page order, each page saved with the cursor in one checkpoint (§5.3), so a
// resumed load ends exactly like an uninterrupted one.
//
// Then what the list can't give (F5-FB): past a full page 100, the products beyond 25,000 (D91), and
// after that the variants past 250 of the products listed with exactly 250.
import {
  askForBeyond,
  beyondPending,
  endBeyond,
  endCollections,
  firstBeyond,
  plannedCollectionPages,
  settleCollectionPage,
  settleMissing,
  wayBeyond,
  withMissing,
  type BeyondCursor,
  type CollectionToRead,
} from '../core/catalog/beyond';
import { askFor, mustAsk } from '../core/catalog/asking';
import { firstListCursor, settleListPage, type CollectionRef } from '../core/catalog/collections';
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
  type NewProduct,
  type SettledPage,
} from '../core/catalog/load';
import type { ProductSource } from '../core/catalog/record';
import { addError, type JobProgress, type JobReason } from '../core/jobs/job';
import {
  collectionProductsUrl,
  collectionsPageUrl,
  isCollectionsPage,
  readCollectionsPage,
} from '../core/shopify/collections';
import { priceStyleOf, readProductJs } from '../core/shopify/product-js';
import { isProductsPage, productsPageUrl, readProductsPage } from '../core/shopify/products';
import { readSavedSteps } from '../db/browse';
import {
  collectionItemsOf,
  sitemapItemsFrom,
  type CollectionItemRow,
  type SitemapItemRow,
} from '../db/catalog';
import { BEYOND_LIST_PAGES_MAX, STORE_REQUESTS_MAX } from '../shared/limits';
import { VariantsLoad } from './asking-load';
import type { JobContext, JobOutcome } from './jobs';
import type { ProductToSave } from './snapshot-load';
import { failureOf, isReaderOff, turnReaderOff, type CatalogDeps, type Step } from './store-run';

const settledOf = (step: Step): SettledPage =>
  step.kind === 'json'
    ? { kind: 'read', page: readProductsPage(step.value) }
    : { kind: 'failed', reason: failureOf(step) };

export class PagesLoad extends VariantsLoad<CatalogCursor> {
  protected readonly sources: ProductSource[];
  private readonly source: ProductSource;
  private readonly collection: CollectionRef | undefined;
  /** The products the sitemap names that aren't loaded, by handle; null: nobody knows. */
  private missing: Map<string, SitemapItemRow> | null = null;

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
    if (this.collection !== undefined) return { done: cursor.received, unit: 'products' };
    if (cursor.beyond === null) return super.progress(cursor);
    // The store's own count stops at "more than 25,000": the sitemap says how many there are.
    const { missing } = cursor.beyond.report;
    const progress: JobProgress = { done: cursor.received, unit: 'products' };
    if (missing !== null) progress.total = cursor.received + missing;
    return progress;
  }

  protected complete(report: CatalogReport): boolean {
    return isComplete(report);
  }

  protected override leftOff(cursor: CatalogCursor): CatalogCursor {
    const { beyond } = cursor;
    return super.leftOff({
      ...cursor,
      beyond: beyond === null ? null : { ...beyond, phase: 'done' },
    });
  }

  private pageUrl(page: number): string {
    const { origin, prefix } = this.scope;
    return this.collection === undefined
      ? productsPageUrl(origin, prefix, page)
      : collectionProductsUrl(origin, prefix, this.collection.handle, page);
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
      const gone = await this.restore(this.resumed(cursor), true);
      if (gone !== null) return gone;
    }
    return (
      (await this.readPages()) ??
      (await this.readBeyond()) ??
      (await this.readFurtherVariants()) ??
      this.outcome()
    );
  }

  private async readPages(): Promise<JobOutcome | null> {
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

      const halted = await this.halt(step, `page ${page}`);
      if (halted !== null) return halted.outcome;
      if (step.kind === 'refused') return this.stopped('refused', `page ${page}`);

      const ended = await this.settle(page, settledOf(step));
      if (ended !== null) return ended;
      if (this.cursor.stop === null) limit = Math.max(limit, page + 1, planned);
    }
    return null;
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
    const { records, rows } = await this.rowsFor(toSave(settled, added, page), this.source);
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

  /** Past a full page 100 (F5-FB, D91): what is missing, then the way that takes fewer requests. */
  private async readBeyond(): Promise<JobOutcome | null> {
    if (this.collection !== undefined || !beyondPending(this.cursor)) return null;
    let collections: CollectionToRead[];
    if (this.cursor.beyond === null || this.cursor.beyond.phase === 'list') {
      const planned = await this.planBeyond();
      if (!Array.isArray(planned)) return planned;
      collections = planned;
    } else {
      const { listed } = this.cursor.beyond.report;
      const jobId = this.ctx.job.id;
      if (listed !== null) {
        const items = (await sitemapItemsFrom(this.deps.db, jobId, 0)).filter(
          (item) => item.status !== 'saved',
        );
        this.missing = new Map(items.map((item) => [item.handle, item]));
      }
      collections = (await collectionItemsOf(this.deps.db, jobId)).map(
        ({ collection, pages }): CollectionToRead => ({ handle: collection, pages }),
      );
    }
    return (await this.readCollections(collections)) ?? (await this.readMissing());
  }

  /** Reads the sitemap and the collection list, and saves what is missing as the job's items. */
  private async planBeyond(): Promise<CollectionToRead[] | JobOutcome> {
    let { beyond } = this.cursor;
    if (beyond === null) {
      beyond = firstBeyond();
      this.cursor = this.freshCount(this.cursor);
    }
    const files = await this.sitemapFiles();
    if (!Array.isArray(files)) return files.outcome;
    // At most: the collection list ends where the store's does.
    const more = files.length + BEYOND_LIST_PAGES_MAX;
    if (mustAsk(this.cursor, more, this.askAbove)) {
      this.cursor = { ...this.cursor, beyond };
      return this.askFirst(askFor(this.cursor, 'beyond-list', more, null));
    }
    const named = await this.sitemapProducts(files);
    if ('outcome' in named) return named.outcome;
    const jobId = this.ctx.job.id;
    const known = new Set<string>();
    for await (const { products } of readSavedSteps(this.deps.db, this.snapshotId, 0)) {
      for (const { product } of products) {
        if (known.size === 0) {
          const prices = product.variants.flatMap((variant) => variant.price ?? []);
          beyond = { ...beyond, style: priceStyleOf(prices) ?? beyond.style };
        }
        known.add(product.handle);
      }
    }
    // No file could be read: nobody can say what is missing.
    const read = files.length > named.failedFiles;
    const items = named.products
      .filter(({ handle }) => !known.has(handle))
      .map(({ handle, lastmod }, seq): SitemapItemRow => ({
        jobId,
        seq,
        handle,
        status: 'planned',
        ...(lastmod === undefined ? {} : { lastmod }),
      }));
    this.missing = read ? new Map(items.map((item) => [item.handle, item])) : null;

    const listed = read && items.length === 0 ? [] : await this.collectionsToRead();
    if (!Array.isArray(listed)) return listed.outcome;
    // An OK given for finding out what is missing covered that only.
    this.cursor = { ...this.cursor, approved: false, ask: null };
    const way = wayBeyond(this.missing?.size ?? null, listed);
    const collections = way === 'collections' ? listed : [];
    const planned: BeyondCursor = {
      ...beyond,
      phase: way,
      report: {
        ...beyond.report,
        listed: read ? items.length : null,
        failedFiles: named.failedFiles,
        done: way === 'done',
      },
    };
    const rows = collections.map(({ handle, pages }, at): CollectionItemRow => ({
      jobId,
      seq: items.length + at,
      collection: handle,
      pages,
      status: 'planned',
    }));
    await this.save(this.withBeyond(this.cursor, planned), [], [], { items: [...items, ...rows] });
    return collections;
  }

  /** The store's collections, as many as a few requests name; empty when the list can't be read. */
  private async collectionsToRead(): Promise<CollectionToRead[] | { outcome: JobOutcome }> {
    if (isReaderOff('collections.json') || isReaderOff('collection-products.json')) return [];
    const { origin, prefix } = this.scope;
    const collections: CollectionToRead[] = [];
    const seen = new Set<string>();
    let list = firstListCursor();
    while (list.stop === null && list.nextPage <= BEYOND_LIST_PAGES_MAX) {
      const url = collectionsPageUrl(origin, prefix, list.nextPage);
      const step = await this.timed(() =>
        this.ask(url, { expect: 'json', accept: isCollectionsPage }),
      );
      const halted = await this.halt(step, `collections page ${list.nextPage}`);
      if (halted !== null) return halted;
      if (step.kind !== 'json') {
        this.errors = addError(this.errors, failureOf(step), `collections page ${list.nextPage}`);
        break;
      }
      const page = readCollectionsPage(step.value);
      const { cursor, added } = settleListPage(list, seen, { kind: 'read', page });
      for (const { index } of added) {
        const collection = page.collections[index];
        if (collection === undefined) continue;
        collections.push({
          handle: collection.handle,
          pages: plannedCollectionPages(collection.productsCountReported),
        });
      }
      list = cursor;
    }
    return collections;
  }

  /** The cursor with this state past 25,000, its report naming what is missing now. */
  private withBeyond(cursor: CatalogCursor, beyond: BeyondCursor): CatalogCursor {
    return { ...cursor, beyond: withMissing(beyond, this.missing) };
  }

  /** Each collection's products, one request at a time, until nothing is missing. */
  private async readCollections(
    collections: readonly CollectionToRead[],
  ): Promise<JobOutcome | null> {
    let inCollection = new Set<string>();
    for (;;) {
      const { beyond } = this.cursor;
      if (beyond?.phase !== 'collections') return null;
      const collection = collections[beyond.at];
      if (collection === undefined || this.missing?.size === 0) {
        const ended = this.withBeyond(this.cursor, beyond).beyond ?? beyond;
        await this.save({ ...this.freshCount(this.cursor), beyond: endCollections(ended) });
        return null;
      }
      const ask = askForBeyond(this.cursor, collections, this.askAbove);
      if (ask !== null) return this.askFirst(ask);

      const { origin, prefix } = this.scope;
      const { page } = beyond;
      const where = `collection ${collection.handle} page ${page}`;
      const url = collectionProductsUrl(origin, prefix, collection.handle, page);
      const step = await this.timed(() =>
        this.ask(url, { expect: 'json', accept: isProductsPage }),
      );
      const halted = await this.halt(step, where);
      if (halted !== null) return halted.outcome;
      if (step.kind === 'refused') {
        // Refused here is refused for every collection (§5.4): the products one by one still work.
        this.errors = addError(this.errors, 'refused', where);
        await this.save({ ...this.freshCount(this.cursor), beyond: endCollections(beyond) });
        return null;
      }
      const settled = settledOf(step);
      if (settled.kind === 'failed' && !(page === 1 && settled.reason === 'not-available')) {
        this.errors = addError(this.errors, settled.reason, where);
      }
      if (settled.kind === 'read' && settled.page.formatChanged) {
        turnReaderOff('collection-products.json', origin, 'products.format-changed');
      }
      const result = settleCollectionPage(this.cursor, beyond, this.seen, inCollection, settled);
      const next = result.cursor.beyond ?? beyond;
      if (next.at !== beyond.at) inCollection = new Set();
      const items = result.met.flatMap((handle) => this.found(handle));
      const { records, rows } = await this.rowsFor(
        toSave(settled, result.added, page),
        'collection-products.json',
      );
      // Over: the products one by one are counted, and asked about, by themselves.
      const cursor = next.phase === 'collections' ? result.cursor : this.freshCount(result.cursor);
      await this.save(this.withBeyond(cursor, next), records, rows, { items });
    }
  }

  /** A product that is loaded now, whichever way: its item is done, if it was missing. */
  private found(handle: string): SitemapItemRow[] {
    const item = this.missing?.get(handle);
    if (item === undefined) return [];
    this.missing?.delete(handle);
    return [{ ...item, status: 'saved' }];
  }

  /** What is still missing, one `.js` each, in the sitemap's order. */
  private async readMissing(): Promise<JobOutcome | null> {
    const { beyond } = this.cursor;
    if (beyond?.phase !== 'products') return null;
    const left = [...(this.missing?.values() ?? [])].filter((item) => item.status === 'planned');
    if (left.length > 0) {
      const ask = askForBeyond(this.cursor, [], this.askAbove);
      if (ask !== null) return this.askFirst(ask);
    }
    const ended = await this.readEach(left, async (item, step) => {
      const before = this.cursor.beyond ?? beyond;
      const where = `product ${item.handle}`;
      if (step?.kind === 'refused') {
        this.errors = addError(this.errors, 'refused', where);
        return 'stop';
      }
      // Gone since the sitemap was written, or a handle that can't be asked for: no sign of trouble.
      const gone = step === null || (step.kind === 'failed' && step.reason === 'not-available');
      const read = step?.kind === 'json' ? readProductJs(step.value, before.style) : null;
      const settled = gone
        ? { cursor: this.cursor, add: null }
        : settleMissing(this.cursor, before, this.seen, read);
      const got = read !== null && read.product !== null;
      if (!got) {
        const reason = step === null ? 'unusable-handle' : failureOf(step);
        this.errors = addError(this.errors, reason, where);
      }
      const done: SitemapItemRow[] = got
        ? this.found(item.handle)
        : [{ ...item, status: 'failed' }];
      const product = read?.product ?? null;
      const { records, rows } = await this.rowsFor(
        settled.add === null || product === null
          ? []
          : [
              {
                record: product.record,
                fetchIndex: settled.add.fetchIndex,
                page: item.seq + 1,
                variantsMayBeCut: product.variantsMayBeCut,
              },
            ],
        'product.js',
      );
      const next = settled.cursor.beyond ?? before;
      await this.save(this.withBeyond(settled.cursor, next), records, rows, { items: done });
      return next.phase === 'done' ? 'stop' : null;
    });
    if (ended !== null) return ended;
    const last = this.cursor.beyond ?? beyond;
    await this.save({ ...this.cursor, beyond: endBeyond(last) });
    return null;
  }
}

/** A page's new products, with their place in the load. */
function toSave(settled: SettledPage, added: readonly NewProduct[], page: number): ProductToSave[] {
  if (settled.kind !== 'read') return [];
  return added.flatMap(({ index, fetchIndex }) => {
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
  });
}
