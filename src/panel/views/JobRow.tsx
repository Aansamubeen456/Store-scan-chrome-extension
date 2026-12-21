// One job in a section's jobs list, with Pause, Resume and Cancel (docs/DESIGN.md §5.6, §5.7):
// shared by the Products and Collections sections.
import { useState } from 'react';
import { readCatalogScope } from '../../app/catalog';
import { askOf, type FallbackAsk } from '../../core/catalog/fallback';
import type { FallbackReader } from '../../core/catalog/load';
import { madeByNewer, type JobRecord } from '../../core/jobs/job';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';

export const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const minutesOf = (ms: number | null): number | null =>
  ms === null ? null : Math.max(1, Math.ceil(ms / 60_000));

export const readerOf = (job: JobRecord): FallbackReader | undefined =>
  readCatalogScope(job.scope)?.reader;

function jobLabel(job: JobRecord): string {
  if (job.type === 'collections-list') return STRINGS.jobs.collectionsList;
  if (job.type === 'membership') return STRINGS.jobs.membership;
  if (job.type === 'enrich') return STRINGS.jobs.enrich;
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
  }
}

export function JobRow({ job, tools }: { job: JobRecord; tools: CatalogTools }) {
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
  const ask =
    job.state === 'paused' && job.stateReason === 'needs-approval' ? askOf(job.cursor) : null;

  return (
    <li className="jobs__row">
      <p>
        <strong>{jobLabel(job)}</strong> — {STRINGS.jobs.state[job.state]} ·{' '}
        {STRINGS.jobs.progress(job.progress.done, job.progress.total, job.progress.unit)}
      </p>
      {reason ? <p className="panel__muted">{reason}</p> : null}
      {ask !== null ? <p>{askText(ask)}</p> : null}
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
              {job.state === 'queued'
                ? STRINGS.jobs.start
                : ask !== null
                  ? STRINGS.catalog.ask.continue
                  : STRINGS.jobs.resume}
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
