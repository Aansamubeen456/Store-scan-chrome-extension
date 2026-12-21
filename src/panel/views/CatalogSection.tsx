// The store's product list (SRS F5): the market choice, the Load button, this store's jobs with
// Pause, Resume and Cancel (docs/DESIGN.md §5.6, §5.7), and the latest load's report (P2). When the
// product list doesn't work, the two other ways in (F5-FB), each asking first before it makes more
// than 50 requests. Store-supplied text is shown as plain text only (F2).
import { use, useCallback, useEffect, useState } from 'react';
import { isProductsReaderOff, isReaderOff } from '../../app/catalog';
import { readSettings } from '../../app/settings';
import { visitMarket } from '../../core/catalog/fallback';
import type { EnrichmentReport } from '../../core/catalog/enrich';
import { countDiffers, type CatalogReport, type FallbackReader } from '../../core/catalog/load';
import type { JobRecord } from '../../core/jobs/job';
import { catalogSnapshotsOf } from '../../db/catalog';
import { jobsOfStore } from '../../db/jobs';
import type { CatalogSnapshotRow } from '../../db/schema';
import { PRODUCTS_PAGE_SIZE, PRODUCTS_PAGES_MAX } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { CatalogContext, type CatalogTools } from '../catalog';
import { CollectionsBlock } from './CollectionsSection';
import { JobRow, readerOf, timeOf } from './JobRow';
import { ProductBrowser } from './ProductBrowser';

const JOBS_SHOWN = 5;

/** This store's catalog jobs, newest first, followed through every window's changes (§5.7). */
function useStoreData(tools: CatalogTools, storeKey: string) {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [snapshots, setSnapshots] = useState<CatalogSnapshotRow[]>([]);

  const refresh = useCallback(() => {
    void jobsOfStore(tools.db, storeKey).then(
      (all) =>
        setJobs(
          all
            // Loads and their enrichments: both belong to this store's product list (F5).
            .filter((job) => job.type === 'catalog' || job.type === 'enrich')
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, JOBS_SHOWN),
        ),
      () => undefined,
    );
    void catalogSnapshotsOf(tools.db, storeKey).then(setSnapshots, () => undefined);
  }, [tools, storeKey]);

  useEffect(() => {
    refresh();
    return tools.engine.follow(refresh);
  }, [tools, refresh]);

  return { jobs, snapshots };
}

function ReportLines({ report, currency }: { report: CatalogReport; currency: string | null }) {
  const lines: string[] = [];
  if (report.listed !== undefined) lines.push(STRINGS.catalog.listed(report.listed));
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
  if ((report.failedProducts ?? 0) > 0) {
    lines.push(STRINGS.catalog.failedProducts(report.failedProducts ?? 0));
  }
  if ((report.otherCurrency ?? 0) > 0) {
    lines.push(STRINGS.catalog.otherCurrency(report.otherCurrency ?? 0, currency));
  }
  if ((report.variantsUnread?.length ?? 0) > 0) {
    lines.push(STRINGS.catalog.variantsUnread(report.variantsUnread?.length ?? 0));
  }
  if (report.duplicates > 0) lines.push(STRINGS.catalog.duplicates(report.duplicates));
  const weights = report.warnings['weight-not-grams'] ?? 0;
  if (weights > 0) lines.push(STRINGS.catalog.weightsNotGrams(weights));
  // Products left out for their currency, and weights, have their own lines.
  const warnings = Object.entries(report.warnings).reduce(
    (sum, [kind, n]) =>
      kind === 'other-currency' || kind === 'weight-not-grams' ? sum : sum + (n ?? 0),
    0,
  );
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
      <p className="panel__muted">{STRINGS.catalog.fallback.askRule}</p>
    </div>
  );
}

/** The latest barcode and weight enrichment of this load's products (F5, D78). */
function EnrichmentLines({ report }: { report: EnrichmentReport }) {
  const E = STRINGS.catalog.enrichment;
  const lines: string[] = [E.checked(report.checked, report.listed, timeOf(report.at))];
  const filled = report.barcode + report.grams + report.inventoryManagement;
  if (filled > 0) lines.push(E.filled(report.barcode, report.grams, report.inventoryManagement));
  else if (report.checked > 0) lines.push(E.none);
  if (report.priceDiffers > 0) lines.push(E.priceDiffers(report.priceDiffers));
  if (report.changed > 0) lines.push(E.changed(report.changed));
  if (report.replaced > 0) lines.push(E.replaced(report.replaced));
  if (report.notFound > 0) lines.push(E.notFound(report.notFound));
  if (report.failed > 0) lines.push(E.failed(report.failed));
  if (report.stop === 'products-failing' || report.stop === 'stopped-by-store') {
    lines.push(E.stop[report.stop]);
  }
  const settled = report.checked + report.replaced + report.notFound + report.failed;
  if (report.stop !== 'last-product' && settled < report.listed) {
    lines.push(E.unfinished(report.listed - settled));
  }
  return (
    <div className="catalog__enrichment">
      <h4 className="profile__subheading">{E.heading}</h4>
      <ul className="panel__list">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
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
      {snapshot.source.map((source) => (
        <p key={source} className="panel__muted">
          {STRINGS.catalog.source[source]}
        </p>
      ))}
      <ReportLines report={report} currency={snapshot.currency} />
      {snapshot.enrichment !== undefined ? <EnrichmentLines report={snapshot.enrichment} /> : null}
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
  collectionsReported,
  viewingCurrency,
  visitCountry,
  visitLocale,
}: {
  storeKey: string;
  origin: string;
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
  const tools = use(CatalogContext);
  if (tools === null) return null;
  return (
    <CatalogPanel
      tools={tools}
      storeKey={storeKey}
      origin={origin}
      viewingPrefix={viewingPrefix}
      reported={reported}
      collectionsReported={collectionsReported}
      viewingCurrency={viewingCurrency}
      visitCountry={visitCountry}
      visitLocale={visitLocale}
    />
  );
}

/**
 * Whether the store's product list failed to serve: its newest `products.json` load found no list,
 * or an empty one beside a count of products (F5-FB), or the reader is off (§6.7).
 */
function productsFailed(jobs: JobRecord[], snapshots: CatalogSnapshotRow[]): boolean {
  if (isProductsReaderOff()) return true;
  const lastJob = jobs.find((job) => readerOf(job) === undefined);
  if (
    lastJob?.state === 'failed' &&
    (lastJob.stateReason === 'catalog-unavailable' || lastJob.stateReason === 'format-changed')
  ) {
    return true;
  }
  const lastLoad = snapshots.find((row) => row.source.includes('products.json'));
  return lastLoad?.report.emptyButReported === true;
}

function CatalogPanel({
  tools,
  storeKey,
  origin,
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
  viewingPrefix: string;
  reported: number | null;
  collectionsReported: number | null;
  viewingCurrency: string | null;
  visitCountry: string | null;
  visitLocale: string | null;
}) {
  const { jobs, snapshots } = useStoreData(tools, storeKey);
  const latest = snapshots[0] ?? null;
  const [useRoot, setUseRoot] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const readerOff = isProductsReaderOff();
  const busy = jobs.some(
    (job) => job.type === 'catalog' && (job.state === 'running' || job.state === 'queued'),
  );
  // One enrichment at a time: a paused one is resumed or cancelled first.
  const enrichBusy = jobs.some(
    (job) =>
      job.type === 'enrich' &&
      (job.state === 'running' || job.state === 'queued' || job.state === 'paused'),
  );
  const overCap = reported !== null && reported > PRODUCTS_PAGE_SIZE * PRODUCTS_PAGES_MAX;

  const offerFallbacks = !busy && productsFailed(jobs, snapshots);
  // The market chosen here also applies to the collections below (P8).
  const prefix = viewingPrefix !== '/' && !useRoot ? viewingPrefix : '/';

  const start = (reader?: FallbackReader): void => {
    setStarting(true);
    setNote(null);
    // GraphQL names the visit's market only for the prefix being viewed (§6.3).
    const market = prefix !== '/' ? visitMarket(visitCountry, visitLocale) : null;
    void readSettings()
      .then((settings) =>
        tools.catalog.start(
          {
            storeKey,
            origin,
            prefix,
            reported,
            ...(reader === undefined ? {} : { reader }),
            ...(reader === 'storefront-graphql' && market !== null ? { market } : {}),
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
    <>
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
          <button type="button" disabled={busy || starting} onClick={() => start()}>
            {busy ? STRINGS.catalog.loading : STRINGS.catalog.load}
          </button>
        )}
        {offerFallbacks ? (
          <Fallbacks disabled={starting} onStart={(reader) => start(reader)} />
        ) : null}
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
        {latest !== null ? (
          <LatestLoad snapshot={latest} viewingCurrency={viewingCurrency} />
        ) : null}
        {latest !== null ? (
          <ProductBrowser
            key={latest.id}
            tools={tools}
            snapshot={latest}
            enrichBusy={enrichBusy || busy}
          />
        ) : null}
      </section>
      <CollectionsBlock
        tools={tools}
        storeKey={storeKey}
        origin={origin}
        prefix={prefix}
        reported={collectionsReported}
      />
    </>
  );
}
