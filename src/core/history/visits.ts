// What changed in a store between visits (SRS F13 "Theme, apps", F4 "Change tracking", F15; docs/
// DESIGN.md §7.6): its theme, the apps its pages show and what it says of itself. A visit seldom sees
// everything: `/meta.json` can fail, and each page shows its own apps. So each fact is held against
// the latest earlier visit that had it, not simply against the visit before.
import {
  pageAppChanges,
  sureApps,
  type AppFindings,
  type AppReading,
} from '../fingerprints/findings';
import type { FingerprintList } from '../fingerprints/list';
import type { ProbeTheme } from '../page/probe-result';
import type { StoreProfile } from '../shopify/profile';

/** A saved visit, or several that found the same (R236). */
export interface ComparedVisit {
  id: string;
  /** When it first found this, and the latest visit that found the same. */
  firstAt: number;
  lastAt: number;
  profile: StoreProfile;
  apps?: AppFindings;
}

/**
 * What a store says of itself. The market, its currency and the language are left out: they are the
 * visitor's, and change with the page they came to.
 */
const FACTS = [
  'productCount',
  'collectionCount',
  'name',
  'domain',
  'myshopifyDomain',
  'country',
  'baseCurrency',
] as const;
export type VisitFact = (typeof FACTS)[number];

/** `since`: the last visit that still saw it the other way. When in between it changed isn't known. */
export type VisitChange = { since: number } & (
  | { kind: 'theme'; before: ProbeTheme; after: ProbeTheme }
  /** High and Medium matches only (F4). */
  | { kind: 'app'; name: string; seen: boolean }
  | { kind: 'fact'; fact: VisitFact; before: string | number; after: string | number }
);

/** A theme the visitor was previewing isn't the store's own. */
const isPreview = ({ role }: ProbeTheme): boolean =>
  role === 'unpublished' || role === 'development';

/** Another theme, another version of it, or another name. */
const themeDiffers = (a: ProbeTheme, b: ProbeTheme): boolean =>
  (a.id !== undefined && b.id !== undefined && a.id !== b.id) ||
  (['name', 'schemaName', 'schemaVersion'] as const).some(
    // A value only one page gave isn't a change.
    (key) => a[key] !== undefined && b[key] !== undefined && a[key] !== b[key],
  );

/** The same page read the same way; null for a page kept without its address (R344). */
const pageKey = ({ on, from, path }: AppReading): string | null =>
  path === undefined ? null : `${on} ${from} ${path}`;

/** The apps that came and went, visit by visit. */
class AppsSeen {
  /** The latest reading of each page. */
  private readonly pages = new Map<string, { reading: AppReading; at: number }>();
  /** When each app was last seen, on any page. */
  private readonly shown = new Map<string, number>();
  /** Said to be gone already, and when a page was last looked at without it. */
  private readonly gone = new Map<string, number>();

  constructor(private readonly context: { origin: string; list: FingerprintList }) {}

  add({ apps, firstAt }: ComparedVisit): { id: string; seen: boolean; since: number }[] {
    // A page can be read while its visit is still being saved.
    const readings = (apps?.pages ?? []).map((reading) => ({
      reading,
      at: Math.max(reading.at, firstAt),
    }));
    const here = new Map<string, number>();
    for (const { reading, at } of readings) {
      for (const id of sureApps(reading.signals, this.context))
        here.set(id, Math.max(at, here.get(id) ?? 0));
    }
    const came = new Map<string, number>();
    const left = new Map<string, number>();
    for (const [id, since] of this.gone) if (here.has(id)) came.set(id, since);
    for (const { reading, at } of readings) {
      const key = pageKey(reading);
      if (key === null) continue;
      const earlier = this.pages.get(key);
      this.pages.set(key, { reading, at });
      if (earlier === undefined) continue;
      const { added, gone } = pageAppChanges(earlier.reading, reading, this.context);
      for (const id of added) {
        // Seen before on another page, and never missed there: it only came to this one.
        if (!this.shown.has(id)) came.set(id, Math.max(earlier.at, came.get(id) ?? 0));
      }
      for (const id of gone) {
        if (here.has(id) || this.gone.has(id)) continue;
        left.set(id, this.shown.get(id) ?? earlier.at);
        this.gone.set(id, at);
      }
    }
    for (const [id, at] of here) {
      this.shown.set(id, at);
      this.gone.delete(id);
    }
    return [
      ...[...came].map(([id, since]) => ({ id, seen: true, since })),
      ...[...left].map(([id, since]) => ({ id, seen: false, since })),
    ];
  }
}

/**
 * What each visit found changed, by its id; a visit that found nothing changed isn't in it. `visits`:
 * one store's, oldest first. Apps are matched with the list in use, whatever list named them at the
 * time, so an update of the list never looks like a change of the store (F15).
 */
export function visitChanges(
  visits: readonly ComparedVisit[],
  context: { origin: string; list: FingerprintList },
): Map<string, VisitChange[]> {
  const names = new Map(context.list.apps.map(({ id, name }) => [id, name]));
  const apps = new AppsSeen(context);
  const facts = new Map<VisitFact, { value: string | number; at: number }>();
  let theme: { value: ProbeTheme; at: number } | null = null;
  const found = new Map<string, VisitChange[]>();
  for (const visit of visits) {
    const { profile, lastAt } = visit;
    const changes: VisitChange[] = [];
    const now = profile.theme?.value;
    if (now !== undefined && !isPreview(now)) {
      if (theme !== null && themeDiffers(theme.value, now)) {
        changes.push({ kind: 'theme', before: theme.value, after: now, since: theme.at });
      }
      theme = { value: now, at: lastAt };
    }
    const moved = apps.add(visit).map(({ id, seen, since }) => ({
      kind: 'app' as const,
      name: names.get(id) ?? id,
      seen,
      since,
    }));
    changes.push(...moved.sort((a, b) => a.name.localeCompare(b.name, 'en')));
    for (const fact of FACTS) {
      const value = profile[fact]?.value;
      if (value === undefined) continue;
      const before = facts.get(fact);
      if (before !== undefined && before.value !== value) {
        changes.push({ kind: 'fact', fact, before: before.value, after: value, since: before.at });
      }
      facts.set(fact, { value, at: lastAt });
    }
    if (changes.length > 0) found.set(visit.id, changes);
  }
  return found;
}
