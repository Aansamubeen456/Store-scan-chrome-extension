// Exports as jobs (SRS F8; docs/DESIGN.md §8.1; D46): the worker reads the saved products and
// builds one complete file, which Chrome then saves with its report beside it. The export holds the
// load's lock in shared mode for its whole run, so a scan or a delete waits and the file never
// mixes two states. An export that stops early leaves no file behind; Resume starts it again.
import type { ExportContent, ExportCounts, ExportFormat } from '../core/export/build';
import { exportNames } from '../core/export/names';
import { needsExportAnyway, type ExportSource } from '../core/export/notes';
import type { ExportMessage, ExportRequest } from '../core/export/protocol';
import { exportReport, type ExportScopeKind } from '../core/export/report';
import type { JobCursor, JobRecord } from '../core/jobs/job';
import type { Settings } from '../core/settings/schema';
import { getProductsSnapshot } from '../db/catalog';
import type { StoreScanDb } from '../db/open';
import type { ProductsSnapshotRow } from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import { saveFile, type SaveOutcome } from '../platform/downloads';
import type { JobContext, JobEngine, JobOutcome, StartResult } from './jobs';
import { hold } from './locks';

/** One export at a time in every window (§4.5): each builds a whole file. */
const WORKER_LOCK = 'csv-worker';

const FORMATS: readonly ExportFormat[] = ['analysis-csv', 'json'];
const SCOPES: readonly ExportScopeKind[] = ['all', 'filtered', 'selected', 'collection'];

/** An export job's scope. The products of a filtered or selected export are its one job item. */
export interface ExportScope {
  snapshotId: string;
  kind: ExportScopeKind;
  format: ExportFormat;
  /** Products asked for. */
  planned: number;
}

export function readExportScope(value: unknown): ExportScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const scope = value as Partial<Record<keyof ExportScope, unknown>>;
  return typeof scope.snapshotId === 'string' &&
    SCOPES.some((kind) => kind === scope.kind) &&
    FORMATS.some((format) => format === scope.format) &&
    typeof scope.planned === 'number'
    ? (scope as ExportScope)
    : null;
}

/** The files an export saved, by the names Chrome gave them; empty until the first is saved. */
export function savedFilesOf(job: Pick<JobRecord, 'type' | 'cursor'>): string[] {
  const files = job.type === 'export' ? job.cursor?.['files'] : undefined;
  return Array.isArray(files) ? files.filter((name) => typeof name === 'string') : [];
}

export interface ExportStart {
  /** The load to export, as the dialog showed it. */
  source: ExportSource;
  kind: ExportScopeKind;
  format: ExportFormat;
  /** The products of a filtered or selected export, in the file's order. */
  productIds?: readonly string[];
  /** The dialog's "Export anyway" (F8 "Gate on incomplete data"). */
  anyway: boolean;
}

export type ExportStartResult = StartResult | { kind: 'needs-anyway' };

export interface ExportDeps {
  db: StoreScanDb;
  extensionVersion: string;
  save?: (file: Blob, filename: string, signal: AbortSignal) => Promise<SaveOutcome>;
  startWorker?: () => Worker;
}

const startCsvWorker = (): Worker =>
  new Worker(new URL('../workers/csv.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-csv',
  });

type Built =
  | { kind: 'built'; file: Blob; counts: ExportCounts }
  | { kind: 'failed'; errorName: string }
  /** The job was cancelled or its panel is closing. */
  | { kind: 'stopped' };

export class ExportJobs {
  constructor(
    private readonly engine: JobEngine,
    private readonly deps: ExportDeps,
  ) {}

  /** Starts an export. Incomplete data without "Export anyway" makes no job at all (F8). */
  async start(input: ExportStart, settings: Settings): Promise<ExportStartResult> {
    if (needsExportAnyway(input.source) && !input.anyway) return { kind: 'needs-anyway' };
    const { source, kind, format, productIds } = input;
    const scope: ExportScope = {
      snapshotId: source.id,
      kind,
      format,
      planned: productIds?.length ?? source.report.received,
    };
    const { result } = await this.engine.start(
      {
        type: 'export',
        storeKey: source.storeKey,
        scope,
        settings,
        unit: 'products',
        snapshotId: source.id,
        ...(productIds === undefined ? {} : { items: [{ status: 'planned', productIds }] }),
      },
      this.run,
      'read',
    );
    return result;
  }

  resume(jobId: string): Promise<StartResult> {
    return this.engine.resume(jobId, this.run, 'read');
  }

  cancel(jobId: string): Promise<boolean> {
    return this.engine.cancel(jobId);
  }

  private readonly run = async (ctx: JobContext): Promise<JobOutcome> => {
    const { db } = this.deps;
    const scope = readExportScope(ctx.job.scope);
    if (scope === null) return { state: 'failed', reason: 'older-version' };
    const snapshot = await getProductsSnapshot(db, scope.snapshotId);
    if (snapshot === null || snapshot.status === 'deleting') {
      return { state: 'failed', reason: 'data-deleted' };
    }
    const productIds = await this.chosen(ctx.job.id, scope);
    if (productIds === undefined) return { state: 'failed', reason: 'data-deleted' };

    // Named for when this run started: a resumed export is a new file.
    const exportedAt = Date.now();
    const content = this.content(ctx.job, scope, snapshot, exportedAt);
    const request: ExportRequest = { snapshotId: scope.snapshotId, productIds, content };
    const own = await hold(WORKER_LOCK, 'exclusive', ctx.signal);
    const built = await this.build(ctx, scope, request).finally(() => own.release());
    if (built.kind === 'stopped') return { state: 'failed', reason: 'nothing-saved' };
    if (built.kind === 'failed') {
      logDiagnostic({ area: 'jobs', code: 'export.worker-failed', detail: built.errorName });
      await ctx.pause('worker-crashed');
      return { state: 'failed', reason: 'worker-crashed' };
    }
    return this.save(ctx, scope, snapshot, exportedAt, built);
  };

  /** The chosen products; null for all of them; undefined if the job's item is gone. */
  private async chosen(
    jobId: string,
    scope: ExportScope,
  ): Promise<readonly string[] | null | undefined> {
    if (scope.kind === 'all' || scope.kind === 'collection') return null;
    const ids = (await this.deps.db.get('jobItems', [jobId, 0]))?.['productIds'];
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : undefined;
  }

  private content(
    job: JobRecord,
    scope: ExportScope,
    snapshot: ProductsSnapshotRow,
    exportedAt: number,
  ): ExportContent {
    // A currency the store's cart didn't confirm is never written as if it were (F8).
    const currency = snapshot.currencyConfirmed ? snapshot.currency : null;
    if (scope.format === 'analysis-csv') {
      return { format: 'analysis-csv', separator: job.settings.analysisSeparator, currency };
    }
    const collection = snapshot.kind === 'collection' ? snapshot.collection : undefined;
    return {
      format: 'json',
      exportedAt,
      version: this.deps.extensionVersion,
      meta: {
        store: { host: new URL(snapshot.origin).host, origin: snapshot.origin },
        scope: {
          kind: scope.kind,
          ...(collection === undefined
            ? {}
            : { collection: { handle: collection.handle, title: collection.title } }),
        },
        products: scope.planned,
        scan: {
          startedAt: new Date(snapshot.startedAt).toISOString(),
          finishedAt: new Date(snapshot.finishedAt).toISOString(),
          status: snapshot.status,
          sources: snapshot.source,
          extensionVersion: snapshot.extensionVersion,
        },
        requestMode: snapshot.requestMode,
        currency: { code: snapshot.currency, confirmed: snapshot.currencyConfirmed },
        marketPrefix: snapshot.market,
        exportedAnyway: needsExportAnyway(snapshot),
      },
    };
  }

  /** Runs the worker to its answer; aborting the job ends the worker at once. */
  private async build(ctx: JobContext, scope: ExportScope, request: ExportRequest): Promise<Built> {
    if (ctx.signal.aborted) return { kind: 'stopped' };
    const worker = (this.deps.startWorker ?? startCsvWorker)();
    // Progress is saved one step after another; a job cancelled meanwhile simply isn't saved.
    let saving = Promise.resolve();
    try {
      const built = await new Promise<Built>((resolve) => {
        ctx.signal.addEventListener('abort', () => resolve({ kind: 'stopped' }), { once: true });
        worker.addEventListener('error', () =>
          resolve({ kind: 'failed', errorName: 'WorkerError' }),
        );
        worker.addEventListener('messageerror', () =>
          resolve({ kind: 'failed', errorName: 'MessageError' }),
        );
        worker.addEventListener('message', (event: MessageEvent<ExportMessage>) => {
          const message = event.data;
          if (message.kind === 'progress') {
            saving = saving
              .then(() => this.checkpoint(ctx, scope, message.done, []))
              .catch(() => undefined);
          } else if (message.kind === 'done') {
            resolve({ kind: 'built', file: message.file, counts: message.counts });
          } else resolve(message);
        });
        worker.postMessage(request);
      });
      await saving;
      return built;
    } finally {
      worker.terminate();
    }
  }

  /** The file first, its report last (§8.1 step 7). */
  private async save(
    ctx: JobContext,
    scope: ExportScope,
    snapshot: ProductsSnapshotRow,
    exportedAt: number,
    { file, counts }: { file: Blob; counts: ExportCounts },
  ): Promise<JobOutcome> {
    const { db, extensionVersion } = this.deps;
    const names = exportNames({
      host: new URL(snapshot.origin).host,
      scope:
        snapshot.kind === 'collection' ? `collection-${snapshot.collection.handle}` : scope.kind,
      currency: snapshot.currencyConfirmed ? snapshot.currency : null,
      at: exportedAt,
      extension: scope.format === 'json' ? 'json' : 'csv',
    });
    const saved: string[] = [];
    const put = async (blob: Blob, name: string): Promise<JobOutcome | null> => {
      const outcome = await (this.deps.save ?? saveFile)(
        blob,
        `${names.folder}/${name}`,
        ctx.signal,
      );
      if (outcome.kind === 'saved') {
        saved.push(outcome.name);
        await this.checkpoint(ctx, scope, counts.products, saved);
        return null;
      }
      if (outcome.kind === 'cancelled') return { state: 'failed', reason: 'nothing-saved' };
      logDiagnostic({ area: 'jobs', code: 'export.download-failed', detail: outcome.reason });
      if (outcome.reason === 'FILE_NO_SPACE') await ctx.pause('disk-full');
      return { state: 'failed', reason: 'download-failed' };
    };

    const stopped = await put(file, names.data);
    if (stopped !== null) return stopped;
    const store = await db.get('stores', snapshot.storeKey);
    const report = exportReport({
      // The name Chrome really used, so the report names the file beside it.
      file: saved[0] ?? names.data,
      format: scope.format,
      separator: ctx.job.settings.analysisSeparator,
      scope: scope.kind,
      planned: scope.planned,
      counts,
      source: snapshot,
      myshopifyDomain: store?.myshopifyDomain ?? null,
      exportedAt,
      extensionVersion,
    });
    const unsaved = await put(
      new Blob([report], { type: 'text/plain;charset=utf-8' }),
      names.report,
    );
    if (unsaved !== null) return unsaved;
    return counts.missing > 0
      ? { state: 'completed_with_gaps', reason: 'finished-with-gaps' }
      : { state: 'completed' };
  }

  private checkpoint(
    ctx: JobContext,
    scope: ExportScope,
    done: number,
    files: readonly string[],
  ): Promise<void> {
    const cursor: JobCursor = { v: 1, files: [...files] };
    return ctx.checkpoint([], () => undefined, {
      cursor,
      progress: { done, total: scope.planned, unit: 'products' },
    });
  }
}
