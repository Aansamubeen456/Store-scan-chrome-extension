// What a store page showed of its apps (SRS F4), as the panel accepts it. The page owns the world
// it was read in, so types, lengths and list sizes are checked again here (docs/DESIGN.md §4.4).
import { APP_ADDRESSES_MAX, PROBE_STRING_MAX } from '../../shared/limits';

export interface AppSignals {
  origin: string;
  scripts: string[];
  others: string[];
  scriptTags: string[];
  globals: string[];
  markers: string[];
  /** The store's own product and collection pages the page links to: where signal 7 looks next. */
  links: string[];
  /** A cap or the time budget cut the reading short. */
  truncated: boolean;
}

/** What was asked for: names a page can't add to. */
export interface AppQuestions {
  globals: readonly string[];
  markers: readonly string[];
}

const ADDRESS = /^https?:\/\/[^/\s?#]+\/[^\s?#]*$/;

const strings = (value: unknown, valid: (item: string) => boolean): string[] | null =>
  Array.isArray(value)
    ? [
        ...new Set(
          value
            .slice(0, APP_ADDRESSES_MAX)
            .filter(
              (item): item is string =>
                typeof item === 'string' && item.length <= PROBE_STRING_MAX && valid(item),
            ),
        ),
      ]
    : null;

/** The reading, or null when it isn't one. */
export function parseAppSignals(value: unknown, asked: AppQuestions): AppSignals | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (raw.v !== 1 || typeof raw.origin !== 'string' || raw.origin === '') return null;
  const isAddress = (item: string): boolean => ADDRESS.test(item);
  const scripts = strings(raw.scripts, isAddress);
  const others = strings(raw.others, isAddress);
  const scriptTags = strings(raw.scriptTags, isAddress);
  const globals = strings(raw.globals, (item) => asked.globals.includes(item));
  const markers = strings(raw.markers, (item) => asked.markers.includes(item));
  const links = strings(raw.links, isAddress);
  if (!scripts || !others || !scriptTags || !globals || !markers || !links) return null;
  return {
    origin: raw.origin,
    scripts,
    others,
    scriptTags,
    globals,
    markers,
    links,
    truncated: raw.truncated === true,
  };
}

/**
 * Two looks at one page, together: what either found counts. A script can be gone from the page by
 * the second look, and an app that loads late is only in it.
 */
export function mergeSignals(first: AppSignals, second: AppSignals): AppSignals {
  const both = (a: string[], b: string[]): string[] => [...new Set([...a, ...b])];
  return {
    origin: first.origin,
    scripts: both(first.scripts, second.scripts),
    others: both(first.others, second.others),
    scriptTags: both(first.scriptTags, second.scriptTags),
    globals: both(first.globals, second.globals),
    markers: both(first.markers, second.markers),
    links: both(first.links, second.links),
    truncated: first.truncated || second.truncated,
  };
}
