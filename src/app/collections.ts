// The collection list as a job (SRS F6 step 1; docs/DESIGN.md §5.1, §6.1, §6.4, §12.3). It reads
// `collections.json` one page at a time — a list rarely needs a second page — under the same request
// rules as the catalog (no cookies, the shared limiter, the response check, the resume window), and
// saves each settled page with the cursor in one checkpoint (§5.3). A single collection's products
// are a `collection` job, run by the catalog's page load (`app/catalog.ts`).
import {
  firstListCursor,
  isListComplete,
  listReport,
  readListCursor,
  readListScope,
  settleListPage,
  type CollectionsListCursor,
  type CollectionsListScope,
  type SettledListPage,
} from '../core/catalog/collections';
import { addError, type ErrorSummary, type JobProgress, type JobReason } from '../core/jobs/job';
import {
  collectionsPageUrl,
  isCollectionsPage,
  readCollectionsPage,
} from '../core/shopify/collections';
import {
  getListSnapshot,
  LIST_PAGE_STORES,
  ListGone,
  listCollectionIds,
  writeListPage,
} from '../db/collections';
import type { CollectionListSnapshotRow, CollectionRow } from '../db/schema';
import { RESUME_WINDOW_MS } from '../shared/limits';
import type { JobContext, JobOutcome, JobRun } from './jobs';
import { PAUSED, stepOf, turnReaderOff, type CatalogDeps } from './snapshot-load';
import { storeRequest } from './net';

const isQuotaError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'QuotaExceededError';

export function collectionsListRun(deps: CatalogDeps): JobRun {
  return async (ctx) => {
    const scope = readListScope(ctx.job.scope);
    const snapshotId = ctx.job.snapshotId;
    if (scope === null || snapshotId === undefined) {
      return { state: 'failed', reason: 'nothing-saved' };
    }
    const own = new AbortController();
    try {
      return await new ListLoad(deps, ctx, scope, snapshotId, own.signal).run();
    } finally {
      own.abort();
    }
  };
}

class ListLoad {
  private readonly now: () => number;
  private readonly request: NonNullable<CatalogDeps['request']>;
  private readonly signal: AbortSignal;
  private cursor: CollectionsListCursor = firstListCursor();
  private seen = new Set<string>();
  private headerSaved = false;
  private startedAt: number;
  private errors: ErrorSummary;

  constructor(
    private readonly deps: CatalogDeps,
    private readonly ctx: JobContext,
    private readonly scope: CollectionsListScope,
    private readonly snapshotId: string,
    own: AbortSignal,
  ) {
    this.now = deps.now ?? Date.now;
    this.request = deps.request ?? storeRequest;
    this.signal = AbortSignal.any([ctx.signal, own]);
    this.startedAt = ctx.job.startedAt ?? this.now();
    this.errors = ctx.job.errorSummary;
  }

  async run(): Promise<JobOutcome> {
    try {
      return await this.load();
    } catch (error) {
      if (error instanceof ListGone) return { state: 'failed', reason: 'data-deleted' };
      if (isQuotaError(error)) return this.pause('disk-full', null);
      throw error;
    }
  }

  private async load(): Promise<JobOutcome> {
    if (this.ctx.job.cursor !== null) {
      const cursor = readListCursor(this.ctx.job.cursor);
      if (cursor === null) return { state: 'completed_with_gaps', reason: 'older-version' };
      if (cursor.received > 0 || cursor.stop !== null) {
        const header = await getListSnapshot(this.deps.db, this.snapshotId);
        if (header === null || header.status === 'deleting') {
          return { state: 'failed', reason: 'data-deleted' };
        }
        this.headerSaved = true;
        this.startedAt = header.startedAt;
        this.seen = new Set(await listCollectionIds(this.deps.db, this.snapshotId));
      }
      this.cursor = cursor;
    }

    while (this.cursor.stop === null) {
      const page = this.cursor.nextPage;
      const outcome = await this.request(
        collectionsPageUrl(this.scope.origin, this.scope.prefix, page),
        {
          expect: 'json',
          signal: this.signal,
          accept: isCollectionsPage,
          accessEnded: () => this.deps.access.hasEnded(this.scope.origin),
        },
      );
      const step = stepOf(outcome, this.now());
      if (step.kind === 'cancelled') return PAUSED;
      if (step.kind === 'pause') return this.pause(step.reason, step.until);
      if (step.kind === 'stopped-by-store') return this.stoppedByStore(page);
      const settled: SettledListPage =
        step.kind === 'json'
          ? { kind: 'read', page: readCollectionsPage(step.value) }
          : { kind: 'failed', reason: step.kind === 'xml' ? 'unexpected-answer' : step.reason };
      const ended = await this.settle(page, settled);
      if (ended !== null) return ended;
    }
    return isListComplete(listReport(this.scope, this.cursor))
      ? { state: 'completed' }
      : { state: 'completed_with_gaps', reason: 'finished-with-gaps' };
  }

  private async settle(page: number, settled: SettledListPage): Promise<JobOutcome | null> {
    const { cursor: next, added } = settleListPage(this.cursor, this.seen, settled);
    if (settled.kind === 'failed') {
      this.errors = addError(this.errors, settled.reason, `page ${page}`);
    }
    if (next.stop === 'format-changed') {
      turnReaderOff('collections.json', this.scope.origin, 'collections.format-changed');
    }
    // Nothing usable from the first page: no snapshot is made (§5.6 "failed").
    if (
      !this.headerSaved &&
      added.length === 0 &&
      next.stop !== null &&
      next.stop !== 'last-page'
    ) {
      await this.checkpoint(next, false, []);
      return {
        state: 'failed',
        reason: next.stop === 'format-changed' ? 'format-changed' : 'collections-unavailable',
      };
    }
    const rows: CollectionRow[] =
      settled.kind === 'read'
        ? added.flatMap(({ index, listIndex }) => {
            const record = settled.page.collections[index];
            return record === undefined
              ? []
              : [
                  {
                    snapshotId: this.snapshotId,
                    collectionId: record.id,
                    listIndex,
                    foundVia: 'list' as const,
                    record,
                  },
                ];
          })
        : [];
    await this.checkpoint(next, true, rows);
    return null;
  }

  /** Saves a settled page with the cursor in one checkpoint, with the header unless nothing is kept. */
  private async checkpoint(
    next: CollectionsListCursor,
    withHeader: boolean,
    rows: CollectionRow[],
  ): Promise<void> {
    const progress: JobProgress = { done: next.received, unit: 'collections' };
    if (this.scope.reported !== null) progress.total = this.scope.reported;
    const update = { cursor: next, progress, errorSummary: this.errors };
    if (!withHeader) {
      await this.ctx.checkpoint([], () => undefined, update);
      this.cursor = next;
      return;
    }
    const header = this.header(next);
    const store = this.ctx.job.settings.keepHistory
      ? { storeKey: this.ctx.job.storeKey, origin: this.scope.origin, at: this.now() }
      : null;
    const headerSaved = this.headerSaved;
    await this.ctx.checkpoint(
      LIST_PAGE_STORES,
      (tx) => writeListPage(tx, { header, headerSaved, rows, store }),
      update,
    );
    this.cursor = next;
    this.headerSaved = true;
  }

  private header(cursor: CollectionsListCursor): CollectionListSnapshotRow {
    const now = this.now();
    const report = listReport(this.scope, cursor);
    const header: CollectionListSnapshotRow = {
      id: this.snapshotId,
      storeKey: this.ctx.job.storeKey,
      kind: 'collection-list',
      origin: this.scope.origin,
      market: this.scope.prefix,
      requestMode: 'public',
      jobId: this.ctx.job.id,
      extensionVersion: this.deps.extensionVersion,
      startedAt: this.startedAt,
      finishedAt: now,
      status:
        cursor.stop === null ? 'in-progress' : isListComplete(report) ? 'complete' : 'incomplete',
      pinned: 0,
      report,
    };
    // History off: kept for 24 h after its last use, then gone (F13, D44).
    if (!this.ctx.job.settings.keepHistory) header.deleteAfter = now + RESUME_WINDOW_MS;
    return header;
  }

  private async pause(reason: JobReason, until: number | null): Promise<JobOutcome> {
    await this.ctx.pause(reason);
    this.deps.onSelfPause?.(this.ctx.job.id, reason, until);
    return PAUSED;
  }

  /** S5 or S6 mid-list: stop at once and keep what was saved, marked incomplete (§5.6). */
  private async stoppedByStore(page: number): Promise<JobOutcome> {
    const next: CollectionsListCursor = { ...this.cursor, stop: 'stopped-by-store' };
    this.errors = addError(this.errors, 'stopped-by-store', `page ${page}`);
    await this.checkpoint(next, this.headerSaved, []);
    return this.headerSaved
      ? { state: 'completed_with_gaps', reason: 'stopped-by-store' }
      : { state: 'failed', reason: 'stopped-by-store' };
  }
}
