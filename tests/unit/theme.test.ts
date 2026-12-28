// Theme detection and our theme list (SRS F3, F15; docs/DESIGN.md §11.5): labels never claim more
// than "reports itself as"; an official name only from a list entry; the list read with the same
// checks for every copy, the bundled one included.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import bundledFile from '../../data/fingerprints.json';
import {
  EMPTY_LIST,
  readFingerprintList,
  worksWith,
  type FingerprintList,
  type ThemeEntry,
} from '../../src/core/fingerprints/list';
import { compareVersions } from '../../src/core/fingerprints/version';
import type { ProbeTheme } from '../../src/core/page/probe-result';
import { themeLabels } from '../../src/core/shopify/theme';
import { FINGERPRINT_TEXT_MAX, FINGERPRINT_THEMES_MAX } from '../../src/shared/limits';

const DAWN: ThemeEntry = {
  themeStoreId: 887,
  schemaName: 'Dawn',
  name: 'Dawn',
  developer: 'Shopify',
  url: 'https://themes.shopify.com/themes/dawn',
  latestVersion: '16.2.0',
  checkedAt: '2026-12-14',
};

const LIST: FingerprintList = {
  version: 3,
  publishedAt: '2026-12-14',
  compatibleExtensionVersions: { min: '0.0.1' },
  apps: [],
  themes: [DAWN],
};

const CHECKED = Date.parse('2026-12-14T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const labelsOf = (theme: ProbeTheme | undefined, now = CHECKED + DAY, list = LIST) =>
  themeLabels({ theme, headless: false }, list, now);

/** The themes the store matrix saw (docs/MATRIX.md, spikes/results/matrix-check-*.json). */
const DAWN_STORE: ProbeTheme = {
  name: 'Dawn',
  role: 'main',
  schemaName: 'Dawn',
  schemaVersion: '15.0.0',
  themeStoreId: 887,
};
const RENAMED_DAWN: ProbeTheme = {
  name: 'REEBOK-REVAMP-MASTER',
  role: 'main',
  schemaName: 'Dawn',
  schemaVersion: '15.4.1',
  themeStoreId: null,
};

describe('theme labels', () => {
  it('[F3] a Theme Store theme: reported name, official name from our list, update while fresh', () => {
    expect(labelsOf(DAWN_STORE)).toEqual([
      { kind: 'reports', schemaName: 'Dawn', schemaVersion: '15.0.0' },
      { kind: 'theme-store', entry: DAWN },
      { kind: 'update', from: '15.0.0', to: '16.2.0', entry: DAWN },
    ]);
  });

  it('[F3] "Update available" only within 60 days of our check, and only for an older dotted version', () => {
    const kinds = (theme: ProbeTheme, now: number) => labelsOf(theme, now).map((l) => l.kind);
    expect(kinds(DAWN_STORE, CHECKED + 60 * DAY)).toContain('update');
    expect(kinds(DAWN_STORE, CHECKED + 60 * DAY + 1)).not.toContain('update');
    expect(kinds({ ...DAWN_STORE, schemaVersion: '16.2.0' }, CHECKED)).not.toContain('update');
    expect(kinds({ ...DAWN_STORE, schemaVersion: '17.0' }, CHECKED)).not.toContain('update');
    expect(kinds({ ...DAWN_STORE, schemaVersion: '2026-12-10-1' }, CHECKED)).not.toContain(
      'update',
    );
    const { schemaVersion: _none, ...noVersion } = DAWN_STORE;
    expect(labelsOf(noVersion)).toEqual([
      { kind: 'reports', schemaName: 'Dawn' },
      { kind: 'theme-store', entry: DAWN },
    ]);
  });

  it('[F3] [F3-acceptance] a renamed copy installed outside the Theme Store: neutral wording, no official name', () => {
    expect(labelsOf(RENAMED_DAWN)).toEqual([
      { kind: 'reports', schemaName: 'Dawn', schemaVersion: '15.4.1' },
      { kind: 'outside' },
      { kind: 'renamed', name: 'REEBOK-REVAMP-MASTER' },
    ]);
  });

  it('[F3] a theme our list doesn’t hold is never called a renamed copy', () => {
    // Kith's own theme (live check, 2026-12-14): its schema_name is its own, not a base theme's.
    const own: ProbeTheme = {
      name: '12/11 - Homepage Refresh',
      role: 'main',
      schemaName: 'SEED',
      schemaVersion: '1.0.0',
      themeStoreId: null,
    };
    expect(labelsOf(own)).toEqual([
      { kind: 'reports', schemaName: 'SEED', schemaVersion: '1.0.0' },
      { kind: 'outside' },
    ]);
    // With no list at all, Dawn's renamed copy is not named one either.
    expect(labelsOf(RENAMED_DAWN, CHECKED + DAY, EMPTY_LIST)).toEqual([
      { kind: 'reports', schemaName: 'Dawn', schemaVersion: '15.4.1' },
      { kind: 'outside' },
    ]);
    // The list's schema_name must match exactly, as stores report it.
    expect(labelsOf({ ...RENAMED_DAWN, schemaName: 'dawn' })).not.toContainEqual({
      kind: 'renamed',
      name: 'REEBOK-REVAMP-MASTER',
    });
  });

  it('[F3] no Theme Store id and no schema_name: a custom theme, named as the merchant named it', () => {
    expect(labelsOf({ name: 'Shop theme', role: 'main', themeStoreId: null })).toEqual([
      { kind: 'named', name: 'Shop theme' },
      { kind: 'custom' },
    ]);
    expect(labelsOf({ themeStoreId: null })).toEqual([{ kind: 'custom' }]);
  });

  it('[F3] [F3-acceptance] an id our list lacks shows the id with no name; an id we never read claims nothing', () => {
    expect(labelsOf({ ...DAWN_STORE, themeStoreId: 849 })).toEqual([
      { kind: 'reports', schemaName: 'Dawn', schemaVersion: '15.0.0' },
      { kind: 'unlisted', themeStoreId: 849 },
    ]);
    // Without our list, not even Dawn gets its official name.
    expect(labelsOf(DAWN_STORE, CHECKED, EMPTY_LIST).map((l) => l.kind)).toEqual([
      'reports',
      'unlisted',
    ]);
    const { themeStoreId: _none, ...noId } = DAWN_STORE;
    expect(labelsOf(noId)).toEqual([
      { kind: 'reports', schemaName: 'Dawn', schemaVersion: '15.0.0' },
    ]);
  });

  it('[F3] a theme that is not the live one names only the roles that hint at nothing', () => {
    const roleLabel = (role: string) => labelsOf({ ...DAWN_STORE, role }).at(-1);
    for (const role of ['unpublished', 'development', 'demo']) {
      expect(roleLabel(role)).toEqual({ kind: 'not-live', role });
    }
    for (const role of ['archived', 'locked', 'something-new']) {
      expect(roleLabel(role)).toEqual({ kind: 'not-live' });
    }
    expect(labelsOf(DAWN_STORE).map((l) => l.kind)).not.toContain('not-live');
  });

  it('[F3] a headless store has no Online Store theme; no theme at all says nothing', () => {
    expect(themeLabels({ theme: DAWN_STORE, headless: true }, LIST, CHECKED)).toEqual([
      { kind: 'headless' },
    ]);
    expect(labelsOf(undefined)).toEqual([]);
  });
});

describe('our theme list', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

  it('[F15] the bundled list passes the checks every copy must pass, and works with this version', () => {
    const reading = readFingerprintList(bundledFile);
    expect(reading).toMatchObject({ kind: 'ok', droppedLinks: 0 });
    if (reading.kind !== 'ok') return;
    expect(worksWith(reading.list, pkg.version)).toBe(true);
    for (const theme of reading.list.themes) {
      expect(theme.url).toMatch(/^https:\/\/themes\.shopify\.com\/themes\/[a-z0-9-]+$/);
    }
    // F3 rule: an entry rests on its id seen next to its schema_name on a store (docs/MATRIX.md).
    expect(reading.list.themes.map((t) => [t.themeStoreId, t.schemaName])).toEqual([
      [887, 'Dawn'],
      [849, 'Modular'],
      [2481, 'Horizon'],
    ]);
  });

  it('[F15] [F15-acceptance] a link to any host but themes.shopify.com is dropped; the entry stays', () => {
    const withUrl = (url: unknown) => readFingerprintList({ ...LIST, themes: [{ ...DAWN, url }] });
    for (const url of [
      'https://evil.example/themes/dawn',
      'http://themes.shopify.com/themes/dawn',
      'https://themes.shopify.com.evil.example/x',
      'https://user@themes.shopify.com/themes/dawn',
      'javascript:alert(1)',
      42,
    ]) {
      const reading = withUrl(url);
      expect(reading).toMatchObject({ kind: 'ok', droppedLinks: 1 });
      if (reading.kind === 'ok') expect(reading.list.themes[0]).not.toHaveProperty('url');
    }
  });

  it('[F15] a list that breaks the schema or the caps is rejected whole', () => {
    const tooMany = Array.from({ length: FINGERPRINT_THEMES_MAX + 1 }, (_, i) => ({
      ...DAWN,
      themeStoreId: i + 1,
    }));
    const cases: [unknown, string][] = [
      [null, 'shape'],
      [[], 'shape'],
      [{ ...LIST, version: 0 }, 'shape'],
      [{ ...LIST, version: 1.5 }, 'shape'],
      [{ ...LIST, publishedAt: '2026-02-30' }, 'shape'],
      [{ ...LIST, compatibleExtensionVersions: { min: 'any' } }, 'shape'],
      [{ ...LIST, apps: [{ name: 'Klaviyo' }] }, 'shape'],
      [{ ...LIST, themes: [{ ...DAWN, themeStoreId: '887' }] }, 'shape'],
      [{ ...LIST, themes: [{ ...DAWN, latestVersion: 'latest' }] }, 'shape'],
      [{ ...LIST, themes: [{ ...DAWN, name: ' ' }] }, 'shape'],
      [{ ...LIST, themes: [{ ...DAWN, checkedAt: '14/12/2026' }] }, 'shape'],
      [{ ...LIST, themes: [{ ...DAWN, name: 'x'.repeat(FINGERPRINT_TEXT_MAX + 1) }] }, 'too-long'],
      [{ ...LIST, themes: tooMany }, 'too-many'],
      [{ ...LIST, themes: [DAWN, DAWN] }, 'duplicate'],
    ];
    for (const [value, reason] of cases) {
      expect(readFingerprintList(value)).toEqual({ kind: 'rejected', reason });
    }
  });

  it('[F15] a list states the extension versions it works with', () => {
    const range = (min: string, max?: string): FingerprintList => ({
      ...LIST,
      compatibleExtensionVersions: max === undefined ? { min } : { min, max },
    });
    expect(worksWith(range('0.0.1'), '0.0.1')).toBe(true);
    expect(worksWith(range('0.1.0'), '0.0.9')).toBe(false);
    expect(worksWith(range('0.0.1', '0.2'), '0.2.0')).toBe(true);
    expect(worksWith(range('0.0.1', '0.2'), '0.2.1')).toBe(false);
    expect(worksWith(range('0.0.1'), '1.0.0-beta')).toBe(false);
  });

  it('compares dotted versions and nothing else', () => {
    expect(compareVersions('15.0.0', '16.2.0')).toBe(-1);
    expect(compareVersions('16.10.0', '16.9.0')).toBe(1);
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('v1.2', '1.2')).toBeNull();
    expect(compareVersions('2026-12-10-1', '1')).toBeNull();
  });
});
