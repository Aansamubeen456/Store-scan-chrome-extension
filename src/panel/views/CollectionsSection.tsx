// The store's collections (SRS F6): load the collection list, find a collection in it, load one
// collection's products in its own order, and read which products every collection holds (the
// membership run, F6 step 4) for the product list's collection filter (F7). Shares the Products section's market choice, so a
// list and its collections are read under the same prefix (P8). Store-supplied text is shown as
// plain text only (F2).
import { Fragment, use, useCallback, useEffect, useMemo, useState } from 'react';
import { isReaderOff } from '../../app/catalog';
import { isCollectionsExport } from '../../app/export';
import type { StartResult } from '../../app/jobs';
import { isCollectionImages } from '../../app/product-images';
import { readSettings } from '../../app/settings';
import type { CollectionRef } from '../../core/catalog/collections';
import { listLines, membershipLines } from '../../core/catalog/lines';
import type { JobRecord } from '../../core/jobs/job';
import type { Settings } from '../../core/settings/schema';
import type { GraphqlMarket } from '../../core/shopify/graphql';
import { collectionSnapshotsOf, collectionsOf, listSnapshotsOf } from '../../db/collections';
import type {
  CollectionListSnapshotRow,
  CollectionRow,
  CollectionSnapshotRow,
} from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import { CanAskContext, type CatalogTools } from '../catalog';
import { sectionOfJob } from '../job-sections';
import { useLastUse } from '../last-use';
import { useSetting } from '../settings';
import { CompareBlock } from './CompareBlock';
import { ExportBlock, type ExportBusy } from './ExportBlock';
import { ImagesBlock, type ImagesBusy } from './ImagesBlock';
import { Icon } from './Icon';
import { JobList, timeOf } from './JobRow';
import { ListExportBlock } from './ListExportBlock';
import { Note } from './Message';

const JOBS_SHOWN = 5;
/** Collections listed at once; the filter narrows the rest (§9). */
const COLLECTIONS_SHOWN = 100;

/** Shopify's built-in "every product" collection; a store may also list its own under it (F6). */
const ALL = 'all';

const isActive = (job: JobRecord): boolean => job.state === 'running' || job.state === 'queued';

/** This store's collection jobs, lists and single-collection loads, followed through every window. */
function useCollectionsData(tools: CatalogTools, storeKey: string) {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [lists, setLists] = useState<CollectionListSnapshotRow[]>([]);
  const [rows, setRows] = useState<CollectionRow[]>([]);
  const [loads, setLoads] = useState<CollectionSnapshotRow[]>([]);

  const refresh = useCallback(() => {
    void tools.engine.jobsOf(storeKey).then(
      (all) =>
        setJobs(
          all
            .filter((job) => sectionOfJob(job) === 'collections')
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, JOBS_SHOWN),
        ),
      () => undefined,
    );
    void listSnapshotsOf(tools.db, storeKey)
      .then(async (all) => {
        const [newest] = all;
        setLists(all);
        setRows(newest === undefined ? [] : await collectionsOf(tools.db, newest.id));
      })
      .catch(() => undefined);
    void collectionSnapshotsOf(tools.db, storeKey).then(setLoads, () => undefined);
  }, [tools, storeKey]);

  useEffect(() => {
    refresh();
    return tools.engine.follow(refresh);
  }, [tools, refresh]);

  return { jobs, lists, rows, loads };
}

const Lines = ({ lines }: { lines: readonly string[] }) =>
  lines.length === 0 ? null : (
    <ul className="panel__list">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );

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
      <p className="state" data-tone={list.status === 'complete' ? 'good' : 'warn'}>
        {status}
      </p>
      {list.market === '/' ? null : (
        <p className="panel__muted">{STRINGS.catalog.market(list.market)}</p>
      )}
      <Lines lines={listLines(list.report)} />
      {list.membership === undefined ? null : (
        <>
          <h4 className="browse__subheading">{STRINGS.collections.membershipHeading}</h4>
          <Lines lines={membershipLines(list.membership)} />
        </>
      )}
      <p className="panel__muted">{STRINGS.collections.onlyListed}</p>
      <details className="more">
        <summary>{STRINGS.collections.about}</summary>
        {list.market === '/' ? (
          <p className="panel__muted">{STRINGS.catalog.market(list.market)}</p>
        ) : null}
        <p className="panel__muted">
          {STRINGS.catalog.times(timeOf(list.startedAt), timeOf(list.finishedAt))}
        </p>
        <p className="panel__muted">{STRINGS.catalog.requestMode}</p>
      </details>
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
  imagesBusy,
  disabled,
  onLoad,
}: {
  tools: CatalogTools;
  row: CollectionRow;
  load: CollectionSnapshotRow | undefined;
  exportBusy: ExportBusy;
  imagesBusy: ImagesBusy;
  disabled: boolean;
  onLoad(): void;
}) {
  const canAsk = use(CanAskContext);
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
      <div className="actions">
        {canAsk ? (
          <button
            type="button"
            disabled={disabled}
            aria-label={STRINGS.collections.loadOne(name)}
            onClick={onLoad}
          >
            {STRINGS.collections.loadOneShort}
          </button>
        ) : null}
        {load !== undefined && load.report.received > 0 ? (
          <Fragment key={load.id}>
            <ExportBlock
              label={STRINGS.export.openCollection(name)}
              tools={tools}
              snapshot={load}
              choices={[{ kind: 'collection', count: load.report.received }]}
              busy={exportBusy}
            />
            <ImagesBlock
              label={STRINGS.images.openCollection(name)}
              tools={tools}
              snapshot={load}
              choices={[{ kind: 'collection', count: load.report.received }]}
              busy={imagesBusy}
              handle={record.handle}
            />
          </Fragment>
        ) : null}
      </div>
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
  market,
  reported,
}: {
  tools: CatalogTools;
  storeKey: string;
  origin: string;
  /** The market prefix chosen in the Products section (`/` or `/xx-yy/`). */
  prefix: string;
  /** The visit's country and language: for a product's variants past 250 (F5 step 2b). */
  market: GraphqlMarket | undefined;
  /** The store-reported collection count (F2), or null. */
  reported: number | null;
}) {
  const canAsk = use(CanAskContext);
  const { jobs, lists, rows, loads } = useCollectionsData(tools, storeKey);
  const list = lists[0] ?? null;
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const askAbove = useSetting('askBeforeRequests');
  const readerOff = isReaderOff('collections.json');
  const collectionReaderOff = isReaderOff('collection-products.json');
  const listBusy = jobs.some((job) => job.type === 'collections-list' && isActive(job));
  const collectionBusy = jobs.some((job) => job.type === 'collection' && isActive(job));
  const exporting = jobs.some((job) => isCollectionsExport(job) && isActive(job));
  const savingImages = jobs.some((job) => isCollectionImages(job) && isActive(job));
  const membershipActive = jobs.some((job) => job.type === 'membership' && isActive(job));
  // A paused run counts too: Resume or Cancel it rather than start another.
  const membershipBusy =
    membershipActive || jobs.some((job) => job.type === 'membership' && job.state === 'paused');

  // The newest load of each collection, by handle (newest first already).
  const loadOf = useMemo(() => {
    const byHandle = new Map<string, CollectionSnapshotRow>();
    for (const load of loads) {
      if (!byHandle.has(load.collection.handle)) byHandle.set(load.collection.handle, load);
    }
    return byHandle;
  }, [loads]);

  useLastUse(tools.db, 'collections', [...(list === null ? [] : [list]), ...loadOf.values()]);

  // Lists with lists, and each collection's own loads with one another.
  const comparable = useMemo(
    () => [...lists, ...loads].sort((a, b) => b.finishedAt - a.finishedAt),
    [lists, loads],
  );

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
      tools.catalog.startCollection(
        {
          storeKey,
          origin,
          prefix,
          collection,
          ...(market === undefined ? {} : { market }),
        },
        settings,
      ),
    );
  };

  return (
    <section className="collections stack" aria-label={STRINGS.collections.heading}>
      <div className="card">
        <h2 className="panel__heading">{STRINGS.collections.heading}</h2>
        {!canAsk ? (
          <p>{STRINGS.catalog.keptOnly}</p>
        ) : readerOff ? (
          <p>{STRINGS.collections.readerOff}</p>
        ) : (
          <button
            type="button"
            className={list === null ? 'primary wide' : 'wide'}
            disabled={listBusy || starting}
            onClick={loadList}
          >
            <Icon name={list === null ? 'collections' : 'refresh'} />
            {listBusy ? STRINGS.collections.loading : STRINGS.collections.load}
          </button>
        )}
        {!canAsk || readerOff || collectionReaderOff ? null : (
          <>
            <button
              type="button"
              className="collections__membership wide"
              disabled={membershipBusy || starting}
              onClick={readMembership}
            >
              {membershipBusy ? STRINGS.collections.membershipBusy : STRINGS.collections.membership}
            </button>
            {askAbove === null ? null : (
              <p className="panel__muted">{STRINGS.collections.membershipHint(askAbove)}</p>
            )}
          </>
        )}
        <Note text={note} />
        <JobList jobs={jobs} tools={tools} />
        {list !== null ? <LatestList list={list} /> : null}
        {list !== null && rows.length > 0 ? (
          <ListExportBlock
            key={list.id}
            tools={tools}
            list={list}
            busy={listBusy || membershipActive ? 'loading' : exporting ? 'exporting' : null}
          />
        ) : null}
      </div>
      {rows.length > 0 ? (
        <div className="collections__list card">
          <p className="panel__muted">{STRINGS.collections.countHint}</p>
          {canAsk && collectionReaderOff ? <p>{STRINGS.collections.collectionReaderOff}</p> : null}
          <label className="browse__field browse__field--search">
            {STRINGS.collections.filter}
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
                imagesBusy={collectionBusy ? 'loading' : savingImages ? 'saving' : null}
                row={row}
                load={loadOf.get(row.record.handle)}
                disabled={collectionBusy || starting || collectionReaderOff}
                onLoad={() => loadCollection(row)}
              />
            ))}
          </ul>
        </div>
      ) : null}
      <CompareBlock db={tools.db} loads={comparable} hint={list !== null} />
    </section>
  );
}
