// The settings saved to a file and taken from one (SRS F14; docs/DESIGN.md §12.1). Nothing of a file is
// used before the user has seen what it changes.
import {
  planImport,
  readSettingsFile,
  settingsFile,
  withRules,
  type ImportPlan,
} from '../core/settings/file';
import { clampSetting } from '../core/settings/schema';
import { extensionVersion } from '../platform/storage';
import { SETTINGS_FILE_MAX_BYTES } from '../shared/limits';
import { saveJson, type JsonSaved } from './json-file';
import { readSettings } from './settings';
import { changeUrlRulesAnd, readUrlRules } from './url-rules';

export async function saveSettings(): Promise<JsonSaved> {
  const [settings, rules] = await Promise.all([readSettings(), readUrlRules()]);
  const { name, content } = settingsFile({
    settings,
    rules,
    extensionVersion: extensionVersion(),
    at: Date.now(),
  });
  return saveJson(name, content);
}

export type OpenedSettings =
  { kind: 'plan'; plan: ImportPlan } | { kind: 'not-settings' } | { kind: 'newer' };

export async function openSettings(file: Blob): Promise<OpenedSettings> {
  if (file.size > SETTINGS_FILE_MAX_BYTES) return { kind: 'not-settings' };
  const read = readSettingsFile(await file.text());
  if (read.kind !== 'read') return read;
  const [settings, rules] = await Promise.all([readSettings(), readUrlRules()]);
  return { kind: 'plan', plan: planImport(settings, rules, read.content) };
}

/** What the user agreed to, all of it or nothing. Rules made meanwhile in another window stay. */
export const applySettings = ({ settings, rules }: ImportPlan): Promise<void> =>
  changeUrlRulesAnd(
    Object.fromEntries(settings.map(({ key, to }) => [key, clampSetting(key, to)])),
    (now) => withRules(now, rules),
  );
