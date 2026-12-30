// Comparing two saved loads (SRS F13; docs/DESIGN.md §7.6), and saving what changed as a file: the
// worker reads both, while this holds them still. It is no job: it asks the store nothing, saves
// nothing by itself and takes seconds, so it lives as long as the view that shows it.
import { changesReport, type ChangesReportInput } from '../core/export/changes-report';
import type {
  ChangesContent,
  ChangesFormat,
  ComparedLoadMeta,
  NamedProduct,
} from '../core/export/changes';
import { exportNames } from '../core/export/names';
import type { ChangeGroup, Comparison } from '../core/history/changes';
import {
  comparability,
  cutProducts,
  isFinished,
  productChanges,
  type Change,
  type Comparability,
  type CompareRules,
} from '../core/history/compare';
import type { CompareMessage, CompareRequest } from '../core/history/compare-protocol';
import { wordsOf } from '../core/history/compare-words';
import type { ComparedCollection } from '../core/history/lists';
import { snapshotLockName } from '../core/jobs/job';
import type { Settings } from '../core/settings/schema';
import { readSavedProduct, type SavedProduct } from '../db/browse';
import { getListSnapshot } from '../db/collections';
import { compareOneCollection, ProductNames } from '../db/compare-lists';
import { noteUse, visibleSnapshot } from '../db/history';
import type { StoreScanDb } from '../db/open';
import type { LoadRow } from '../db/saved';
import type { SnapshotRow } from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import { saveFile, type SaveOutcome } from '../platform/downloads';
import { errorName } from '../shared/diagnostics';
import type { SaveFile } from './export-files';
import { hold, releaseAll, tryHold, type HeldLock } from './locks';

/** One comparison at a time, in every window (§4.5). */
const WORKER_LOCK = 'diff-worker';

type Unfinished =
  /** A job is writing one of them, or it is being deleted. */
  | { kind: 'in-use' }
  /** One of them is gone, or was never finished. */
  | { kind: 'gone' }
  | { kind: 'failed' }
  | { kind: 'stopped' };

export type CompareEnd = { kind: 'compared'; comparison: Comparison } | Unfinished;

export interface ComparePair {
  before: string;
  after: string;
}

const startDiffWorker = (): Worker =>
  new Worker(new URL('../workers/diff.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-diff',
  });

const usable = (row: SnapshotRow | undefined): row is LoadRow =>
  row !== undefined &&
  row.kind !== 'profile' &&
  isFinished(row) &&
  visibleSnapshot(row, Date.now());

interface Held {
  before: LoadRow;
  after: LoadRow;
  how: Extract<Comparability, { kind: 'comparable' }>;
}

/** Runs the work with both loads held still, once no other window compares. */
async function holding<End>(
  db: StoreScanDb,
  pair: ComparePair,
  signal: AbortSignal,
  work: (held: Held) => Promise<End>,
): Promise<End | Unfinished> {
  const held: HeldLock[] = [];
  try {
    held.push(await hold(WORKER_LOCK, 'exclusive', signal));
    // Taken only if free: a load can hold one of them for minutes (D46).
    for (const id of [pair.before, pair.after]) {
      const lock = await tryHold(snapshotLockName(id), 'shared');
      if (lock === null) return { kind: 'in-use' };
      held.push(lock);
    }
    const [before, after] = await Promise.all([
      db.get('snapshots', pair.before),
      db.get('snapshots', pair.after),
    ]);
    if (!usable(before) || !usable(after)) return { kind: 'gone' };
    const how = comparability(before, after);
    if (how.kind === 'not-comparable') return { kind: 'failed' };
    await noteUse(db, [pair.before, pair.after], Date.now()).catch(() => undefined);
    return await work({ before, after, how });
  } catch (error) {
    if (signal.aborted) return { kind: 'stopped' };
    logDiagnostic({ area: 'catalog', code: 'compare.failed', detail: errorName(error) });
    return { kind: 'failed' };
  } finally {
    await releaseAll(held);
  }
}

const requestOf = ({ before, after, how }: Held, file: ChangesContent | null): CompareRequest => ({
  before: before.id,
  after: after.id,
  what: after.kind === 'collection-list' ? 'lists' : 'products',
  rules: how.rules,
  cut:
    before.kind === 'collection-list' || after.kind === 'collection-list'
      ? []
      : [...cutProducts(before, after)],
  file,
});

export async function compareLoads(
  db: StoreScanDb,
  pair: ComparePair,
  signal: AbortSignal,
  onProgress: (done: number) => void,
  start: () => Worker = startDiffWorker,
): Promise<CompareEnd> {
  return holding(db, pair, signal, async (held): Promise<CompareEnd> => {
    const end = await ask(requestOf(held, null), signal, onProgress, start);
    return end.kind === 'written' ? { kind: 'failed' } : end;
  });
}

type WorkerEnd =
  | Extract<CompareMessage, { kind: 'compared' | 'written' }>
  | { kind: 'failed' }
  | { kind: 'stopped' };

/** Runs the worker to its answer; Cancel ends it at once. */
function ask(
  request: CompareRequest,
  signal: AbortSignal,
  onProgress: (done: number) => void,
  start: () => Worker,
): Promise<WorkerEnd> {
  if (signal.aborted) return Promise.resolve({ kind: 'stopped' });
  return new Promise((resolve) => {
    const worker = start();
    const end = (result: WorkerEnd): void => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      resolve(result);
    };
    const fail = (detail: string): void => {
      logDiagnostic({ area: 'catalog', code: 'compare.failed', detail });
      end({ kind: 'failed' });
    };
    const stop = (): void => end({ kind: 'stopped' });
    signal.addEventListener('abort', stop);
    worker.addEventListener('message', ({ data }: MessageEvent<CompareMessage>) => {
      if (data.kind === 'progress') onProgress(data.done);
      else if (data.kind === 'failed') fail(data.errorName);
      else end(data);
    });
    worker.addEventListener('error', () => fail('WorkerError'));
    worker.addEventListener('messageerror', () => fail('MessageError'));
    worker.postMessage(request);
  });
}

/** Which changes go into the file (F13 "Comparison export"). */
export interface SaveChoice {
  format: ChangesFormat;
  /** One kind of change, or null for all. */
  group: ChangeGroup | null;
}

export type SaveChangesEnd =
  /** The names Chrome gave the file, and its report unless that couldn't be saved. */
  { kind: 'saved'; names: string[] } | { kind: 'disk-full' } | Unfinished;

const iso = (at: number): string => new Date(at).toISOString();

const metaOf = (load: LoadRow): ComparedLoadMeta => ({
  startedAt: iso(load.startedAt),
  finishedAt: iso(load.finishedAt),
  status: load.status,
  marketPrefix: load.market,
  extensionVersion: load.extensionVersion,
  count: load.report.received,
  ...(load.kind === 'collection-list'
    ? {}
    : {
        sources: load.source,
        currency: { code: load.currency, confirmed: load.currencyConfirmed },
      }),
});

function contentOf(
  { before, after, how }: Held,
  { format, group }: SaveChoice,
  { separator, version }: SaveChangesDeps,
): ChangesContent {
  const words = wordsOf(after, how);
  const collection = after.kind === 'collection' ? after.collection : undefined;
  return {
    format,
    separator,
    words,
    group,
    between: { before: before.finishedAt, after: after.startedAt },
    meta: {
      store: { host: new URL(after.origin).host, origin: after.origin },
      compared: {
        kind: words.of,
        ...(collection === undefined
          ? {}
          : {
              collection: {
                handle: collection.handle,
                ...(collection.title === undefined ? {} : { title: collection.title }),
              },
            }),
      },
      changes: group ?? 'all',
      earlierLoad: metaOf(before),
      laterLoad: metaOf(after),
    },
    exportedAt: Date.now(),
    version,
  };
}

/** Named for what is compared: `changes`, `changes-<collection>` or `changes-collections`. */
const scopeOf = (after: LoadRow): string =>
  after.kind === 'collection-list'
    ? 'changes-collections'
    : after.kind === 'collection'
      ? `changes-${after.collection.handle}`
      : 'changes';

export interface SaveChangesDeps {
  db: StoreScanDb;
  separator: Settings['analysisSeparator'];
  /** This version of Store Scan, for the file and its report. */
  version: string;
  save?: SaveFile;
  start?: () => Worker;
}

/**
 * Writes the changes of two loads to a file with a report beside it, as every export does (F8).
 * `comparison`: what the panel shows of them, for the report. Both loads are let go before Chrome
 * may ask where to save the file.
 */
export async function saveChanges(
  deps: SaveChangesDeps,
  pair: ComparePair,
  comparison: Comparison,
  choice: SaveChoice,
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<SaveChangesEnd> {
  const { db, save = saveFile, start = startDiffWorker } = deps;
  const written = await holding(db, pair, signal, async (held) => {
    const content = contentOf(held, choice, deps);
    const end = await ask(requestOf(held, content), signal, onProgress, start);
    return end.kind === 'written' ? { ...end, held, content } : end;
  });
  if (written.kind === 'compared') return { kind: 'failed' };
  if (written.kind !== 'written') return written;
  const { file, counts, held, content } = written;
  const store = await db.get('stores', held.after.storeKey);
  const names = exportNames({
    host: content.meta.store.host,
    scope: scopeOf(held.after),
    at: content.exportedAt,
    extension: choice.format === 'json' ? 'json' : 'csv',
    ...(held.after.kind === 'collection-list' ? {} : { currency: content.words.currency }),
  });
  const data = await save(file, `${names.folder}/${names.data}`, signal);
  if (data.kind !== 'saved') return unsaved(data);
  const report = await saveReport(`${names.folder}/${names.report}`, save, {
    ...held,
    files: [data.name],
    content,
    counts,
    comparison,
    myshopifyDomain: store?.myshopifyDomain ?? null,
  });
  return { kind: 'saved', names: [data.name, ...report] };
}

/** A file on the disk always gets its report, even when the view that saved it is gone (§8.1). */
async function saveReport(
  path: string,
  save: SaveFile,
  input: ChangesReportInput,
): Promise<string[]> {
  const text = new Blob([changesReport(input)], { type: 'text/plain;charset=utf-8' });
  const outcome = await save(text, path, new AbortController().signal);
  if (outcome.kind === 'saved') return [outcome.name];
  unsaved(outcome);
  return [];
}

function unsaved(outcome: Exclude<SaveOutcome, { kind: 'saved' }>): SaveChangesEnd {
  // Closing Chrome's "Save as" is a change of mind, not a failure.
  if (outcome.kind === 'cancelled' || outcome.reason === 'USER_CANCELED')
    return { kind: 'stopped' };
  logDiagnostic({ area: 'jobs', code: 'export.download-failed', detail: outcome.reason });
  return { kind: outcome.reason === 'FILE_NO_SPACE' ? 'disk-full' : 'failed' };
}

/** One product in both loads, for the view that lists its changes. */
export interface ComparedDetail {
  before: SavedProduct | null;
  after: SavedProduct | null;
  /** Empty when only one load has it. */
  changes: Change[];
}

/** Compared again from the saved data, which the list doesn't keep. Null if neither has it any more. */
export async function compareProduct(
  db: StoreScanDb,
  pair: ComparePair,
  productId: string,
  rules: CompareRules,
  cut: boolean,
): Promise<ComparedDetail | null> {
  const [before, after] = await Promise.all([
    readSavedProduct(db, pair.before, productId),
    readSavedProduct(db, pair.after, productId),
  ]);
  if (before === null && after === null) return null;
  const both = before !== null && after !== null;
  return { before, after, changes: both ? productChanges(before, after, rules, cut) : [] };
}

/** One collection in both lists, with the products that moved by name. */
export interface ComparedCollectionDetail {
  compared: ComparedCollection;
  /** Null: at least one of the lists doesn't say what its collections hold. */
  members: { added: NamedProduct[]; gone: NamedProduct[] } | 'unread' | null;
}

export async function compareCollection(
  db: StoreScanDb,
  pair: ComparePair,
  collectionId: string,
  rules: CompareRules,
): Promise<ComparedCollectionDetail | null> {
  const [before, after] = await Promise.all([
    getListSnapshot(db, pair.before),
    getListSnapshot(db, pair.after),
  ]);
  if (before === null || after === null) return null;
  const found = await compareOneCollection(db, before, after, collectionId, rules);
  if (found === null) return null;
  const { compared, members } = found;
  if (members === null || members === 'unread') return { compared, members };
  const names = new ProductNames(db, after.storeKey);
  return {
    compared,
    members: { added: await names.of(members.added), gone: await names.of(members.gone) },
  };
}
