// Lasting site access (docs/DESIGN.md §12.2, §12.3; SRS F11). `permissions.contains` doesn't see the
// access a click gives (spike 2, V129), so it answers only "is there lasting access to this site?".
// Only exact sites are ever asked for, never a wildcard.

const patternOf = (origin: string): string => `${origin}/*`;
const patternsOf = (origins: readonly string[]): string[] => origins.map(patternOf);

/** A pattern's origin; null for one that isn't a single site's, which we never ask for. */
const originOf = (pattern: string): string | null => {
  const url = pattern.includes('://*') ? null : URL.parse(pattern.replace(/\*$/, ''));
  return url === null || url.origin === 'null' ? null : url.origin;
};

const originsOf = ({ origins = [] }: chrome.permissions.Permissions): string[] =>
  origins.map(originOf).filter((origin) => origin !== null);

export async function hasLastingAccess(origin: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [patternOf(origin)] });
  } catch {
    return false;
  }
}

/**
 * Asks for access to these sites; Chrome shows its question only for those we lack. It must be the
 * very first thing a click does: Chrome refuses once the click is over (F11, §12.2).
 */
export function requestNow(origins: readonly string[]): Promise<boolean> {
  return chrome.permissions.request({ origins: patternsOf(origins) }).catch(() => false);
}

export async function removeAccess(origin: string): Promise<void> {
  await chrome.permissions.remove({ origins: [patternOf(origin)] }).catch(() => false);
}

/** Every single site we have lasting access to. */
export async function lastingOrigins(): Promise<string[]> {
  return originsOf(await chrome.permissions.getAll());
}

/** Hears of access given or taken away, here or on Chrome's own extensions page. */
export function followAccess(
  onChange: (change: { added: string[]; removed: string[] }) => void,
): () => void {
  const added = (now: chrome.permissions.Permissions): void =>
    onChange({ added: originsOf(now), removed: [] });
  const removed = (now: chrome.permissions.Permissions): void =>
    onChange({ added: [], removed: originsOf(now) });
  chrome.permissions.onAdded.addListener(added);
  chrome.permissions.onRemoved.addListener(removed);
  return () => {
    chrome.permissions.onAdded.removeListener(added);
    chrome.permissions.onRemoved.removeListener(removed);
  };
}
