// The store's collections (SRS F6): load the collection list, find a collection in it, load one
// collection's products in its own order, and read which products every collection holds (the
// membership run, F6 step 4) for the product list's collection filter (F7). Shares the Products section's market choice, so a
// list and its collections are read under the same prefix (P8). Store-supplied text is shown as
// plain text only (F2).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { isReaderOff } from '../../app/catalog';
import { readExportScope } from '../../app/export';
import type { StartResult } from '../../app/jobs';
import { readSettings } from '../../app/settings';
import { isListComplete, type CollectionRef } from '../../core/catalog/collections';
import type { JobRecord } from '../../core/jobs/job';
import type { Settings } from '../../core/settings/schema';
import { collectionSnapshotsOf, collectionsOf, listSnapshotsOf } from '../../db/collections';
import { jobsOfStore } from '../../db/jobs';
import type {
  CollectionListSnapshotRow,
  CollectionRow,
  CollectionSnapshotRow,
} from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { ExportBlock, type ExportBusy } from './ExportBlock';
import { JobRow, timeOf } from './JobRow';

const JOBS_SHOWN = 5;
/** Collections listed at once; the filter narrows the rest (§9). */
const COLLECTIONS_SHOWN = 100;

/** Shopify's built-in "every product" collection; a store may also list its own under it (F6). */
const ALL = 'all';

const isCollectionExport = (job: JobRecord): boolean =>
  job.type === 'export' && readExportScope(job.scope)?.kind === 'collection';

const isCollectionJob = (job: JobRecord): boolean =>
  job.type === 'collections-list' ||
  job.type === 'collection' ||
  job.type === 'membership' ||
  isCollectionExport(job);

const isActive = (job: JobRecord): boolean => job.state === 'running' || job.state === 'queued';

/** This store's collection jobs, lists and single-collection loads, followed through every window. */
function useCollectionsData(tools: CatalogTools, storeKey: string) {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [list, setList] = useState<CollectionListSnapshotRow | null>(null);
  const [rows, setRows] = useState<CollectionRow[]>([]);
  const [loads, setLoads] = useState<CollectionSnapshotRow[]>([]);

  const refresh = useCallback(() => {
    void jobsOfStore(tools.db, storeKey).then(
      (all) =>
        setJobs(
          all
            .filter(isCollectionJob)
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, JOBS_SHOWN),
        ),
      () => undefined,
    );
    void listSnapshotsOf(tools.db, storeKey)
      .then(async (lists) => {
        const newest = lists[0] ?? null;
        setList(newest);
        setRows(newest === null ? [] : await collectionsOf(tools.db, newest.id));
      })
      .catch(() => undefined);
    void collectionSnapshotsOf(tools.db, storeKey).then(setLoads, () => undefined);
  }, [tools, storeKey]);

  useEffect(() => {
    refresh();
    return tools.engine.follow(refresh);
  }, [tools, refresh]);

  return { jobs, list, rows, loads };
}

function ListLines({ list }: { list: CollectionListSnapshotRow }) {
  const { report } = list;
  const lines: string[] = [];
  if (report.received === 0 && report.stop === 'last-page') lines.push(STRINGS.collections.none);
  if (isListComplete(report) && report.reported !== null && report.reported !== report.received) {
    lines.push(STRINGS.collections.countDiffers);
  }
  if (report.stop === 'ignored-paging') {
    lines.push(STRINGS.collections.stop['ignored-paging'](report.received));
  } else if (report.stop !== null && report.stop !== 'last-page') {
    const line = STRINGS.collections.stop[report.stop];
    if (line !== '') lines.push(line);
  }
  if (report.failedPages.length > 0) {
    lines.push(STRINGS.catalog.failedPages(report.failedPages.map((failed) => failed.page)));
  }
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

/** What a membership run found (F6 step 4): read, not published, gaps, and why it stopped. */
function MembershipLines({ list }: { list: CollectionListSnapshotRow }) {
  const report = list.membership;
  if (report === undefined) return null;
  const C = STRINGS.collections;
  const lines: string[] = [];
  if (report.done)
    lines.push(C.membershipRead(report.read, report.collections - report.notPublished));
  lines.push(C.membershipMembers(report.members));
  if (report.notPublished > 0) lines.push(C.membershipNotPublished(report.notPublished));
  if (report.gaps.length > 0) lines.push(C.membershipGaps(report.gaps.map((gap) => gap.handle)));
  if (report.notReached > 0) lines.push(C.membershipNotReached(report.notReached));
  if (report.stop !== null) lines.push(C.membershipStop[report.stop]);
  return (
    <>
      <h4 className="browse__subheading">{C.membershipHeading}</h4>
      <ul className="panel__list">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </>
  );
}

function LatestList({ list }: { list: CollectionListSnapshotRow }) {
  const status =
    list.status === 'complete'
      ? STRINGS.catalog.complete
      : list.status === 'in-progress'
        ? STRINGS.catalog.inProgress
        : STRINGS.catalog.incomplete;
  return (
    <div className="collections__latest">
      <h3 className="profile__subheading">{STRINGS.collections.latest}</h3>
      <p>{STRINGS.collections.count(list.report.received, list.report.reported)}</p>
      <p>{status}</p>
      <p className="panel__muted">{STRINGS.catalog.market(list.market)}</p>
      <ListLines list={list} />
      <MembershipLines list={list} />
      <p className="panel__muted">{STRINGS.collections.onlyListed}</p>
      <p className="panel__muted">
        {STRINGS.catalog.times(timeOf(list.startedAt), timeOf(list.finishedAt))}
      </p>
      <p className="panel__muted">{STRINGS.catalog.requestMode}</p>
    </div>
  );
}

function loadedLine(load: CollectionSnapshotRow): string {
  if (load.status === 'in-progress') return STRINGS.catalog.inProgress;
  const complete = load.status === 'complete';
  if (complete && load.report.received === 0) return STRINGS.collections.noProducts;
  return STRINGS.collections.loaded(load.report.received, complete);
}

function CollectionItem({
  tools,
  row,
  load,
  exportBusy,
  disabled,
  onLoad,
}: {
  tools: CatalogTools;
  row: CollectionRow;
  load: CollectionSnapshotRow | undefined;
  exportBusy: ExportBusy;
  disabled: boolean;
  onLoad(): void;
}) {
  const { record } = row;
  const name = record.title !== undefined && record.title !== '' ? record.title : record.handle;
  return (
    <li className="collections__item">
      <p>
        <strong>{name}</strong> <span className="panel__muted">{record.handle}</span>
      </p>
      {record.handle === ALL ? (
        <p className="panel__muted">{STRINGS.collections.allIsCatalog}</p>
      ) : null}
      {record.productsCountReported !== undefined ? (
        <p className="panel__muted">
          {STRINGS.collections.storeSays(record.productsCountReported)}
        </p>
      ) : null}
      {load !== undefined ? <p>{loadedLine(load)}</p> : null}
      <button
        type="button"
        disabled={disabled}
        aria-label={STRINGS.collections.loadOne(name)}
        onClick={onLoad}
      >
        {STRINGS.collections.loadOneShort}
      </button>
      {load !== undefined && load.report.received > 0 ? (
        <ExportBlock
          key={load.id}
          label={STRINGS.export.openCollection(name)}
          tools={tools}
          snapshot={load}
          choices={[{ kind: 'collection', count: load.report.received }]}
          busy={exportBusy}
        />
      ) : null}
    </li>
  );
}

const matches = (row: CollectionRow, query: string): boolean => {
  if (query === '') return true;
  const { title, handle } = row.record;
  return handle.toLowerCase().includes(query) || (title ?? '').toLowerCase().includes(query);
};

export function CollectionsBlock({
  tools,
  storeKey,
  origin,
  prefix,
  reported,
}: {
  tools: CatalogTools;
  storeKey: string;
  origin: string;
  /** The market prefix chosen in the Products section (`/` or `/xx-yy/`). */
  prefix: string;
  /** The store-reported collection count (F2), or null. */
  reported: number | null;
}) {
  const { jobs, list, rows, loads } = useCollectionsData(tools, storeKey);
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const readerOff = isReaderOff('collections.json');
  const collectionReaderOff = isReaderOff('collection-products.json');
  const listBusy = jobs.some((job) => job.type === 'collections-list' && isActive(job));
  const collectionBusy = jobs.some((job) => job.type === 'collection' && isActive(job));
  const exporting = jobs.some((job) => isCollectionExport(job) && isActive(job));
  // A paused run counts too: Resume or Cancel it rather than start another.
  const membershipBusy = jobs.some(
    (job) => job.type === 'membership' && (isActive(job) || job.state === 'paused'),
  );

  // The newest load of each collection, by handle (newest first already).
  const loadOf = useMemo(() => {
    const byHandle = new Map<string, CollectionSnapshotRow>();
    for (const load of loads) {
      if (!byHandle.has(load.collection.handle)) byHandle.set(load.collection.handle, load);
    }
    return byHandle;
  }, [loads]);

  const found = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => matches(row, needle));
  }, [rows, query]);
  const shown = found.slice(0, COLLECTIONS_SHOWN);

  const begin = (run: (settings: Settings) => Promise<StartResult>): void => {
    setStarting(true);
    setNote(null);
    void readSettings()
      .then(run)
      .then(
        (result) => setNote(result.kind === 'queued' ? STRINGS.catalog.queued : null),
        () => setNote(STRINGS.catalog.startFailed),
      )
      .finally(() => setStarting(false));
  };

  const loadList = (): void =>
    begin((settings) =>
      tools.catalog.startCollections({ storeKey, origin, prefix, reported }, settings),
    );

  const readMembership = (): void =>
    begin((settings) =>
      tools.catalog.startMembership({ storeKey, origin, prefix, reported }, settings),
    );

  const loadCollection = (row: CollectionRow): void => {
    const { id, handle, title, productsCountReported } = row.record;
    const collection: CollectionRef = { handle, id };
    if (title !== undefined) collection.title = title;
    if (productsCountReported !== undefined) {
      collection.productsCountReported = productsCountReported;
    }
    begin((settings) =>
      tools.catalog.startCollection({ storeKey, origin, prefix, collection }, settings),
    );
  };

  return (
    <section className="collections" aria-label={STRINGS.collections.heading}>
      <h2 className="panel__heading">{STRINGS.collections.heading}</h2>
      {readerOff ? (
        <p>{STRINGS.collections.readerOff}</p>
      ) : (
        <button type="button" disabled={listBusy || starting} onClick={loadList}>
          {listBusy ? STRINGS.collections.loading : STRINGS.collections.load}
        </button>
      )}
      {readerOff || collectionReaderOff ? null : (
        <>
          <button
            type="button"
            className="collections__membership"
            disabled={membershipBusy || starting}
            onClick={readMembership}
          >
            {membershipBusy ? STRINGS.collections.membershipBusy : STRINGS.collections.membership}
          </button>
          <p className="panel__muted">{STRINGS.collections.membershipHint}</p>
        </>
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
      {list !== null ? <LatestList list={list} /> : null}
      {rows.length > 0 ? (
        <div className="collections__list">
          <p className="panel__muted">{STRINGS.collections.countHint}</p>
          {collectionReaderOff ? <p>{STRINGS.collections.collectionReaderOff}</p> : null}
          <label className="collections__filter">
            {STRINGS.collections.filter}{' '}
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          <p className="panel__muted" aria-live="polite">
            {found.length === 0
              ? STRINGS.collections.noMatch
              : STRINGS.collections.shown(shown.length, found.length)}
          </p>
          <ul className="collections__items">
            {shown.map((row) => (
              <CollectionItem
                key={row.collectionId}
                tools={tools}
                exportBusy={collectionBusy ? 'loading' : exporting ? 'exporting' : null}
                row={row}
                load={loadOf.get(row.record.handle)}
                disabled={collectionBusy || starting || collectionReaderOff}
                onLoad={() => loadCollection(row)}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
