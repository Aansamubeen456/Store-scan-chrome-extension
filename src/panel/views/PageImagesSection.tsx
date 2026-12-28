// "Images on this page" (SRS F10; docs/DESIGN.md §9.7, §9.8): the list of every image the page has,
// made only when the user asks and never replaced by itself, with filters, a selection, previews of
// what is on screen, and saving. Everything from the page is shown as plain text.
import { useVirtualizer } from '@tanstack/react-virtual';
import { use, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { PageScan } from '../../app/page-images';
import {
  facetsOfFound,
  filterFound,
  foundFiltersOn,
  NO_FOUND_FILTERS,
  type FoundFilters,
  type FoundImage,
  type ScanCoverage,
} from '../../core/images/found';
import { originalName } from '../../core/images/naming';
import { TYPE_NAMES } from '../../core/images/type';
import type { JobRecord } from '../../core/jobs/job';
import { jobsOfStore } from '../../db/jobs';
import { SCAN_IMAGES_MAX } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { CatalogContext, type CatalogTools } from '../catalog';
import { imageQueue } from '../images';
import { pageScrollOf, rememberPageScroll, usePageImagesView } from '../pageImagesView';
import { observeShownRect } from '../shown-rect';
import { FoundPreview } from './FoundPreview';
import { JobList, timeOf } from './JobRow';
import { PageFind } from './PageFind';
import { PageImagesSave } from './PageImagesSave';

const P = STRINGS.pageImages;
/** One row's height in pixels: rows are one size, so scrolling never jumps. */
const ROW_HEIGHT = 60;
const JOBS_SHOWN = 5;
const SEEN = ['any', 'visible', 'hidden'] as const;

const formatName = (format: FoundImage['format']): string =>
  format === 'unknown' ? P.formats.unknown : TYPE_NAMES[format];

/** What the row calls an image: its file, or what the page says it shows. */
function nameOf({ url, alt }: FoundImage, n: number): string {
  const file = url.startsWith('http') ? originalName(url) : '';
  return file !== '' ? file : alt !== '' ? alt : P.unnamed(n);
}

function factsOf(image: FoundImage): string[] {
  const { width, height, format, sources, hidden, others, host, tooLarge } = image;
  return [
    ...(tooLarge === true ? [P.tooLarge] : []),
    width === undefined || height === undefined ? P.sizeUnknown : P.size(width, height),
    formatName(format),
    ...sources.map((source) => P.sources[source]),
    ...(hidden ? [P.hidden] : []),
    ...(others.length > 0 ? [P.more(others.length)] : []),
    host ?? P.inPage,
  ];
}

/** Which part of the page the list is of, and how far it was scrolled first (F10). */
function withinLines({ within: { by, name = '', matched = 0 }, scrolled }: PageScan): string[] {
  return [
    ...(by === 'element' ? [P.within.element(name)] : []),
    ...(by === 'area' ? [P.within.area] : []),
    ...(by === 'selector' ? [P.within.selector(matched)] : []),
    ...(scrolled === null
      ? []
      : scrolled.ended === 'nothing'
        ? [P.scrollEnds.nothing]
        : [`${P.scrolled(scrolled.screens)}, ${P.scrollEnds[scrolled.ended]}`]),
  ];
}

/** What a scan didn't reach: said, never left for the user to find out (F10). */
function coverageLines({ elements, total, ended, frames, canvases, closed }: ScanCoverage) {
  return [
    ...(ended === 'time' ? [P.timeUp(elements, total)] : []),
    ...(ended === 'images' ? [P.tooMany(SCAN_IMAGES_MAX)] : []),
    ...(frames > 0 ? [P.frames(frames)] : []),
    ...(canvases > 0 ? [P.canvases(canvases)] : []),
    ...(closed > 0 ? [P.closed(closed)] : []),
  ];
}

/** One of a few values, or any; values are chosen by number, because a page's can be anything. */
function Pick<T>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: T | null;
  options: readonly (readonly [T, string])[];
  onPick(value: T | null): void;
}) {
  return (
    <label className="browse__field">
      {label}
      <select
        value={String(options.findIndex(([one]) => one === value))}
        onChange={(event) => onPick(options[Number(event.target.value)]?.[0] ?? null)}
      >
        <option value="-1">{P.any}</option>
        {options.map(([, text], at) => (
          <option key={at} value={String(at)}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function PixelField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange(value: number): void;
}) {
  return (
    <label className="browse__field">
      {label}
      <input
        type="number"
        min={0}
        value={value === 0 ? '' : String(value)}
        onChange={(event) => {
          const n = Math.round(Number(event.target.value));
          onChange(Number.isFinite(n) && n > 0 ? n : 0);
        }}
      />
    </label>
  );
}

function Filters({
  images,
  filters,
  unfolded,
  onFold,
  onChange,
}: {
  images: readonly FoundImage[];
  filters: FoundFilters;
  unfolded: boolean;
  onFold(unfolded: boolean): void;
  onChange(filters: FoundFilters): void;
}) {
  const facets = useMemo(() => facetsOfFound(images), [images]);
  const on = foundFiltersOn(filters);
  const counted = (name: string, n: number): string => `${name} (${n.toLocaleString()})`;
  const set = <K extends keyof FoundFilters>(key: K, value: FoundFilters[K]): void =>
    onChange({ ...filters, [key]: value });
  return (
    <details
      className="browse__filters"
      open={unfolded}
      onToggle={(event) => onFold(event.currentTarget.open)}
    >
      <summary>{P.filters(on)}</summary>
      <Pick
        label={P.format}
        value={filters.format}
        options={facets.formats.map(([one, n]) => [one, counted(formatName(one), n)] as const)}
        onPick={(value) => set('format', value)}
      />
      <Pick
        label={P.source}
        value={filters.source}
        options={facets.sources.map(([one, n]) => [one, counted(P.sources[one], n)] as const)}
        onPick={(value) => set('source', value)}
      />
      <Pick
        label={P.host}
        value={filters.host}
        options={facets.hosts.map(
          ([one, n]) => [one, counted(one === '' ? P.ownPage : one, n)] as const,
        )}
        onPick={(value) => set('host', value)}
      />
      <label className="browse__field">
        {P.seen}
        <select
          value={filters.seen}
          onChange={(event) => set('seen', SEEN.find((one) => one === event.target.value) ?? 'any')}
        >
          {SEEN.map((one) => (
            <option key={one} value={one}>
              {P.seenOptions[one]}
            </option>
          ))}
        </select>
      </label>
      <PixelField
        label={P.minWidth}
        value={filters.minWidth}
        onChange={(value) => set('minWidth', value)}
      />
      <PixelField
        label={P.minHeight}
        value={filters.minHeight}
        onChange={(value) => set('minHeight', value)}
      />
      {on > 0 ? (
        <button type="button" onClick={() => onChange(NO_FOUND_FILTERS)}>
          {P.clear}
        </button>
      ) : null}
    </details>
  );
}

/** "Measure sizes: N requests" (F10): only on request, and only what can be read. */
function Measure({
  pages,
  scan,
  unknown,
}: {
  pages: CatalogTools['pages'];
  scan: PageScan;
  unknown: readonly FoundImage[];
}) {
  const { tabId, measuring, origin } = scan;
  if (measuring !== null) {
    return (
      <div className="browse__selection">
        <span role="status">{P.measuring(measuring.done, measuring.of)}</span>
        <button type="button" onClick={() => pages.stopMeasuring(tabId)}>
          {P.stopMeasuring}
        </button>
      </div>
    );
  }
  const able = unknown.filter((image) => image.tooLarge !== true && pages.canRead(image, origin));
  const requests = able.filter(({ url }) => url.startsWith('http')).length;
  const rest = unknown.filter(({ url }) => url.startsWith('http')).length - requests;
  return (
    <>
      {able.length === 0 ? null : (
        <p>
          <button
            type="button"
            onClick={() => void pages.measure(tabId, new Set(able.map(({ key }) => key)))}
          >
            {P.measure(requests)}
          </button>
        </p>
      )}
      {rest === 0 ? null : <p className="panel__muted">{P.notMeasurable(rest)}</p>}
    </>
  );
}

function Rows({
  scan,
  shown,
  numbers,
  selected,
  onToggle,
}: {
  scan: PageScan;
  shown: readonly FoundImage[];
  /** Each image's place in the page's order, from 1. */
  numbers: ReadonlyMap<string, number>;
  selected: ReadonlySet<string>;
  onToggle(key: string): void;
}) {
  const { tabId, origin } = scan;
  const scroller = useRef<HTMLDivElement>(null);
  // The build has no React Compiler, which is what this warning is about (§2, D3).
  // eslint-disable-next-line react-hooks/incompatible-library
  const rows = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    observeElementRect: observeShownRect,
    estimateSize: () => ROW_HEIGHT,
    overscan: 4,
    initialOffset: pageScrollOf(tabId),
  });
  return (
    <div
      ref={scroller}
      className="browse__scroll"
      onScroll={(event) => {
        rememberPageScroll(tabId, event.currentTarget.scrollTop);
        // Previews wait until the list has been still for a moment (§9.8).
        imageQueue.scrolled();
      }}
    >
      <ul className="browse__rows" style={{ height: rows.getTotalSize() }} aria-label={P.list}>
        {rows.getVirtualItems().map((row) => {
          const image = shown[row.index];
          if (image === undefined) return null;
          const name = nameOf(image, numbers.get(image.key) ?? 0);
          return (
            <li
              key={image.key}
              className="browse__row"
              style={{ height: ROW_HEIGHT, transform: `translateY(${row.start}px)` }}
              title={image.url.startsWith('http') ? image.url : undefined}
            >
              <input
                type="checkbox"
                aria-label={P.select(name)}
                checked={selected.has(image.key)}
                disabled={image.tooLarge === true}
                onChange={() => onToggle(image.key)}
              />
              <FoundPreview key={`${scan.at} ${image.key}`} image={image} origin={origin} />
              <div className="browse__text">
                <span className="found__name">{name}</span>
                <span className="browse__facts panel__muted">{factsOf(image).join(' · ')}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FoundList({ tools, scan }: { tools: CatalogTools; scan: PageScan }) {
  const { images } = scan;
  const [view, setView] = usePageImagesView(scan.tabId);
  const { filters, selected, saving, unsized: withUnsized } = view;
  const { images: matching, unsized } = useMemo(
    () => filterFound(images, filters),
    [images, filters],
  );
  const shown = useMemo(
    () => (withUnsized && unsized.length > 0 ? [...matching, ...unsized] : matching),
    [matching, unsized, withUnsized],
  );
  const numbers = useMemo(() => new Map(images.map(({ key }, at) => [key, at + 1])), [images]);
  const chosen = useMemo(
    () => images.filter(({ key, tooLarge }) => selected.has(key) && tooLarge !== true),
    [images, selected],
  );
  const unknown = useMemo(
    () => [...matching, ...unsized].filter(({ width }) => width === undefined),
    [matching, unsized],
  );
  const add = (some: readonly FoundImage[]): void =>
    setView({
      selected: new Set([
        ...selected,
        ...some.filter(({ tooLarge }) => tooLarge !== true).map(({ key }) => key),
      ]),
    });
  const toggle = (key: string): void => {
    const next = new Set(selected);
    if (!next.delete(key)) next.add(key);
    setView({ selected: next });
  };
  const done = scan.state === 'done';
  return (
    <>
      <Filters
        images={images}
        filters={filters}
        unfolded={view.filtersOpen}
        onFold={(filtersOpen) => setView({ filtersOpen })}
        onChange={(next) => setView({ filters: next })}
      />
      {/* The whole number is said above already. */}
      <p role="status">
        {foundFiltersOn(filters) === 0 ? '' : P.shown(shown.length, images.length)}
      </p>
      {unsized.length === 0 ? null : (
        <>
          <p>{P.unsized(unsized.length)}</p>
          <label className="browse__check">
            <input
              type="checkbox"
              checked={withUnsized}
              onChange={(event) => setView({ unsized: event.target.checked })}
            />{' '}
            {P.showUnsized}
          </label>
        </>
      )}
      {done && unknown.length > 0 ? (
        <Measure pages={tools.pages} scan={scan} unknown={unknown} />
      ) : null}
      <div className="browse__selection">
        <span>{P.selected(chosen.length)}</span>
        {shown.length === images.length ? null : (
          <button type="button" disabled={shown.length === 0} onClick={() => add(shown)}>
            {P.selectShown(shown.length)}
          </button>
        )}
        <button type="button" onClick={() => add(images)}>
          {P.selectAll}
        </button>
        <button
          type="button"
          disabled={selected.size === 0}
          onClick={() => setView({ selected: new Set() })}
        >
          {P.selectNone}
        </button>
      </div>
      <PageImagesSave
        tools={tools}
        scan={scan}
        chosen={chosen}
        open={saving}
        onOpen={(open) => setView({ saving: open })}
      />
      {shown.length === 0 ? (
        <p>{P.noneMatch}</p>
      ) : (
        <Rows scan={scan} shown={shown} numbers={numbers} selected={selected} onToggle={toggle} />
      )}
    </>
  );
}

function ScanResult({ tools, scan }: { tools: CatalogTools; scan: PageScan }) {
  const { state, why = 'no-answer', url, title, at, images, coverage, changed, within } = scan;
  if (state === 'failed') return <p role="status">{P.failures[why]}</p>;
  const lines = [
    ...withinLines(scan),
    ...(coverage === null ? (state === 'done' ? [P.cutShort] : []) : coverageLines(coverage)),
  ];
  return (
    <>
      {/* The list is of this page at this time, whatever the tab shows now (F10). */}
      {url === '' ? null : (
        <p className="found__page panel__muted">{P.of(title, url, timeOf(at))}</p>
      )}
      {changed ? (
        <p className="browse__banner" role="status">
          {P.changed}
        </p>
      ) : null}
      <p role="status">
        {state === 'scanning'
          ? P.scanning(images.length)
          : images.length > 0
            ? P.found(images.length)
            : within.by === 'page'
              ? P.none
              : P.noneThere}
      </p>
      {lines.length === 0 ? null : (
        <ul className="panel__list">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {images.length === 0 ? null : <FoundList tools={tools} scan={scan} />}
    </>
  );
}

/** The jobs that save images of these sites' pages, newest first (§5.7). */
function usePageJobs(tools: CatalogTools, hosts: string): JobRecord[] {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  useEffect(() => {
    let live = true;
    const refresh = (): void => {
      void Promise.all(hosts.split(' ').map((host) => jobsOfStore(tools.db, host))).then(
        (found) => {
          if (!live) return;
          setJobs(
            found
              .flat()
              .filter(({ type }) => type === 'page-images')
              .sort((a, b) => b.createdAt - a.createdAt)
              .slice(0, JOBS_SHOWN),
          );
        },
        () => undefined,
      );
    };
    refresh();
    const stop = tools.engine.follow(refresh);
    return () => {
      live = false;
      stop();
    };
  }, [tools, hosts]);
  return jobs;
}

function Section({ tools, tabId, origin }: { tools: CatalogTools; tabId: number; origin: string }) {
  const { pages } = tools;
  const scan = useSyncExternalStore(pages.follow, () => pages.of(tabId));
  // The list may still be of the site the tab was on before: its jobs belong to it.
  const from = scan === null || scan.origin === '' ? origin : scan.origin;
  const jobs = usePageJobs(tools, [...new Set([origin, from])].map(hostOf).join(' '));
  return (
    <section className="found card" aria-label={P.heading}>
      <h2 className="panel__heading">{P.heading}</h2>
      <p className="panel__muted">{P.intro}</p>
      <PageFind pages={pages} shots={tools.shots} tabId={tabId} scan={scan} />
      {scan === null ? null : <ScanResult tools={tools} scan={scan} />}
      <JobList jobs={jobs} tools={tools} />
    </section>
  );
}

const hostOf = (origin: string): string => new URL(origin).host;

export function PageImagesSection({ tabId, origin }: { tabId: number; origin: string }) {
  const tools = use(CatalogContext);
  // A file from the disk has no site.
  if (tools === null || !/^https?:/.test(origin)) return null;
  return <Section tools={tools} tabId={tabId} origin={origin} />;
}
