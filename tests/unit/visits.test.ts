// What changed in a store between visits (SRS F13 "Theme, apps", F4 "Change tracking", F15; docs/
// DESIGN.md §7.6): what counts, what is only the visitor's, and what was never looked at. The apps and
// the store are made up.
import { describe, expect, it } from 'vitest';
import type { AppPatterns } from '../../src/core/fingerprints/app-entry';
import { readingOf, type AppReading } from '../../src/core/fingerprints/findings';
import { readFingerprintList, type FingerprintList } from '../../src/core/fingerprints/list';
import { questionsOf } from '../../src/core/fingerprints/match';
import type { AppSignals } from '../../src/core/fingerprints/signals';
import { visitChanges, type ComparedVisit, type VisitChange } from '../../src/core/history/visits';
import type { ProbeTheme } from '../../src/core/page/probe-result';
import type { StoreProfile } from '../../src/core/shopify/profile';

const ORIGIN = 'https://shop.example';

function listOf(version: number, apps: Record<string, Partial<AppPatterns>>): FingerprintList {
  const reading = readFingerprintList({
    version,
    publishedAt: '2026-12-24',
    compatibleExtensionVersions: { min: '0.0.1' },
    apps: Object.entries(apps).map(([id, patterns]) => ({
      id,
      name: id.toUpperCase(),
      maker: 'A maker',
      category: 'reviews',
      url: `https://apps.shopify.com/${id}`,
      patterns,
      checkedAt: '2026-12-24',
    })),
    themes: [],
  });
  if (reading.kind !== 'ok') throw new Error(reading.reason);
  return reading.list;
}
const LIST = listOf(5, {
  a: { addresses: ['a.example/'] },
  b: { addresses: ['b.example/'], globals: ['bApp'] },
  weak: { globals: ['weakApp'] },
});
const A = 'https://a.example/a.js';
const B = 'https://b.example/b.js';

const page = (
  path: string,
  shown: Partial<AppSignals>,
  { list = LIST, settled = true, at = 0 } = {},
): AppReading =>
  readingOf(
    { path, root: '/' },
    {
      origin: ORIGIN,
      scripts: [],
      others: [],
      scriptTags: [],
      globals: [],
      markers: [],
      links: [],
      truncated: false,
      ...shown,
    },
    questionsOf(list),
    { from: 'open', firstAt: at, at, settled },
  );

/** Visit `n`, from time `10n` to `10n + 5`. */
const visit = (
  n: number,
  { pages, ...profile }: StoreProfile & { pages?: AppReading[] } = {},
): ComparedVisit => ({
  id: `v${n}`,
  firstAt: n * 10,
  lastAt: n * 10 + 5,
  profile,
  ...(pages === undefined ? {} : { apps: { fingerprintVersion: 1, apps: [], pages } }),
});
const changesOf = (visits: ComparedVisit[], list = LIST): Record<string, VisitChange[]> =>
  Object.fromEntries(visitChanges(visits, { origin: ORIGIN, list }));

const themed = (theme: ProbeTheme): StoreProfile => ({ theme: { value: theme, source: 'page' } });
const DAWN: ProbeTheme = { id: 1, name: 'Spring', schemaName: 'Dawn', schemaVersion: '12.0.0' };

describe('the theme between visits (F13)', () => {
  it('[F13] another theme, another version, or another name of it', () => {
    const newer = { ...DAWN, schemaVersion: '15.0.0' };
    const other = { id: 2, name: 'Spring', schemaName: 'Dawn', schemaVersion: '15.0.0' };
    expect(changesOf([visit(1, themed(DAWN)), visit(2, themed(newer)), visit(3, themed(other))]))
      // A copy with the same names is still another theme.
      .toEqual({
        v2: [{ kind: 'theme', before: DAWN, after: newer, since: 15 }],
        v3: [{ kind: 'theme', before: newer, after: other, since: 25 }],
      });
  });

  it('[F13] a previewed theme isn’t the store’s, and what one page left out isn’t gone', () => {
    const preview = { id: 9, name: 'Draft', schemaName: 'Sense', role: 'unpublished' };
    const next = { ...DAWN, id: 3, name: 'Summer' };
    const visits = [
      visit(1, themed({ ...DAWN, role: 'main' })),
      visit(2, themed(preview)),
      // The home page's HTML gives fewer values.
      visit(3, themed({ name: 'Spring' })),
      visit(4, themed(DAWN)),
      visit(5),
      visit(6, themed(next)),
    ];
    expect(changesOf(visits)).toEqual({
      v6: [{ kind: 'theme', before: DAWN, after: next, since: 45 }],
    });
  });
});

describe('what the store says of itself (F13)', () => {
  it('[F13] each fact is held against the latest visit that had it; the visitor’s own aren’t', () => {
    const count = (value: number): StoreProfile => ({ productCount: { value, source: 'meta' } });
    const viewing = (value: string): StoreProfile => ({
      viewingCurrency: { value, source: 'page' },
      marketRoot: { value: value === 'USD' ? '/' : '/fr/', source: 'page' },
      locale: { value: value === 'USD' ? 'en' : 'fr', source: 'page' },
    });
    const visits = [
      visit(1, { ...count(40), ...viewing('USD'), name: { value: 'Shop', source: 'meta' } }),
      // `/meta.json` didn't answer.
      visit(2, viewing('EUR')),
      visit(3, { ...count(42), name: { value: 'Shop', source: 'meta' } }),
      visit(4, { ...count(42), name: { value: 'The shop', source: 'meta' } }),
    ];
    expect(changesOf(visits)).toEqual({
      v3: [{ kind: 'fact', fact: 'productCount', before: 40, after: 42, since: 15 }],
      v4: [{ kind: 'fact', fact: 'name', before: 'Shop', after: 'The shop', since: 35 }],
    });
  });
});

describe('the apps between visits (F13, F4 "Change tracking")', () => {
  const came = (name: string, since: number) => ({ kind: 'app', name, seen: true, since });
  const left = (name: string, since: number) => ({ kind: 'app', name, seen: false, since });

  it('[F13] [F4] on the same page, an app that came and one that went', () => {
    const visits = [
      visit(1, { pages: [page('/', { scripts: [A] })] }),
      visit(2, { pages: [page('/', { scripts: [B] })] }),
      visit(3, { pages: [page('/', { scripts: [A] })] }),
    ];
    expect(changesOf(visits)).toEqual({
      v2: [left('A', 10), came('B', 10)],
      v3: [came('A', 20), left('B', 20)],
    });
  });

  it('[F13] [F4] pages differ: one never looked at before proves nothing', () => {
    const visits = [
      visit(1, { pages: [page('/', { scripts: [A] })] }),
      // The product page shows B, and not A: neither is news.
      visit(2, { pages: [page('/products/x', { scripts: [B] })] }),
      // B on the home page now: it was seen before on another page.
      visit(3, { pages: [page('/', { scripts: [A, B] })] }),
      // Gone from the home page, but the product page still shows it.
      visit(4, {
        pages: [page('/', { scripts: [B] }), page('/products/x', { scripts: [A, B] })],
      }),
    ];
    expect(changesOf(visits)).toEqual({});
  });

  it('[F13] [F4] the visit before didn’t open that page: held against the last one that did', () => {
    const visits = [
      visit(1, { pages: [page('/', { scripts: [A] })] }),
      visit(2, { pages: [page('/collections/all', { scripts: [A] })] }),
      visit(3, { pages: [page('/', {})] }),
      // Missing on another page too: that isn't told twice.
      visit(4, { pages: [page('/collections/all', {})] }),
    ];
    // Last seen at visit 2, on the other page.
    expect(changesOf(visits)).toEqual({ v3: [left('A', 20)] });
  });

  it('[F13] [F4] a look that wasn’t whole proves nothing missing, and a weak match is never told', () => {
    const visits = [
      visit(1, { pages: [page('/', {}, { settled: false })] }),
      visit(2, { pages: [page('/', { scripts: [A] })] }),
      visit(3, { pages: [page('/', { truncated: true })] }),
      visit(4, { pages: [page('/', { scripts: [A], globals: ['weakApp'] })] }),
      visit(5, { pages: [page('/account', {})] }),
      visit(6, { pages: [page('/account', { scripts: [B] })] }),
    ];
    // An account page is kept without its address (R344), so two of them can't be told to be one.
    expect(changesOf(visits)).toEqual({});
  });

  it('[F13] [F15] [F15-acceptance] a newer app list alone never makes a change', () => {
    const before = listOf(4, { a: { addresses: ['a.example/'] } });
    const visits = [
      // Read when the list knew neither B's address nor its name on the page.
      visit(1, { pages: [page('/', { scripts: [A, B] }, { list: before })] }),
      visit(2, { pages: [page('/', { scripts: [A, B], globals: ['bApp'] })] }),
    ];
    expect(changesOf(visits)).toEqual({});
    // Two signals make a sure match, but the earlier look never asked for either.
    const later = listOf(6, { c: { globals: ['cApp'], markers: ['.c-app'] } });
    const shown = { globals: ['cApp'], markers: ['.c-app'] };
    const now = visit(2, { pages: [page('/', shown, { list: later })] });
    expect(changesOf([visit(1, { pages: [page('/', {})] }), now], later)).toEqual({});
    const asked = visit(1, { pages: [page('/', {}, { list: later })] });
    expect(changesOf([asked, now], later)).toEqual({ v2: [came('C', 10)] });
  });
});
