// What every catalog load shares beyond asking the store (SRS F5, F5-FB; docs/DESIGN.md §5.3, §5.6, §7.2):
// carrying on from its cursor, and saving each settled piece with the cursor in one checkpoint.
// `app/pages-load.ts` reads `products.json` pages; `app/catalog-fallback.ts` reads Storefront GraphQL or
// the sitemap's products; `app/asking-load.ts` is what they do beyond that.
import type { AskingCursor } from '../core/catalog/asking';
import type { CatalogReport, CatalogScope, CatalogStop } from '../core/catalog/load';
import { recordHash, type ProductRecord, type ProductSource } from '../core/catalog/record';
import { addError, type ErrorSummary, type JobProgress, type JobReason } from '../core/jobs/job';
import {
  CATALOG_PAGE_STORES,
  getProductsSnapshot,
  snapshotProductIds,
  writeCatalogPage,
  type CatalogPageWrite,
  type JobItemRow,
} from '../db/catalog';
import type {
  CatalogSnapshotRow,
  ProductRecordRow,
  ProductsSnapshotRow,
  SnapshotProductRow,
} from '../db/schema';
import { RESUME_WINDOW_MS } from '../shared/limits';
import type { JobContext, JobOutcome } from './jobs';
import { StoreRun, type CatalogDeps } from './store-run';

/** What every load's cursor holds. */
export interface LoadCursor extends AskingCursor {
  currency: string | null;
  received: number;
  stop: CatalogStop | null;
}

/** A product to save, with its place in the load (§7.2). */
export interface ProductToSave {
  record: ProductRecord;
  fetchIndex: number;
  page: number;
  variantsMayBeCut?: boolean;
}

/** Records and rows for the products to save, prepared before the transaction (§7.2, V40). */
export async function productRows(
  snapshotId: string,
  products: readonly ProductToSave[],
  source: ProductSource,
  fetchedAt: number,
): Promise<{ records: ProductRecordRow[]; rows: SnapshotProductRow[] }> {
  const records: ProductRecordRow[] = [];
  const rows: SnapshotProductRow[] = [];
  for (const { record, fetchIndex, page, variantsMayBeCut } of products) {
    const hash = await recordHash(record);
    records.push({ hash, product: record });
    const row: SnapshotProductRow = {
      snapshotId,
      productId: record.id,
      hash,
      fetchIndex,
      page,
      source,
      fetchedAt,
    };
    if (variantsMayBeCut === true) row.variantsMayBeCut = true;
    rows.push(row);
  }
  return { records, rows };
}

/** What a checkpoint writes beside its new products. */
export interface AlsoSaved {
  /** The job's items with their result: a sitemap's products, a load's missing ones. */
  items?: JobItemRow[];
  /** Records a row no longer points at: gone when no other row does (V41). */
  replaced?: string[];
}

/** One load of one snapshot: the piece every reader's load builds on. */
export abstract class SnapshotLoad<C extends LoadCursor> extends StoreRun<C, CatalogScope> {
  protected seen = new Set<string>();
  protected headerSaved = false;
  protected startedAt: number;

  constructor(
    deps: CatalogDeps,
    ctx: JobContext,
    scope: CatalogScope,
    protected readonly snapshotId: string,
    own: AbortSignal,
    cursor: C,
  ) {
    super(deps, ctx, scope, own, cursor);
    this.startedAt = ctx.job.startedAt ?? this.now();
  }

  /** The sources the snapshot's header lists (P8). */
  protected abstract readonly sources: ProductSource[];
  protected abstract report(cursor: C): CatalogReport;
  protected abstract complete(report: CatalogReport): boolean;

  /**
   * Carries on from a saved cursor: its snapshot must still be there if one was written, and the
   * products it holds are the ones already seen.
   */
  protected async restore(cursor: C, headerExpected: boolean): Promise<JobOutcome | null> {
    if (headerExpected) {
      const header = await getProductsSnapshot(this.deps.db, this.snapshotId);
      if (header === null || header.status === 'deleting') {
        return { state: 'failed', reason: 'data-deleted' };
      }
      this.headerSaved = true;
      this.startedAt = header.startedAt;
      this.seen = new Set(await snapshotProductIds(this.deps.db, this.snapshotId));
    }
    this.cursor = cursor;
    return null;
  }

  protected rowsFor(
    products: ProductToSave[],
    source: ProductSource,
  ): ReturnType<typeof productRows> {
    return productRows(this.snapshotId, products, source, this.now());
  }

  /**
   * Saves a settled piece with the cursor in one checkpoint. The snapshot's header is written once
   * there is something to show — a product, or the load's end — and kept up to date after that
   * (§7.2, V249).
   */
  protected override async save(
    next: C,
    records: ProductRecordRow[] = [],
    rows: SnapshotProductRow[] = [],
    { items = [], replaced = [] }: AlsoSaved = {},
  ): Promise<void> {
    const withHeader = this.headerSaved || records.length > 0 || next.stop !== null;
    const update = this.update(next, withHeader);
    if (!withHeader) {
      await this.ctx.checkpoint(
        ['jobItems'],
        async (tx) => {
          await Promise.all(items.map((item) => tx.objectStore('jobItems').put(item)));
        },
        update,
      );
      this.cursor = update.cursor;
      return;
    }
    const write: CatalogPageWrite = {
      header: this.header(update.cursor),
      headerSaved: this.headerSaved,
      records,
      rows,
      replaced,
      store: this.ctx.job.settings.keepHistory
        ? { storeKey: this.ctx.job.storeKey, origin: this.scope.origin, at: this.now() }
        : null,
    };
    await this.ctx.checkpoint(
      [...CATALOG_PAGE_STORES, 'jobItems'],
      async (tx) => {
        await writeCatalogPage(tx, write);
        await Promise.all(items.map((item) => tx.objectStore('jobItems').put(item)));
      },
      update,
    );
    this.cursor = update.cursor;
    this.headerSaved = true;
  }

  /** Ends the load before anything usable was saved: no snapshot is made (§5.6 "failed"). */
  protected async fail(next: C, reason: JobReason): Promise<JobOutcome> {
    await this.ctx.checkpoint([], () => undefined, this.update(next, false));
    this.cursor = next;
    return { state: 'failed', reason };
  }

  private header(cursor: C): ProductsSnapshotRow {
    const now = this.now();
    const report = this.report(cursor);
    const fields: Omit<CatalogSnapshotRow, 'kind'> = {
      id: this.snapshotId,
      storeKey: this.ctx.job.storeKey,
      origin: this.scope.origin,
      market: this.scope.prefix,
      currency: cursor.currency,
      currencyConfirmed: cursor.currency !== null,
      requestMode: 'public',
      source: this.sources,
      jobId: this.ctx.job.id,
      extensionVersion: this.deps.extensionVersion,
      startedAt: this.startedAt,
      finishedAt: now,
      status:
        cursor.stop === null ? 'in-progress' : this.complete(report) ? 'complete' : 'incomplete',
      pinned: 0,
      report,
    };
    // A single collection's products are its own kind of snapshot (F6 step 2, F13).
    const collection = this.scope.collection;
    const header: ProductsSnapshotRow =
      collection === undefined
        ? { ...fields, kind: 'catalog' }
        : { ...fields, kind: 'collection', collection };
    // History off: kept for 24 h after its last use, then gone (F13, D44).
    if (!this.ctx.job.settings.keepHistory) header.deleteAfter = now + RESUME_WINDOW_MS;
    return header;
  }

  /** What a checkpoint saves on the job. */
  protected update(
    cursor: C,
    withHeader: boolean,
  ): { cursor: C; progress: JobProgress; errorSummary: ErrorSummary } {
    const next = this.marked(cursor, withHeader || this.headerSaved);
    return { cursor: next, progress: this.progress(next), errorSummary: this.errors };
  }

  /** A cursor that records whether the snapshot's header exists: fallback cursors do (§5.3). */
  protected marked(cursor: C, _headerSaved: boolean): C {
    return cursor;
  }

  protected progress(cursor: C): JobProgress {
    const progress: JobProgress = { done: cursor.received, unit: 'products' };
    if (this.scope.reported !== null) progress.total = this.scope.reported;
    return progress;
  }

  /**
   * S5, S6 or a refusal mid-load: stop at once and keep what was saved, marked incomplete (§5.6). Once
   * the list itself was read, only what would have followed is left out.
   */
  protected override async stopped(
    why: 'stopped-by-store' | 'refused',
    where: string,
  ): Promise<JobOutcome> {
    this.errors = addError(this.errors, why, where);
    const next: C =
      this.cursor.stop === null ? { ...this.cursor, stop: why } : this.leftOff(this.cursor);
    if (!this.headerSaved) return this.fail(next, why);
    await this.save(next);
    return { state: 'completed_with_gaps', reason: why };
  }

  /** The cursor with nothing more to ask for after the list. */
  protected leftOff(cursor: C): C {
    return cursor;
  }

  protected outcome(): JobOutcome {
    return this.complete(this.report(this.cursor))
      ? { state: 'completed' }
      : { state: 'completed_with_gaps', reason: 'finished-with-gaps' };
  }
}
