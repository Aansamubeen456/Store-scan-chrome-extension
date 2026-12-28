// Settings storage in chrome.storage.local, one key per setting (docs/DESIGN.md §12.1, D45). Never
// chrome.storage.sync: that would send them through Google's servers (SRS F14, P3). Values come
// back raw; app/settings holds them to the schema in core.

const PREFIX = 'setting:';
export const SETTINGS_VERSION_KEY = 'settings:schemaVersion';

/** The stored value of each named setting that has one; missing settings are left out. */
export async function readStoredSettings(
  keys: readonly string[],
): Promise<Record<string, unknown>> {
  const stored = await chrome.storage.local.get(keys.map((key) => `${PREFIX}${key}`));
  const values: Record<string, unknown> = {};
  for (const key of keys) {
    const name = `${PREFIX}${key}`;
    if (Object.hasOwn(stored, name)) values[key] = stored[name];
  }
  return values;
}

/** Writes one setting's value, with the schema version it was written under. */
export async function writeStoredSetting(
  key: string,
  value: unknown,
  schemaVersion: number,
): Promise<void> {
  await chrome.storage.local.set({
    [`${PREFIX}${key}`]: value,
    [SETTINGS_VERSION_KEY]: schemaVersion,
  });
}

/** Back to nothing stored: the defaults apply (D30). */
export async function forgetStoredSettings(keys: readonly string[]): Promise<void> {
  await chrome.storage.local.remove(keys.map((key) => `${PREFIX}${key}`));
}

const LIST_PREFIX = 'list:';

/** A list kept beside the settings, as it was stored; undefined when there is none yet. */
export async function readStoredList(name: string): Promise<unknown> {
  const key = `${LIST_PREFIX}${name}`;
  return (await chrome.storage.local.get(key))[key];
}

export async function writeStoredList(
  name: string,
  value: readonly unknown[],
  schemaVersion: number,
): Promise<void> {
  await chrome.storage.local.set({
    [`${LIST_PREFIX}${name}`]: value,
    [SETTINGS_VERSION_KEY]: schemaVersion,
  });
}

/** Writes settings and lists together: all of them, or none if Chrome can't. */
export async function writeStoredTogether(
  settings: Readonly<Record<string, unknown>>,
  lists: Readonly<Record<string, readonly unknown[]>>,
  schemaVersion: number,
): Promise<void> {
  const named = (prefix: string, values: Readonly<Record<string, unknown>>): [string, unknown][] =>
    Object.entries(values).map(([key, value]) => [`${prefix}${key}`, value]);
  await chrome.storage.local.set({
    ...Object.fromEntries([...named(PREFIX, settings), ...named(LIST_PREFIX, lists)]),
    [SETTINGS_VERSION_KEY]: schemaVersion,
  });
}

/** Calls `onChange` with the list whenever any window changes it. */
export function followStoredList(name: string, onChange: (value: unknown) => void): () => void {
  const key = `${LIST_PREFIX}${name}`;
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    const change = changes[key];
    if (area === 'local' && change !== undefined) onChange(change.newValue);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export async function readStoredSettingsVersion(): Promise<number | null> {
  const value: unknown = (await chrome.storage.local.get(SETTINGS_VERSION_KEY))[
    SETTINGS_VERSION_KEY
  ];
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** Calls `onChange` whenever any window changes a setting (§12.1). */
export function followStoredSettings(onChange: () => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    if (area === 'local' && Object.keys(changes).some((name) => name.startsWith(PREFIX))) {
      onChange();
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
