// An image job's lists and report (SRS P2, F9, F11 "Manifest and report"; docs/DESIGN.md §9.1 step 9),
// read from its items: for a run that ends, and for a job cancelled while it was paused.
import { convertRules } from '../core/images/convert';
import { jobFiles, type JobFiles } from '../core/images/files';
import type { ImageCursor, ImageItem, ImageScope } from '../core/images/job';
import { manifestRows, manifestStart } from '../core/images/manifest';
import { countItem, imageReport, noTotals, type ImageReportInput } from '../core/images/report';
import type { JobRecord } from '../core/jobs/job';
import { clampSettings } from '../core/settings/schema';
import { imageItems } from '../db/images';
import type { StoreScanDb } from '../db/open';
import type { ProductsSnapshotRow } from '../db/schema';
import type { Destination } from './destination';

/** Rows of a list turned into text at a time. */
const ROWS = 1000;

export interface ReportDeps {
  db: StoreScanDb;
  extensionVersion: string;
  now?: () => number;
}

/** Where a job's images are from: the store of a load, or the page's site. */
export interface ImageSource {
  origin: string;
  /** The load; null for a page's images. */
  products: ProductsSnapshotRow | null;
}

export interface EndedJob {
  job: JobRecord;
  scope: ImageScope;
  source: ImageSource;
  cursor: ImageCursor;
  files: JobFiles;
  /** Where Chrome's own downloads go, if the job's files go elsewhere. */
  chosenFolder: boolean;
  /** Images settled that the database doesn't know of yet: a cancelled job writes nothing more. */
  unwritten?: readonly ImageItem[];
}

/** The same names whenever they are asked for: they follow the (first) job's start. */
export const filesOf = (
  { createdAt }: Pick<JobRecord, 'createdAt'>,
  { name, kind, retry }: ImageScope,
  { origin }: Pick<ImageSource, 'origin'>,
  chosenFolder: boolean,
): JobFiles =>
  jobFiles({
    host: new URL(origin).host,
    scope: name ?? kind,
    at: retry?.at ?? createdAt,
    chosenFolder,
    ...(retry === undefined ? {} : { retry: retry.n }),
  });

/** The job's items as they are, with what a cancelled run could no longer write. */
async function* itemsOf(
  { db }: ReportDeps,
  { job, unwritten = [] }: Pick<EndedJob, 'job' | 'unwritten'>,
): AsyncGenerator<ImageItem> {
  const newer = new Map(unwritten.map((item) => [item.seq, item]));
  for await (const item of imageItems(db, job.id)) yield newer.get(item.seq) ?? item;
}

/** What the report says, read from the job's items. */
export async function reportInput(
  deps: ReportDeps,
  endedJob: EndedJob,
  ended: ImageReportInput['ended'],
): Promise<ImageReportInput> {
  const { job, scope, source, cursor, files, chosenFolder } = endedJob;
  const totals = noTotals();
  const settings = clampSettings(job.settings);
  let left = 0;
  for await (const item of itemsOf(deps, endedJob)) {
    // Its part reached the disk after the job last looked: every part before the cursor's is saved.
    const late = item.status === 'in-part' && item.part !== undefined && item.part < cursor.part;
    countItem(totals, late ? { ...item, status: 'saved' } : item);
    if (item.status === 'planned' || (item.status === 'in-part' && !late)) left += 1;
  }
  return {
    place: cursor.place ?? `Downloads/${files.folder}`,
    chromePlace: chosenFolder ? `Downloads/${files.folder}` : null,
    files: cursor.files,
    loose: scope.loose === true,
    retry: scope.retry !== undefined,
    kind: scope.kind,
    products: scope.products,
    missing: cursor.missing,
    totals,
    source: source.products,
    ...(scope.page === undefined ? {} : { page: scope.page }),
    manifest: settings.imageManifest,
    convert: convertRules(settings),
    ended,
    left,
    startedAt: job.startedAt ?? job.createdAt,
    finishedAt: (deps.now ?? Date.now)(),
    extensionVersion: deps.extensionVersion,
  };
}

export const reportFile = (input: ImageReportInput): Blob =>
  new Blob([imageReport(input)], { type: 'text/plain;charset=utf-8' });

/** The one list of a job of single files: every image, however many there are. */
export async function wholeManifest(
  deps: ReportDeps,
  ended: Pick<EndedJob, 'job' | 'scope' | 'files' | 'unwritten'>,
): Promise<Blob> {
  const { job, files } = ended;
  const { page } = ended.scope;
  const { analysisSeparator } = clampSettings(job.settings);
  const parts: string[] = [manifestStart(analysisSeparator, page)];
  let rows: ImageItem[] = [];
  const write = (): void => {
    parts.push(manifestRows(rows, (part) => files.zip(part, false), analysisSeparator, page));
    rows = [];
  };
  for await (const item of itemsOf(deps, ended)) {
    if (item.status === 'planned' || item.status === 'retried') continue;
    rows.push(item);
    if (rows.length >= ROWS) write();
  }
  write();
  return new Blob(parts, { type: 'text/csv' });
}

/** Files on the disk always get their report, even when the user cancelled the rest (§8.1). */
export async function reportCancelled(
  deps: ReportDeps,
  ended: EndedJob,
  dest: Destination,
): Promise<void> {
  const { signal } = new AbortController();
  try {
    const input = await reportInput(deps, ended, 'cancelled');
    if (input.totals.saved + input.totals.retry.strays === 0) return;
    if (input.loose && input.manifest) {
      await dest.save(await wholeManifest(deps, ended), ended.files.looseManifest, signal);
    }
    await dest.save(reportFile(input), ended.files.report, signal);
  } catch {
    // The job is over: there is nothing left to tell.
  }
}
