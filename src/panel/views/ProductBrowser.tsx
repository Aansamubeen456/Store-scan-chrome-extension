// The product list (SRS F7): search, filters, sort, selection and a product's details, over the
// latest catalog load — filling live while it runs, with the partial-results banner until it ends.
// Only rows on screen are drawn (TanStack Virtual, D3), so 25,000 products stay quick (B8). Store
// text is shown as plain text only (F2); every price carries its currency or says it has none.
import { use, useDeferredValue, useEffect, useMemo, useState } from 'react';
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
import { useBestsellers } from '../bestsellers';
import { useBrowseRows } from '../browseItems';
import { CanAskContext, type CatalogTools } from '../catalog';
import { imageQueue } from '../images';
import { useLastUse } from '../last-use';
import { rememberScroll, scrollOf, useListView } from '../listView';
import { useMembership } from '../membership';
import { useTellOldest } from '../oldest-product';
import { useSelection } from '../selection';
import { useSetting } from '../settings';
import { BestsellersBlock } from './BestsellersBlock';
import { ExportBlock, type ExportBusy, type ExportChoice } from './ExportBlock';
import { ImagesBlock, type ImagesBusy } from './ImagesBlock';
import { whenOf } from './JobRow';
import { Note } from './Message';
import { priceText } from './money';
import { ProductDetail } from './ProductDetail';
import { RemoteImage } from './RemoteImage';
import { RowList } from './RowList';
import { StatsBlock } from './StatsBlock';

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
  place,
  checked,
  onToggle,
  onOpen,
}: {
  item: BrowseItem;
  origin: string;
  currency: string | null;
  /** Its place in the store's best-selling order, when the list is in that order (F7b). */
  place: number | undefined;
  checked: boolean;
  onToggle(): void;
  onOpen(): void;
}) {
  const title = item.title === '' ? STRINGS.browse.untitled : item.title;
  const rank = place === undefined ? '' : `${STRINGS.browse.bestsellers.rank(place)} · `;
  const more = [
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
        <span className="browse__facts panel__muted">
          {rank}
          <strong>{priceText(item.price, currency)}</strong> ·{' '}
          <span className="browse__stock" data-stock={item.availability}>
            {STRINGS.browse.availabilityOf[item.availability]}
          </span>
          {more.map((fact) => ` · ${fact}`).join('')}
        </span>
      </div>
    </>
  );
}

function ProductRows({
  shown,
  origin,
  currency,
  places,
  selected,
  onToggle,
  onOpen,
  storeKey,
  focusOn,
}: {
  shown: readonly BrowseItem[];
  origin: string;
  currency: string | null;
  places: ReadonlyMap<string, number> | null;
  selected: ReadonlySet<string>;
  onToggle(id: string): void;
  onOpen(id: string): void;
  storeKey: string;
  /** The product just closed: its button takes the focus back, where the list left it. */
  focusOn: string | null;
}) {
  return (
    <RowList
      items={shown}
      focusOn={focusOn}
      startAt={scrollOf(storeKey)}
      onScroll={(top) => {
        rememberScroll(storeKey, top);
        // Thumbnails wait until the list has been still for a moment (§9.8).
        imageQueue.scrolled();
      }}
    >
      {(item) => (
        <Row
          item={item}
          origin={origin}
          currency={currency}
          place={places?.get(item.id)}
          checked={selected.has(item.id)}
          onToggle={() => onToggle(item.id)}
          onOpen={() => onOpen(item.id)}
        />
      )}
    </RowList>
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
      <button type="button" className="wide" disabled={busy || starting || n === 0} onClick={start}>
        {selection ? E.selected(n) : E.shown(n)}
      </button>
      {askAbove === null ? null : <p className="panel__muted">{E.hint(n, askAbove)}</p>}
      {busy ? <p className="panel__muted">{E.busy}</p> : null}
      <Note text={note} />
    </div>
  );
}

export function ProductBrowser({
  tools,
  snapshot,
  headless,
  viewingPrefix,
  enrichBusy,
  exportBusy,
  imagesBusy,
}: {
  tools: CatalogTools;
  snapshot: CatalogSnapshotRow;
  /** A store without the Online Store (S4): it has no best-selling page and no product data to add. */
  headless: boolean;
  /** The market of the page the user has open: the best-selling page is asked for there (R216). */
  viewingPrefix: string;
  /** A job of this store's product list is running, waiting or paused: enrichment waits. */
  enrichBusy: boolean;
  /** Why an export has to wait, if it does. */
  exportBusy: ExportBusy;
  imagesBusy: ImagesBusy;
}) {
  const { db } = tools;
  const canAsk = use(CanAskContext) && !headless;
  const loaded = useBrowseRows(db, snapshot);
  const { items } = loaded;
  useTellOldest(snapshot, loaded);
  const [view, setView] = useListView(snapshot.storeKey);
  const { query, filters, open } = view;
  const saved = useMembership(snapshot.storeKey);
  useLastUse(db, 'products', saved === null ? [snapshot] : [snapshot, saved.snapshot]);
  const membership = saved?.membership ?? null;
  const order = useBestsellers(tools, snapshot.origin, viewingPrefix, items);
  const { ranks } = order;
  // An order is offered only while there is one: a chosen collection's, the store's best-selling one.
  const sorts = SORTS.filter(
    (key) =>
      (key !== 'collection' || filters.collection !== null) &&
      (key !== 'bestsellers' || ranks !== null),
  );
  // Kept from another market's prefix, whose order was read: this one's wasn't.
  const sort = sorts.includes(view.sort) ? view.sort : 'store';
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
    () => browse(items, searched, filters, sort, membership, ranks),
    [items, searched, filters, sort, membership, ranks],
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

  // Products no longer in the store drop out of the selection, but only a load with nothing missing
  // shows that they are gone (F7, P2): after any other they stay, and the panel says how many.
  const { selected, dropOut } = selection;
  const away = useMemo(() => {
    if (loading || !readAll || selected.size === 0) return [];
    const here = new Set(items.map((item) => item.id));
    return [...selected].filter((id) => !here.has(id));
  }, [loading, readAll, items, selected]);
  const whole = snapshot.status === 'complete' && loaded.missing === 0;
  useEffect(() => {
    if (whole && away.length > 0) dropOut(away);
  }, [whole, away, dropOut]);

  // Kept while nothing changes: the image dialog counts again for every new choice.
  const shownIds = useMemo(() => shown.map((item) => item.id), [shown]);
  const narrowed = shown.length !== items.length || sort !== 'store';
  // Widest first: the export starts from the narrowest choice the user has made (F8 "Scopes").
  const exportChoices = useMemo<ExportChoice[]>(() => {
    const choices: ExportChoice[] = [{ kind: 'all', count: items.length }];
    if (narrowed) choices.push({ kind: 'filtered', count: shownIds.length, productIds: shownIds });
    if (selected.size > 0) {
      const productIds = items.filter((item) => selected.has(item.id)).map((item) => item.id);
      choices.push({ kind: 'selected', count: productIds.length, productIds });
    }
    return choices;
  }, [items, shownIds, narrowed, selected]);

  if (loaded.state === 'failed') return <p>{STRINGS.browse.readFailed}</p>;
  if (!loading && loaded.state === 'ready' && items.length === 0 && loaded.missing === 0) {
    return null;
  }

  const partial = loading ? STRINGS.browse.partial(items.length, snapshot.report.reported) : null;
  const banner =
    partial === null ? null : (
      <p className="browse__banner" role="status">
        {partial}
      </p>
    );

  if (open !== null) {
    return (
      <div className="browse card">
        {banner}
        <ProductDetail
          tools={tools}
          snapshot={snapshot}
          productId={open}
          imagesBusy={imagesBusy}
          onBack={() => {
            setClosed(open);
            setView({ open: null });
          }}
        />
      </div>
    );
  }

  return (
    <div className="browse card">
      <h3 className="profile__subheading">{STRINGS.browse.heading}</h3>
      {banner}
      {loaded.state === 'reading' ? (
        <p className="panel__muted">
          {items.length === 0 ? STRINGS.browse.reading : STRINGS.browse.readingSoFar(items.length)}
        </p>
      ) : null}
      {loaded.missing > 0 ? <p>{STRINGS.browse.missing(loaded.missing)}</p> : null}
      <label className="browse__field browse__field--search">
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
      {items.length === 0 || !canAsk ? null : (
        <BestsellersBlock order={order} onFirst={() => setView({ sort: 'bestsellers' })} />
      )}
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
      {items.length > 0 ? (
        <div className="actions">
          <ExportBlock
            primary
            tools={tools}
            snapshot={snapshot}
            choices={exportChoices}
            busy={exportBusy}
          />
          <ImagesBlock
            tools={tools}
            snapshot={snapshot}
            choices={exportChoices}
            busy={imagesBusy}
          />
        </div>
      ) : null}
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
      {!whole && away.length > 0 ? <p>{STRINGS.browse.selectionAway(away.length)}</p> : null}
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
          places={sort === 'bestsellers' ? ranks : null}
          selected={selection.selected}
          onToggle={selection.toggle}
          onOpen={(id) => setView({ open: id })}
          storeKey={snapshot.storeKey}
          focusOn={closed}
        />
      ) : null}
      {items.length === 0 ? null : (
        <StatsBlock
          open={view.statsOpen}
          onOpen={(value) => setView({ statsOpen: value })}
          items={shown}
          total={items.length}
          currency={snapshot.currency}
          partial={partial}
          gaps={snapshot.status === 'incomplete'}
        />
      )}
      {loading || !canAsk ? null : (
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
    </div>
  );
}
