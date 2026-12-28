import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changesNothing,
  planImport,
  readSettingsFile,
  settingsFile,
  withRules,
  type FileContent,
} from '../../src/core/settings/file';
import {
  SETTINGS,
  SETTING_KEYS,
  clampSettings,
  settingChanges,
  type SettingKey,
  type Settings,
} from '../../src/core/settings/schema';
import { RULE_SITES_MAX, type UrlRule } from '../../src/core/images/url-rules';
import { changeText, LABELS, OPTION_NAMES } from '../../src/panel/setting-words';
import {
  SETTINGS_FILE_MAX_BYTES,
  URL_RULE_CHARS_MAX,
  URL_RULES_KEPT,
} from '../../src/shared/limits';
import { STRINGS } from '../../src/shared/strings';

const F = STRINGS.settings.file;

const rule = (id: string, more: Partial<UrlRule> = {}): UrlRule => ({
  id,
  name: id,
  find: '-1x1',
  replace: '',
  on: false,
  where: { by: 'sites', sites: ['page.test'] },
  ...more,
});

/** A file as Store Scan writes it, with anything in it changed. */
const fileOf = (more: Record<string, unknown> = {}, meta: Record<string, unknown> = {}): string =>
  JSON.stringify({
    meta: { format: 'store-scan-settings', formatVersion: 1, ...meta },
    settings: {},
    urlRules: [],
    ...more,
  });

function contentOf(text: string): FileContent {
  const read = readSettingsFile(text);
  if (read.kind !== 'read') throw new Error(read.kind);
  return read.content;
}

/** Every setting away from its default. */
const CHANGED = clampSettings(
  Object.fromEntries(
    SETTING_KEYS.map((key) => {
      const setting = SETTINGS[key];
      switch (setting.kind) {
        case 'int':
          return [key, setting.default === setting.min ? setting.max : setting.min];
        case 'bool':
          return [key, !setting.default];
        case 'choice':
          return [key, setting.options.find((one) => one !== setting.default)];
        case 'text':
          return [key, { targetCurrency: 'EUR', jpegBackground: '#123456' }[key as string] ?? 'x'];
      }
    }),
  ),
);

describe('the settings file (SRS F14)', () => {
  it('[F14] [F14-acceptance] comes back as it was written, on a computer with other settings', () => {
    const rules = [
      rule('a', { on: true }),
      rule('b', { where: { by: 'selector', selector: 'p' } }),
    ];
    const { name, content } = settingsFile({
      settings: CHANGED,
      rules,
      extensionVersion: '0.0.1',
      at: Date.UTC(2026, 11, 28),
    });
    expect(name).toMatch(/^StoreScan\/settings_2026-12-\d\d-\d{4}\.json$/);
    const text = JSON.stringify(content);
    // The folder is chosen in Chrome, on each computer; site access and history aren't settings.
    expect(text).not.toContain('saveLocation');
    const read = contentOf(text);
    expect({ ...read.values, saveLocation: 'folder' }).toEqual(CHANGED);
    expect(read).toMatchObject({ rules, unusable: 0 });

    const plan = planImport(clampSettings({}), [], read);
    expect(plan.settings).toHaveLength(SETTING_KEYS.length - 1);
    expect(plan.rules.map(({ rule: { id } }) => id)).toEqual(['a', 'b']);
    // The same file again changes nothing.
    expect(changesNothing(planImport({ ...CHANGED }, rules, read))).toBe(true);
  });

  it('[F14] [F14-acceptance] holds every value to its range: no request limit above the hard one', () => {
    const { values } = contentOf(
      fileOf({
        settings: {
          ...Object.fromEntries(
            SETTING_KEYS.filter((key) => SETTINGS[key].kind === 'int').map((key) => [key, 1e9]),
          ),
          imageQuality: -5,
        },
      }),
    );
    expect(values).toMatchObject({
      storeConcurrency: 4,
      cdnConcurrency: 6,
      otherSiteConcurrency: 4,
      askBeforeRequests: 50,
      askBeforeEnrichment: 1_000,
      askBeforeImages: 500,
      askBeforeFileMb: 100,
      imageQuality: 50,
    });
  });

  it('[F14] ignores what it doesn’t know, and values it can’t read', () => {
    const { values, rules, unusable } = contentOf(
      `\uFEFF${fileOf({
        settings: {
          appearance: 'purple',
          storeConcurrency: '4',
          keepHistory: 0,
          targetCurrency: 'euro',
          saveLocation: 'folder',
          siteAccess: ['https://evil.test'],
          imageQuality: 70,
        },
        urlRules: [rule('good'), rule('bad', { find: '(' }), 7],
        history: [{}],
      }).replace('"imageQuality"', '"__proto__":{"csvStatus":"active"},"imageQuality"')}`,
    );
    // The user's own values stay for the rest: a default would undo them.
    expect(values).toEqual({ imageQuality: 70 });
    expect(rules).toEqual([rule('good')]);
    expect(unusable).toBe(2);
    expect(contentOf(fileOf({ settings: [], urlRules: {} }))).toEqual({
      values: {},
      rules: [],
      unusable: 0,
    });
  });

  it('[F14] refuses other files, and one from a newer Store Scan', () => {
    for (const text of [
      '',
      'null',
      '[]',
      '{}',
      '{"meta":null}',
      fileOf({}, { format: 'store-scan-history' }),
      fileOf({}, { formatVersion: '1' }),
      fileOf({}, { formatVersion: 0 }),
      fileOf({}, { formatVersion: 1.5 }),
    ]) {
      expect(readSettingsFile(text)).toEqual({ kind: 'not-settings' });
    }
    expect(readSettingsFile(fileOf({}, { formatVersion: 2 }))).toEqual({ kind: 'newer' });
  });

  it('[F14] the largest file it can write can be read again', () => {
    const long = '\u0001'.repeat(URL_RULE_CHARS_MAX);
    const rules = Array.from({ length: URL_RULES_KEPT }, (_, n) =>
      rule(`${n}-${'i'.repeat(50)}`, {
        name: '\u0001'.repeat(60),
        find: long,
        replace: long,
        where: {
          by: 'sites',
          sites: Array.from(
            { length: RULE_SITES_MAX },
            (_site, at) => `${at + 10}.${'a'.repeat(246)}.test`,
          ),
        },
      }),
    );
    const { content } = settingsFile({
      settings: CHANGED,
      rules,
      extensionVersion: '0.0.1',
      at: 0,
    });
    const size = new TextEncoder().encode(JSON.stringify(content, null, 2)).length;
    expect(size).toBeLessThan(SETTINGS_FILE_MAX_BYTES);
    expect(size).toBeGreaterThan(SETTINGS_FILE_MAX_BYTES / 2);
  });

  it('[F10] [F14] rules are added to the user’s own; one with the same id takes its place', () => {
    const mine = [rule('a'), rule('b'), rule('c')];
    const listed = [rule('b'), rule('d'), rule('c', { replace: 'x', on: true })];
    const plan = planImport(clampSettings({}), mine, { values: {}, rules: listed, unusable: 0 });
    // Those switched on first: they decide what is asked for.
    expect(plan.rules).toEqual([
      { rule: listed[2], replaces: true },
      { rule: listed[1], replaces: false },
    ]);
    expect(withRules(mine, plan.rules)).toEqual([rule('a'), rule('b'), listed[2], listed[1]]);

    const many = Array.from({ length: URL_RULES_KEPT - 1 }, (_, n) => rule(`m${n}`));
    const full = planImport(clampSettings({}), many, {
      values: {},
      rules: [rule('m0', { on: true }), rule('x'), rule('y'), rule('z')],
      unusable: 0,
    });
    expect(full.over).toBe(2);
    expect(withRules(many, full.rules)).toHaveLength(URL_RULES_KEPT);
  });
});

describe('the words for settings', () => {
  it('[F14] every setting has a name of its own, and every choice too', () => {
    expect(new Set(Object.values(LABELS)).size).toBe(SETTING_KEYS.length);
    for (const key of SETTING_KEYS) {
      const setting = SETTINGS[key];
      if (setting.kind !== 'choice') continue;
      const names: Readonly<Record<string, string>> =
        OPTION_NAMES[key as keyof typeof OPTION_NAMES];
      expect(Object.keys(names).toSorted()).toEqual([...setting.options].toSorted());
    }
  });

  it('[F14] says what a change does, and why it is less careful', () => {
    const lines = (values: Partial<Settings>, now: Partial<Settings> = {}): string[] =>
      settingChanges(clampSettings(now), values).map(changeText);
    expect(lines({ csvStatus: 'active', imageMaxSide: 2000, targetCurrency: 'EUR' })).toEqual([
      'Status of the products in the Shopify import CSV: Active (now: Draft) — products are active in your target store as soon as they are imported',
      'Target store currency (optional): EUR (now: none)',
      `Longest side of images in pixels: ${(2000).toLocaleString()} (now: Full size)`,
    ]);
    expect(lines({ keepHistory: false })).toEqual([
      'Keep a history of stores I open: Off (now: On)',
    ]);
    // Every change that is less careful says why.
    const careful = clampSettings({
      ...Object.fromEntries(SETTING_KEYS.map((key: SettingKey) => [key, 1])),
      politeness: 'gentle',
      keepHistory: false,
      diagnosticsLog: false,
    });
    const risky = settingChanges(careful, {
      ...clampSettings({}),
      csvStatus: 'active',
      removeAccessAfterJob: false,
      appListUpdates: true,
    }).filter(({ riskier }) => riskier);
    expect(risky).toHaveLength(13);
    for (const change of risky) expect(changeText(change)).toMatch(/\) — \S/);
  });
});

const chrome = vi.hoisted(() => ({ saveFile: vi.fn(), log: vi.fn() }));
vi.mock('../../src/platform/downloads', () => ({ saveFile: chrome.saveFile }));
vi.mock('../../src/platform/diagnostics', () => ({ logDiagnostic: chrome.log }));

describe('saving and using a settings file', () => {
  const stored = new Map<string, unknown>();
  const writes: string[][] = [];
  beforeEach(() => {
    stored.clear();
    writes.length = 0;
    // Node has no browser locks; two windows at once are tested in a browser (url-rules.test.ts).
    vi.stubGlobal('navigator', {
      locks: { request: (_name: string, run: () => Promise<unknown>) => run() },
    });
    vi.stubGlobal('chrome', {
      runtime: { getManifest: () => ({ version: '0.0.1' }) },
      storage: {
        local: {
          get: async (keys: string | string[]) =>
            Object.fromEntries(
              [keys].flat().flatMap((key) => (stored.has(key) ? [[key, stored.get(key)]] : [])),
            ),
          set: async (items: Record<string, unknown>) => {
            writes.push(Object.keys(items));
            for (const [key, value] of Object.entries(items)) stored.set(key, value);
          },
        },
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('[F14] saves it through Chrome, and says nothing is used before the user agrees', async () => {
    const { applySettings, openSettings, saveSettings } =
      await import('../../src/app/settings-file');
    stored.set('setting:imageQuality', 75);
    stored.set('list:urlRules', [rule('mine')]);
    chrome.saveFile.mockResolvedValueOnce({ kind: 'saved', name: 's.json' });
    expect(await saveSettings()).toEqual({ kind: 'saved', name: 's.json' });
    const [file] = chrome.saveFile.mock.calls[0] as [Blob];
    expect(contentOf(await file.text())).toMatchObject({
      values: { imageQuality: 75, csvStatus: 'draft' },
      rules: [rule('mine')],
    });

    stored.clear();
    stored.set('list:urlRules', [rule('other')]);
    const opened = await openSettings(file);
    if (opened.kind !== 'plan') throw new Error(opened.kind);
    expect(opened.plan.settings.map(({ key, to }) => [key, to])).toEqual([['imageQuality', 75]]);
    expect(writes).toEqual([]);

    // Settings and rules in one write: all of it, or nothing.
    await applySettings(opened.plan);
    expect(writes).toEqual([['setting:imageQuality', 'list:urlRules', 'settings:schemaVersion']]);
    expect(stored.get('list:urlRules')).toEqual([rule('other'), rule('mine')]);
  });

  it('[F14] doesn’t read a file that is too large to be one', async () => {
    const { openSettings } = await import('../../src/app/settings-file');
    const text = vi.fn(() => Promise.resolve(fileOf()));
    const size = SETTINGS_FILE_MAX_BYTES + 1;
    expect(await openSettings({ size, text } as unknown as Blob)).toEqual({ kind: 'not-settings' });
    expect(text).not.toHaveBeenCalled();
    expect(F.notSettings).toContain('Nothing was changed');
  });
});
