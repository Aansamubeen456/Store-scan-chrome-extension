// Exports as jobs (SRS F8; docs/DESIGN.md §8.1; D46): the worker reads the saved products and
// builds complete files, which Chrome then saves with their report beside them. The export holds the
// load's lock in shared mode for its whole run, so a scan or a delete waits and the file never
// mixes two states. An export that stops early leaves no file behind; Resume starts it again.
import type { ExportContent, ExportCounts, ExportFormat } from '../core/export/build';
import { isImageJob } from '../core/images/job';
import {
  importProblems,
  problemLines,
  remarkLines,
  type ImportCheck,
} from '../core/export/import-check';
import { exportNames } from '../core/export/names';
import { listNeedsAnyway } from '../core/export/collections';
import { needsExportAnyway, type ExportSource } from '../core/export/notes';
import type { PlacingRun } from '../core/export/placing';
import type { ExportMessage, ExportRequest } from '../core/export/protocol';
import { exportReport, type ExportScopeKind } from '../core/export/report';
import type { JobCursor, JobRecord } from '../core/jobs/job';
import type { Settings } from '../core/settings/schema';
import { getProductsSnapshot } from '../db/catalog';
import { getListSnapshot } from '../db/collections';
import { noteUse, visibleSnapshot } from '../db/history';
import type { ProductsSnapshotRow } from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import { IMPORT_PROBLEMS_SHOWN } from '../shared/limits';
import {
  listExportScope,
  readListExportScope,
  runListExport,
  type ListExportDeps,
  type ListExportStart,
} from './collections-export';
import { saveExport } from './export-files';
import type { JobContext, JobEngine, JobOutcome, StartResult } from './jobs';
import { hold } from './locks';

/** One export at a time in every window (§4.5): each builds a whole file. */
const WORKER_LOCK = 'csv-worker';

const FORMATS: readonly ExportFormat[] = ['shopify-csv', 'analysis-csv', 'json'];
const SCOPES: readonly ExportScopeKind[] = ['all', 'filtered', 'selected', 'collection'];

/** An export job's scope. The products of a filtered or selected export are its one job item. */
export interface ExportScope {
  snapshotId: string;
  kind: ExportScopeKind;
  format: ExportFormat;
  /** Products asked for. */
  planned: number;
  /** The membership run that fills the Shopify CSV's "Collection" column (F6); none without it. */
  runId?: string;
}

export function readExportScope(value: unknown): ExportScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const scope = value as Partial<Record<keyof ExportScope, unknown>>;
  return typeof scope.snapshotId === 'string' &&
    SCOPES.some((kind) => kind === scope.kind) &&
    FORMATS.some((format) => format === scope.format) &&
    typeof scope.planned === 'number' &&
    (scope.runId === undefined || typeof scope.runId === 'string')
    ? (scope as ExportScope)
    : null;
}

/** Exports shown with the collections: one collection's products, or the list itself (F6). */
export const isCollectionsExport = (job: Pick<JobRecord, 'type' | 'scope'>): boolean =>
  job.type === 'export' &&
  (readExportScope(job.scope)?.kind === 'collection' || readListExportScope(job.scope) !== null);

/** The files a job saved, by the names Chrome gave them; empty until the first is saved. */
export function savedFilesOf(job: Pick<JobRecord, 'type' | 'cursor'>): string[] {
  const saves = job.type === 'export' || isImageJob(job);
  const files = saves ? job.cursor?.['files'] : undefined;
  return Array.isArray(files) ? files.filter((name) => typeof name === 'string') : [];
}

/** What the import check found, for the user's "Save anyway" (§8.5). */
export interface ImportAsk {
  problems: number;
  /** The first of them, in words; they can hold store text. */
  lines: string[];
}

/** What a job's cursor holds of the check: how many, and the first of them in words. */
function saidOf(job: Pick<JobRecord, 'type' | 'cursor'>, key: 'ask' | 'remarks'): ImportAsk | null {
  const said = job.type === 'export' ? job.cursor?.[key] : undefined;
  if (typeof said !== 'object' || said === null) return null;
  const { problems, lines } = said as Partial<Record<keyof ImportAsk, unknown>>;
  if (typeof problems !== 'number' || !Array.isArray(lines)) return null;
  return { problems, lines: lines.filter((line) => typeof line === 'string') };
}

/** The question a paused Shopify export waits on; null when it asks nothing. */
export const importAskOf = (job: Pick<JobRecord, 'type' | 'cursor'>): ImportAsk | null =>
  saidOf(job, 'ask');

/** The validator's warnings, which hold nothing back but are shown (V50); null without any. */
export const importRemarksOf = (job: Pick<JobRecord, 'type' | 'cursor'>): ImportAsk | null =>
  saidOf(job, 'remarks');

/** The warnings as a cursor keeps them; nothing when there are none. */
const remarksIn = (check: ImportCheck | undefined): { remarks?: ImportAsk } =>
  check === undefined || check.warnings.count === 0
    ? {}
    : {
        remarks: {
          problems: check.warnings.count,
          lines: remarkLines(check).slice(0, IMPORT_PROBLEMS_SHOWN),
        },
      };

/** Problems the user has said to save with: resuming a job that asked is that answer. */
function acceptedProblems(job: JobRecord): number {
  const accepted = job.cursor?.['accepted'];
  return importAskOf(job)?.problems ?? (typeof accepted === 'number' ? accepted : 0);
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
  /** The membership run the dialog showed, for the Shopify CSV's "Collection" column (F6). */
  run?: PlacingRun;
}

export type ExportStartResult =
  | StartResult
  | { kind: 'needs-anyway' }
  /** A "Collection" column, but no run says which products each collection holds. */
  | { kind: 'needs-run' };

/** Whether an export has the "Collection" column, which only the Shopify CSV can (F6, F14). */
export const hasCollectionColumn = (
  format: ExportFormat,
  { collectionColumn }: Pick<Settings, 'collectionColumn'>,
): boolean => format === 'shopify-csv' && collectionColumn !== 'none';

export interface ExportDeps extends ListExportDeps {
  startWorker?: () => Worker;
}

const startCsvWorker = (): Worker =>
  new Worker(new URL('../workers/csv.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-csv',
  });

type Built =
  | { kind: 'built'; files: readonly Blob[]; counts: ExportCounts }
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
    const { source, kind, format, productIds } = input;
    const run = hasCollectionColumn(format, settings) ? input.run : null;
    if (run === undefined) return { kind: 'needs-run' };
    if (needsExportAnyway(source, run) && !input.anyway) return { kind: 'needs-anyway' };
    const scope: ExportScope = {
      snapshotId: source.id,
      kind,
      format,
      planned: productIds?.length ?? source.report.received,
      ...(run === null ? {} : { runId: run.id }),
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

  /** Starts an export of the collection list, with the same gate (F6, F8 format 4). */
  async startList(input: ListExportStart, settings: Settings): Promise<ExportStartResult> {
    const { source, anyway } = input;
    if (listNeedsAnyway(source) && !anyway) return { kind: 'needs-anyway' };
    const { result } = await this.engine.start(
      {
        type: 'export',
        storeKey: source.storeKey,
        scope: listExportScope(input),
        settings,
        unit: 'collections',
        snapshotId: source.id,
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
    const list = readListExportScope(ctx.job.scope);
    if (list !== null) return runListExport(ctx, this.deps, list);
    const scope = readExportScope(ctx.job.scope);
    if (scope === null) return { state: 'failed', reason: 'older-version' };
    const snapshot = await getProductsSnapshot(db, scope.snapshotId);
    if (snapshot === null || !visibleSnapshot(snapshot, Date.now())) {
      return { state: 'failed', reason: 'data-deleted' };
    }
    const productIds = await this.chosen(ctx.job.id, scope);
    if (productIds === undefined) return { state: 'failed', reason: 'data-deleted' };
    const run = scope.runId === undefined ? null : await getListSnapshot(db, scope.runId);
    if (scope.runId !== undefined && (run === null || !visibleSnapshot(run, Date.now()))) {
      return { state: 'failed', reason: 'data-deleted' };
    }
    // The engine notes the load's use; the run that names the collections is used too (§7.4).
    if (run !== null) await noteUse(db, [run.id], Date.now()).catch(() => undefined);

    // Named for when this run started: a resumed export is a new file.
    const exportedAt = Date.now();
    const store = await db.get('stores', snapshot.storeKey);
    const myshopifyDomain = store?.myshopifyDomain ?? null;
    const content = this.content(ctx.job, scope, snapshot, exportedAt, myshopifyDomain);
    const request: ExportRequest = { snapshotId: scope.snapshotId, productIds, content };
    const own = await hold(WORKER_LOCK, 'exclusive', ctx.signal);
    const built = await this.build(ctx, scope, request).finally(() => own.release());
    if (built.kind === 'stopped') return { state: 'failed', reason: 'nothing-saved' };
    if (built.kind === 'failed') {
      logDiagnostic({ area: 'jobs', code: 'export.worker-failed', detail: built.errorName });
      await ctx.pause('worker-crashed');
      return { state: 'failed', reason: 'worker-crashed' };
    }
    const check = built.counts.importCheck;
    if (check !== undefined && importProblems(check) > acceptedProblems(ctx.job)) {
      return this.ask(ctx, scope, built.counts, check);
    }
    return this.save(ctx, scope, { snapshot, run }, { exportedAt, myshopifyDomain }, built);
  };

  /**
   * Problems an import would meet: nothing is saved until the user says so. The files aren't kept
   * while waiting; saving anyway builds them again, and asks again only if there is more to say.
   */
  private async ask(
    ctx: JobContext,
    scope: ExportScope,
    counts: ExportCounts,
    check: ImportCheck,
  ): Promise<JobOutcome> {
    const ask: ImportAsk = {
      problems: importProblems(check),
      lines: problemLines(check).slice(0, IMPORT_PROBLEMS_SHOWN),
    };
    await ctx.checkpoint([], () => undefined, {
      cursor: { v: 1, files: [], ask, ...remarksIn(check) },
      progress: { done: counts.products, total: scope.planned, unit: 'products' },
    });
    await ctx.pause('import-errors');
    return { state: 'failed', reason: 'nothing-saved' };
  }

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
    myshopifyDomain: string | null,
  ): ExportContent {
    // A currency the store's cart didn't confirm is never written as if it were (F8).
    const currency = snapshot.currencyConfirmed ? snapshot.currency : null;
    if (scope.format === 'shopify-csv') {
      const { csvHeaders: headers, csvStatus: status, collectionColumn: rule } = job.settings;
      return {
        format: 'shopify-csv',
        shopify: { headers, status, origin: snapshot.origin },
        myshopifyDomain,
        placing: scope.runId === undefined || rule === 'none' ? null : { runId: scope.runId, rule },
      };
    }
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
          productsLoaded: snapshot.report.received,
          storeCount: collection?.productsCountReported ?? snapshot.report.reported,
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
              .then(() => this.checkpoint(ctx, scope, message.done, [], undefined))
              .catch(() => undefined);
          } else if (message.kind === 'done') {
            resolve({ kind: 'built', files: message.files, counts: message.counts });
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

  /** The files first, in order, their report last (§8.1 step 7). */
  private async save(
    ctx: JobContext,
    scope: ExportScope,
    { snapshot, run }: { snapshot: ProductsSnapshotRow; run: PlacingRun | null },
    { exportedAt, myshopifyDomain }: { exportedAt: number; myshopifyDomain: string | null },
    { files, counts }: { files: readonly Blob[]; counts: ExportCounts },
  ): Promise<JobOutcome> {
    const { settings } = ctx.job;
    const ended = await saveExport(
      ctx,
      {
        files,
        names: exportNames({
          host: new URL(snapshot.origin).host,
          scope:
            snapshot.kind === 'collection'
              ? `collection-${snapshot.collection.handle}`
              : scope.kind,
          currency: snapshot.currencyConfirmed ? snapshot.currency : null,
          at: exportedAt,
          extension: scope.format === 'json' ? 'json' : 'csv',
        }),
        report: (saved, unfinished) =>
          exportReport({
            files: saved,
            ...(unfinished ? { unfinishedOf: files.length } : {}),
            format: scope.format,
            separator: settings.analysisSeparator,
            importSettings: settings,
            ...(run === null ? {} : { run }),
            scope: scope.kind,
            planned: scope.planned,
            counts,
            source: snapshot,
            myshopifyDomain,
            exportedAt,
            extensionVersion: this.deps.extensionVersion,
          }),
        note: (saved) => this.checkpoint(ctx, scope, counts.products, saved, counts.importCheck),
      },
      this.deps.save,
    );
    if (ended !== null) return ended;
    return counts.missing > 0
      ? { state: 'completed_with_gaps', reason: 'finished-with-gaps' }
      : { state: 'completed' };
  }

  private checkpoint(
    ctx: JobContext,
    scope: ExportScope,
    done: number,
    files: readonly string[],
    check: ImportCheck | undefined,
  ): Promise<void> {
    const cursor: JobCursor = {
      v: 1,
      files: [...files],
      accepted: acceptedProblems(ctx.job),
      ...remarksIn(check),
    };
    return ctx.checkpoint([], () => undefined, {
      cursor,
      progress: { done, total: scope.planned, unit: 'products' },
    });
  }
}
