// Settings as the rest of the extension sees them (docs/DESIGN.md §12.1): read from storage and
// held to F14's table in core, so a stored or imported value can never exceed a hard limit.
import {
  SETTING_KEYS,
  SETTINGS_SCHEMA_VERSION,
  clampSetting,
  clampSettings,
  type SettingKey,
  type Settings,
} from '../core/settings/schema';
import {
  followStoredSettings,
  forgetStoredSettings,
  readStoredSettings,
  readStoredSettingsVersion,
  writeStoredSetting,
} from '../platform/settings';

/** Every setting; missing values take their defaults, so installing writes nothing (§12.1). */
export async function readSettings(): Promise<Settings> {
  return clampSettings(await readStoredSettings(SETTING_KEYS));
}

/** Writes one setting, held to its range. Only values the user changes are ever stored. */
export async function writeSetting<K extends SettingKey>(
  key: K,
  value: Settings[K],
): Promise<void> {
  await writeStoredSetting(key, clampSetting(key, value), SETTINGS_SCHEMA_VERSION);
}

/** "Reset to defaults" (F14): what was stored goes, so a later default applies too. */
export const resetSettings = (keys: readonly SettingKey[]): Promise<void> =>
  forgetStoredSettings(keys);

export function followSettings(onChange: (settings: Settings) => void): () => void {
  return followStoredSettings(() => void readSettings().then(onChange));
}

export type SettingsUpgrade =
  | { kind: 'current' }
  /** Written by a newer Store Scan: read as they are (each value held to our ranges), never rewritten. */
  | { kind: 'newer'; version: number };

/**
 * Settings upgrade steps run at panel start-up under the browser lock `settings` (§4.6 step 1,
 * §5.2); each is safe to run twice. Schema version 1 has no steps yet.
 */
export async function upgradeSettings(): Promise<SettingsUpgrade> {
  return navigator.locks.request('settings', async (): Promise<SettingsUpgrade> => {
    const stored = await readStoredSettingsVersion();
    if (stored !== null && stored > SETTINGS_SCHEMA_VERSION)
      return { kind: 'newer', version: stored };
    return { kind: 'current' };
  });
}
