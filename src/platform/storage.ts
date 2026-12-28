// Small values that aren't settings and must be readable before the database opens.

/**
 * `chrome.storage.local` key holding the Store Scan version that last created or upgraded the
 * database. An older version that can't open newer data reads it to name the version it needs
 * (docs/DESIGN.md §7.3, D62): IndexedDB itself refuses to open, so the answer can't live there.
 */
const DATA_MADE_BY_KEY = 'data:madeBy';

export function extensionVersion(): string {
  const manifest = chrome.runtime.getManifest();
  return manifest.version_name ?? manifest.version;
}

/** The manifest's dotted `version`, compared with a list's version range (SRS F15). */
export function manifestVersion(): string {
  return chrome.runtime.getManifest().version;
}

export async function recordDataMadeBy(): Promise<void> {
  await chrome.storage.local.set({ [DATA_MADE_BY_KEY]: extensionVersion() });
}

/** The version that made the data, if it recorded one in a form we accept. */
export async function readDataMadeBy(): Promise<string | null> {
  const value: unknown = (await chrome.storage.local.get(DATA_MADE_BY_KEY))[DATA_MADE_BY_KEY];
  return typeof value === 'string' && /^\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]{1,40})?$/.test(value)
    ? value
    : null;
}

/**
 * What Chrome says Store Scan's data takes, and what the disk has left: with `unlimitedStorage` the
 * limit is both together (docs/DESIGN.md §7.4, V325). Null if it doesn't say.
 */
export async function diskSpace(): Promise<{ used: number; free: number } | null> {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    return usage === undefined || quota === undefined
      ? null
      : { used: usage, free: Math.max(0, quota - usage) };
  } catch {
    return null;
  }
}

/** A number kept in memory for this browser session only (`chrome.storage.session`). */
export async function readSessionNumber(key: string): Promise<number | null> {
  const value: unknown = (await chrome.storage.session.get(key))[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export async function writeSessionNumber(key: string, value: number): Promise<void> {
  await chrome.storage.session.set({ [key]: value });
}
