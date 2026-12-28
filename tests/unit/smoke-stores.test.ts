// The short live check's plan and its verdict (docs/DESIGN.md §13.7, D59): which store is asked for
// what, and what a run means for a release. No store is asked here.
import { describe, expect, it } from 'vitest';
import { READERS, REQUESTS_MAX, type Finding, type SmokeReader } from '../live/smoke/readers';
import { inOrder, linesOf, problemsOf, STORES, unread, type StoreRun } from '../live/smoke/stores';

const run = (host: string, ...findings: Finding[]): StoreRun => ({
  host,
  readers: findings.map(({ reader }) => reader),
  findings,
});
const ok = (reader: SmokeReader): Finding => ({ reader, result: 'ok' });
const failed = (reader: SmokeReader, why = 'changed'): Finding => ({
  reader,
  result: 'failed',
  why,
});
const missed = (reader: SmokeReader): Finding => ({ reader, result: 'not-checked', why: 'no' });

describe('which store is asked for what', () => {
  it('[D59] at most five requests to a store, each thing after what it needs', () => {
    for (const { url, readers } of STORES) {
      // The open page is read where it is: it asks nothing.
      const asked = readers.filter((reader) => reader !== 'page');
      expect(asked.length, url).toBeLessThanOrEqual(REQUESTS_MAX);
      expect(new Set(readers).size, url).toBe(readers.length);
      expect(inOrder(readers), url).toBe(true);
    }
    expect(inOrder(['product-js', 'products'])).toBe(false);
    expect(inOrder(['sitemap', 'product-sitemap'])).toBe(true);
  });

  it('[D59] every reader is tried on two stores, each store once', () => {
    for (const reader of READERS) {
      const on = STORES.filter(({ readers }) => readers.includes(reader));
      expect(on.length, reader).toBeGreaterThanOrEqual(2);
    }
    expect(new Set(STORES.map(({ url }) => new URL(url).host)).size).toBe(STORES.length);
    for (const { url } of STORES) expect(url).toMatch(/^https:/);
  });
});

describe('what a run means', () => {
  it('[D59] passes when every reader worked somewhere and failed nowhere', () => {
    expect(problemsOf([run('a.test', ok('meta'), ok('cart')), run('b.test', ok('meta'))])).toEqual(
      [],
    );
    // One store turned us away: the other one speaks for the reader.
    expect(problemsOf([run('a.test', missed('meta')), run('b.test', ok('meta'))])).toEqual([]);
  });

  it('[D59] one failure stops a release, even where another store passed', () => {
    const runs = [run('a.test', ok('meta')), run('b.test', failed('meta', 'the reason'))];
    expect(problemsOf(runs)).toEqual(['meta on b.test: the reason']);
  });

  it('[D59] a reader no store let us try isn’t taken for a pass', () => {
    const runs = [
      run('a.test', missed('cart')),
      { host: 'b.test', readers: ['cart' as const], findings: unread(['cart'], 'closed') },
    ];
    expect(problemsOf(runs)).toEqual(['cart: checked on no store']);
    // Nor one that a run lost on the way.
    expect(problemsOf([{ host: 'a.test', readers: ['sitemap'], findings: [] }])).toEqual([
      'sitemap: checked on no store',
    ]);
  });

  it('says each reader’s result in a line of its own', () => {
    const lines = linesOf({
      findings: [
        ok('page'),
        { reader: 'meta', result: 'ok', note: 'city is of another type' },
        failed('cart', 'the reason'),
        missed('products'),
      ],
    });
    expect(lines.map((line) => line.replace(/ {2,}/g, ' | '))).toEqual([
      ' | page | pass',
      ' | meta | pass | city is of another type',
      ' | cart | FAIL | the reason',
      ' | products | not checked | no',
    ]);
  });
});
