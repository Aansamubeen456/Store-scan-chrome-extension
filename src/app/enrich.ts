// Barcode and weight enrichment as a job (SRS F5 "Enrichment"; docs/DESIGN.md §5.1, §6.2, §7.2,
// §12.3; D78). The chosen products are the job's items; each one's `/products/{handle}.js` is asked
// for under the catalog's own market, up to four at once as the store's limiter allows, and settled
// strictly in order, so a resumed run ends exactly like an uninterrupted one. Each result is saved
// with the cursor in one checkpoint, into the catalog snapshot's own rows.
import {
  approvedEnrich,
  enrichAsk,
  enrichmentReport,
  enrichRecord,
  firstEnrichCursor,
  isEnrichComplete,
  mustAskEnrich,
  priceStyleOfRecord,
  readEnrichCursor,
  settleEnrichItem,
  stopEnrich,
  type EnrichCursor,
  type EnrichResult,
} from '../core/catalog/enrich';
import { recordHash } from '../core/catalog/record';
import { addError, type ErrorSummary, type JobProgress } from '../core/jobs/job';
import { isRoot } from '../core/shopify/prefix';
import { isProductJs, productJsUrl, readProductJs } from '../core/shopify/product-js';
import { readSavedProduct } from '../db/browse';
import { getCatalogSnapshot, SnapshotGone } from '../db/catalog';
import { visibleSnapshot } from '../db/history';
import {
  ENRICH_STORES,
  enrichItemsFrom,
  writeEnriched,
  type EnrichedWrite,
  type EnrichItemRow,
} from '../db/enrich';
import { countJobItems } from '../db/jobs';
import { STORE_REQUESTS_MAX } from '../shared/limits';
import { isQuotaError } from '../shared/quota';
import type { JobContext, JobOutcome, JobRun } from './jobs';
import { storeRequest } from './net';
import { PAUSED, stepOf, type CatalogDeps, type Step } from './snapshot-load';

/** What an enrichment job is about: one catalog snapshot, read under its own market. */
export interface EnrichScope {
  snapshotId: string;
  origin: string;
  /** The catalog's market prefix: its products' `.js` under the same market (P8). */
  prefix: string;
}

/** A job's scope as saved, checked before use: it comes back from the database. */
export function readEnrichScope(value: unknown): EnrichScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const { snapshotId, origin, prefix } = value as Record<string, unknown>;
  if (typeof snapshotId !== 'string' || snapshotId === '') return null;
  if (typeof prefix !== 'string' || !isRoot(prefix) || typeof origin !== 'string') return null;
  try {
    const url = new URL(origin);
    if (url.origin !== origin || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
      return null;
    }
  } catch {
    return null;
  }
  return { snapshotId, origin, prefix };
}

export function enrichRun(deps: CatalogDeps): JobRun {
  return async (ctx) => {
    const scope = readEnrichScope(ctx.job.scope);
    if (scope === null) return { state: 'failed', reason: 'older-version' };
    return new EnrichRun(deps, ctx, scope).run();
  };
}

class EnrichRun {
  private readonly now: () => number;
  private readonly request: NonNullable<CatalogDeps['request']>;
  private cursor: EnrichCursor = firstEnrichCursor(0);
  private errors: ErrorSummary;

  constructor(
    private readonly deps: CatalogDeps,
    private readonly ctx: JobContext,
    private readonly scope: EnrichScope,
  ) {
    this.now = deps.now ?? Date.now;
    this.request = deps.request ?? storeRequest;
    this.errors = ctx.job.errorSummary;
  }

  async run(): Promise<JobOutcome> {
    try {
      return await this.load();
    } catch (error) {
      if (error instanceof SnapshotGone) return { state: 'failed', reason: 'data-deleted' };
      // A full disk rolls the product back; the job pauses (§7.4).
      if (isQuotaError(error)) return this.pause('disk-full', null);
      throw error;
    }
  }

  private async load(): Promise<JobOutcome> {
    const header = await getCatalogSnapshot(this.deps.db, this.scope.snapshotId);
    if (header === null || !visibleSnapshot(header, this.now())) {
      return { state: 'failed', reason: 'data-deleted' };
    }
    if (this.ctx.job.cursor === null) {
      this.cursor = firstEnrichCursor(await countJobItems(this.deps.db, this.ctx.job.id));
    } else {
      const saved = readEnrichCursor(this.ctx.job.cursor);
      if (saved === null) return { state: 'completed_with_gaps', reason: 'older-version' };
      this.cursor = approvedEnrich(saved);
    }
    if (
      this.cursor.stop === null &&
      mustAskEnrich(this.cursor, this.ctx.job.settings.askBeforeEnrichment)
    ) {
      await this.save({ ...this.cursor, ask: enrichAsk(this.cursor) }, null);
      return this.pause('needs-approval', null);
    }
    if (this.cursor.stop === null) {
      const ended = await this.readProducts();
      if (ended !== null) return ended;
    } else {
      // Nothing to read: the report still says so.
      await this.save(this.cursor, null);
    }
    return this.outcome();
  }

  /** Up to four out at once, as the store's limiter allows; settled strictly in the items' order. */
  private async readProducts(): Promise<JobOutcome | null> {
    const items = new Map(
      (await enrichItemsFrom(this.deps.db, this.ctx.job.id, this.cursor.nextItem)).map((item) => [
        item.seq,
        item,
      ]),
    );
    const out = new Map<number, Promise<{ step: Step; ms: number } | null>>();
    let issued = this.cursor.nextItem;

    while (this.cursor.stop === null) {
      while (issued < this.cursor.listed && out.size < STORE_REQUESTS_MAX) {
        const item = items.get(issued);
        if (item === undefined) break;
        out.set(issued, this.ask(item));
        issued += 1;
      }
      const seq = this.cursor.nextItem;
      const item = items.get(seq);
      const pending = out.get(seq);
      if (item === undefined || pending === undefined) break;
      const answered = await pending;
      out.delete(seq);
      if (answered !== null) {
        const { step } = answered;
        if (step.kind === 'pause') return this.pause(step.reason, step.until);
        if (step.kind === 'cancelled') return PAUSED;
        if (step.kind === 'stopped-by-store' || step.kind === 'refused') {
          this.errors = addError(this.errors, step.kind, `product ${item.handle}`);
          await this.save(stopEnrich(this.cursor, step.kind), null);
          return { state: 'completed_with_gaps', reason: step.kind };
        }
      }
      await this.settle(item, answered);
    }
    return null;
  }

  /**
   * A product's `.js`, timed for the estimate. Null when its handle would leave the store's origin
   * or the catalog's market (§6.4): it is never asked for.
   */
  private async ask(item: EnrichItemRow): Promise<{ step: Step; ms: number } | null> {
    const url = productJsUrl(this.scope.origin, this.scope.prefix, item.handle);
    if (url === null) return null;
    const started = this.now();
    const outcome = await this.ctx.watch((onWait) =>
      this.request(url, {
        expect: 'ajax',
        signal: this.ctx.signal,
        accept: isProductJs,
        // `.js` products go on after the click's access ends; one that then fails pauses (§12.3).
        accessEnded: () => this.deps.access.hasEnded(this.scope.origin),
        onWait,
      }),
    );
    return { step: stepOf(outcome, this.now()), ms: Math.max(0, this.now() - started) };
  }

  /** Compares one product with its saved record and saves the result with the cursor. */
  private async settle(
    item: EnrichItemRow,
    answered: { step: Step; ms: number } | null,
  ): Promise<void> {
    const result = await this.resultOf(item, answered?.step ?? null);
    const counted: EnrichCursor =
      answered === null
        ? this.cursor
        : {
            ...this.cursor,
            requests: this.cursor.requests + 1,
            waitedMs: this.cursor.waitedMs + answered.ms,
          };
    const next = settleEnrichItem(counted, result);
    if (result.kind === 'failed' && result.reason !== 'not-saved') {
      this.errors = addError(this.errors, result.reason, `product ${item.handle}`);
    }
    const at = this.now();
    const done: EnrichItemRow = {
      ...item,
      status: result.kind === 'compared' ? 'saved' : 'failed',
      ...(result.kind === 'compared'
        ? {}
        : { reason: result.kind === 'failed' ? result.reason : 'other-product' }),
    };
    let product: EnrichedWrite['product'] = null;
    if (result.kind === 'compared') {
      const { enriched } = result;
      // Hashed before the transaction: it may wait on nothing but the database (V40).
      const record =
        enriched.fields.length === 0
          ? null
          : { hash: await recordHash(enriched.record), product: enriched.record };
      product = { productId: item.productId, record, at, fields: enriched.fields };
    }
    await this.save(next, { item: done, product });
  }

  private async resultOf(item: EnrichItemRow, step: Step | null): Promise<EnrichResult> {
    if (step === null) return { kind: 'failed', reason: 'unusable-handle' };
    if (step.kind === 'failed') return { kind: 'failed', reason: step.reason };
    if (step.kind !== 'json') return { kind: 'failed', reason: 'unexpected-answer' };
    const saved = await readSavedProduct(this.deps.db, this.scope.snapshotId, item.productId);
    if (saved === null) return { kind: 'failed', reason: 'not-saved' };
    const js = readProductJs(step.value, priceStyleOfRecord(saved.product));
    if (js.product === null) return { kind: 'failed', reason: 'unexpected-answer' };
    const enriched = enrichRecord(saved.product, js.product.record);
    return enriched.kind === 'other-product' ? enriched : { kind: 'compared', enriched };
  }

  /** Saves the cursor, and a product's result if there is one, in one checkpoint (§5.3). */
  private async save(
    next: EnrichCursor,
    settled: Pick<EnrichedWrite, 'item' | 'product'> | null,
  ): Promise<void> {
    const write: EnrichedWrite = {
      snapshotId: this.scope.snapshotId,
      report: enrichmentReport(this.ctx.job.id, next, this.now()),
      item: settled?.item ?? null,
      product: settled?.product ?? null,
    };
    await this.ctx.checkpoint(ENRICH_STORES, (tx) => writeEnriched(tx, write), {
      cursor: next,
      progress: this.progress(next),
      errorSummary: this.errors,
    });
    this.cursor = next;
  }

  private progress(cursor: EnrichCursor): JobProgress {
    return { done: cursor.nextItem, total: cursor.listed, unit: 'products' };
  }

  private async pause(
    reason: Parameters<JobContext['pause']>[0],
    until: number | null,
  ): Promise<JobOutcome> {
    await this.ctx.pause(reason);
    this.deps.onSelfPause?.(this.ctx.job.id, reason, until);
    return PAUSED;
  }

  private outcome(): JobOutcome {
    return isEnrichComplete(enrichmentReport(this.ctx.job.id, this.cursor, this.now()))
      ? { state: 'completed' }
      : { state: 'completed_with_gaps', reason: 'finished-with-gaps' };
  }
}
