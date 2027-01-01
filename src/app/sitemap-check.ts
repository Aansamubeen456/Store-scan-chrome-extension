// The check for products a load missed, as two jobs (SRS F5 step 7; docs/DESIGN.md §5.1, §6.6, §7.2,
// §12.3; D92). `verify` compares the load's products with the store's sitemap: a few requests, and the
// products the load lacks become the job's items. `missed` reads those, one `.js` each, into the same
// load, on the user's own click. Both write into a finished load, under its write lock.
import { askFor, mustAsk, type AskingCursor } from '../core/catalog/asking';
import {
  checkCursor,
  firstMissedCursor,
  isFailing,
  isSameCurrency,
  isStillMissing,
  isTooOld,
  nothingMissed,
  readMissedCursor,
  settleMissed,
  withFound,
  withLeft,
  type CheckCursor,
  type MissedCursor,
  type MissedResult,
} from '../core/catalog/check';
import { priceStyleOfRecord } from '../core/catalog/enrich';
import type { CatalogReport } from '../core/catalog/load';
import { addError, type JobProgress } from '../core/jobs/job';
import type { PriceStyle } from '../core/shopify/convert';
import { readProductJs } from '../core/shopify/product-js';
import { readSavedSteps } from '../db/browse';
import {
  getCatalogSnapshot,
  sitemapItemsFrom,
  snapshotProductIds,
  type SitemapItemRow,
} from '../db/catalog';
import { CHECK_STORES, nextFetchIndex, writeChecked, type CheckedWrite } from '../db/check';
import { visibleSnapshot } from '../db/history';
import type { CatalogSnapshotRow } from '../db/schema';
import { readEnrichScope, type EnrichScope } from './enrich';
import type { JobContext, JobOutcome, JobRun } from './jobs';
import { productRows } from './snapshot-load';
import { askingStore, failureOf, StoreRun, type CatalogDeps, type Step } from './store-run';

type RunOf = (
  deps: CatalogDeps,
  ctx: JobContext,
  scope: EnrichScope,
  own: AbortSignal,
  load: CatalogSnapshotRow,
) => Promise<JobOutcome>;

/** A run into a finished load, which must still be there and be recent enough to add to. */
function intoLoad(deps: CatalogDeps, run: RunOf): JobRun {
  return async (ctx) => {
    const scope = readEnrichScope(ctx.job.scope);
    if (scope === null) return { state: 'failed', reason: 'older-version' };
    const now = (deps.now ?? Date.now)();
    const load = await getCatalogSnapshot(deps.db, scope.snapshotId);
    if (load === null || !visibleSnapshot(load, now)) {
      return { state: 'failed', reason: 'data-deleted' };
    }
    if (load.status === 'in-progress') return { state: 'failed', reason: 'nothing-saved' };
    if (isTooOld(load, now)) {
      return ctx.job.type === 'missed' && ctx.job.cursor !== null
        ? { state: 'completed_with_gaps', reason: 'load-too-old' }
        : { state: 'failed', reason: 'load-too-old' };
    }
    return await askingStore(deps, ctx, scope.origin, (own) => run(deps, ctx, scope, own, load));
  };
}

export const checkRun = (deps: CatalogDeps): JobRun =>
  intoLoad(deps, (...of) => new CheckRun(...of).run());

export const missedRun = (deps: CatalogDeps): JobRun =>
  intoLoad(deps, (...of) => new MissedRun(...of).run());

abstract class LoadCheck<C extends AskingCursor> extends StoreRun<C, EnrichScope> {
  /** The load's report, with what this run found or read. */
  protected report: CatalogReport;

  constructor(
    deps: CatalogDeps,
    ctx: JobContext,
    scope: EnrichScope,
    own: AbortSignal,
    protected readonly saved: CatalogSnapshotRow,
    cursor: C,
  ) {
    super(deps, ctx, scope, own, cursor);
    this.report = saved.report;
  }

  protected abstract progress(cursor: C): JobProgress;

  protected override async save(
    next: C,
    { items = [], records = [], rows = [] }: Partial<CheckedWrite> = {},
  ): Promise<void> {
    const { snapshotId } = this.scope;
    const write: CheckedWrite = { snapshotId, report: this.report, items, records, rows };
    await this.ctx.checkpoint(CHECK_STORES, (tx) => writeChecked(tx, write), {
      cursor: next,
      progress: this.progress(next),
      errorSummary: this.errors,
    });
    this.cursor = next;
  }
}

class CheckRun extends LoadCheck<CheckCursor> {
  private compared = 0;

  constructor(...[deps, ctx, scope, own, load]: Parameters<RunOf>) {
    super(deps, ctx, scope, own, load, checkCursor(ctx.job.cursor));
  }

  protected progress(): JobProgress {
    return { done: this.compared, unit: 'products' };
  }

  /** Nothing was compared: the load stays as it was. */
  protected override async stopped(
    why: 'stopped-by-store' | 'refused',
    where: string,
  ): Promise<JobOutcome> {
    this.errors = addError(this.errors, why, where);
    await this.save(this.cursor);
    return { state: 'failed', reason: why };
  }

  private async unread(): Promise<JobOutcome> {
    await this.save(this.cursor);
    return { state: 'failed', reason: 'sitemap-unavailable' };
  }

  protected async load(): Promise<JobOutcome> {
    const files = await this.sitemapFiles();
    if (!Array.isArray(files)) return files.outcome;
    if (files.length === 0) return this.unread();
    if (mustAsk(this.cursor, files.length, this.askAbove)) {
      return this.askFirst(askFor(this.cursor, 'check-files', files.length, null));
    }
    const named = await this.sitemapProducts(files);
    if ('outcome' in named) return named.outcome;
    const { products, failedFiles } = named;
    if (failedFiles === files.length) return this.unread();

    const known = new Set<string>();
    for await (const step of readSavedSteps(this.deps.db, this.scope.snapshotId, 0)) {
      for (const { product } of step.products) known.add(product.handle);
    }
    const jobId = this.ctx.job.id;
    const missing = products.filter(({ handle }) => !known.has(handle));
    const items = missing.map(({ handle, lastmod }, seq): SitemapItemRow => ({
      jobId,
      seq,
      handle,
      status: 'planned',
      ...(lastmod === undefined ? {} : { lastmod }),
    }));
    this.compared = products.length;
    this.report = withFound(
      this.report,
      { at: this.now(), jobId, listed: products.length, failedFiles },
      missing.map(({ handle }) => handle),
    );
    await this.save(this.cursor, { items });
    return failedFiles === 0
      ? { state: 'completed' }
      : { state: 'completed_with_gaps', reason: 'finished-with-gaps' };
  }
}

class MissedRun extends LoadCheck<MissedCursor> {
  /** The products still missing, by handle, in the sitemap's order. */
  private left = new Map<string, SitemapItemRow>();
  private seen = new Set<string>();
  private nextIndex = 0;

  constructor(...[deps, ctx, scope, own, load]: Parameters<RunOf>) {
    super(deps, ctx, scope, own, load, firstMissedCursor(0, 'two-decimals'));
  }

  protected progress(cursor: MissedCursor): JobProgress {
    return { done: cursor.nextItem, total: cursor.listed, unit: 'products' };
  }

  protected override async stopped(
    why: 'stopped-by-store' | 'refused',
    where: string,
  ): Promise<JobOutcome> {
    this.errors = addError(this.errors, why, where);
    await this.save(this.cursor);
    return { state: 'completed_with_gaps', reason: why };
  }

  protected async load(): Promise<JobOutcome> {
    const { db } = this.deps;
    const { snapshotId } = this.scope;
    const items = await sitemapItemsFrom(db, this.ctx.job.id, 0);
    this.left = new Map(items.filter(isStillMissing).map((item) => [item.handle, item]));
    this.seen = new Set(await snapshotProductIds(db, snapshotId));
    this.nextIndex = await nextFetchIndex(db, snapshotId);

    if (this.ctx.job.cursor === null) {
      // The products join a load that has its currency: they must be priced in it too (P8).
      const checked = await this.cartCurrency();
      if (!('currency' in checked)) return checked;
      if (!isSameCurrency(this.saved.currency, checked.currency)) {
        return { state: 'failed', reason: 'other-currency' };
      }
      const { requests, ms } = this.answered;
      const first = firstMissedCursor(items.length, await this.style());
      this.cursor = { ...first, requests, waitedMs: ms };
    } else {
      const cursor = readMissedCursor(this.ctx.job.cursor);
      if (cursor === null) return { state: 'completed_with_gaps', reason: 'older-version' };
      this.cursor = this.resumed(cursor);
    }
    const toRead = items.filter(({ seq }) => seq >= this.cursor.nextItem);
    if (mustAsk(this.cursor, toRead.length, this.askAbove)) {
      return this.askFirst(askFor(this.cursor, 'missed', toRead.length, null));
    }
    const ended = await this.readEach(toRead, (item, step) => this.settle(item, step));
    if (ended !== null) return ended;
    return nothingMissed(this.report.check)
      ? { state: 'completed' }
      : { state: 'completed_with_gaps', reason: 'finished-with-gaps' };
  }

  /** How the load's list writes its prices (§6.2). */
  private async style(): Promise<PriceStyle> {
    for await (const { products } of readSavedSteps(this.deps.db, this.scope.snapshotId, 0)) {
      const priced = products.find(({ product }) =>
        product.variants.some(({ price }) => price !== undefined),
      );
      if (priced !== undefined) return priceStyleOfRecord(priced.product);
    }
    return 'two-decimals';
  }

  /** Saves one product's result with the cursor; null handles were never asked for. */
  private async settle(
    item: SitemapItemRow,
    step: Step | null,
  ): Promise<JobOutcome | 'stop' | null> {
    const where = `product ${item.handle}`;
    if (step?.kind === 'refused') return this.stopped('refused', where);
    const result = resultOf(step, this.cursor.style);
    const settled = settleMissed(this.cursor, this.report, this.seen, result);
    const { end } = settled;
    if (end !== 'failed') this.left.delete(item.handle);
    if (result.kind === 'failed') this.errors = addError(this.errors, result.reason, where);
    const at = this.now();
    this.report = withLeft(settled.report, this.left, this.ctx.job.id, at);
    const done: SitemapItemRow =
      result.kind === 'failed'
        ? { ...item, status: 'failed', reason: result.reason }
        : { ...item, status: 'saved' };
    let added: Pick<CheckedWrite, 'records' | 'rows'> = { records: [], rows: [] };
    if (end === 'added' && result.kind === 'read') {
      const { record, variantsMayBeCut } = result.product;
      const product = { record, variantsMayBeCut, fetchIndex: this.nextIndex, page: item.seq + 1 };
      added = await productRows(this.scope.snapshotId, [product], 'product.js', at);
      this.nextIndex += 1;
    }
    await this.save(settled.cursor, { items: [done], ...added });
    return isFailing(this.cursor) ? 'stop' : null;
  }
}

function resultOf(step: Step | null, style: PriceStyle): MissedResult {
  if (step === null) return { kind: 'failed', reason: 'unusable-handle' };
  const product = step.kind === 'json' ? readProductJs(step.value, style).product : null;
  return product === null ? { kind: 'failed', reason: failureOf(step) } : { kind: 'read', product };
}
