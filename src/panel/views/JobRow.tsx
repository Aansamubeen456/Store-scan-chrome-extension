// One job in a section's jobs list, with Pause, Resume and Cancel (docs/DESIGN.md §5.6, §5.7):
// shared by the Products and Collections sections.
import { use, useState } from 'react';
import { readCatalogScope } from '../../app/catalog';
import { readListExportScope } from '../../app/collections-export';
import {
  importAskOf,
  importRemarksOf,
  readExportScope,
  savedFilesOf,
  type ImportAsk,
} from '../../app/export';
import { askOf, type FallbackAsk } from '../../core/catalog/asking';
import { laterStep } from '../../core/catalog/later';
import type { FallbackReader } from '../../core/catalog/load';
import type { JobWait } from '../../app/job-waits';
import { isImageJob, readImageCursor, readImageScope } from '../../core/images/job';
import { FINAL_STATES, madeByNewer, type JobReason, type JobRecord } from '../../core/jobs/job';
import type { SiteAsk } from '../../app/site-access';
import { STRINGS } from '../../shared/strings';
import { CanAskContext, type CatalogTools } from '../catalog';

export const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** A day and time in the user's own format. */
export const whenOf = (at: number): string =>
  new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

const minutesOf = (ms: number | null): number | null =>
  ms === null ? null : Math.max(1, Math.ceil(ms / 60_000));

export const readerOf = (job: JobRecord): FallbackReader | undefined =>
  readCatalogScope(job.scope)?.reader;

function jobLabel(job: JobRecord): string {
  if (job.type === 'collections-list') return STRINGS.jobs.collectionsList;
  if (job.type === 'membership') return STRINGS.jobs.membership;
  if (job.type === 'enrich') return STRINGS.jobs.enrich;
  if (job.type === 'verify') return STRINGS.jobs.verify;
  if (job.type === 'missed') return STRINGS.jobs.missed;
  if (job.type === 'product-images') return STRINGS.jobs.images;
  if (job.type === 'page-images') return STRINGS.jobs.pageImages;
  if (job.type === 'export') {
    const list = readListExportScope(job.scope);
    if (list !== null) return STRINGS.jobs.exportList(list.format);
    return STRINGS.jobs.exportAs(readExportScope(job.scope)?.format ?? 'analysis-csv');
  }
  const scope = readCatalogScope(job.scope);
  if (job.type === 'collection') {
    const collection = scope?.collection;
    return STRINGS.jobs.collection(collection?.title ?? collection?.handle ?? '');
  }
  switch (scope?.reader) {
    case 'storefront-graphql':
      return STRINGS.jobs.catalogGraphql;
    case 'sitemap':
      return STRINGS.jobs.catalogSitemap;
    default:
      return STRINGS.jobs.catalog;
  }
}

/** What a load paused for the user's OK needs next (F5-FB, the fallback cost rule). */
function askText(ask: FallbackAsk): string {
  const minutes = minutesOf(ask.timeMs);
  switch (ask.unit) {
    case 'pages':
      return STRINGS.catalog.ask.pages(ask.requests, ask.perRequest, minutes);
    case 'sitemap-files':
      return STRINGS.catalog.ask.files(ask.requests ?? 0);
    case 'products':
      return STRINGS.catalog.ask.products(ask.requests ?? 0, minutes);
    case 'collections':
      return STRINGS.catalog.ask.collections(ask.requests ?? 0, ask.collections ?? 0, minutes);
    case 'enrichment':
      return STRINGS.catalog.ask.enrichment(ask.requests ?? 0, minutes);
    case 'variants':
      return STRINGS.catalog.ask.variants(ask.requests ?? 0, ask.products ?? 0, minutes);
    case 'beyond-list':
      return STRINGS.catalog.ask.beyondList(ask.requests ?? 0);
    case 'beyond':
      return STRINGS.catalog.ask.beyond(
        ask.requests ?? 0,
        ask.products ?? null,
        ask.collections ?? null,
        minutes,
      );
    case 'check-files':
      return STRINGS.catalog.ask.checkFiles(ask.requests ?? 0);
    case 'missed':
      return STRINGS.catalog.ask.missed(ask.requests ?? 0, minutes);
  }
}

/** Why a load that is running doesn't get on (B7): it goes on by itself, so there is nothing to click. */
function waitText(wait: JobWait): string {
  return wait.kind === 'limited'
    ? STRINGS.jobs.wait.limited(timeOf(wait.until))
    : STRINGS.jobs.wait[wait.kind];
}

const IMAGE_REASONS: Partial<Record<JobReason, string>> = STRINGS.images.jobReasons;

/** Why a job is where it is; an export and an image job say some reasons in their own words. */
function reasonOf(job: JobRecord): string {
  const { type, stateReason, cursor } = job;
  if (stateReason === undefined) return '';
  if (stateReason === 'site-access-removed') {
    const lost = readImageCursor(cursor)?.lost;
    if (lost !== undefined) return STRINGS.images.lost(lost);
  }
  if (type === 'export' && stateReason === 'finished-with-gaps') return STRINGS.jobs.exportGaps;
  const own = isImageJob(job) ? IMAGE_REASONS[stateReason] : undefined;
  return own ?? STRINGS.jobs.reason[stateReason];
}

/**
 * Access to an image job's other sites, asked for again: call it as the first thing a click does,
 * before any `await` (F11, §12.2). Null for a job that needs none.
 */
function askAgain(job: JobRecord, { sites }: CatalogTools): SiteAsk | null {
  const origins = isImageJob(job) ? (readImageScope(job.scope)?.sites?.origins ?? []) : [];
  return origins.length === 0 ? null : sites.ask(origins);
}

/** Where an image job's files are, and what can still be done about those it didn't get (F11). */
function ImageFiles({
  job,
  tools,
  busy,
  act,
}: {
  job: JobRecord;
  tools: CatalogTools;
  busy: boolean;
  act(action: () => Promise<unknown>): void;
}) {
  const cursor = readImageCursor(job.cursor);
  if (cursor === null) return null;
  const { place, retry } = cursor;
  const I = STRINGS.images;
  const offers = FINAL_STATES.has(job.state) ? retry : undefined;
  const again = (): void => {
    const ask = askAgain(job, tools);
    act(() => tools.images.retry(job.id, 'again', ask));
  };
  return (
    <>
      {place === undefined ? null : <p className="panel__muted">{I.place(place)}</p>}
      {offers !== undefined && offers.again + offers.chrome + offers.strays > 0 ? (
        <div className="jobs__actions">
          {offers.again > 0 ? (
            <button type="button" disabled={busy} onClick={again}>
              {I.retry(offers.again)}
            </button>
          ) : null}
          {offers.chrome > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => tools.images.retry(job.id, 'chrome'))}
            >
              {I.letChrome(offers.chrome)}
            </button>
          ) : null}
          {offers.strays > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => tools.images.deleteStrays(job.id))}
            >
              {I.deleteStrays(offers.strays)}
            </button>
          ) : null}
        </div>
      ) : null}
      {offers !== undefined && offers.chrome > 0 ? (
        <p className="panel__muted">{I.letChromeHint}</p>
      ) : null}
    </>
  );
}

/** What the import check found: the first of it, and how many more the report lists. */
function CheckLines({ said }: { said: ImportAsk }) {
  return (
    <ul className="panel__list jobs__problems">
      {said.lines.map((line, at) => (
        <li key={at}>{line}</li>
      ))}
      {said.problems > said.lines.length ? (
        <li>{STRINGS.export.check.more(said.problems - said.lines.length)}</li>
      ) : null}
    </ul>
  );
}

/** How far it is, for the eye: the line above says it in words. */
function Bar({ done, total }: { done: number; total: number | undefined }) {
  if (total === undefined || total === 0) return null;
  return (
    <div className="jobs__bar" aria-hidden="true">
      <span style={{ width: `${Math.min(100, (done / total) * 100)}%` }} />
    </div>
  );
}

const TONES: Record<JobRecord['state'], 'good' | 'busy' | 'warn' | 'plain'> = {
  queued: 'busy',
  running: 'busy',
  paused: 'warn',
  completed: 'good',
  completed_with_gaps: 'warn',
  failed: 'warn',
  cancelled: 'plain',
};

/** Jobs that read from the store itself: they can't carry on while it can't be asked (§12.5). */
const ASKS_STORE: ReadonlySet<JobRecord['type']> = new Set<JobRecord['type']>([
  'catalog',
  'enrich',
  'verify',
  'missed',
  'collections-list',
  'collection',
  'membership',
]);

/** A section's jobs, newest first; read out as they go on. */
export function JobList({ jobs, tools }: { jobs: readonly JobRecord[]; tools: CatalogTools }) {
  if (jobs.length === 0) return null;
  return (
    <>
      <h3 className="profile__subheading">{STRINGS.jobs.heading}</h3>
      <ul className="jobs" aria-live="polite">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} tools={tools} />
        ))}
      </ul>
    </>
  );
}

function JobRow({ job, tools }: { job: JobRecord; tools: CatalogTools }) {
  const [busy, setBusy] = useState(false);
  const canAsk = use(CanAskContext);
  const act = (action: () => Promise<unknown>): void => {
    setBusy(true);
    void action()
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  const isImages = isImageJob(job);
  const newer = madeByNewer(job);
  const isExport = job.type === 'export';
  const pausable = isImages ? tools.images : tools.catalog;
  const jobs = isExport ? tools.exports : pausable;
  const resume = (): void => {
    const ask = askAgain(job, tools);
    act(() => (isImages ? tools.images.resume(job.id, ask) : jobs.resume(job.id)));
  };
  const reason = reasonOf(job);
  const resumeAt = job.state === 'paused' ? pausable.resumeTime(job.id) : null;
  const wait = job.state === 'running' ? tools.engine.waitOf(job.id) : null;
  const step = job.state === 'running' ? laterStep(job) : null;
  const waiting = job.state === 'paused' || job.state === 'queued';
  const live = waiting || job.state === 'running';
  const held = waiting && !newer && !canAsk && ASKS_STORE.has(job.type);
  const ask =
    job.state === 'paused' && job.stateReason === 'needs-approval' ? askOf(job.cursor) : null;
  const problems =
    job.state === 'paused' && job.stateReason === 'import-errors' ? importAskOf(job) : null;
  const remarks = importRemarksOf(job);

  return (
    <li className="jobs__row">
      <p>
        <strong>{jobLabel(job)}</strong> —{' '}
        <span className="state" data-tone={TONES[job.state]}>
          {STRINGS.jobs.state[job.state]}
        </span>{' '}
        · {STRINGS.jobs.progress(job.progress.done, job.progress.total, job.progress.unit)}
      </p>
      {live ? <Bar done={job.progress.done} total={job.progress.total} /> : null}
      {reason ? <p className="panel__muted">{reason}</p> : null}
      {step === null ? null : <p className="panel__muted">{STRINGS.catalog.step[step]}</p>}
      {wait === null ? null : <p className="panel__muted">{waitText(wait)}</p>}
      {savedFilesOf(job).map((name) => (
        <p key={name} className="panel__muted">
          {isImages ? STRINGS.images.saved(name) : STRINGS.export.saved(name)}
        </p>
      ))}
      {isImages ? <ImageFiles job={job} tools={tools} busy={busy} act={act} /> : null}
      {ask !== null ? <p>{askText(ask)}</p> : null}
      {problems !== null ? (
        <>
          <p>{STRINGS.export.check.found(problems.problems)}</p>
          <CheckLines said={problems} />
        </>
      ) : null}
      {remarks !== null ? (
        <details className="more">
          <summary>{STRINGS.export.check.remarks(remarks.problems)}</summary>
          <CheckLines said={remarks} />
        </details>
      ) : null}
      {job.stateReason === 'access-ended' && job.state === 'paused' ? (
        <p className="panel__muted">{STRINGS.jobs.accessHint}</p>
      ) : null}
      {resumeAt !== null ? (
        <p className="panel__muted">{STRINGS.jobs.resumeAt(timeOf(resumeAt))}</p>
      ) : null}
      {newer ? <p className="panel__muted">{STRINGS.catalog.newerJob}</p> : null}
      {held ? <p className="panel__muted">{STRINGS.jobs.held}</p> : null}
      {live ? (
        <div className="jobs__actions">
          {/* An export has no half-way point to carry on from: it is cancelled or finishes. */}
          {job.state === 'running' && !isExport ? (
            <button type="button" disabled={busy} onClick={() => act(() => pausable.pause(job.id))}>
              {STRINGS.jobs.pause}
            </button>
          ) : null}
          {waiting && !newer && !held ? (
            <button type="button" disabled={busy} onClick={resume}>
              {job.state === 'queued'
                ? STRINGS.jobs.start
                : ask !== null
                  ? STRINGS.catalog.ask.continue
                  : problems !== null
                    ? STRINGS.export.check.saveAnyway
                    : isExport
                      ? STRINGS.jobs.startAgain
                      : STRINGS.jobs.resume}
            </button>
          ) : null}
          {newer ? null : (
            <button type="button" disabled={busy} onClick={() => act(() => jobs.cancel(job.id))}>
              {STRINGS.jobs.cancel}
            </button>
          )}
        </div>
      ) : null}
    </li>
  );
}
