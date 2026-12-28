// The settings as a file, to move them to another computer (SRS F14; docs/DESIGN.md §12.1). A file is
// untrusted input: its version is checked, what Store Scan doesn't know is ignored, every value is held
// to its range, and URL rules pass the checks of their own (F10). What it would change is worked out
// here and shown first.
import { URL_RULES_KEPT } from '../../shared/limits';
import { localTime } from '../export/names';
import { readRules, type UrlRule } from '../images/url-rules';
import {
  SETTING_KEYS,
  SETTINGS_SCHEMA_VERSION,
  settingChanges,
  settingFrom,
  type SettingChange,
  type SettingKey,
  type Settings,
} from './schema';

const FORMAT = 'store-scan-settings';

/** Not in the file: a folder has to be chosen in Chrome, on each computer (F14). */
const STAYS: ReadonlySet<SettingKey> = new Set<SettingKey>(['saveLocation']);
const MOVED = SETTING_KEYS.filter((key) => !STAYS.has(key));

export interface SettingsFileInput {
  settings: Settings;
  rules: readonly UrlRule[];
  extensionVersion: string;
  at: number;
}

export function settingsFile({ settings, rules, extensionVersion, at }: SettingsFileInput): {
  name: string;
  content: unknown;
} {
  const time = localTime(at).replace(' ', '-').replace(':', '');
  return {
    name: `StoreScan/settings_${time}.json`,
    content: {
      meta: {
        format: FORMAT,
        formatVersion: SETTINGS_SCHEMA_VERSION,
        exportedAt: new Date(at).toISOString(),
        exportedBy: `Store Scan ${extensionVersion}`,
      },
      settings: Object.fromEntries(MOVED.map((key) => [key, settings[key]])),
      urlRules: rules,
    },
  };
}

export interface FileContent {
  /** Only those the file has a usable value for. */
  values: Partial<Settings>;
  rules: UrlRule[];
  /** Rules that can't be used. */
  unusable: number;
}

export type FileRead =
  | { kind: 'read'; content: FileContent }
  | { kind: 'not-settings' }
  /** Written by a newer Store Scan: its values may mean something else. */
  | { kind: 'newer' };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function readSettingsFile(text: string): FileRead {
  let file: unknown;
  try {
    // Notepad starts a file with a byte-order mark.
    file = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { kind: 'not-settings' };
  }
  if (!isRecord(file) || !isRecord(file.meta) || file.meta.format !== FORMAT) {
    return { kind: 'not-settings' };
  }
  const { formatVersion } = file.meta;
  if (typeof formatVersion !== 'number' || !Number.isInteger(formatVersion) || formatVersion < 1) {
    return { kind: 'not-settings' };
  }
  // Upgrade steps for older files belong here once there are any, as for stored settings (D45).
  if (formatVersion > SETTINGS_SCHEMA_VERSION) return { kind: 'newer' };
  const found = isRecord(file.settings) ? file.settings : {};
  const values = Object.fromEntries(
    MOVED.flatMap((key) => {
      const value = Object.hasOwn(found, key) ? settingFrom(key, found[key]) : null;
      return value === null ? [] : [[key, value]];
    }),
  ) as Partial<Settings>;
  const listed: unknown[] = Array.isArray(file.urlRules) ? file.urlRules : [];
  const rules = readRules(listed);
  return { kind: 'read', content: { values, rules, unusable: listed.length - rules.length } };
}

export interface RuleChange {
  rule: UrlRule;
  /** There is one with this id already, and it is another. */
  replaces: boolean;
}

export interface ImportPlan {
  /** The riskier changes first. */
  settings: SettingChange[];
  /** Those switched on first: they decide which addresses images are asked from. */
  rules: RuleChange[];
  unusable: number;
  /** Rules there is no room for. */
  over: number;
}

/** What a file would change here. Rules it doesn't have stay. */
export function planImport(
  current: Settings,
  rules: readonly UrlRule[],
  { values, rules: listed, unusable }: FileContent,
): ImportPlan {
  const known = new Map(rules.map((rule) => [rule.id, JSON.stringify(rule)]));
  let room = URL_RULES_KEPT - rules.length;
  let over = 0;
  const changes: RuleChange[] = [];
  for (const rule of listed) {
    const now = known.get(rule.id);
    if (now === JSON.stringify(rule)) continue;
    if (now !== undefined) changes.push({ rule, replaces: true });
    else if (room > 0) {
      changes.push({ rule, replaces: false });
      room -= 1;
    } else over += 1;
  }
  return {
    settings: settingChanges(current, values),
    rules: [...changes.filter(({ rule }) => rule.on), ...changes.filter(({ rule }) => !rule.on)],
    unusable,
    over,
  };
}

export const changesNothing = ({ settings, rules }: ImportPlan): boolean =>
  settings.length === 0 && rules.length === 0;

/** The rules here with a file's: one with the same id takes its place. */
export function withRules(
  rules: readonly UrlRule[],
  changes: readonly Pick<RuleChange, 'rule'>[],
): UrlRule[] {
  const merged = new Map(rules.map((rule) => [rule.id, rule]));
  for (const { rule } of changes) merged.set(rule.id, rule);
  return readRules([...merged.values()]);
}
