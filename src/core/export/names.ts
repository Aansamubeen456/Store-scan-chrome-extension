// Export file names (SRS F8 "Files named", F11 "One folder per job"; docs/DESIGN.md §8.6, §9.6):
// the store, the scope, the currency and the local time, in characters every system accepts.

/** Minutes east of UTC at that moment, where this computer is. */
export const offsetAt = (at: number): number => -new Date(at).getTimezoneOffset();

export const localIso = (at: number, offset: number): string =>
  new Date(at + offset * 60_000).toISOString();

/** Local time as `2026-12-22 14:30`. */
export function localTime(at: number, offset: number = offsetAt(at)): string {
  return localIso(at, offset).slice(0, 16).replace('T', ' ');
}

/** How far local time is from UTC, as `UTC+05:00`. */
export function utcOffset(at: number, offset: number = offsetAt(at)): string {
  const minutes = Math.abs(offset);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `UTC${offset < 0 ? '-' : '+'}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/**
 * A name's part: lower case, only letters, digits, `.` and `-`. The host of a store's address is
 * already in its `xn--` form, so nothing of it is lost; a handle's other letters become dashes.
 */
export function namePart(text: string, max = 80): string {
  const plain = text
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .slice(0, max)
    .replace(/^[.-]+|[.-]+$/g, '');
  return plain === '' ? 'store' : plain;
}

/** The history backup, under Chrome's Downloads folder (F13): it is of every store, so it names none. */
export function backupName(at: number, offset: number = offsetAt(at)): string {
  const time = localIso(at, offset);
  return `StoreScan/store-scan-history_${time.slice(0, 10)}-${time.slice(11, 16).replace(':', '')}.zip`;
}

export interface ExportNaming {
  /** The storefront's host. */
  host: string;
  /** `all`, `filtered`, `selected`, `collection-<handle>` or `collections-list`. */
  scope: string;
  /** Null: the file says `currency-unconfirmed`. Left out for a file without prices. */
  currency?: string | null;
  /** When the export started. */
  at: number;
  extension: 'csv' | 'json' | 'zip';
  /** Letters kept of the host and of the scope: fewer where long paths go into the folder (F11). */
  max?: { host: number; scope: number };
}

export interface ExportNames {
  /** Under Chrome's Downloads folder, with `/` between folders. */
  folder: string;
  data: string;
  report: string;
}

/** The data files' names: `_partN` only when there are several (F8). */
export function partNames(data: string, parts: number): string[] {
  if (parts <= 1) return [data];
  const dot = data.lastIndexOf('.');
  return Array.from(
    { length: parts },
    (_, i) => `${data.slice(0, dot)}_part${i + 1}${data.slice(dot)}`,
  );
}

/** One folder per export, so two never mix; the report takes the data file's name (§8.6). */
export function exportNames(input: ExportNaming, offset: number = offsetAt(input.at)): ExportNames {
  const time = localIso(input.at, offset);
  const day = time.slice(0, 10);
  const clock = time.slice(11, 16).replace(':', '');
  const host = namePart(input.host, input.max?.host);
  const scope = namePart(input.scope, input.max?.scope);
  const { currency } = input;
  const known = typeof currency === 'string' && /^[A-Z]{3}$/.test(currency);
  const prices = currency === undefined ? '' : `_${known ? currency : 'currency-unconfirmed'}`;
  const name = `${host}_${scope}${prices}_${day}-${clock}`;
  return {
    folder: `StoreScan/${host}/${day}_${clock}_${scope}`,
    data: `${name}.${input.extension}`,
    report: `${name}_report.txt`,
  };
}
