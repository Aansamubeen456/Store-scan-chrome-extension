// What a look for a store's apps leaves in history (SRS F4 "Change tracking", F13; docs/DESIGN.md
// §7.2, V364): the raw signals of each page, so two visits can be matched again with one app list
// (F15), and the apps they showed then. Kept with the visit's profile snapshot.
//
// A snapshot stands for what the store showed from its first visit to its last. So a page read again
// takes the place of its earlier reading as long as it shows the same apps; once it doesn't, a new
// snapshot starts.
import { APP_PAGES_SAVED_MAX } from '../../shared/limits';
import type { FingerprintList } from './list';
import { detectApps, lastingAddress, type Confidence, type Evidence } from './match';
import { pageKindOf, type PageKind } from './other-pages';
import type { AppQuestions, AppSignals } from './signals';

/** One page as it was read. */
export interface AppReading {
  on: PageKind;
  /** Left out for any other page: the address of an account or order page is the visitor's. */
  path?: string;
  /** `open`: the live page. `html`: another page's HTML, where nothing ran (F4 signal 7). */
  from: 'open' | 'html';
  /** The first and the latest look at it. */
  firstAt: number;
  at: number;
  /** No automatic look was still to come: what is missing here was missing on the page. */
  settled: boolean;
  /** What the page could be asked: a later list may look for names this one didn't. */
  asked: { globals: string[]; markers: string[] };
  signals: Omit<AppSignals, 'origin' | 'links'>;
}

export interface SavedApp {
  id: string;
  name: string;
  confidence: Confidence;
  leftover: boolean;
  evidence: Pick<Evidence, 'kind' | 'value'>[];
}

export interface AppFindings {
  /** The app list that named them. */
  fingerprintVersion: number;
  apps: SavedApp[];
  pages: AppReading[];
}

/** A page's reading for history: without the store's own files, which no app list can name. */
export function readingOf(
  page: { path: string; root: string },
  signals: AppSignals,
  asked: AppQuestions,
  look: Pick<AppReading, 'from' | 'firstAt' | 'at' | 'settled'>,
): AppReading {
  const lasting = (addresses: readonly string[]): string[] => [
    ...new Set(addresses.flatMap((address) => lastingAddress(address, signals.origin) ?? [])),
  ];
  const on = pageKindOf(page.path, page.root) ?? 'other';
  return {
    on,
    ...(on === 'other' ? {} : { path: page.path }),
    ...look,
    // Names exist only where the page runs: in HTML their absence says nothing.
    asked: {
      globals: look.from === 'open' ? [...asked.globals] : [],
      markers: [...asked.markers],
    },
    signals: {
      scripts: lasting(signals.scripts),
      others: lasting(signals.others),
      scriptTags: lasting(signals.scriptTags),
      globals: signals.globals,
      markers: signals.markers,
      truncated: signals.truncated,
    },
  };
}

export interface FindingsContext {
  origin: string;
  list: FingerprintList;
  /** When the visit began: what was read since then is its own. */
  since: number;
}

type Signals = AppReading['signals'];

const appsOn = (signals: Signals, { origin, list }: Pick<FindingsContext, 'origin' | 'list'>) =>
  detectApps({ ...signals, origin, links: [] }, list).apps;

/** The same page read the same way. Pages without an address are the same only within one look. */
const samePage = (a: AppReading, b: AppReading): boolean =>
  a.on === b.on &&
  a.from === b.from &&
  (a.path === undefined ? a.firstAt === b.firstAt : a.path === b.path);

type MatchContext = Pick<FindingsContext, 'origin' | 'list'>;

/** The ids of a page's High and Medium apps, by the list in use (F15). */
export const sureApps = (signals: Signals, context: MatchContext): Set<string> =>
  new Set(
    appsOn(signals, context)
      .filter(({ confidence }) => confidence !== 'low')
      .map(({ app }) => app.id),
  );

/**
 * Which High and Medium apps came to a page or left it between two readings, both matched with the
 * list in use (F15) and only by what both were asked for. A reading that was cut short, or ended
 * before the second look, proves nothing missing.
 */
export function pageAppChanges(
  before: AppReading,
  now: AppReading,
  context: MatchContext,
): { added: string[]; gone: string[] } {
  const both = (kind: 'globals' | 'markers') => (reading: AppReading) =>
    reading.signals[kind].filter(
      (name) => before.asked[kind].includes(name) && now.asked[kind].includes(name),
    );
  const sure = (reading: AppReading): Set<string> =>
    sureApps(
      {
        ...reading.signals,
        globals: both('globals')(reading),
        markers: both('markers')(reading),
      },
      context,
    );
  const [then, today] = [sure(before), sure(now)];
  const whole = ({ settled, signals }: AppReading): boolean => settled && !signals.truncated;
  return {
    added: whole(before) ? [...today].filter((id) => !then.has(id)) : [],
    gone: whole(now) ? [...then].filter((id) => !today.has(id)) : [],
  };
}

function appsDiffer(before: AppReading, now: AppReading, context: FindingsContext): boolean {
  const { added, gone } = pageAppChanges(before, now, context);
  return added.length > 0 || gone.length > 0;
}

/** The apps all these pages showed, with the evidence for each. */
function appsOf(pages: readonly AppReading[], context: FindingsContext): SavedApp[] {
  const [first, ...rest] = pages.map(({ signals }) => ({
    ...signals,
    origin: context.origin,
    links: [],
  }));
  if (first === undefined) return [];
  // Which page showed what isn't kept with the app: it is in the readings beside it.
  const elsewhere = rest.map((signals) => ({ on: 'home' as const, signals }));
  return detectApps(first, context.list, elsewhere).apps.map(
    ({ app, confidence, leftover, evidence }) => ({
      id: app.id,
      name: app.name,
      confidence,
      leftover,
      evidence: evidence.map(({ kind, value }) => ({ kind, value })),
    }),
  );
}

/**
 * A snapshot's findings with this visit's readings added. `changed`: a page shows other apps than it
 * did on an earlier visit, so these findings are this visit's alone and belong to a new snapshot.
 */
export function addReadings(
  known: AppFindings | undefined,
  readings: readonly AppReading[],
  context: FindingsContext,
): { findings: AppFindings; changed: boolean } {
  const { list, since } = context;
  const before = known?.pages ?? [];
  // A page read on an earlier visit, still in the panel's memory, says nothing about this one.
  const fresh = readings.filter(({ at }) => at >= since);
  const pages = [...before];
  for (const reading of fresh) {
    const at = pages.findIndex((page) => samePage(page, reading));
    const earlier = pages[at];
    if (earlier === undefined) {
      // A page like one already held adds something only when it shows an app the others don't.
      const like = pages.some(({ on, from }) => on === reading.on && from === reading.from);
      const ids = new Set(appsOf(pages, context).map(({ id }) => id));
      const adds = !like || appsOn(reading.signals, context).some(({ app }) => !ids.has(app.id));
      if (adds && pages.length < APP_PAGES_SAVED_MAX) pages.push(reading);
      continue;
    }
    // The first look at a page opened again: the earlier one may hold apps this one still lacks.
    if (!reading.settled && reading.firstAt !== earlier.firstAt) continue;
    if (earlier.at < since && appsDiffer(earlier, reading, context)) {
      const own = before.filter((page) => page.firstAt >= since);
      const start = { fingerprintVersion: list.version, apps: [], pages: own };
      return { ...addReadings(start, fresh, context), changed: true };
    }
    pages[at] = reading;
  }
  return {
    findings: { fingerprintVersion: list.version, apps: appsOf(pages, context), pages },
    changed: false,
  };
}
