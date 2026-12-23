// An app or service in our list (SRS F4 "Matching", F15 "Content limits"). Its patterns are plain
// text compared piece by piece — no regular expressions, no expression language (DESIGN D80) — so
// a list can't slow the panel down or do anything but name what it matches.

/** What an app is for, in the panel's own words; a newer list's unknown category is `other`. */
export const APP_CATEGORIES = [
  'email-sms',
  'reviews',
  'chat',
  'page-builder',
  'subscriptions',
  'loyalty',
  'upsell',
  'search',
  'currency',
  'forms',
  'consent',
  'tracking',
  'other',
] as const;
export type AppCategory = (typeof APP_CATEGORIES)[number];

export interface AppPatterns {
  /**
   * `host/path` of a script or other file, without `https://`. `*.` before the host takes any
   * subdomain; a path ending in `/` takes everything below it, any other path only itself; a `*`
   * stands for one whole path segment.
   */
  addresses: string[];
  /**
   * Theme app extensions: the extension's handle without its version number, or the name of one of
   * its files (`x.js`). Never its uuid: Shopify gives every uploaded version a new one.
   */
  extensions: string[];
  /** Names the app's script adds to the page. */
  globals: string[];
  /** One element name, id, class or `data-` attribute the app adds: `x-y`, `#x`, `.x`, `[data-x]`. */
  markers: string[];
}

export interface AppEntry {
  id: string;
  name: string;
  maker: string;
  category: AppCategory;
  /** Made by Shopify (F4: never read as a third-party app). */
  byShopify: boolean;
  /** Its Shopify App Store page; a tracking service has none, nor has a link we don't allow. */
  url?: string;
  patterns: AppPatterns;
  /** The day its facts were last read at their source, `YYYY-MM-DD`. */
  checkedAt: string;
}

const ADDRESS = /^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s?#]*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
const HANDLE_OR_FILE = /^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/;
const GLOBAL = /^[A-Za-z_$][\w$]*$/;
const MARKER = /^(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)+|[#.][A-Za-z_][\w-]*|\[data-[a-z0-9-]+\])$/;

export const isAddressPattern = (text: string): boolean => ADDRESS.test(text);
export const isExtensionPattern = (text: string): boolean =>
  HANDLE_OR_FILE.test(text) && !UUID.test(text);
export const isGlobalName = (text: string): boolean => GLOBAL.test(text);
export const isMarker = (text: string): boolean => MARKER.test(text);
