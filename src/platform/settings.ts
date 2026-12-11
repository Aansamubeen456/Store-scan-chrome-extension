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
