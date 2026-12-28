// Which loads go beyond the number kept, when space is short, and the order History lists stores in
// (SRS F13, B7; docs/DESIGN.md §7.2, §7.4).
import { describe, expect, it } from 'vitest';
import { isSpaceLow, loadsBeyond, type KeptLoad } from '../../src/core/history/kept';
import { storeEntries, type ListedStore } from '../../src/core/history/stores';
import type { LoadRow } from '../../src/db/saved';
import { countOf, detailsOf, nameOf } from '../../src/panel/views/load-words';
import { FREE_SPACE_LOW_BYTES } from '../../src/shared/limits';
import { STRINGS } from '../../src/shared/strings';

const load = (id: string, finishedAt: number, fields: Partial<KeptLoad> = {}): KeptLoad => ({
  id,
  storeKey: 'one.example',
  kind: 'catalog',
  status: 'complete',
  pinned: 0,
  finishedAt,
  ...fields,
});
const ids = (loads: readonly { id: string }[]): string[] => loads.map(({ id }) => id);

describe('product lists beyond the number kept (F13 "Retention")', () => {
  it('[F13] are the oldest of each store, newest first, counted for each store by itself', () => {
    const loads = [
      load('a1', 1),
      load('a3', 3),
      load('a2', 2),
      load('b1', 1, { storeKey: 'two.example' }),
    ];
    expect(ids(loadsBeyond(loads, 1))).toEqual(['a2', 'a1']);
    expect(ids(loadsBeyond(loads, 2))).toEqual(['a1']);
    expect(loadsBeyond(loads, 3)).toEqual([]);
  });

  it('[F13] a pinned one is neither offered nor counted', () => {
    const loads = [load('new', 9, { pinned: 1 }), load('mid', 5), load('old', 1, { pinned: 1 })];
    expect(loadsBeyond(loads, 1)).toEqual([]);
    expect(ids(loadsBeyond([...loads, load('older', 2)], 1))).toEqual(['older']);
  });

  it('[F13] leaves out what isn’t over, goes by itself, or isn’t the whole product list', () => {
    const loads = [
      load('kept', 9),
      load('going', 3, { status: 'in-progress' }),
      load('gone', 3, { status: 'deleting' }),
      load('off', 3, { deleteAfter: 100 }),
      load('collection', 3, { kind: 'collection' }),
      load('list', 3, { kind: 'collection-list' }),
      load('gaps', 2, { status: 'incomplete' }),
    ];
    expect(ids(loadsBeyond(loads, 1))).toEqual(['gaps']);
  });
});

describe('little space left (B7)', () => {
  it('[F13] [D88] is under 1 GB free, or 80 % of what Chrome allows', () => {
    expect(isSpaceLow({ used: 0, free: FREE_SPACE_LOW_BYTES })).toBe(false);
    expect(isSpaceLow({ used: 0, free: FREE_SPACE_LOW_BYTES - 1 })).toBe(true);
    expect(isSpaceLow({ used: 7_900_000_000, free: 2_100_000_000 })).toBe(false);
    expect(isSpaceLow({ used: 8_000_000_000, free: 2_000_000_000 })).toBe(true);
  });
});

describe('the saved stores’ order (DESIGN §7.2)', () => {
  const store = (storeKey: string, lastUsedAt: number, myshopifyDomain?: string): ListedStore => ({
    storeKey,
    lastUsedAt,
    ...(myshopifyDomain === undefined ? {} : { myshopifyDomain }),
  });

  it('[F13] last used first, with one Shopify store’s addresses together', () => {
    const entries = storeEntries([
      store('old.example', 1, 'a.myshopify.com'),
      store('other.example', 5, 'b.myshopify.com'),
      store('new.example', 9, 'a.myshopify.com'),
      store('a.myshopify.com', 3),
      store('unknown.example', 7),
    ]);
    expect(entries.map(({ store: { storeKey }, also }) => [storeKey, also])).toEqual([
      ['new.example', ['a.myshopify.com', 'old.example']],
      ['a.myshopify.com', ['new.example', 'old.example']],
      ['old.example', ['new.example', 'a.myshopify.com']],
      ['unknown.example', []],
      ['other.example', []],
    ]);
  });
});

describe('a saved load in words', () => {
  const H = STRINGS.history;
  const row = (fields: object): LoadRow =>
    ({ status: 'complete', report: { received: 12 }, ...fields }) as unknown as LoadRow;

  it('[F13] names what was loaded, how much of it, and how it ended', () => {
    const cases: [LoadRow, string, string][] = [
      [row({ kind: 'catalog' }), H.load.catalog, `${H.products(12)}, ${H.status.complete}`],
      [
        row({ kind: 'collection', collection: { handle: 'shirts', title: 'Shirts' } }),
        H.load.collection('Shirts'),
        `${H.products(12)}, ${H.status.complete}`,
      ],
      [
        row({ kind: 'collection', collection: { handle: 'shirts' }, status: 'incomplete' }),
        H.load.collection('shirts'),
        `${H.products(12)}, ${H.status.incomplete}`,
      ],
      [
        row({ kind: 'collection-list', status: 'in-progress' }),
        H.load.list,
        `${H.collections(12)}, ${H.status['in-progress']}`,
      ],
      [
        row({ kind: 'collection-list', membership: { read: 1 } }),
        H.load.membership,
        `${H.collections(1)}, ${H.status.complete}`,
      ],
    ];
    for (const [load, name, details] of cases) {
      expect([nameOf(load), detailsOf(load)]).toEqual([name, details]);
    }
    expect(countOf(row({ kind: 'catalog' }))).toBe(12);
  });
});
