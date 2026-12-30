// A job's scope comes back from the database: every kind is checked before use, and a damaged one
// is refused rather than guessed at (docs/DESIGN.md §5.1, §5.6). Nothing here reaches a database.
import { describe, expect, it } from 'vitest';
import { readCatalogScope } from '../../src/app/catalog';
import { readListExportScope } from '../../src/app/collections-export';
import { readEnrichScope } from '../../src/app/enrich';
import {
  importAskOf,
  importRemarksOf,
  isCollectionsExport,
  readExportScope,
  savedFilesOf,
} from '../../src/app/export';
import type { JobRecord } from '../../src/core/jobs/job';

const at = { origin: 'https://shop.example', prefix: '/', reported: null };
/** Origins that aren't one: a path, another scheme, no address, no text. */
const BAD_ORIGINS = ['https://shop.example/', 'ftp://shop.example', 'shop', 7];
const damaged = (good: object, bad: Record<string, unknown[]>): unknown[] => [
  null,
  'text',
  ...Object.entries(bad).flatMap(([key, values]) =>
    values.map((value) => ({ ...good, [key]: value })),
  ),
];

describe('a saved scope', () => {
  it('[F5] a catalog’s: its address, and at most one way of reading it', () => {
    const market = { country: 'FR', language: null };
    const graphql = { ...at, reader: 'storefront-graphql', market };
    const collection = { ...at, collection: { handle: 'sale' } };
    const good = [
      at,
      { ...at, prefix: '/en-fr/', reported: 12 },
      graphql,
      collection,
      // The visit's market is for further variants too, whatever the load reads (F5 step 2b).
      { ...at, market },
      { ...collection, market },
      { ...at, headless: true },
    ];
    for (const value of good) {
      expect(readCatalogScope(value)).toEqual(value);
    }
    expect(readCatalogScope({ ...graphql, market: { country: 'BR', language: 'PT_BR' } })).toEqual({
      ...graphql,
      market: { country: 'BR', language: 'PT_BR' },
    });
    const bad = [
      ...damaged(at, {
        origin: BAD_ORIGINS,
        prefix: ['en', null],
        reported: ['12', 1.5],
        reader: ['atom'],
        market: ['FR', { country: 'fr', language: null }],
        collection: [{ handle: '' }],
        headless: [false, 1],
      }),
      // A store without the Online Store has no list to name, and its job tries both other ways.
      { ...collection, headless: true },
      { ...graphql, headless: true },
      ...damaged(graphql, {
        market: [null, { country: 'fr', language: null }, { country: 'FR', language: 'english' }],
        // A collection is read from its own list only.
        collection: [{ handle: 'sale' }],
      }),
    ];
    for (const value of bad) expect(readCatalogScope(value), JSON.stringify(value)).toBeNull();
  });

  it('[D78] an enrichment’s: the catalog it fills, and that catalog’s address', () => {
    const good = { snapshotId: 's1', origin: at.origin, prefix: '/' };
    expect(readEnrichScope(good)).toEqual(good);
    const bad = damaged(good, { snapshotId: ['', 4], origin: BAD_ORIGINS, prefix: ['x', null] });
    for (const value of bad) expect(readEnrichScope(value), JSON.stringify(value)).toBeNull();
  });

  it('[F8] an export’s: a known format of known products', () => {
    const good = { snapshotId: 's1', kind: 'all', format: 'json', planned: 3 };
    expect(readExportScope(good)).toEqual(good);
    const bad = damaged(good, {
      snapshotId: [null],
      kind: ['some'],
      format: ['xlsx'],
      planned: ['3'],
      runId: [4],
    });
    for (const value of bad) expect(readExportScope(value), JSON.stringify(value)).toBeNull();
    expect(readListExportScope(null)).toBeNull();
  });
});

describe('what an export job says about itself (DESIGN §8.1, §8.5)', () => {
  const job = (fields: object) =>
    ({ type: 'export', scope: null, cursor: null, ...fields }) as JobRecord;

  it('[F6] belongs with the collections when it is one’s products or the list', () => {
    const one = { snapshotId: 's1', kind: 'collection', format: 'json', planned: 3 };
    expect(isCollectionsExport(job({ scope: one }))).toBe(true);
    expect(isCollectionsExport(job({ scope: { ...one, kind: 'all' } }))).toBe(false);
    expect(isCollectionsExport(job({ scope: one, type: 'catalog' }))).toBe(false);
  });

  it('[F8] names only files it saved, and asks only a question it can show', () => {
    expect(savedFilesOf(job({}))).toEqual([]);
    expect(savedFilesOf(job({ cursor: { v: 1, files: ['a.csv', 7, 'b.txt'] } }))).toEqual([
      'a.csv',
      'b.txt',
    ]);
    expect(savedFilesOf(job({ type: 'catalog', cursor: { v: 1, files: ['a.csv'] } }))).toEqual([]);

    const ask = { problems: 2, lines: ['one', 2, 'two'] };
    expect(importAskOf(job({ cursor: { v: 1, ask } }))).toEqual({
      problems: 2,
      lines: ['one', 'two'],
    });
    expect(importAskOf(job({ type: 'catalog', cursor: { v: 1, ask } }))).toBeNull();
    for (const bad of [null, 'text', { problems: '2', lines: [] }, { problems: 2 }]) {
      expect(importAskOf(job({ cursor: { v: 1, ask: bad } }))).toBeNull();
      expect(importRemarksOf(job({ cursor: { v: 1, remarks: bad } }))).toBeNull();
    }
    // The question and the remarks are told apart.
    const both = job({ cursor: { v: 1, ask, remarks: { problems: 1, lines: ['three'] } } });
    expect(importAskOf(both)?.lines).toEqual(['one', 'two']);
    expect(importRemarksOf(both)).toEqual({ problems: 1, lines: ['three'] });
    expect(importRemarksOf(job({}))).toBeNull();
  });
});
