// The collections list export as a job (SRS F6 "Collections export", F8 format 4; docs/DESIGN.md
// §8.1, §8.4). Built here, not in the export worker: descriptions become plain text through the
// DOM, which only the panel has (§6.5), and a list is small — a store lists 25,000 collections at
// most, without their products.
import {
  CollectionsText,
  listNeedsAnyway,
  type ListContent,
  type ListFormat,
  type ListSource,
} from '../core/export/collections';
import { collectionsReport } from '../core/export/collections-report';
import { exportNames } from '../core/export/names';
import type { JobRecord } from '../core/jobs/job';
import { collectionsOf, getListSnapshot } from '../db/collections';
import { visibleSnapshot } from '../db/history';
import type { StoreScanDb } from '../db/open';
import { collectionReadings } from '../db/readings';
import type { CollectionListSnapshotRow } from '../db/schema';
import { EXPORT_CHUNK_COLLECTIONS } from '../shared/limits';
import { saveExport, type SaveFile } from './export-files';
import type { JobContext, JobOutcome } from './jobs';

const FORMATS: readonly ListFormat[] = ['analysis-csv', 'json'];
const KIND = 'collections-list';

/** The scope of an export job that writes a collection list. */
export interface ListExportScope {
  /** The list's snapshot. */
  snapshotId: string;
  kind: typeof KIND;
  format: ListFormat;
  /** Collections listed. */
  planned: number;
}

export function readListExportScope(value: unknown): ListExportScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const scope = value as Partial<Record<keyof ListExportScope, unknown>>;
  return typeof scope.snapshotId === 'string' &&
    scope.kind === KIND &&
    FORMATS.some((format) => format === scope.format) &&
    typeof scope.planned === 'number'
    ? (scope as ListExportScope)
    : null;
}

export interface ListExportStart {
  /** The list to export, as the dialog showed it. */
  source: ListSource;
  format: ListFormat;
  /** The dialog's "Export anyway" (F8 "Gate on incomplete data"). */
  anyway: boolean;
}

export const listExportScope = ({ source, format }: ListExportStart): ListExportScope => ({
  snapshotId: source.id,
  kind: KIND,
  format,
  planned: source.report.received,
});

export interface ListExportDeps {
  db: StoreScanDb;
  extensionVersion: string;
  /** HTML as plain text: only the panel has a DOM (§6.5). */
  plainText: (html: string) => string;
  save?: SaveFile;
}

function contentOf(
  job: JobRecord,
  { format }: ListExportScope,
  list: CollectionListSnapshotRow,
  exportedAt: number,
  version: string,
): ListContent {
  const { origin, finishedAt: scannedAt } = list;
  if (format === 'analysis-csv') {
    return { format, origin, scannedAt, separator: job.settings.analysisSeparator };
  }
  return {
    format,
    origin,
    scannedAt,
    exportedAt,
    version,
    meta: {
      store: { host: new URL(origin).host, origin },
      collections: list.report.received,
      collectionsReported: list.report.reported,
      scan: {
        startedAt: new Date(list.startedAt).toISOString(),
        finishedAt: new Date(list.finishedAt).toISOString(),
        status: list.status,
        sources: ['collections.json'],
        extensionVersion: list.extensionVersion,
      },
      requestMode: list.requestMode,
      marketPrefix: list.market,
      exportedAnyway: listNeedsAnyway(list),
    },
  };
}

export async function runListExport(
  ctx: JobContext,
  deps: ListExportDeps,
  scope: ListExportScope,
): Promise<JobOutcome> {
  const { db, extensionVersion, plainText } = deps;
  const list = await getListSnapshot(db, scope.snapshotId);
  if (list === null || !visibleSnapshot(list, Date.now())) {
    return { state: 'failed', reason: 'data-deleted' };
  }
  // Named for when this run started: a resumed export is a new file.
  const exportedAt = Date.now();
  const [store, rows, readings] = await Promise.all([
    db.get('stores', list.storeKey),
    collectionsOf(db, list.id),
    collectionReadings(db, list),
  ]);
  const note = (done: number, files: readonly string[]): Promise<void> =>
    ctx.checkpoint([], () => undefined, {
      cursor: { v: 1, files: [...files] },
      progress: { done, total: rows.length, unit: 'collections' },
    });

  const text = new CollectionsText(contentOf(ctx.job, scope, list, exportedAt, extensionVersion));
  const pieces: string[] = [text.head()];
  for (let at = 0; at < rows.length; at += EXPORT_CHUNK_COLLECTIONS) {
    for (const { collectionId, record, foundVia } of rows.slice(
      at,
      at + EXPORT_CHUNK_COLLECTIONS,
    )) {
      const description =
        record.descriptionHtml === undefined ? '' : plainText(record.descriptionHtml);
      const reading = readings.get(collectionId) ?? null;
      pieces.push(text.collection({ record, description, foundVia, reading }));
    }
    // Saving the progress also gives the panel's own thread a turn between chunks.
    await note(text.counts.collections, []);
    if (ctx.signal.aborted) return { state: 'failed', reason: 'nothing-saved' };
  }
  pieces.push(text.tail());

  const type = scope.format === 'json' ? 'application/json' : 'text/csv';
  const ended = await saveExport(
    ctx,
    {
      files: [new Blob(pieces, { type })],
      names: exportNames({
        host: new URL(list.origin).host,
        scope: KIND,
        at: exportedAt,
        extension: scope.format === 'json' ? 'json' : 'csv',
      }),
      report: (files) =>
        collectionsReport({
          files,
          format: scope.format,
          separator: ctx.job.settings.analysisSeparator,
          counts: text.counts,
          source: list,
          myshopifyDomain: store?.myshopifyDomain ?? null,
          exportedAt,
          extensionVersion,
        }),
      note: (files) => note(text.counts.collections, files),
    },
    deps.save,
  );
  return ended ?? { state: 'completed' };
}
