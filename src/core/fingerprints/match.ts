// Which apps in our list a store page shows, how sure that is, and why (SRS F4 "Matching",
// "Unknown"). Every match carries its evidence: the address, name or marker that matched.
import { APP_EVIDENCE_MAX } from '../../shared/limits';
import type { AppEntry } from './app-entry';
import type { FingerprintList } from './list';
import type { OtherPageKind } from './other-pages';
import type { AppQuestions, AppSignals } from './signals';

export type EvidenceKind = 'address' | 'extension' | 'script-tag' | 'global' | 'marker';

export interface Evidence {
  kind: EvidenceKind;
  /** What the page showed, without `https://`. */
  value: string;
  /** The other page of the store that showed it; absent for the page the user has open. */
  on?: OtherPageKind;
}

export type Confidence = 'high' | 'medium' | 'low';

export interface AppMatch {
  app: AppEntry;
  confidence: Confidence;
  /** Named only in Shopify's list of app scripts, which can still hold an app that was removed. */
  leftover: boolean;
  evidence: Evidence[];
}

/** Something an app may have added that our list doesn't know. */
export interface Unrecognised {
  /**
   * `app-pixel`: an app's tracking code in Shopify's sandbox. `custom-pixel`: code the store's
   * own people put there. Its address names neither the app nor its maker (R325).
   */
  kind: 'extension' | 'script-host' | 'app-pixel' | 'custom-pixel';
  /** An extension's handle, or its uuid when it shows none; a script's host; or a pixel's id. */
  name: string;
  /** One address that shows it, without `https://`. */
  example: string;
  /** The other page of the store that showed it; absent for the page the user has open. */
  on?: OtherPageKind;
}

/** Another page of the store, read for its apps (F4 signal 7). */
export interface PageRead {
  on: OtherPageKind;
  signals: AppSignals;
}

export interface AppDetection {
  apps: AppMatch[];
  unrecognised: Unrecognised[];
  truncated: boolean;
}

/** Every global name and marker the list needs looked for on the page. */
export function questionsOf(list: FingerprintList): AppQuestions {
  const all = (kind: 'globals' | 'markers'): string[] => [
    ...new Set(list.apps.flatMap((app) => app.patterns[kind])),
  ];
  return { globals: all('globals'), markers: all('markers') };
}

interface Address {
  /** Without its `https://`. */
  text: string;
  host: string;
  path: string[];
}

function addressOf(address: string): Address {
  const text = address.replace(/^https?:\/\//, '');
  const slash = text.indexOf('/');
  return {
    text,
    // A port doesn't change whose host it is.
    host: text.slice(0, slash).toLowerCase().replace(/:\d+$/, ''),
    path: text.slice(slash + 1).split('/'),
  };
}

function matchesAddress(pattern: Address, { host, path }: Address): boolean {
  const sameHost = pattern.host.startsWith('*.')
    ? host.endsWith(pattern.host.slice(1))
    : host === pattern.host;
  if (!sameHost) return false;
  // An empty last segment: the pattern ends in `/`, and takes everything below it.
  const below = pattern.path.at(-1) === '';
  const wanted = below ? pattern.path.slice(0, -1) : pattern.path;
  if (below ? path.length <= wanted.length : path.length !== wanted.length) return false;
  return wanted.every((segment, at) => segment === '*' || segment === path[at]);
}

export interface Extension {
  /** One uploaded version of the extension: its files on a page share it, the next version's don't. */
  uuid: string;
  /** Without the version number Shopify adds; null when there is only a version. */
  handle: string | null;
  file: string;
}

/** What follows the handle: a version number, and on some extensions a long hash after it. */
const VERSION = /-?\d[\d.]*(?:-[0-9a-f]{40,64})?$/;

const EXTENSION =
  /(?:^|\/)extensions\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/([^/]+)\/assets\/([^/]+)$/i;

/**
 * The theme app extension a file belongs to (F4 signal 2):
 * `…/extensions/<uuid>/<handle-or-version>/assets/<file>`, on Shopify's CDN or the store's own.
 */
export function extensionOf(address: string, storeHost: string): Extension | null {
  const { host, text } = addressOf(address);
  if (host !== 'cdn.shopify.com' && host !== storeHost) return null;
  const found = EXTENSION.exec(text);
  if (found === null) return null;
  const [, uuid = '', middle = '', file = ''] = found;
  const handle = middle.toLowerCase().replace(VERSION, '');
  return {
    uuid: uuid.toLowerCase(),
    handle: handle === '' ? null : handle,
    file: file.toLowerCase(),
  };
}

/** Hosts whose scripts are Shopify's own, never an app's. */
const SHOPIFY_HOSTS = [
  'shopify.com',
  'shopifycdn.com',
  'shopifysvc.com',
  'myshopify.com',
  'shop.app',
];

const isShopifyHost = (host: string): boolean =>
  SHOPIFY_HOSTS.some((own) => host === own || host.endsWith(`.${own}`));

const withoutWww = (host: string): string => host.replace(/^www\./, '');

/**
 * Shopify's pixel sandbox (F4 signal 6), on the store's own host. What follows the id and its
 * version holds the address of the page the user is on, so it isn't kept.
 */
const PIXEL = /^[^/]+\/web-pixels@[^/]+\/(app\/|custom\/)?(web-pixel-(?!shopify-)[\w-]+)@[^/]+/;

/**
 * What of an address a later app list could still be matched with: all of it, except on the store's
 * own host. There only extension files and pixels are an app's; the rest is the store's.
 */
export function lastingAddress(address: string, origin: string): string | null {
  const storeHost = addressOf(`${origin}/`).host;
  const { host, text } = addressOf(address);
  if (withoutWww(host) !== withoutWww(storeHost)) return address;
  if (extensionOf(address, storeHost) !== null) return address;
  const pixel = PIXEL.exec(text)?.[0];
  return pixel === undefined ? null : address.slice(0, address.indexOf('://') + 3) + pixel;
}

function confidenceOf(evidence: readonly Evidence[]): {
  confidence: Confidence;
  leftover: boolean;
} {
  const kinds = new Set(evidence.map(({ kind }) => kind));
  const inPage = kinds.has('address');
  const listed = kinds.has('script-tag');
  // A script on the page and the same script in Shopify's list are one signal, not two: Shopify
  // goes on loading a removed app's script as long as it is listed.
  const signals =
    Number(inPage || listed) +
    Number(kinds.has('extension')) +
    Number(kinds.has('global')) +
    Number(kinds.has('marker'));
  if (signals >= 2) return { confidence: 'high', leftover: false };
  if (inPage || kinds.has('extension')) return { confidence: 'medium', leftover: false };
  if (listed) return { confidence: 'medium', leftover: true };
  // A name or an element alone may be code a removed app left in the theme.
  return { confidence: 'low', leftover: false };
}

const ORDER: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };

/** `elsewhere`: the store's other pages that were read; the page the user has open comes first. */
export function detectApps(
  signals: AppSignals,
  list: FingerprintList,
  elsewhere: readonly PageRead[] = [],
): AppDetection {
  const storeHost = addressOf(`${signals.origin}/`).host;
  const pages: { on?: OtherPageKind; signals: AppSignals }[] = [{ signals }, ...elsewhere];
  const read = (kind: 'scripts' | 'others' | 'scriptTags') =>
    pages.flatMap(({ on, signals: shown }) =>
      shown[kind].map((address) => ({
        ...addressOf(address),
        extension: extensionOf(address, storeHost),
        known: false,
        // Spread into what is shown, so the open page's evidence carries no `on` at all.
        where: on === undefined ? {} : { on },
      })),
    );
  const scripts = read('scripts');
  const others = read('others');
  const scriptTags = read('scriptTags');
  const loaded = [...scripts, ...others];

  const apps: AppMatch[] = [];
  for (const app of list.apps) {
    const evidence: Evidence[] = [];
    const note = (kind: EvidenceKind, value: string, where: { on?: OtherPageKind }): void => {
      const same = evidence.filter((one) => one.kind === kind);
      if (same.length < APP_EVIDENCE_MAX && !same.some((one) => one.value === value)) {
        evidence.push({ kind, value, ...where });
      }
    };
    const patterns = app.patterns.addresses.map((pattern) => addressOf(pattern));
    const named = new Set(app.patterns.extensions);
    for (const address of loaded) {
      if (patterns.some((pattern) => matchesAddress(pattern, address))) {
        address.known = true;
        note('address', address.text, address.where);
      }
      const { extension } = address;
      if (extension === null) continue;
      if (named.has(extension.file) || (extension.handle !== null && named.has(extension.handle))) {
        address.known = true;
        note('extension', address.text, address.where);
      }
    }
    for (const address of scriptTags) {
      if (patterns.some((pattern) => matchesAddress(pattern, address))) {
        address.known = true;
        note('script-tag', address.text, address.where);
      }
    }
    for (const { on, signals: shown } of pages) {
      const where = on === undefined ? {} : { on };
      for (const name of app.patterns.globals)
        if (shown.globals.includes(name)) note('global', name, where);
      for (const name of app.patterns.markers)
        if (shown.markers.includes(name)) note('marker', name, where);
    }
    if (evidence.length > 0) apps.push({ app, evidence, ...confidenceOf(evidence) });
  }
  apps.sort(
    (a, b) =>
      ORDER[a.confidence] - ORDER[b.confidence] || a.app.name.localeCompare(b.app.name, 'en'),
  );

  const unrecognised = new Map<string, Unrecognised>();
  for (const { extension, known, text, where } of loaded) {
    if (extension === null || known) continue;
    // One app's extension files share a uuid; a name says more to a person.
    const key = `extension ${extension.uuid}`;
    if (!unrecognised.has(key)) {
      const name = extension.handle ?? extension.uuid;
      unrecognised.set(key, { kind: 'extension', name, example: text, ...where });
    }
  }
  const store = withoutWww(storeHost);
  for (const { host, extension, known, text, where } of [...scripts, ...scriptTags]) {
    if (known || extension !== null || withoutWww(host) === store || isShopifyHost(host)) continue;
    if (!unrecognised.has(host)) {
      unrecognised.set(host, { kind: 'script-host', name: host, example: text, ...where });
    }
  }
  for (const { host, text, where } of loaded) {
    const found = withoutWww(host) === store ? PIXEL.exec(text) : null;
    if (found === null) continue;
    const [example, folder, name = ''] = found;
    if (!unrecognised.has(`pixel ${name}`)) {
      const kind = folder === 'custom/' ? 'custom-pixel' : 'app-pixel';
      unrecognised.set(`pixel ${name}`, { kind, name, example, ...where });
    }
  }
  return {
    apps,
    unrecognised: [...unrecognised.values()],
    truncated: pages.some(({ signals: shown }) => shown.truncated),
  };
}
