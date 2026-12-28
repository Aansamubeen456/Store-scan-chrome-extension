import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SETTINGS,
  SETTING_GROUPS,
  SETTING_KEYS,
  clampSetting,
  clampSettings,
  defaultsOf,
  settingChanges,
  storeConcurrency,
  type SettingKey,
} from '../../src/core/settings/schema';

/** A stand-in for chrome.storage.local: enough for platform/settings, nothing more. */
function fakeChromeStorage() {
  const local = new Map<string, unknown>();
  const sync = new Map<string, unknown>();
  const area = (store: Map<string, unknown>) => ({
    get: async (keys: string | string[]) => {
      const names = typeof keys === 'string' ? [keys] : keys;
      return Object.fromEntries(names.filter((n) => store.has(n)).map((n) => [n, store.get(n)]));
    },
    set: async (items: Record<string, unknown>) => {
      for (const [name, value] of Object.entries(items)) store.set(name, value);
    },
    remove: async (keys: string[]) => {
      for (const key of keys) store.delete(key);
    },
  });
  vi.stubGlobal('chrome', {
    storage: {
      local: area(local),
      sync: area(sync),
      onChanged: { addListener: () => undefined, removeListener: () => undefined },
    },
  });
  return { local, sync };
}

describe('settings schema (SRS F14)', () => {
  it('holds every number to its range, never above the hard limit', () => {
    expect(clampSetting('storeConcurrency', 99)).toBe(4);
    expect(clampSetting('storeConcurrency', 0)).toBe(1);
    expect(clampSetting('cdnConcurrency', 7)).toBe(6);
    expect(clampSetting('askBeforeRequests', 51)).toBe(50);
    expect(clampSetting('imageQuality', 20)).toBe(50);
    expect(clampSetting('snapshotsPerStore', 2.6)).toBe(3);
  });

  it('gives the default for a value of the wrong type or not among the options', () => {
    expect(clampSetting('storeConcurrency', '4')).toBe(4);
    expect(clampSetting('storeConcurrency', Number.NaN)).toBe(4);
    expect(clampSetting('csvStatus', 'archived')).toBe('draft');
    expect(clampSetting('keepHistory', 'yes')).toBe(true);
    expect(clampSetting('targetCurrency', 'usd')).toBe('');
    expect(clampSetting('targetCurrency', 'EUR')).toBe('EUR');
    expect(clampSetting('jpegBackground', 'red')).toBe('#ffffff');
  });

  it('fills missing settings with defaults and ignores unknown keys', () => {
    const settings = clampSettings({ imageQuality: 75, notASetting: 1 });
    expect(settings.imageQuality).toBe(75);
    expect(settings.politeness).toBe('normal');
    expect(Object.keys(settings).sort()).toEqual([...SETTING_KEYS].sort());
  });

  it('keeps every default within its own range', () => {
    for (const key of SETTING_KEYS)
      expect(clampSetting(key, SETTINGS[key].default)).toBe(SETTINGS[key].default);
  });

  it('caps requests to a store at 2 when politeness is gentle', () => {
    expect(storeConcurrency({ politeness: 'gentle', storeConcurrency: 4 })).toBe(2);
    expect(storeConcurrency({ politeness: 'gentle', storeConcurrency: 1 })).toBe(1);
    expect(storeConcurrency({ politeness: 'normal', storeConcurrency: 3 })).toBe(3);
  });
});

describe('the Settings screen’s table (SRS F14)', () => {
  it('[F14] shows every setting, each in one group', () => {
    expect(Object.values(SETTING_GROUPS).flat().toSorted()).toEqual([...SETTING_KEYS].toSorted());
  });

  it('[F14] lists what would change, the less careful changes first', () => {
    const now = clampSettings({ storeConcurrency: 2, removeAccessAfterJob: true });
    expect(settingChanges(now, { ...now })).toEqual([]);
    expect(
      settingChanges(now, {
        appearance: 'dark',
        storeConcurrency: 4,
        cdnConcurrency: 1,
        csvStatus: 'active',
        removeAccessAfterJob: false,
      }),
    ).toEqual([
      { key: 'storeConcurrency', from: 2, to: 4, riskier: true },
      { key: 'csvStatus', from: 'draft', to: 'active', riskier: true },
      { key: 'removeAccessAfterJob', from: true, to: false, riskier: true },
      { key: 'appearance', from: 'system', to: 'dark', riskier: false },
      { key: 'cdnConcurrency', from: 6, to: 1, riskier: false },
    ]);
  });

  it('[F14] knows which way each safety choice is the less careful one', () => {
    const riskier = (key: SettingKey, from: unknown, to: unknown): boolean | undefined =>
      settingChanges({ ...clampSettings({}), [key]: from }, { [key]: to })[0]?.riskier;
    const numbers = SETTING_GROUPS.requests.filter((key) => SETTINGS[key].kind === 'int');
    expect(numbers).toHaveLength(7);
    for (const key of numbers) {
      expect([key, riskier(key, 1, 2), riskier(key, 2, 1)]).toEqual([key, true, false]);
    }
    const choices: [SettingKey, unknown, unknown][] = [
      ['politeness', 'gentle', 'normal'],
      ['csvStatus', 'draft', 'active'],
      ['removeAccessAfterJob', true, false],
      ['appListUpdates', false, true],
      ['keepHistory', false, true],
      ['diagnosticsLog', false, true],
    ];
    for (const [key, careful, less] of choices) {
      expect([key, riskier(key, careful, less), riskier(key, less, careful)]).toEqual([
        key,
        true,
        false,
      ]);
    }
    expect(riskier('snapshotsPerStore', 1, 2)).toBe(false);
  });

  it('[F14] gives the defaults of the settings it is asked for', () => {
    expect(defaultsOf(SETTING_GROUPS.history)).toEqual({ keepHistory: true, snapshotsPerStore: 5 });
    expect(defaultsOf(SETTING_KEYS)).toEqual(clampSettings({}));
  });
});

describe('settings storage', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('[D45] stores one chrome.storage.local key per setting, so two windows never overwrite each other', async () => {
    const { local, sync } = fakeChromeStorage();
    const { readSettings, writeSetting } = await import('../../src/app/settings');

    // Two windows each change a different setting.
    await Promise.all([writeSetting('imageQuality', 75), writeSetting('appearance', 'dark')]);

    expect(local.get('setting:imageQuality')).toBe(75);
    expect(local.get('setting:appearance')).toBe('dark');
    expect(local.get('settings:schemaVersion')).toBe(1);
    const settings = await readSettings();
    expect(settings.imageQuality).toBe(75);
    expect(settings.appearance).toBe('dark');
    expect(sync.size).toBe(0);
  });

  it('[D30] applies defaults on read: reading settings writes nothing', async () => {
    const { local } = fakeChromeStorage();
    const { readSettings } = await import('../../src/app/settings');
    const settings = await readSettings();
    expect(settings.keepHistory).toBe(true);
    expect(settings.appListUpdates).toBe(false);
    expect(local.size).toBe(0);
  });

  it('[F14] a reset leaves nothing stored, and touches only what it is asked for', async () => {
    const { local } = fakeChromeStorage();
    const { readSettings, resetSettings, writeSetting } = await import('../../src/app/settings');
    await writeSetting('csvStatus', 'active');
    await writeSetting('imageQuality', 60);
    await resetSettings(SETTING_GROUPS.export);
    expect(local.has('setting:csvStatus')).toBe(false);
    expect(await readSettings()).toMatchObject({ csvStatus: 'draft', imageQuality: 60 });
  });

  it('holds a stored value that is out of range to the hard limit on read', async () => {
    const { local } = fakeChromeStorage();
    local.set('setting:storeConcurrency', 12);
    local.set('setting:otherSiteConcurrency', -3);
    const { readSettings, writeSetting } = await import('../../src/app/settings');
    const settings = await readSettings();
    expect(settings.storeConcurrency).toBe(4);
    expect(settings.otherSiteConcurrency).toBe(1);

    await writeSetting('cdnConcurrency', 50);
    expect(local.get('setting:cdnConcurrency')).toBe(6);
  });
});
