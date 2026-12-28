// The user's URL rules and the selectors used before (SRS F10; docs/DESIGN.md §11.4, §12.1): what is
// taken from storage, which rules are for a page, and what one makes of an address. That a pattern
// can't hold the panel up is in tests/browser/url-rules.test.ts, with the real worker.
import { describe, expect, it } from 'vitest';
import { readScroll, readWithin } from '../../src/core/images/found';
import {
  isPattern,
  readRules,
  rewriteWith,
  RULE_SITES_MAX,
  rulesOfPage,
  selectorsIn,
  siteIn,
  type UrlRule,
} from '../../src/core/images/url-rules';
import { readSelectors, withSelector } from '../../src/core/settings/lists';
import {
  SCAN_ADDRESS_MAX,
  SELECTOR_MAX,
  SELECTORS_KEPT,
  URL_RULE_CHARS_MAX,
  URL_RULES_ACTIVE,
  URL_RULES_KEPT,
} from '../../src/shared/limits';

const rule = (some: Partial<UrlRule> = {}): UrlRule => ({
  id: 'one',
  name: 'Originals',
  find: '-\\d+x\\d+(?=\\.)',
  replace: '',
  on: true,
  where: { by: 'sites', sites: ['shop.test'] },
  ...some,
});

describe('URL rules from storage and from the form', () => {
  it('[F10] [F14] come back as they went in; what can’t be used is left out', () => {
    const kept = [
      rule(),
      rule({ id: 'two', on: false, where: { by: 'selector', selector: '.grid img' } }),
    ];
    expect(readRules(structuredClone(kept))).toEqual(kept);
    expect(readRules('nothing')).toEqual([]);
    expect(
      readRules([
        null,
        7,
        rule({ id: 'has space' }),
        rule({ find: '(' }),
        rule({ find: '' }),
        rule({ find: 'a'.repeat(URL_RULE_CHARS_MAX + 1) }),
        rule({ replace: 'a'.repeat(URL_RULE_CHARS_MAX + 1) }),
        rule({ where: { by: 'sites', sites: [] } }),
        rule({ where: { by: 'sites', sites: ['no site'] } }),
        rule({ where: { by: 'selector', selector: '' } }),
        rule({ where: { by: 'selector', selector: 'a'.repeat(SELECTOR_MAX + 1) } }),
        { ...rule(), where: { by: 'everywhere' } },
        { ...rule(), name: 5 },
      ]),
    ).toEqual([]);
    // The same one twice counts once, and there is an end to them.
    expect(readRules([rule(), rule({ name: 'Again' })])).toEqual([rule()]);
    const many = Array.from({ length: URL_RULES_KEPT + 5 }, (_, n) => rule({ id: `r${n}` }));
    expect(readRules(many)).toHaveLength(URL_RULES_KEPT);
    const sites = Array.from({ length: RULE_SITES_MAX + 5 }, (_, n) => `s${n}.test`);
    const [wide] = readRules([rule({ where: { by: 'sites', sites } })]);
    expect(wide?.where).toEqual({ by: 'sites', sites: sites.slice(0, RULE_SITES_MAX) });
  });

  it('[F10] one that was too slow stays off, whatever storage says', () => {
    expect(readRules([rule({ on: true, tooSlow: true })])).toEqual([
      rule({ on: false, tooSlow: true }),
    ]);
  });

  it('[F10] a site in what someone types, with or without its address around it', () => {
    expect(
      [
        ' Shop.test ',
        'https://www.shop.test/a?b=1',
        'shop.test:8080/x',
        'münchen.test',
        '',
        'two words',
        'https://',
      ].map(siteIn),
    ).toEqual(['shop.test', 'shop.test', 'shop.test', 'xn--mnchen-3ya.test', null, null, null]);
  });

  it('[F10] only a regular expression is a pattern', () => {
    expect(['a+', '(a', '', '[', '(?<n>x)'].map(isPattern)).toEqual([
      true,
      false,
      false,
      false,
      true,
    ]);
  });
});

describe('the rules of a page', () => {
  const page = 'https://www.shop.test/look';
  const ids = (rules: UrlRule[]): string[] => rules.map(({ id }) => id);

  it('[F10] by site, its subdomains included, or by what a selector finds', () => {
    const rules = [
      rule(),
      rule({ id: 'near', where: { by: 'sites', sites: ['myshop.test', 'shop.test.evil.test'] } }),
      rule({ id: 'sub', where: { by: 'sites', sites: ['eu.shop.test'] } }),
      rule({ id: 'found', where: { by: 'selector', selector: '.grid' } }),
      rule({ id: 'missing', where: { by: 'selector', selector: '.list' } }),
      rule({ id: 'off', on: false }),
    ];
    expect(selectorsIn(rules)).toEqual(['.grid', '.list']);
    const { here, used, over } = rulesOfPage(rules, page, new Set(['.grid']));
    expect([...here]).toEqual(['one', 'found', 'off']);
    expect(ids(used)).toEqual(['one', 'found']);
    expect(over).toEqual([]);
    expect(ids(rulesOfPage(rules, 'https://eu.shop.test/', new Set()).used)).toEqual([
      'one',
      'sub',
    ]);
    expect(rulesOfPage(rules, 'no address', new Set()).used).toEqual([]);
  });

  it('[F10] at most five at once, the first of the list, and the rest is said', () => {
    const rules = Array.from({ length: URL_RULES_ACTIVE + 2 }, (_, n) => rule({ id: `r${n}` }));
    const { used, over } = rulesOfPage(rules, page, new Set());
    expect(ids(used)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4']);
    expect(ids(over)).toEqual(['r5', 'r6']);
  });
});

describe('what a rule makes of an address', () => {
  const on = (find: string, replace: string, ...urls: string[]) =>
    rewriteWith({ find, replace, urls });

  it('[F10] the first match, capitals or not, with groups; null where nothing changes', () => {
    expect(
      on(
        '-(\\d+)x\\d+\\.',
        '-w$1.',
        'https://a.test/p-300x200.jpg',
        'https://a.test/p-3x2.x-4x5.png',
        'https://a.test/p.jpg',
      ),
    ).toEqual({
      made: ['https://a.test/p-w300.jpg', 'https://a.test/p-w3.x-4x5.png', null],
      refused: 0,
    });
    expect(on('THUMBS/', '', 'https://a.test/thumbs/p.jpg').made).toEqual(['https://a.test/p.jpg']);
    // The same address, only written another way, is no change.
    expect(on('a\\.test', 'A.test', 'https://a.test/p.jpg')).toEqual({ made: [null], refused: 0 });
  });

  it('[F10] nothing but a web address without a password counts; the page’s own is kept', () => {
    const url = 'https://a.test/p.jpg';
    for (const replace of [
      'javascript:alert(1)//',
      'data:image/png,',
      'file:///c:/',
      'chrome-extension://abc/',
      'https://user:secret@a.test/',
      'nonsense',
      `https://a.test/${'a'.repeat(SCAN_ADDRESS_MAX)}`,
    ]) {
      expect(on('^https://a\\.test/', replace, url)).toEqual({ made: [null], refused: 1 });
    }
  });
});

describe('what the page’s helper says of it', () => {
  it('[F10] [D55] which part was read, and how far it was scrolled: nonsense is the whole page', () => {
    expect(readWithin({ by: 'element', name: 'ul#a', matched: 3 })).toEqual({
      by: 'element',
      name: 'ul#a',
    });
    expect(readWithin({ by: 'element', name: 'x'.repeat(200) }).name).toHaveLength(100);
    expect(readWithin({ by: 'selector', matched: 4 })).toEqual({ by: 'selector', matched: 4 });
    expect(readWithin({ by: 'selector', matched: -1 })).toEqual({ by: 'selector', matched: 0 });
    for (const odd of [null, 'area', { by: 'moon' }])
      expect(readWithin(odd)).toEqual({ by: 'page' });
    expect(readScroll({ ended: 'time', screens: 7 })).toEqual({ ended: 'time', screens: 7 });
    expect(readScroll({ ended: 'moon', screens: 'x' })).toEqual({ ended: 'stopped', screens: 0 });
  });
});

describe('the selectors used before', () => {
  it('[F10] [F14] the last one first, each once, and only the last fifty', () => {
    expect(withSelector(['.a', '.b'], '.b')).toEqual(['.b', '.a']);
    const many = Array.from({ length: SELECTORS_KEPT }, (_, n) => `.s${n}`);
    const next = withSelector(many, '.new');
    expect(next).toHaveLength(SELECTORS_KEPT);
    expect([next[0], next.at(-1)]).toEqual(['.new', `.s${SELECTORS_KEPT - 2}`]);
    expect(readSelectors({})).toEqual([]);
    expect(readSelectors(['.a', 7, '', null, 'a'.repeat(SELECTOR_MAX + 1), '.a'])).toEqual(['.a']);
  });
});
