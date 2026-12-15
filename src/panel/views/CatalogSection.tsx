// The store's product list (SRS F5): the market choice, the Load button, this store's jobs with
// Pause, Resume and Cancel (docs/DESIGN.md §5.6, §5.7), and the latest load's report (P2).
// Store-supplied text is shown as plain text only (F2).
import { use, useCallback, useEffect, useState } from 'react';
import { isProductsReaderOff } from '../../app/catalog';
import { readSettings } from '../../app/settings';
import { countDiffers, type CatalogReport } from '../../core/catalog/load';
import { madeByNewer, type JobRecord } from '../../core/jobs/job';
import { catalogSnapshotsOf } from '../../db/catalog';
import { jobsOfStore } from '../../db/jobs';
import type { CatalogSnapshotRow } from '../../db/schema';
import { PRODUCTS_PAGE_SIZE, PRODUCTS_PAGES_MAX } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { CatalogContext, type CatalogTools } from '../catalog';

const JOBS_SHOWN = 5;

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** This store's catalog jobs, newest first, followed through every window's changes (§5.7). */
function useStoreData(tools: CatalogTools, storeKey: string) {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [latest, setLatest] = useState<CatalogSnapshotRow | null>(null);

  const refresh = useCallback(() => {
    void jobsOfStore(tools.db, storeKey).then(
      (all) =>
        setJobs(
          all
            .filter((job) => job.type === 'catalog')
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, JOBS_SHOWN),
        ),
      () => undefined,
    );
    void catalogSnapshotsOf(tools.db, storeKey).then(
      (rows) => setLatest(rows[0] ?? null),
      () => undefined,
    );
  }, [tools, storeKey]);

  useEffect(() => {
    refresh();
    return tools.engine.follow(refresh);
  }, [tools, refresh]);

  return { jobs, latest };
}

function JobRow({ job, tools }: { job: JobRecord; tools: CatalogTools }) {
  const [busy, setBusy] = useState(false);
  const act = (action: () => Promise<unknown>): void => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  const newer = madeByNewer(job);
  const reason = job.stateReason === undefined ? '' : STRINGS.jobs.reason[job.stateReason];
  const resumeAt = job.state === 'paused' ? tools.catalog.resumeTime(job.id) : null;
  const waiting = job.state === 'paused' || job.state === 'queued';
  const live = waiting || job.state === 'running';

  return (
    <li className="jobs__row">
      <p>
        <strong>{STRINGS.jobs.catalog}</strong> — {STRINGS.jobs.state[job.state]} ·{' '}
        {STRINGS.jobs.progress(job.progress.done, job.progress.total)}
      </p>
      {reason ? <p className="panel__muted">{reason}</p> : null}
      {job.stateReason === 'access-ended' && job.state === 'paused' ? (
        <p className="panel__muted">{STRINGS.jobs.accessHint}</p>
      ) : null}
      {resumeAt !== null ? (
        <p className="panel__muted">{STRINGS.jobs.resumeAt(timeOf(resumeAt))}</p>
      ) : null}
      {newer ? <p className="panel__muted">{STRINGS.catalog.newerJob}</p> : null}
      {live ? (
        <div className="jobs__actions">
          {job.state === 'running' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => tools.catalog.pause(job.id))}
            >
              {STRINGS.jobs.pause}
            </button>
          ) : null}
          {waiting && !newer ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => tools.catalog.resume(job.id))}
            >
              {job.state === 'queued' ? STRINGS.jobs.start : STRINGS.jobs.resume}
            </button>
          ) : null}
          {newer ? null : (
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => tools.catalog.cancel(job.id))}
            >
              {STRINGS.jobs.cancel}
            </button>
          )}
        </div>
      ) : null}
    </li>
  );
}

function ReportLines({ report }: { report: CatalogReport }) {
  const lines: string[] = [];
  if (report.emptyButReported && report.reported !== null) {
    lines.push(STRINGS.catalog.emptyButReported(report.reported));
  } else if (report.received === 0 && report.stop === 'last-page') {
    lines.push(STRINGS.catalog.noProducts);
  }
  if (countDiffers(report)) lines.push(STRINGS.catalog.countDiffers);
  if (report.stop === 'ignored-paging') {
    lines.push(STRINGS.catalog.stop['ignored-paging'](report.received));
  } else if (report.stop !== null && report.stop !== 'last-page') {
    lines.push(STRINGS.catalog.stop[report.stop]);
  }
  if (report.failedPages.length > 0) {
    lines.push(STRINGS.catalog.failedPages(report.failedPages.map((failed) => failed.page)));
  }
  if (report.variantsMayBeCut.length > 0) {
    lines.push(STRINGS.catalog.variantsCut(report.variantsMayBeCut.length));
  }
  if (report.duplicates > 0) lines.push(STRINGS.catalog.duplicates(report.duplicates));
  const warnings = Object.values(report.warnings).reduce((sum, n) => sum + (n ?? 0), 0);
  if (warnings > 0) lines.push(STRINGS.catalog.warnings(warnings));
  if (lines.length === 0) return null;
  return (
    <ul className="panel__list">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

function LatestLoad({
  snapshot,
  viewingCurrency,
}: {
  snapshot: CatalogSnapshotRow;
  viewingCurrency: string | null;
}) {
  const { report } = snapshot;
  const status =
    snapshot.status === 'complete'
      ? STRINGS.catalog.complete
      : snapshot.status === 'in-progress'
        ? STRINGS.catalog.inProgress
        : STRINGS.catalog.incomplete;
  return (
    <div className="catalog__latest">
      <h3 className="profile__subheading">{STRINGS.catalog.latest}</h3>
      <p>{STRINGS.catalog.count(report.received, report.reported)}</p>
      <p>{status}</p>
      <p>
        {snapshot.currency === null
          ? STRINGS.catalog.currencyUnconfirmed
          : STRINGS.catalog.currency(snapshot.currency)}
      </p>
      {snapshot.currency !== null &&
      viewingCurrency !== null &&
      viewingCurrency !== snapshot.currency ? (
        <p className="panel__muted">
          {STRINGS.catalog.browsingIn(viewingCurrency, snapshot.currency)}
        </p>
      ) : null}
      <p className="panel__muted">{STRINGS.catalog.market(snapshot.market)}</p>
      <ReportLines report={report} />
      <p className="panel__muted">
        {STRINGS.catalog.times(timeOf(snapshot.startedAt), timeOf(snapshot.finishedAt))}
      </p>
      <p className="panel__muted">{STRINGS.catalog.requestMode}</p>
    </div>
  );
}

export function CatalogSection({
  storeKey,
  origin,
  viewingPrefix,
  reported,
  viewingCurrency,
}: {
  storeKey: string;
  origin: string;
  /** The page's market prefix (`/` at the root). */
  viewingPrefix: string;
  reported: number | null;
  viewingCurrency: string | null;
}) {
  const tools = use(CatalogContext);
  if (tools === null) return null;
  return (
    <CatalogPanel
      tools={tools}
      storeKey={storeKey}
      origin={origin}
      viewingPrefix={viewingPrefix}
      reported={reported}
      viewingCurrency={viewingCurrency}
    />
  );
}

function CatalogPanel({
  tools,
  storeKey,
  origin,
  viewingPrefix,
  reported,
  viewingCurrency,
}: {
  tools: CatalogTools;
  storeKey: string;
  origin: string;
  viewingPrefix: string;
  reported: number | null;
  viewingCurrency: string | null;
}) {
  const { jobs, latest } = useStoreData(tools, storeKey);
  const [useRoot, setUseRoot] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const readerOff = isProductsReaderOff();
  const busy = jobs.some((job) => job.state === 'running' || job.state === 'queued');
  const overCap = reported !== null && reported > PRODUCTS_PAGE_SIZE * PRODUCTS_PAGES_MAX;

  const start = (): void => {
    setStarting(true);
    setNote(null);
    void readSettings()
      .then((settings) =>
        tools.catalog.start(
          {
            storeKey,
            origin,
            prefix: viewingPrefix !== '/' && !useRoot ? viewingPrefix : '/',
            reported,
          },
          settings,
        ),
      )
      .then(
        (result) => setNote(result.kind === 'queued' ? STRINGS.catalog.queued : null),
        () => setNote(STRINGS.catalog.startFailed),
      )
      .finally(() => setStarting(false));
  };

  return (
    <section className="catalog" aria-label={STRINGS.catalog.heading}>
      <h2 className="panel__heading">{STRINGS.catalog.heading}</h2>
      {viewingPrefix !== '/' ? (
        <fieldset className="catalog__prefix">
          <legend>{STRINGS.catalog.prefixLegend}</legend>
          <label>
            <input
              type="radio"
              name="catalog-prefix"
              checked={!useRoot}
              onChange={() => setUseRoot(false)}
            />{' '}
            {STRINGS.catalog.prefixViewing(viewingPrefix)}
          </label>
          <label>
            <input
              type="radio"
              name="catalog-prefix"
              checked={useRoot}
              onChange={() => setUseRoot(true)}
            />{' '}
            {STRINGS.catalog.prefixRoot}
          </label>
          <p className="panel__muted">{STRINGS.catalog.prefixRootHint}</p>
        </fieldset>
      ) : null}
      {overCap ? <p className="panel__muted">{STRINGS.catalog.overCap}</p> : null}
      {readerOff ? (
        <p>{STRINGS.catalog.readerOff}</p>
      ) : (
        <button type="button" disabled={busy || starting} onClick={start}>
          {busy ? STRINGS.catalog.loading : STRINGS.catalog.load}
        </button>
      )}
      {note ? <p className="panel__muted">{note}</p> : null}
      {jobs.length > 0 ? (
        <>
          <h3 className="profile__subheading">{STRINGS.jobs.heading}</h3>
          <ul className="jobs">
            {jobs.map((job) => (
              <JobRow key={job.id} job={job} tools={tools} />
            ))}
          </ul>
        </>
      ) : null}
      {latest !== null ? <LatestLoad snapshot={latest} viewingCurrency={viewingCurrency} /> : null}
    </section>
  );
}
