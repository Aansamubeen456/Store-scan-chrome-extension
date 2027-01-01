// The store's product list (SRS F5): the market choice, the Load button, this store's jobs with
// Pause, Resume and Cancel (docs/DESIGN.md §5.6, §5.7), and the latest load's report (P2). When the
// product list doesn't work, the two other ways in (F5-FB), each asking first before it makes more
// than 50 requests. A store without the Online Store (S4) has one button for both. Store-supplied text
// is shown as plain text only (F2).
import { use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isProductsReaderOff, isReaderOff } from '../../app/catalog';
import { readSettings } from '../../app/settings';
import { isCapped } from '../../core/catalog/beyond';
import { canCheck } from '../../core/catalog/check';
import { graphqlMarket, visitMarket } from '../../core/catalog/fallback';
import type { EnrichmentReport } from '../../core/catalog/enrich';
import { catalogLines, completeLine, enrichmentLines } from '../../core/catalog/lines';
import type { CatalogReport, FallbackReader } from '../../core/catalog/load';
import { FINAL_STATES, type JobRecord } from '../../core/jobs/job';
import { catalogSnapshotsOf } from '../../db/catalog';
import type { CatalogSnapshotRow } from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import { CanAskContext, CatalogContext, type CatalogTools } from '../catalog';
import { useCollectionOnly } from '../collection-only';
import { sectionOfJob } from '../job-sections';
import { useSetting } from '../settings';
import { CollectionsBlock } from './CollectionsSection';
import { CompareBlock } from './CompareBlock';
import { Icon } from './Icon';
import { JobList, readerOf, timeOf, whenOf } from './JobRow';
import { Note } from './Message';
import { OlderLoads } from './OlderLoads';
import { ProductBrowser } from './ProductBrowser';
import { SaveSize } from './SaveSize';
import { SectionPanel } from './Sections';

const JOBS_SHOWN = 5;
/** Products that only a collection showed, listed at once: the count says how many there are. */
const COLLECTION_ONLY_SHOWN = 50;

/** Jobs that write into a finished load (F5 step 7, F5 "Enrichment"). */
const ADDS_TO_LOAD: ReadonlySet<JobRecord['type']> = new Set<JobRecord['type']>([
  'enrich',
  'verify',
  'missed',
]);

/** This store's catalog jobs, newest first, followed through every window's changes (§5.7). */
function useStoreData(tools: CatalogTools, storeKey: string) {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  /** The newest load of the store's own list, however many jobs came after it. */
  const [listLoad, setListLoad] = useState<JobRecord | null>(null);
  const [snapshots, setSnapshots] = useState<CatalogSnapshotRow[]>([]);
  /** When they were read: what is only offered for a while after a load goes by it. */
  const [readAt, setReadAt] = useState(0);

  const refresh = useCallback(() => {
    void tools.engine.jobsOf(storeKey).then(
      (all) => {
        // Loads, their enrichments, exports and images: all of this store's product list.
        const own = all
          .filter((job) => sectionOfJob(job) === 'products')
          .sort((a, b) => b.createdAt - a.createdAt);
        setJobs(own.slice(0, JOBS_SHOWN));
        setListLoad(
          own.find((job) => job.type === 'catalog' && readerOf(job) === undefined) ?? null,
        );
      },
      () => undefined,
    );
    void catalogSnapshotsOf(tools.db, storeKey).then(
      (saved) => {
        setSnapshots(saved);
        setReadAt(Date.now());
      },
      () => undefined,
    );
  }, [tools, storeKey]);

  useEffect(() => {
    refresh();
    return tools.engine.follow(refresh);
  }, [tools, refresh]);

  return { jobs, listLoad, snapshots, readAt };
}

function ReportLines({ report, currency }: { report: CatalogReport; currency: string | null }) {
  const lines = catalogLines(report, currency);
  if (lines.length === 0) return null;
  return (
    <ul className="panel__list">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** F5-FB's two other ways in, in the SRS's order: (a) GraphQL, then (b) the sitemap. */
function Fallbacks({
  disabled,
  onStart,
}: {
  disabled: boolean;
  onStart(reader: FallbackReader): void;
}) {
  const ways: { reader: FallbackReader; label: string; hint: string }[] = [
    {
      reader: 'storefront-graphql',
      label: STRINGS.catalog.fallback.graphql,
      hint: STRINGS.catalog.fallback.graphqlHint,
    },
    {
      reader: 'sitemap',
      label: STRINGS.catalog.fallback.sitemap,
      hint: STRINGS.catalog.fallback.sitemapHint,
    },
  ];
  const askAbove = useSetting('askBeforeRequests');
  return (
    <div className="catalog__fallbacks">
      <h3 className="profile__subheading">{STRINGS.catalog.fallback.heading}</h3>
      <p>{STRINGS.catalog.fallback.why}</p>
      <ul className="panel__list">
        {ways.map(({ reader, label, hint }) => (
          <li key={reader}>
            {isReaderOff(reader === 'sitemap' ? 'product.js' : 'storefront-graphql') ? (
              <p className="panel__muted">{STRINGS.catalog.fallback.readerOff}</p>
            ) : (
              <button type="button" disabled={disabled} onClick={() => onStart(reader)}>
                {label}
              </button>
            )}
            <p className="panel__muted">{hint}</p>
          </li>
        ))}
      </ul>
      {askAbove === null ? null : (
        <p className="panel__muted">{STRINGS.catalog.fallback.askRule(askAbove)}</p>
      )}
    </div>
  );
}

/** The latest barcode and weight enrichment of this load's products (F5, D78). */
function EnrichmentLines({ report }: { report: EnrichmentReport }) {
  return (
    <div className="catalog__enrichment">
      <h4 className="profile__subheading">{STRINGS.catalog.enrichment.heading}</h4>
      <ul className="panel__list">
        {enrichmentLines(report, timeOf(report.at)).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

/** Products a collection holds that this load doesn't have (F5 step 7), whatever the reason. */
function CollectionOnlyList({ snapshot }: { snapshot: CatalogSnapshotRow }) {
  const found = useCollectionOnly(snapshot, COLLECTION_ONLY_SHOWN);
  if (found === null) return null;
  const { total, products } = found;
  const W = STRINGS.catalog.collectionOnly;
  return (
    <details className="more">
      <summary>{W.count(total)}</summary>
      <p className="panel__muted">{W.why}</p>
      <ul className="panel__list">
        {products.map(({ id, known, collections, readAt }) => (
          <li key={id}>
            {known === null
              ? W.unnamed(id)
              : W.named(
                  known.title === '' ? STRINGS.browse.untitled : known.title,
                  known.handle,
                )}{' '}
            <span className="panel__muted">{W.where(collections, whenOf(readAt))}</span>
          </li>
        ))}
        {total > products.length ? <li>{W.more(total - products.length)}</li> : null}
      </ul>
      {products.some(({ known }) => known === null) ? (
        <p className="panel__muted">{W.unnamedHint}</p>
      ) : null}
    </details>
  );
}

/**
 * The check for products the load missed (F5 step 7), then the way to read them into it. Each is a job
 * of its own, started by its own click.
 */
function MissedCheck({
  tools,
  snapshot,
  busy,
}: {
  tools: CatalogTools;
  snapshot: CatalogSnapshotRow;
  /** Another job of this store's product list is running, waiting or paused. */
  busy: boolean;
}) {
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const K = STRINGS.catalog.check;
  const { check } = snapshot.report;
  const toRead =
    check !== undefined && check.missing > 0 && !isReaderOff('product.js') ? check : null;
  const again = useRef<HTMLButtonElement>(null);
  const reads = toRead !== null;
  const could = useRef(reads);
  useEffect(() => {
    // The button that had the keyboard is gone, with nothing left to read.
    if (could.current && !reads && document.activeElement === document.body) {
      again.current?.focus({ preventScroll: true });
    }
    could.current = reads;
  }, [reads]);
  const off = busy || starting;
  const start = (what: 'check' | 'read'): void => {
    if (off) return;
    setStarting(true);
    setNote(null);
    const { storeKey, id: snapshotId, origin, market: prefix } = snapshot;
    const load = { storeKey, snapshotId, origin, prefix };
    void readSettings()
      .then((settings) =>
        what === 'read' && toRead !== null
          ? tools.catalog.startMissed({ ...load, checkJobId: toRead.jobId }, settings)
          : tools.catalog.startCheck(load, settings),
      )
      .then(
        (result) => setNote(result.kind === 'queued' ? STRINGS.catalog.queued : null),
        () => setNote(what === 'read' ? K.readFailed : K.startFailed),
      )
      .finally(() => setStarting(false));
  };
  return (
    <div className="catalog__check">
      {toRead === null ? null : (
        <>
          <button type="button" className="wide" aria-disabled={off} onClick={() => start('read')}>
            {K.read(toRead.missing)}
          </button>
          <p className="panel__muted">{K.readHint}</p>
        </>
      )}
      <button
        ref={again}
        type="button"
        className="wide"
        aria-disabled={off}
        onClick={() => start('check')}
      >
        {check === undefined ? K.start : K.again}
      </button>
      <p className="panel__muted">{check === undefined ? K.hint : K.checkedAt(timeOf(check.at))}</p>
      <Note text={note} />
    </div>
  );
}

const Sources = ({ snapshot }: { snapshot: CatalogSnapshotRow }) =>
  snapshot.source.map((source) => (
    <p key={source} className="panel__muted">
      {STRINGS.catalog.source[source]}
    </p>
  ));

function LatestLoad({
  snapshot,
  viewingCurrency,
  check,
}: {
  snapshot: CatalogSnapshotRow;
  viewingCurrency: string | null;
  /** The check for missed products, while it can still tell something. */
  check: ReactNode;
}) {
  const { report } = snapshot;
  // Shopify's own list at the store's default address is what a load usually is: said on request.
  const usual = snapshot.source.every((source) => source === 'products.json');
  const status =
    snapshot.status === 'complete'
      ? completeLine(report)
      : snapshot.status === 'in-progress'
        ? STRINGS.catalog.inProgress
        : STRINGS.catalog.incomplete;
  return (
    <div className="catalog__latest">
      <h3 className="profile__subheading">{STRINGS.catalog.latest}</h3>
      <p>{STRINGS.catalog.count(report.received, report.reported)}</p>
      <p className="state" data-tone={snapshot.status === 'complete' ? 'good' : 'warn'}>
        {status}
      </p>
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
      {snapshot.market === '/' ? null : (
        <p className="panel__muted">{STRINGS.catalog.market(snapshot.market)}</p>
      )}
      {usual ? null : <Sources snapshot={snapshot} />}
      <ReportLines report={report} currency={snapshot.currency} />
      {check}
      <CollectionOnlyList key={snapshot.id} snapshot={snapshot} />
      {snapshot.enrichment !== undefined ? <EnrichmentLines report={snapshot.enrichment} /> : null}
      <details className="more">
        <summary>{STRINGS.catalog.about}</summary>
        {snapshot.market === '/' ? (
          <p className="panel__muted">{STRINGS.catalog.market(snapshot.market)}</p>
        ) : null}
        {usual ? <Sources snapshot={snapshot} /> : null}
        <p className="panel__muted">
          {STRINGS.catalog.times(timeOf(snapshot.startedAt), timeOf(snapshot.finishedAt))}
        </p>
        <p className="panel__muted">{STRINGS.catalog.requestMode}</p>
      </details>
    </div>
  );
}

/** No image is read from the store's own address either (§9.8): as when the click's access ended. */
const NO_ACCESS: CatalogTools['access'] = { hasEnded: () => true };

/** `canAsk` false: the store's saved loads and unfinished jobs only, and no request to it. */
export function CatalogSection({
  storeKey,
  origin,
  canAsk,
  headless,
  viewingPrefix,
  reported,
  collectionsReported,
  viewingCurrency,
  visitCountry,
  visitLocale,
}: {
  storeKey: string;
  origin: string;
  canAsk: boolean;
  /** A store without the Online Store (S4): its products come another way, its collections don't. */
  headless: boolean;
  /** The page's market prefix (`/` at the root). */
  viewingPrefix: string;
  reported: number | null;
  /** The store-reported collection count (F2), or null: a hint only. */
  collectionsReported: number | null;
  viewingCurrency: string | null;
  /** `Shopify.country` and `Shopify.locale` of this visit (F2): GraphQL's `@inContext` (§6.3). */
  visitCountry: string | null;
  visitLocale: string | null;
}) {
  const all = use(CatalogContext);
  const tools = useMemo(
    () => (all === null || canAsk ? all : { ...all, access: NO_ACCESS }),
    [all, canAsk],
  );
  if (tools === null) return null;
  return (
    <CatalogContext value={tools}>
      <CanAskContext value={canAsk}>
        <CatalogPanel
          tools={tools}
          storeKey={storeKey}
          origin={origin}
          headless={headless}
          viewingPrefix={viewingPrefix}
          reported={reported}
          collectionsReported={collectionsReported}
          viewingCurrency={viewingCurrency}
          visitCountry={visitCountry}
          visitLocale={visitLocale}
        />
      </CanAskContext>
    </CatalogContext>
  );
}

/**
 * Whether the store's product list failed to serve: its newest `products.json` load found no list, was
 * refused it, also half-way (a 403), or found an empty one beside a count of products (F5-FB), or the
 * reader is off (§6.7).
 */
function productsFailed(load: JobRecord | null, snapshots: CatalogSnapshotRow[]): boolean {
  if (isProductsReaderOff()) return true;
  if (load !== null && FINAL_STATES.has(load.state)) {
    const { stateReason } = load;
    if (stateReason === 'refused') return true;
    if (
      load.state === 'failed' &&
      (stateReason === 'catalog-unavailable' || stateReason === 'format-changed')
    ) {
      return true;
    }
  }
  const lastLoad = snapshots.find((row) => row.source.includes('products.json'));
  return lastLoad?.report.emptyButReported === true;
}

function CatalogPanel({
  tools,
  storeKey,
  origin,
  headless,
  viewingPrefix,
  reported,
  collectionsReported,
  viewingCurrency,
  visitCountry,
  visitLocale,
}: {
  tools: CatalogTools;
  storeKey: string;
  origin: string;
  headless: boolean;
  viewingPrefix: string;
  reported: number | null;
  collectionsReported: number | null;
  viewingCurrency: string | null;
  visitCountry: string | null;
  visitLocale: string | null;
}) {
  const canAsk = use(CanAskContext);
  const { jobs, listLoad, snapshots, readAt } = useStoreData(tools, storeKey);
  const askAbove = useSetting('askBeforeRequests');
  const latest = snapshots[0] ?? null;
  const [useRoot, setUseRoot] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const readerOff = !headless && isProductsReaderOff();
  const busy = jobs.some(
    (job) => job.type === 'catalog' && (job.state === 'running' || job.state === 'queued'),
  );
  // One job at a time adds to a finished load: a paused one is resumed or cancelled first.
  const adding = jobs.some((job) => ADDS_TO_LOAD.has(job.type) && !FINAL_STATES.has(job.state));
  const exporting = jobs.some(
    (job) => job.type === 'export' && (job.state === 'running' || job.state === 'queued'),
  );
  const savingImages = jobs.some(
    (job) => job.type === 'product-images' && (job.state === 'running' || job.state === 'queued'),
  );
  const overCap = isCapped(reported);

  const offerFallbacks = canAsk && !headless && !busy && productsFailed(listLoad, snapshots);
  // The market chosen here also applies to the collections below (P8). A headless store's address
  // doesn't say which market its other ways in answer for: the store's default.
  const choosesMarket = canAsk && !headless && viewingPrefix !== '/';
  const prefix = viewingPrefix !== '/' && !headless && !useRoot ? viewingPrefix : '/';
  const market = headless ? undefined : visitMarket(visitCountry, visitLocale);

  const start = (reader?: FallbackReader): void => {
    setStarting(true);
    setNote(null);
    const where =
      reader === 'storefront-graphql'
        ? graphqlMarket(prefix, visitCountry, visitLocale)
        : { prefix, ...(market === undefined ? {} : { market }) };
    const said = where.prefix === prefix ? null : STRINGS.catalog.fallback.defaultMarket;
    void readSettings()
      .then((settings) =>
        tools.catalog.start(
          {
            storeKey,
            origin,
            ...where,
            reported,
            ...(reader === undefined ? {} : { reader }),
            ...(headless ? { headless: true } : {}),
          },
          settings,
        ),
      )
      .then(
        (result) => setNote(result.kind === 'queued' ? STRINGS.catalog.queued : said),
        () => setNote(STRINGS.catalog.startFailed),
      )
      .finally(() => setStarting(false));
  };

  return (
    <>
      <SectionPanel id="products">
        <section className="catalog stack" aria-label={STRINGS.catalog.heading}>
          <div className="card">
            <h2 className="panel__heading">{STRINGS.catalog.heading}</h2>
            {canAsk ? null : <p>{STRINGS.catalog.keptOnly}</p>}
            {headless ? <p>{STRINGS.catalog.headless.how}</p> : null}
            {choosesMarket ? (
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
            {!canAsk ? null : readerOff ? (
              <p>{STRINGS.catalog.readerOff}</p>
            ) : (
              <>
                <button
                  type="button"
                  className={latest === null ? 'primary wide' : 'wide'}
                  disabled={busy || starting}
                  onClick={() => start()}
                >
                  <Icon name={latest === null ? 'products' : 'refresh'} />
                  {busy ? STRINGS.catalog.loading : STRINGS.catalog.load}
                </button>
                {busy ? null : (
                  <SaveSize tools={tools} latestId={latest?.id ?? null} reported={reported} />
                )}
                {headless && askAbove !== null ? (
                  <p className="panel__muted">{STRINGS.catalog.headless.askRule(askAbove)}</p>
                ) : null}
              </>
            )}
            {offerFallbacks ? (
              <Fallbacks disabled={starting} onStart={(reader) => start(reader)} />
            ) : null}
            <Note text={note} />
            <JobList jobs={jobs} tools={tools} />
            {latest !== null ? (
              <LatestLoad
                snapshot={latest}
                viewingCurrency={viewingCurrency}
                check={
                  canAsk && !headless && canCheck(latest, readAt) ? (
                    <MissedCheck
                      // Not the load's id alone: its list of collections' products has that one.
                      key={`check ${latest.id}`}
                      tools={tools}
                      snapshot={latest}
                      busy={busy || adding}
                    />
                  ) : null
                }
              />
            ) : null}
            <OlderLoads tools={tools} loads={snapshots} />
          </div>
          {latest !== null ? (
            <ProductBrowser
              key={latest.id}
              tools={tools}
              snapshot={latest}
              headless={headless}
              viewingPrefix={viewingPrefix}
              enrichBusy={adding || busy}
              exportBusy={busy ? 'loading' : exporting ? 'exporting' : null}
              imagesBusy={busy ? 'loading' : savingImages ? 'saving' : null}
            />
          ) : null}
          <CompareBlock db={tools.db} loads={snapshots} hint />
        </section>
      </SectionPanel>
      <SectionPanel id="collections">
        {/* A headless store has no collection list to read: what was loaded before stays in reach. */}
        <CanAskContext value={canAsk && !headless}>
          <CollectionsBlock
            tools={tools}
            storeKey={storeKey}
            origin={origin}
            prefix={prefix}
            market={market}
            reported={collectionsReported}
          />
        </CanAskContext>
      </SectionPanel>
    </>
  );
}
