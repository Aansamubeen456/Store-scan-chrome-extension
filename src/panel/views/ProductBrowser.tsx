// The product list (SRS F7): search, filters, sort, selection and a product's details, over the
// latest catalog load — filling live while it runs, with the partial-results banner until it ends.
// Only rows on screen are drawn (TanStack Virtual, D3), so 25,000 products stay quick (B8). Store
// text is shown as plain text only (F2); every price carries its currency or says it has none.
import { useVirtualizer } from '@tanstack/react-virtual';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  browse,
  facetsOf,
  filtersOn,
  membershipCounts,
  NO_FILTERS,
  SORTS,
  type BrowseFilters,
  type BrowseItem,
  type BrowseSort,
} from '../../core/model/browse';
import { discountPercent, isDecimal } from '../../core/model/definitions';
import { THUMBNAIL_WIDTH } from '../../core/shopify/images';
import type { SavedMembership } from '../../app/browse';
import { isReaderOff } from '../../app/catalog';
import { readSettings } from '../../app/settings';
import type { CatalogSnapshotRow } from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import { useBrowseRows } from '../browseItems';
import type { CatalogTools } from '../catalog';
import { imageQueue } from '../images';
import { rememberScroll, scrollOf, useListView } from '../listView';
import { useMembership } from '../membership';
import { useSelection } from '../selection';
import { useSetting } from '../settings';
import { ExportBlock, type ExportBusy, type ExportChoice } from './ExportBlock';
import { whenOf } from './JobRow';
import { priceText } from './money';
import { ProductDetail } from './ProductDetail';
import { RemoteImage } from './RemoteImage';

/** One row's height in pixels: rows are one size, so scrolling never jumps. */
const ROW_HEIGHT = 60;

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange(value: T): void;
}) {
  return (
    <label className="browse__field">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A vendor, type or tag choice: "Any" or one value the loaded products hold, with its count. */
function ValueChoice({
  label,
  value,
  values,
  onChange,
}: {
  label: string;
  value: string | null;
  values: [string, number][];
  onChange(value: string | null): void;
}) {
  // Index-based option values: a store value may be any text, even an empty-looking one.
  const index = value === null ? -1 : values.findIndex(([name]) => name === value);
  return (
    <label className="browse__field">
      {label}
      <select
        value={String(index)}
        onChange={(event) => {
          const chosen = values[Number(event.target.value)];
          onChange(chosen === undefined ? null : chosen[0]);
        }}
      >
        <option value="-1">{STRINGS.browse.any}</option>
        {values.map(([name, count], i) => (
          <option key={name} value={String(i)}>
            {`${name} (${count.toLocaleString()})`}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The collection filter (F7): from the newest membership run, each with its loaded products. */
function CollectionChoice({
  value,
  saved,
  counts,
  onChange,
}: {
  value: string | null;
  saved: SavedMembership;
  counts: ReadonlyMap<string, number>;
  onChange(value: string | null): void;
}) {
  const { collections } = saved;
  const index =
    value === null ? -1 : collections.findIndex((collection) => collection.collectionId === value);
  return (
    <label className="browse__field">
      {STRINGS.browse.collection}
      <select
        value={String(index)}
        onChange={(event) => {
          const chosen = collections[Number(event.target.value)];
          onChange(chosen === undefined ? null : chosen.collectionId);
        }}
      >
        <option value="-1">{STRINGS.browse.any}</option>
        {collections.map((collection, i) => (
          <option key={collection.collectionId} value={String(i)}>
            {`${collection.title === '' ? collection.handle : collection.title} (${(
              counts.get(collection.collectionId) ?? 0
            ).toLocaleString()})`}
          </option>
        ))}
      </select>
    </label>
  );
}

function TextField({
  label,
  type,
  value,
  onChange,
  invalid,
}: {
  label: string;
  type: 'text' | 'date' | 'number';
  value: string;
  onChange(value: string): void;
  invalid?: string | null;
}) {
  return (
    <label className="browse__field">
      {label}
      <input
        type={type}
        inputMode={type === 'text' ? 'decimal' : undefined}
        min={type === 'number' ? 0 : undefined}
        max={type === 'number' ? 100 : undefined}
        value={value}
        aria-invalid={invalid ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid ? <span className="browse__invalid">{invalid}</span> : null}
    </label>
  );
}

function FilterForm({
  filters,
  items,
  saved,
  onChange,
  unfolded,
  onFold,
}: {
  filters: BrowseFilters;
  items: readonly BrowseItem[];
  /** The newest membership run, or null: the collection filter needs one (F6 step 4). */
  saved: SavedMembership | null;
  onChange(filters: BrowseFilters): void;
  unfolded: boolean;
  onFold(unfolded: boolean): void;
}) {
  const facets = useMemo(() => facetsOf(items), [items]);
  const members = useMemo(
    () => (saved === null ? null : membershipCounts(items, saved.membership)),
    [items, saved],
  );
  const set = <K extends keyof BrowseFilters>(key: K, value: BrowseFilters[K]) =>
    onChange({ ...filters, [key]: value });
  const priceError = (text: string) =>
    text !== '' && !isDecimal(text) ? STRINGS.browse.priceInvalid : null;
  const on = filtersOn(filters);
  return (
    <details
      className="browse__filters"
      open={unfolded}
      onToggle={(event) => onFold(event.currentTarget.open)}
    >
      <summary>{STRINGS.browse.filters(on)}</summary>
      {saved === null || members === null ? (
        <p className="panel__muted">{STRINGS.browse.collectionNone}</p>
      ) : (
        <>
          <CollectionChoice
            value={filters.collection}
            saved={saved}
            counts={members.counts}
            onChange={(value) => set('collection', value)}
          />
          <p className="panel__muted">
            {STRINGS.browse.collectionAsOf(whenOf(saved.snapshot.finishedAt))}
            {members.notLoaded > 0
              ? ` ${STRINGS.browse.collectionNotLoaded(members.notLoaded)}`
              : ''}
          </p>
        </>
      )}
      <ValueChoice
        label={STRINGS.browse.vendor}
        value={filters.vendor}
        values={facets.vendors}
        onChange={(value) => set('vendor', value)}
      />
      <ValueChoice
        label={STRINGS.browse.productType}
        value={filters.productType}
        values={facets.productTypes}
        onChange={(value) => set('productType', value)}
      />
      <ValueChoice
        label={STRINGS.browse.tag}
        value={filters.tag}
        values={facets.tags}
        onChange={(value) => set('tag', value)}
      />
      <Choice
        label={STRINGS.browse.availability}
        value={filters.availability}
        options={[
          ['any', STRINGS.browse.any],
          ['available', STRINGS.browse.availabilityYes],
          ['not-available', STRINGS.browse.availabilityNo],
        ]}
        onChange={(value) => set('availability', value)}
      />
      <TextField
        label={STRINGS.browse.priceMin}
        type="text"
        value={filters.priceMin}
        invalid={priceError(filters.priceMin)}
        onChange={(value) => set('priceMin', value.trim())}
      />
      <TextField
        label={STRINGS.browse.priceMax}
        type="text"
        value={filters.priceMax}
        invalid={priceError(filters.priceMax)}
        onChange={(value) => set('priceMax', value.trim())}
      />
      <p className="panel__muted">{STRINGS.browse.priceHint}</p>
      <label className="browse__check">
        <input
          type="checkbox"
          checked={filters.onSale}
          onChange={(event) => set('onSale', event.target.checked)}
        />{' '}
        {STRINGS.browse.onSale}
      </label>
      <TextField
        label={STRINGS.browse.discountMin}
        type="number"
        value={filters.discountMin === null ? '' : String(filters.discountMin)}
        onChange={(value) => {
          const n = Number(value);
          set('discountMin', value === '' || !Number.isFinite(n) ? null : Math.max(0, n));
        }}
      />
      <TextField
        label={STRINGS.browse.createdFrom}
        type="date"
        value={filters.createdFrom}
        onChange={(value) => set('createdFrom', value)}
      />
      <TextField
        label={STRINGS.browse.createdTo}
        type="date"
        value={filters.createdTo}
        onChange={(value) => set('createdTo', value)}
      />
      <TextField
        label={STRINGS.browse.publishedFrom}
        type="date"
        value={filters.publishedFrom}
        onChange={(value) => set('publishedFrom', value)}
      />
      <TextField
        label={STRINGS.browse.publishedTo}
        type="date"
        value={filters.publishedTo}
        onChange={(value) => set('publishedTo', value)}
      />
      <p className="panel__muted">{STRINGS.browse.dateHint}</p>
      <Choice
        label={STRINGS.browse.variants}
        value={filters.variants}
        options={[
          ['any', STRINGS.browse.any],
          ['one', STRINGS.browse.variantsOne],
          ['several', STRINGS.browse.variantsSeveral],
        ]}
        onChange={(value) => set('variants', value)}
      />
      <Choice
        label={STRINGS.browse.images}
        value={filters.images}
        options={[
          ['any', STRINGS.browse.any],
          ['none', STRINGS.browse.imagesNone],
          ['some', STRINGS.browse.imagesSome],
          ['several', STRINGS.browse.imagesSeveral],
        ]}
        onChange={(value) => set('images', value)}
      />
      {on > 0 ? (
        <button type="button" onClick={() => onChange(NO_FILTERS)}>
          {STRINGS.browse.clearFilters}
        </button>
      ) : null}
    </details>
  );
}

function Row({
  item,
  origin,
  currency,
  checked,
  onToggle,
  onOpen,
}: {
  item: BrowseItem;
  origin: string;
  currency: string | null;
  checked: boolean;
  onToggle(): void;
  onOpen(): void;
}) {
  const title = item.title === '' ? STRINGS.browse.untitled : item.title;
  const facts = [
    priceText(item.price, currency),
    STRINGS.browse.availabilityOf[item.availability],
    ...(item.discount === null ? [] : [STRINGS.browse.discount(discountPercent(item.discount))]),
    ...(item.vendor === null ? [] : [item.vendor]),
  ];
  return (
    <>
      <input
        type="checkbox"
        aria-label={STRINGS.browse.select(title)}
        checked={checked}
        onChange={onToggle}
      />
      {/* Beside its title the picture adds nothing a screen reader needs: decorative. */}
      {item.thumb === null ? (
        <span className="browse__thumb remote-image--placeholder" aria-hidden="true" />
      ) : (
        <RemoteImage
          key={item.thumb}
          src={item.thumb}
          origin={origin}
          width={THUMBNAIL_WIDTH}
          alt=""
          className="browse__thumb"
        />
      )}
      <div className="browse__text">
        <button type="button" className="browse__open" data-product={item.id} onClick={onOpen}>
          {title}
        </button>
        <span className="browse__facts panel__muted">{facts.join(' · ')}</span>
      </div>
    </>
  );
}

function ProductRows({
  shown,
  origin,
  currency,
  selected,
  onToggle,
  onOpen,
  storeKey,
  focusOn,
}: {
  shown: readonly BrowseItem[];
  origin: string;
  currency: string | null;
  selected: ReadonlySet<string>;
  onToggle(id: string): void;
  onOpen(id: string): void;
  storeKey: string;
  /** The product just closed: its button takes the focus back, where the list left it. */
  focusOn: string | null;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOn === null) return;
    const frame = requestAnimationFrame(() => {
      const buttons = scroller.current?.querySelectorAll<HTMLButtonElement>('[data-product]') ?? [];
      for (const button of buttons) if (button.dataset.product === focusOn) button.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusOn]);
  // The build has no React Compiler, which is what this warning is about (§2, D3).
  // eslint-disable-next-line react-hooks/incompatible-library
  const rows = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialOffset: scrollOf(storeKey),
  });
  return (
    <div
      ref={scroller}
      className="browse__scroll"
      onScroll={(event) => {
        rememberScroll(storeKey, event.currentTarget.scrollTop);
        // Thumbnails wait until the list has been still for a moment (§9.8).
        imageQueue.scrolled();
      }}
    >
      <ul className="browse__rows" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map((row) => {
          const item = shown[row.index];
          if (item === undefined) return null;
          return (
            <li
              key={item.id}
              className="browse__row"
              style={{ height: ROW_HEIGHT, transform: `translateY(${row.start}px)` }}
            >
              <Row
                item={item}
                origin={origin}
                currency={currency}
                checked={selected.has(item.id)}
                onToggle={() => onToggle(item.id)}
                onOpen={() => onOpen(item.id)}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Barcodes and weights for the selection, or else the products shown (SRS F5 "Enrichment", D78):
 * one request per product, said before it starts; above the setting the job asks first.
 */
function EnrichBlock({
  tools,
  snapshot,
  products,
  selection,
  busy,
}: {
  tools: CatalogTools;
  snapshot: CatalogSnapshotRow;
  products: readonly BrowseItem[];
  selection: boolean;
  busy: boolean;
}) {
  /** "Ask before barcode enrichment of more than N products" (F14). */
  const askAbove = useSetting('askBeforeEnrichment');
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const E = STRINGS.browse.enrich;
  if (isReaderOff('product.js')) return <p className="panel__muted">{E.readerOff}</p>;
  const start = (): void => {
    setStarting(true);
    setNote(null);
    void readSettings()
      .then((settings) =>
        tools.catalog.startEnrich(
          {
            storeKey: snapshot.storeKey,
            snapshotId: snapshot.id,
            origin: snapshot.origin,
            prefix: snapshot.market,
            products: products.map(({ id, handle }) => ({ id, handle })),
          },
          settings,
        ),
      )
      .then(
        (result) => setNote(result.kind === 'queued' ? E.queued : null),
        () => setNote(E.startFailed),
      )
      .finally(() => setStarting(false));
  };
  const n = products.length;
  return (
    <div className="browse__enrich">
      <button type="button" disabled={busy || starting || n === 0} onClick={start}>
        {selection ? E.selected(n) : E.shown(n)}
      </button>
      {askAbove === null ? null : <p className="panel__muted">{E.hint(n, askAbove)}</p>}
      {busy ? <p className="panel__muted">{E.busy}</p> : null}
      {note === null ? null : <p className="panel__muted">{note}</p>}
    </div>
  );
}

export function ProductBrowser({
  tools,
  snapshot,
  enrichBusy,
  exportBusy,
}: {
  tools: CatalogTools;
  snapshot: CatalogSnapshotRow;
  /** A job of this store's product list is running, waiting or paused: enrichment waits. */
  enrichBusy: boolean;
  /** Why an export has to wait, if it does. */
  exportBusy: ExportBusy;
}) {
  const { db } = tools;
  const loaded = useBrowseRows(db, snapshot);
  const { items } = loaded;
  const [view, setView] = useListView(snapshot.storeKey);
  const { query, filters, sort, open } = view;
  const saved = useMembership(snapshot.storeKey);
  const membership = saved?.membership ?? null;
  // A collection's order is offered only while that collection is chosen.
  const sorts = filters.collection === null ? SORTS.filter((key) => key !== 'collection') : SORTS;
  const setFilters = (value: BrowseFilters): void =>
    setView(
      value.collection === null && sort === 'collection'
        ? { filters: value, sort: 'store' }
        : { filters: value },
    );
  const [closed, setClosed] = useState<string | null>(null);
  const selection = useSelection(snapshot.storeKey);
  // Typing stays quick however many products there are: the list catches up a moment later.
  const searched = useDeferredValue(query);
  const shown = useMemo(
    () => browse(items, searched, filters, sort, membership),
    [items, searched, filters, sort, membership],
  );

  // A newer membership run that no longer lists the chosen collection: the filter lets go of it.
  const gone =
    filters.collection !== null && membership !== null && !membership.has(filters.collection);
  useEffect(() => {
    if (!gone) return;
    setView({
      filters: { ...filters, collection: null },
      ...(sort === 'collection' ? { sort: 'store' } : {}),
    });
  }, [gone, filters, sort, setView]);
  const loading = snapshot.status === 'in-progress';
  const readAll =
    loaded.state === 'ready' && items.length + loaded.missing >= snapshot.report.received;

  // Products no longer in the store drop out of the selection, once a finished load shows it (F7).
  const { selected, dropOut } = selection;
  useEffect(() => {
    if (loading || !readAll || selected.size === 0) return;
    const here = new Set(items.map((item) => item.id));
    const gone = [...selected].filter((id) => !here.has(id));
    if (gone.length > 0) dropOut(gone);
  }, [loading, readAll, items, selected, dropOut]);

  if (loaded.state === 'failed') return <p>{STRINGS.browse.readFailed}</p>;
  if (!loading && loaded.state === 'ready' && items.length === 0 && loaded.missing === 0) {
    return null;
  }

  const banner = loading ? (
    <p className="browse__banner" role="status">
      {STRINGS.browse.partial(items.length, snapshot.report.reported)}
    </p>
  ) : null;

  if (open !== null) {
    return (
      <div className="browse">
        {banner}
        <ProductDetail
          db={db}
          snapshotId={snapshot.id}
          productId={open}
          origin={snapshot.origin}
          currency={snapshot.currency}
          onBack={() => {
            setClosed(open);
            setView({ open: null });
          }}
        />
      </div>
    );
  }

  const shownIds = shown.map((item) => item.id);
  // Widest first: the export starts from the narrowest choice the user has made (F8 "Scopes").
  const exportChoices: ExportChoice[] = [{ kind: 'all', count: items.length }];
  if (shown.length !== items.length || sort !== 'store') {
    exportChoices.push({ kind: 'filtered', count: shown.length, productIds: shownIds });
  }
  if (selected.size > 0) {
    const productIds = items.filter((item) => selected.has(item.id)).map((item) => item.id);
    exportChoices.push({ kind: 'selected', count: productIds.length, productIds });
  }
  return (
    <div className="browse">
      <h3 className="profile__subheading">{STRINGS.browse.heading}</h3>
      {banner}
      {loaded.state === 'reading' ? (
        <p className="panel__muted">
          {items.length === 0 ? STRINGS.browse.reading : STRINGS.browse.readingSoFar(items.length)}
        </p>
      ) : null}
      {loaded.missing > 0 ? <p>{STRINGS.browse.missing(loaded.missing)}</p> : null}
      <label className="browse__field">
        {STRINGS.browse.search}
        <input
          type="search"
          value={query}
          onChange={(event) => setView({ query: event.target.value })}
        />
      </label>
      <p className="panel__muted">{STRINGS.browse.searchHint}</p>
      <Choice<BrowseSort>
        label={STRINGS.browse.sort}
        value={sort}
        options={sorts.map((key) => [key, STRINGS.browse.sorts[key]] as const)}
        onChange={(value) => setView({ sort: value })}
      />
      <FilterForm
        filters={filters}
        items={items}
        saved={saved}
        onChange={setFilters}
        unfolded={view.filtersOpen}
        onFold={(value) => setView({ filtersOpen: value })}
      />
      {/* Every price carries its currency, so the count line doesn't repeat the load's. */}
      <p role="status">
        {loaded.state === 'reading' && items.length === 0
          ? ''
          : STRINGS.browse.shown(shown.length, items.length)}
      </p>
      <div className="browse__selection">
        <span>{STRINGS.browse.selected(selection.selected.size)}</span>
        <button type="button" disabled={shown.length === 0} onClick={() => selection.add(shownIds)}>
          {STRINGS.browse.selectShown(shown.length)}
        </button>
        <button type="button" disabled={selection.selected.size === 0} onClick={selection.clear}>
          {STRINGS.browse.clearSelection}
        </button>
      </div>
      {selection.dropped > 0 ? <p>{STRINGS.browse.selectionDropped(selection.dropped)}</p> : null}
      {loading ? null : (
        <EnrichBlock
          tools={tools}
          snapshot={snapshot}
          products={
            selection.selected.size > 0
              ? items.filter((item) => selection.selected.has(item.id))
              : shown
          }
          selection={selection.selected.size > 0}
          busy={enrichBusy}
        />
      )}
      {items.length > 0 ? (
        <ExportBlock tools={tools} snapshot={snapshot} choices={exportChoices} busy={exportBusy} />
      ) : null}
      {shown.length === 0 && items.length > 0 ? (
        <p>{loading ? STRINGS.browse.noMatchYet : STRINGS.browse.noMatch}</p>
      ) : null}
      {items.length === 0 && loading && loaded.state === 'ready' ? (
        <p>{STRINGS.browse.nothingYet}</p>
      ) : null}
      {shown.length > 0 ? (
        <ProductRows
          shown={shown}
          origin={snapshot.origin}
          currency={snapshot.currency}
          selected={selection.selected}
          onToggle={selection.toggle}
          onOpen={(id) => setView({ open: id })}
          storeKey={snapshot.storeKey}
          focusOn={closed}
        />
      ) : null}
    </div>
  );
}
