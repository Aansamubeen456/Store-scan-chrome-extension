// The membership run as a job (SRS F6 step 4, F7; docs/DESIGN.md §5.1, §7.2; D77). It reads the
// collection list like a list load (`app/collections.ts`), then each listed collection's
// `products.json`, one request at a time and in list order, under the same request rules (no
// cookies, the shared limiter, the response check, the resume window). Each settled page's members
// are saved with the cursor in one checkpoint (§5.3). Past 50 requests it pauses for the user's OK
// (the fallback cost rule); the Continue click is the agreement. It copies no product data, so it
// asks no `/cart.js` (R282).
import { readListScope, type CollectionsListScope } from '../core/catalog/collections';
import {
  approvedMembers,
  firstMembershipCursor,
  membershipAsk,
  membershipReport,
  membershipRequestsLeft,
  mustAskMembers,
  readMembershipCursor,
  settleMemberPage,
  startMembers,
  stopMembers,
  type MemberCollection,
  type MembershipCursor,
  type SettledMemberPage,
} from '../core/catalog/membership';
import { addError, type JobCursor, type JobProgress } from '../core/jobs/job';
import { storeConcurrency } from '../core/settings/schema';
import { collectionProductsUrl } from '../core/shopify/collections';
import { isProductsPage, readProductsPage } from '../core/shopify/products';
import { collectionsOf } from '../db/collections';
import { MEMBERS_PAGE_STORES, memberIdsOf, writeMembersPage } from '../db/membership';
import type { CollectionListSnapshotRow, MembershipRow } from '../db/schema';
import { ListLoad } from './collections';
import type { JobContext, JobOutcome, JobRun } from './jobs';
import { pinCeiling } from './net';
import { PAUSED, stepOf, turnReaderOff, type CatalogDeps } from './snapshot-load';

export function membershipRun(deps: CatalogDeps): JobRun {
  return async (ctx) => {
    const scope = readListScope(ctx.job.scope);
    const snapshotId = ctx.job.snapshotId;
    if (scope === null || snapshotId === undefined) {
      return { state: 'failed', reason: 'nothing-saved' };
    }
    const host = new URL(scope.origin).host;
    const unpin = (deps.pinCeiling ?? pinCeiling)(host, storeConcurrency(ctx.job.settings));
    const own = new AbortController();
    try {
      return await new MembershipLoad(deps, ctx, scope, snapshotId, own.signal).run();
    } finally {
      own.abort();
      unpin();
    }
  };
}

class MembershipLoad extends ListLoad {
  private members: MembershipCursor = firstMembershipCursor();
  private collections: MemberCollection[] = [];
  /** The run is over: its report says so, and the snapshot is no longer "in progress". */
  private over = false;

  constructor(
    deps: CatalogDeps,
    ctx: JobContext,
    scope: CollectionsListScope,
    snapshotId: string,
    own: AbortSignal,
  ) {
    super(deps, ctx, scope, snapshotId, own);
  }

  protected override listOf(saved: JobCursor) {
    const cursor = readMembershipCursor(saved);
    if (cursor === null) return null;
    // A run paused to ask is resumed only by the user's Continue click: that is the agreement.
    this.members = approvedMembers(cursor);
    return cursor.list;
  }

  protected override jobCursor(list: MembershipCursor['list']): JobCursor {
    return { ...this.members, list };
  }

  protected override listProgress(list: MembershipCursor['list']): JobProgress {
    if (this.members.phase === 'list') return super.listProgress(list);
    return { done: this.members.at, total: this.collections.length, unit: 'collections' };
  }

  protected override decorate(header: CollectionListSnapshotRow): CollectionListSnapshotRow {
    const { stop } = header.report;
    const stopped = stop === 'stopped-by-store' || stop === 'refused' ? stop : null;
    const done = this.over || stopped !== null;
    const collections =
      this.members.phase === 'list' ? header.report.received : this.collections.length;
    return {
      ...header,
      // Not used for the collection filter until the run is over (`newestMembership`).
      status: done ? header.status : 'in-progress',
      membership: membershipReport(
        stopped === null ? this.members : { ...this.members, stop: stopped },
        collections,
        done,
      ),
    };
  }

  /** Errors that end the run (a deleted snapshot, a full disk) are caught by `run()`. */
  protected override async afterList(): Promise<JobOutcome> {
    return await this.readMembers();
  }

  private async readMembers(): Promise<JobOutcome> {
    if (this.members.phase === 'list') {
      const asked = this.cursor.nextPage - 1;
      this.members = {
        ...startMembers(this.members, this.cursor),
        requests: asked,
        waitedMs: this.listWaitedMs,
      };
    }
    this.collections = (await collectionsOf(this.deps.db, this.snapshotId)).map((row) => {
      const collection: MemberCollection = {
        collectionId: row.collectionId,
        handle: row.record.handle,
      };
      if (row.record.productsCountReported !== undefined) {
        collection.productsCountReported = row.record.productsCountReported;
      }
      return collection;
    });
    let seen = new Set<string>();
    const resumedAt = this.collections[this.members.at];
    if (resumedAt !== undefined && this.members.position > 0) {
      seen = new Set(await memberIdsOf(this.deps.db, this.snapshotId, resumedAt.collectionId));
    }

    while (this.members.stop === null && this.members.at < this.collections.length) {
      const collection = this.collections[this.members.at] as MemberCollection;
      const left = membershipRequestsLeft(this.members, this.collections);
      if (mustAskMembers(this.members, left, this.ctx.job.settings.askBeforeRequests)) {
        return this.askFirst();
      }
      const page = this.members.page;
      const started = this.now();
      const url = collectionProductsUrl(
        this.scope.origin,
        this.scope.prefix,
        collection.handle,
        page,
      );
      const outcome = await this.ctx.watch((onWait) =>
        this.request(url, {
          expect: 'json',
          signal: this.signal,
          accept: isProductsPage,
          accessEnded: () => this.deps.access.hasEnded(this.scope.origin),
          onWait,
        }),
      );
      const step = stepOf(outcome, this.now());
      if (step.kind === 'cancelled') return PAUSED;
      if (step.kind === 'pause') return this.pause(step.reason, step.until);
      const counted: MembershipCursor = {
        ...this.members,
        requests: this.members.requests + 1,
        waitedMs: this.members.waitedMs + Math.max(0, this.now() - started),
      };
      const where = `collection ${collection.handle} page ${page}`;
      if (step.kind === 'stopped-by-store' || step.kind === 'refused') {
        this.errors = addError(this.errors, step.kind, where);
        this.members = stopMembers(counted, collection, step.kind);
        break;
      }
      const settled: SettledMemberPage =
        step.kind === 'json'
          ? memberPage(step.value)
          : { kind: 'failed', reason: step.kind === 'xml' ? 'unexpected-answer' : step.reason };
      const { cursor, added } = settleMemberPage(counted, collection, seen, settled);
      // A 404 on a first page is "not published" (F6), not a failure.
      if (settled.kind === 'failed' && !(page === 1 && settled.reason === 'not-available')) {
        this.errors = addError(this.errors, settled.reason, where);
      }
      if (cursor.stop === 'format-changed') {
        turnReaderOff('collection-products.json', this.scope.origin, 'products.format-changed');
      }
      const rows: MembershipRow[] = added.map(({ productId, position }) => ({
        snapshotId: this.snapshotId,
        collectionId: collection.collectionId,
        productId,
        position,
      }));
      if (cursor.at !== this.members.at) seen = new Set();
      await this.saveMembers(cursor, rows);
    }

    this.over = true;
    await this.saveMembers(this.members, []);
    const report = membershipReport(this.members, this.collections.length, true);
    const { stop } = this.members;
    if (stop === 'stopped-by-store' || stop === 'refused') {
      return { state: 'completed_with_gaps', reason: stop };
    }
    const listDone = this.cursor.stop === 'last-page' && this.cursor.failedPages.length === 0;
    return listDone && report.stop === null && report.gaps.length === 0
      ? { state: 'completed' }
      : { state: 'completed_with_gaps', reason: 'finished-with-gaps' };
  }

  /** Saves the estimate and pauses: the user's Continue is the agreement (F6 step 4). */
  private async askFirst(): Promise<JobOutcome> {
    await this.saveMembers(
      { ...this.members, ask: membershipAsk(this.members, this.collections) },
      [],
    );
    return this.pause('needs-approval', null);
  }

  /** Saves a page's members with the cursor and the header in one checkpoint (§5.3). */
  private async saveMembers(next: MembershipCursor, rows: MembershipRow[]): Promise<void> {
    this.members = next;
    const header = this.decorate(this.header(this.cursor));
    const store = this.storeEntry();
    await this.ctx.checkpoint(
      MEMBERS_PAGE_STORES,
      (tx) => writeMembersPage(tx, { header, rows, store }),
      {
        cursor: { ...next, list: this.cursor },
        progress: this.listProgress(this.cursor),
        errorSummary: this.errors,
      },
    );
  }
}

/** A collection's page as the run needs it: only its products' ids, in order. */
function memberPage(value: unknown): SettledMemberPage {
  const page = readProductsPage(value);
  return {
    kind: 'read',
    ids: page.products.map((product) => product.record.id),
    listed: page.listed,
    formatChanged: page.formatChanged,
  };
}
