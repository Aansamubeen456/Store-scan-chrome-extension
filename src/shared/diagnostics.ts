// The diagnostics log's entries and their checks (docs/DESIGN.md §11.7, SRS F14). Plain types and
// functions, so the database layer and tests can use them. The log takes only our own codes and
// fixed details — never response bodies, page content, product data, cookies or headers.

export type DiagnosticArea =
  'startup' | 'db' | 'settings' | 'page' | 'store' | 'catalog' | 'jobs' | 'updates';

/** Every code the log accepts. A new code is added here, so the log never takes free text. */
export const DIAGNOSTIC_CODES = [
  'db.newer-data',
  'db.blocked',
  'db.closed-for-upgrade',
  'db.closed-by-browser',
  'settings.newer',
  'startup.failed',
  'cleanup.failed',
  'probe.timeout',
  'probe.malformed',
  // The reading of a store page's apps (F4), the same two ways.
  'apps.timeout',
  'apps.malformed',
  // A store's `/meta.json` answered in a format we don't know (docs/DESIGN.md §6.7).
  'meta.changed',
  // History couldn't read or save a store's profile (F13); `detail` is the error's name.
  'profile.read-failed',
  'profile.save-failed',
  // The same for the apps a visit found (F4, F13).
  'apps.save-failed',
  // The app and theme list (F15): the bundled copy failed its own checks, or seeding it failed.
  'fingerprints.bundled-invalid',
  'fingerprints.seed-failed',
  // An app-list update (F15): refused, with our own word for why, or not checked at all.
  'fingerprints.update-refused',
  'fingerprints.check-failed',
  // Start-up step 3 couldn't pause the jobs of a closed panel (docs/DESIGN.md §4.6); `detail` is
  // the error's name.
  'jobs.startup-failed',
  // A job's end couldn't be saved (the database closed for an upgrade, §7.3); `detail` is the
  // error's name. The next start-up pauses the job it left running (§4.6 step 3).
  'jobs.finish-failed',
  // A `products.json` page listed products, none of them usable: Shopify's format changed (§6.7).
  'products.format-changed',
  // The same for a Storefront GraphQL page (F5-FB (a)).
  'graphql.format-changed',
  // The Storefront API answered as another version than the one this release asks for (§6.3).
  'graphql.other-version',
  // The same for a `collections.json` page (F6 step 1).
  'collections.format-changed',
  // The export worker failed or crashed (§4.5); `detail` is the error's name.
  'export.worker-failed',
  // Chrome didn't save an export's file; `detail` is Chrome's own reason code.
  'export.download-failed',
  // The same two for a job of images (F9): its ZIP worker (§9.3), and Chrome not saving a ZIP.
  'images.worker-failed',
  'images.convert-failed',
  'images.download-failed',
  // Two loads couldn't be compared (F13, §7.6); `detail` is the error's name.
  'compare.failed',
  // The history backup (F13, §7.5): its worker failed, or Chrome didn't save the file.
  'backup.failed',
  'backup.save-failed',
  // A screenshot (F12): Chrome gave no picture, its worker failed, or Chrome didn't save the file.
  'shots.capture-failed',
  'shots.worker-failed',
  'shots.save-failed',
] as const;
export type DiagnosticCode = (typeof DIAGNOSTIC_CODES)[number];

export interface DiagnosticInput {
  area: DiagnosticArea;
  code: DiagnosticCode;
  /** Only for Shopify store work (F1–F8); image and screenshot work never names a site. */
  storeDomain?: string;
  /** An error's name (see `errorName`) — never its message, which may quote the page. */
  detail?: string;
}

export interface DiagnosticEntry extends DiagnosticInput {
  id: string;
  time: number;
}

/** `TypeError`, `QuotaExceededError`… Anything that isn't a plain name becomes `Error`. */
export function errorName(error: unknown): string {
  const name: unknown =
    typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
  return typeof name === 'string' && /^[A-Za-z]{1,60}$/.test(name) ? name : 'Error';
}

const HOST = /^(?=.{1,253}$)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** The entry as stored, or null when any part isn't ours to log. */
export function toDiagnosticEntry(
  input: DiagnosticInput,
  now: number,
  id: string,
): DiagnosticEntry | null {
  if (!(DIAGNOSTIC_CODES as readonly string[]).includes(input.code)) return null;
  const entry: DiagnosticEntry = { id, time: now, area: input.area, code: input.code };
  if (input.storeDomain !== undefined) {
    if (!HOST.test(input.storeDomain)) return null;
    entry.storeDomain = input.storeDomain;
  }
  if (input.detail !== undefined) {
    // An error's name, or one of Chrome's own codes (`FILE_NO_SPACE`).
    if (!/^[A-Za-z_]{1,60}$/.test(input.detail)) return null;
    entry.detail = input.detail;
  }
  return entry;
}
