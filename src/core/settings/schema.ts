// SRS F14's settings table in code (docs/DESIGN.md §12.1). Defaults, ranges, hard limits and the
// owning flow come from here only, so the Settings screen, imports and jobs can't disagree.
// Lists (URL rules, CSS selector history) are separate keys with their own checks (F10).

/** Bumped when a stored setting changes meaning; each bump adds an upgrade step (D45). */
export const SETTINGS_SCHEMA_VERSION = 1;

type Flow = 'F5' | 'F6' | 'F7' | 'F8' | 'F9' | 'F10' | 'F11' | 'F12' | 'F13' | 'F14' | 'F15';

interface IntSetting {
  kind: 'int';
  default: number;
  min: number;
  /** The hard limit: no setting or imported file goes above it (F14). */
  max: number;
  flow: Flow;
}

interface ChoiceSetting<T extends string> {
  kind: 'choice';
  default: T;
  options: readonly T[];
  flow: Flow;
}

interface BoolSetting {
  kind: 'bool';
  default: boolean;
  flow: Flow;
}

interface TextSetting {
  kind: 'text';
  default: string;
  /** The whole value must match. */
  pattern: RegExp;
  flow: Flow;
}

const int = (def: number, min: number, max: number, flow: Flow): IntSetting => ({
  kind: 'int',
  default: def,
  min,
  max,
  flow,
});
const choice = <T extends string>(def: T, options: readonly T[], flow: Flow): ChoiceSetting<T> => ({
  kind: 'choice',
  default: def,
  options,
  flow,
});
const bool = (def: boolean, flow: Flow): BoolSetting => ({ kind: 'bool', default: def, flow });
const text = (def: string, pattern: RegExp, flow: Flow): TextSetting => ({
  kind: 'text',
  default: def,
  pattern,
  flow,
});

export const SETTINGS = {
  // Requests
  politeness: choice('normal', ['gentle', 'normal'] as const, 'F5'),
  storeConcurrency: int(4, 1, 4, 'F5'),
  cdnConcurrency: int(6, 1, 6, 'F9'),
  otherSiteConcurrency: int(4, 1, 4, 'F10'),
  askBeforeRequests: int(50, 0, 50, 'F5'),
  askBeforeEnrichment: int(1_000, 0, 1_000, 'F5'),
  askBeforeImages: int(500, 0, 500, 'F9'),
  askBeforeFileMb: int(100, 1, 100, 'F10'),
  // Product browser
  descriptionView: choice('plain', ['plain', 'formatted'] as const, 'F7'),
  // Export
  // The older names are those of the sample the format is locked to for now (SRS R297).
  csvHeaders: choice('legacy', ['current', 'legacy'] as const, 'F8'),
  csvStatus: choice('draft', ['draft', 'active'] as const, 'F8'),
  collectionColumn: choice('none', ['none', 'firstFound', 'mostSpecific'] as const, 'F6'),
  analysisSeparator: choice('comma', ['comma', 'semicolon'] as const, 'F8'),
  // Empty = no check; otherwise a three-letter currency code.
  targetCurrency: text('', /^(?:[A-Z]{3})?$/, 'F8'),
  // Images
  delivery: choice('zip', ['zip', 'individual'] as const, 'F11'),
  saveLocation: choice('downloads', ['downloads', 'folder'] as const, 'F11'),
  fileNames: choice('original', ['original', 'template'] as const, 'F11'),
  duplicateImages: choice('everyFolder', ['everyFolder', 'storeOnce'] as const, 'F9'),
  imageManifest: bool(true, 'F9'),
  imageQuality: int(90, 50, 100, 'F11'),
  jpegBackground: text('#ffffff', /^#[0-9a-f]{6}$/, 'F11'),
  // Screenshots
  screenshotLengthCap: int(100, 10, 100, 'F12'),
  hideFixedEveryFrame: bool(false, 'F12'),
  oneXSize: bool(false, 'F12'),
  captionStrip: bool(false, 'F12'),
  screenshotFormat: choice('png', ['png', 'jpg'] as const, 'F12'),
  // Site access
  removeAccessAfterJob: bool(true, 'F11'),
  // History
  keepHistory: bool(true, 'F13'),
  snapshotsPerStore: int(5, 1, 20, 'F13'),
  // General — app-list updates stay off until the user opts in (F15).
  appListUpdates: bool(false, 'F15'),
  appearance: choice('system', ['system', 'light', 'dark'] as const, 'F14'),
  diagnosticsLog: bool(true, 'F14'),
} as const;

type Schema = typeof SETTINGS;
export type SettingKey = keyof Schema;

type ValueOf<S> =
  S extends ChoiceSetting<infer T>
    ? T
    : S extends IntSetting
      ? number
      : S extends BoolSetting
        ? boolean
        : string;

export type Settings = { [K in SettingKey]: ValueOf<Schema[K]> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

/**
 * One value held to its setting's range (F14): a number outside it is brought within it, never
 * above the hard limit; anything of the wrong type or not among the options takes the default.
 */
export function clampSetting<K extends SettingKey>(key: K, value: unknown): Settings[K] {
  const setting = SETTINGS[key] as IntSetting | ChoiceSetting<string> | BoolSetting | TextSetting;
  let result: unknown;
  switch (setting.kind) {
    case 'int':
      result =
        typeof value === 'number' && Number.isFinite(value)
          ? Math.min(setting.max, Math.max(setting.min, Math.round(value)))
          : setting.default;
      break;
    case 'choice':
      result =
        typeof value === 'string' && setting.options.includes(value) ? value : setting.default;
      break;
    case 'bool':
      result = typeof value === 'boolean' ? value : setting.default;
      break;
    case 'text':
      result = typeof value === 'string' && setting.pattern.test(value) ? value : setting.default;
      break;
  }
  return result as Settings[K];
}

/** Every setting from whatever was stored or imported: missing values take their defaults. */
export function clampSettings(stored: Readonly<Record<string, unknown>>): Settings {
  const result = {} as Record<SettingKey, unknown>;
  for (const key of SETTING_KEYS) {
    result[key] = Object.hasOwn(stored, key)
      ? clampSetting(key, stored[key])
      : SETTINGS[key].default;
  }
  return result as Settings;
}

/** "Gentle" caps requests to a store at 2 at once, whatever the number setting says (F14). */
export function storeConcurrency(
  settings: Pick<Settings, 'politeness' | 'storeConcurrency'>,
): number {
  return settings.politeness === 'gentle'
    ? Math.min(2, settings.storeConcurrency)
    : settings.storeConcurrency;
}
