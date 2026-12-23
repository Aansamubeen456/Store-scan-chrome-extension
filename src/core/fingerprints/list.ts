// Our app and theme list (SRS F15, F3): the bundled copy, and signed updates (update.ts). Every copy is
// read through `readFingerprintList`, the same checks the publishing script runs (DESIGN §11.5):
// a schema check, caps on entries and text, and links only to `themes.shopify.com` — any other
// link is dropped, the entry kept. The file is data only: names, numbers, dates, links and plain
// text to look for (app-entry.ts).
import {
  FINGERPRINT_APPS_MAX,
  FINGERPRINT_PATTERNS_MAX,
  FINGERPRINT_QUESTIONS_MAX,
  FINGERPRINT_TEXT_MAX,
  FINGERPRINT_THEMES_MAX,
} from '../../shared/limits';
import {
  APP_CATEGORIES,
  isAddressPattern,
  isExtensionPattern,
  isGlobalName,
  isMarker,
  type AppCategory,
  type AppEntry,
  type AppPatterns,
} from './app-entry';
import { compareVersions, isDottedVersion } from './version';

/** A Theme Store theme (F3 "our theme list"). */
export interface ThemeEntry {
  themeStoreId: number;
  /** The `schema_name` seen next to this id on a store: the evidence the entry rests on. */
  schemaName: string;
  /** The official name and developer, as the Theme Store page shows them. */
  name: string;
  developer: string;
  /** The Theme Store page; absent when the file's link wasn't one we allow. */
  url?: string;
  latestVersion: string;
  /** The day we read the Theme Store page, `YYYY-MM-DD`. */
  checkedAt: string;
}

export interface FingerprintList {
  /** Grows with every published list; an older one never replaces a newer one (F15). */
  version: number;
  publishedAt: string;
  compatibleExtensionVersions: { min: string; max?: string };
  apps: AppEntry[];
  themes: ThemeEntry[];
}

export type ListReading =
  | { kind: 'ok'; list: FingerprintList; droppedLinks: number }
  | { kind: 'rejected'; reason: 'shape' | 'too-many' | 'too-long' | 'duplicate' };

/** Used when no copy can be read: no theme is matched, so no official name is claimed (F3). */
export const EMPTY_LIST: FingerprintList = {
  version: 0,
  publishedAt: '1970-01-01',
  compatibleExtensionVersions: { min: '0.0.0' },
  apps: [],
  themes: [],
};

type Bag = Record<string, unknown>;

const isBag = (value: unknown): value is Bag =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day in `YYYY-MM-DD`. */
const isDay = (value: unknown): value is string =>
  typeof value === 'string' &&
  DAY.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

class Rejected extends Error {
  constructor(readonly reason: Exclude<ListReading, { kind: 'ok' }>['reason']) {
    super(reason);
  }
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Rejected('shape');
  if (value.length > FINGERPRINT_TEXT_MAX) throw new Rejected('too-long');
  return value;
}

function version(value: unknown): string {
  const read = text(value);
  if (!isDottedVersion(read)) throw new Rejected('shape');
  return read;
}

/** Only `https://` on exactly this host, with nothing that could hide another one. */
function linkTo(host: string, value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > FINGERPRINT_TEXT_MAX) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  const plain = url.protocol === 'https:' && url.username === '' && url.password === '';
  return plain && url.host === host ? url.href : undefined;
}

function readTheme(value: unknown, dropped: { links: number }): ThemeEntry {
  if (!isBag(value)) throw new Rejected('shape');
  const id = value.themeStoreId;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    throw new Rejected('shape');
  }
  if (!isDay(value.checkedAt)) throw new Rejected('shape');
  const entry: ThemeEntry = {
    themeStoreId: id,
    schemaName: text(value.schemaName),
    name: text(value.name),
    developer: text(value.developer),
    latestVersion: version(value.latestVersion),
    checkedAt: value.checkedAt,
  };
  if (value.url !== undefined) {
    const url = linkTo('themes.shopify.com', value.url);
    if (url === undefined) dropped.links += 1;
    else entry.url = url;
  }
  return entry;
}

const APP_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** One kind of pattern; a kind the entry leaves out is empty. */
function readPatterns(value: unknown, valid: (item: string) => boolean): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Rejected('shape');
  if (value.length > FINGERPRINT_PATTERNS_MAX) throw new Rejected('too-many');
  return value.map((item) => {
    const read = text(item);
    if (!valid(read)) throw new Rejected('shape');
    return read;
  });
}

function readApp(value: unknown, dropped: { links: number }): AppEntry {
  if (!isBag(value) || !isBag(value.patterns) || !isDay(value.checkedAt)) {
    throw new Rejected('shape');
  }
  const id = text(value.id);
  if (!APP_ID.test(id)) throw new Rejected('shape');
  const patterns: AppPatterns = {
    addresses: readPatterns(value.patterns.addresses, isAddressPattern),
    extensions: readPatterns(value.patterns.extensions, isExtensionPattern),
    globals: readPatterns(value.patterns.globals, isGlobalName),
    markers: readPatterns(value.patterns.markers, isMarker),
  };
  // An entry nothing can match is a mistake in the file.
  if (Object.values(patterns).every((kind) => kind.length === 0)) throw new Rejected('shape');
  const category = text(value.category) as AppCategory;
  const entry: AppEntry = {
    id,
    name: text(value.name),
    maker: text(value.maker),
    category: APP_CATEGORIES.includes(category) ? category : 'other',
    byShopify: value.byShopify === true,
    patterns,
    checkedAt: value.checkedAt,
  };
  if (value.url !== undefined) {
    const url = linkTo('apps.shopify.com', value.url);
    if (url === undefined) dropped.links += 1;
    else entry.url = url;
  }
  return entry;
}

/** What decides whether a list may be used at all, before its content is read (F15). */
export type ListHeader = Pick<FingerprintList, 'version' | 'compatibleExtensionVersions'>;

function readHeader(value: Bag): ListHeader {
  const { version: listVersion, compatibleExtensionVersions: range } = value;
  if (typeof listVersion !== 'number' || !Number.isSafeInteger(listVersion) || listVersion < 1) {
    throw new Rejected('shape');
  }
  if (!isBag(range)) throw new Rejected('shape');
  const compatible: FingerprintList['compatibleExtensionVersions'] = { min: version(range.min) };
  if (range.max !== undefined) compatible.max = version(range.max);
  return { version: listVersion, compatibleExtensionVersions: compatible };
}

export function readListHeader(value: unknown): ListHeader | null {
  try {
    return isBag(value) ? readHeader(value) : null;
  } catch (error) {
    if (error instanceof Rejected) return null;
    throw error;
  }
}

export function readFingerprintList(value: unknown): ListReading {
  try {
    if (!isBag(value)) throw new Rejected('shape');
    const header = readHeader(value);
    const { publishedAt } = value;
    if (!isDay(publishedAt)) throw new Rejected('shape');
    if (!Array.isArray(value.apps) || !Array.isArray(value.themes)) throw new Rejected('shape');
    if (value.apps.length > FINGERPRINT_APPS_MAX || value.themes.length > FINGERPRINT_THEMES_MAX) {
      throw new Rejected('too-many');
    }

    const dropped = { links: 0 };
    const apps = value.apps.map((app) => readApp(app, dropped));
    if (new Set(apps.map((app) => app.id)).size !== apps.length) throw new Rejected('duplicate');
    for (const kind of ['globals', 'markers'] as const) {
      const asked = new Set(apps.flatMap((app) => app.patterns[kind]));
      if (asked.size > FINGERPRINT_QUESTIONS_MAX) throw new Rejected('too-many');
    }
    const themes = value.themes.map((theme) => readTheme(theme, dropped));
    if (new Set(themes.map((theme) => theme.themeStoreId)).size !== themes.length) {
      throw new Rejected('duplicate');
    }
    const list: FingerprintList = {
      ...header,
      publishedAt,
      apps,
      themes,
    };
    return { kind: 'ok', list, droppedLinks: dropped.links };
  } catch (error) {
    if (error instanceof Rejected) return { kind: 'rejected', reason: error.reason };
    throw error;
  }
}

/** Whether this extension version may use the list (F15 version rules). */
export function worksWith(list: ListHeader, extensionVersion: string): boolean {
  const { min, max } = list.compatibleExtensionVersions;
  const fromMin = compareVersions(extensionVersion, min);
  if (fromMin === null || fromMin < 0) return false;
  if (max === undefined) return true;
  const toMax = compareVersions(extensionVersion, max);
  return toMax !== null && toMax <= 0;
}

export const findTheme = (list: FingerprintList, themeStoreId: number): ThemeEntry | undefined =>
  list.themes.find((theme) => theme.themeStoreId === themeStoreId);

/** Whether a theme in our list reports this `schema_name` (F3 "Renamed copy"). */
export const listsSchemaName = (list: FingerprintList, schemaName: string): boolean =>
  list.themes.some((theme) => theme.schemaName === schemaName);
