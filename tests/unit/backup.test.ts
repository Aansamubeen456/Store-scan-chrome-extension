// The history backup's file as it is read back (SRS F13; docs/DESIGN.md §7.5): lines cut out of whatever
// pieces unpacking gives, limits against a file made to do harm, and values that are what they should
// be or refused.
import { describe, expect, it } from 'vitest';
import { backupName } from '../../src/core/export/names';
import {
  BACKUP_FORMAT,
  indexText,
  Lines,
  NewerBackup,
  NotABackup,
  readIndex,
  readLine,
  storeFiles,
  UnpackLimits,
} from '../../src/core/history/backup';
import {
  appFindings,
  catalogReport,
  productRecord,
  storeProfile,
} from '../../src/core/history/backup-checks';
import {
  BadShape,
  count,
  countsOf,
  maybe,
  oneOf,
  orNull,
  readOrNull,
  shape,
  text,
  time,
} from '../../src/core/history/shape';
import {
  BACKUP_ENTRIES_MAX,
  BACKUP_FILE_MAX_BYTES,
  BACKUP_RATIO_FROM_BYTES,
  BACKUP_RATIO_MAX,
  BACKUP_UNPACKED_MAX_BYTES,
} from '../../src/shared/limits';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);

/** The file's lines when it arrives in pieces of this many bytes. */
function linesOf(file: string, piece: number, max = 1_000): string[] {
  const lines = new Lines(max);
  const all = bytes(file);
  const found: string[] = [];
  for (let at = 0; at < all.length; at += piece) {
    found.push(...lines.push(all.subarray(at, at + piece)));
  }
  return [...found, ...lines.end()];
}

describe('the lines of a backup (F13)', () => {
  it('[F13] come out whole wherever the pieces are cut, even inside a letter', () => {
    const file = 'one\nCafé 日本 🎽\n\nthree\nno line break at the end';
    const wanted = ['one', 'Café 日本 🎽', 'three', 'no line break at the end'];
    for (const piece of [1, 2, 3, 5, 7, 1_000]) expect(linesOf(file, piece)).toEqual(wanted);
    expect(linesOf('', 4)).toEqual([]);
    expect(linesOf('one\n', 2)).toEqual(['one']);
  });

  it('[F13] a line that is too long ends the reading before it is all in memory', () => {
    expect(linesOf('x'.repeat(50), 8, 50)).toHaveLength(1);
    expect(() => linesOf('x'.repeat(51), 8, 50)).toThrow(NotABackup);
    expect(() => linesOf(`${'x'.repeat(51)}\nshort`, 1_000, 50)).toThrow(NotABackup);
  });

  it('[F13] bytes that are no text are refused', () => {
    expect(() => new Lines(100).push(new Uint8Array([0x7b, 0xff, 0xfe]))).toThrow(NotABackup);
    const cut = new Lines(100);
    cut.push(bytes('é').subarray(0, 1));
    expect(() => cut.end()).toThrow(NotABackup);
  });

  it('[F13] each says what it is', () => {
    expect(readLine('{"store":{"a":1}}')).toEqual({ kind: 'store', row: { a: 1 } });
    expect(readLine('{"product":{"id":"1"},"record":{"b":2}}')).toEqual({
      kind: 'product',
      row: { id: '1' },
      record: { b: 2 },
    });
    expect(readLine('{"product":{}}')).toEqual({ kind: 'product', row: {}, record: undefined });
    for (const line of ['{', '[]', '"store"', 'null', '{}', '{"job":{}}']) {
      expect(() => readLine(line), line).toThrow(NotABackup);
    }
  });
});

describe('what a file may unpack to (F13)', () => {
  it('[F13] a file that packs too well, or holds too much, is refused while it is read', () => {
    const packed = BACKUP_RATIO_FROM_BYTES / BACKUP_RATIO_MAX;
    const limits = new UnpackLimits(packed);
    limits.add(BACKUP_RATIO_FROM_BYTES);
    expect(() => limits.add(1)).toThrow(NotABackup);
    // A small file of much the same text can pack as well as that.
    expect(() => new UnpackLimits(10).add(BACKUP_RATIO_FROM_BYTES)).not.toThrow();

    const large = new UnpackLimits(BACKUP_FILE_MAX_BYTES);
    large.add(BACKUP_UNPACKED_MAX_BYTES);
    expect(() => large.add(1)).toThrow(NotABackup);
    expect(() => new UnpackLimits(BACKUP_FILE_MAX_BYTES + 1)).toThrow(NotABackup);
  });

  it('[F13] nor may it hold any number of files', () => {
    const limits = new UnpackLimits(1_000);
    for (let n = 0; n < BACKUP_ENTRIES_MAX; n += 1) limits.entry();
    expect(() => limits.entry()).toThrow(NotABackup);
  });
});

describe('the list of a backup’s stores (F13)', () => {
  const index = {
    extensionVersion: '1.2.0',
    exportedAt: '2026-12-28T10:00:00.000Z',
    stores: storeFiles(['shop.example', 'shop.example:8443', 'xn--caf-dma.example']),
  };

  it('[F13] names one file for each store, never the same twice', () => {
    expect(index.stores.map(({ file }) => file)).toEqual([
      'stores/001_shop.example.ndjson',
      'stores/002_shop.example-8443.ndjson',
      'stores/003_xn--caf-dma.example.ndjson',
    ]);
    expect(readIndex(indexText(index))).toMatchObject(index);
  });

  it('[F13] a newer Store Scan’s is told apart from what is none', () => {
    const with_ = (change: object): string =>
      JSON.stringify({ ...(JSON.parse(indexText(index)) as object), ...change });
    expect(() => readIndex(with_({ formatVersion: BACKUP_FORMAT + 1, stores: 'new' }))).toThrow(
      NewerBackup,
    );
    for (const change of [
      { kind: 'something-else' },
      { kind: 'something-else', formatVersion: 2 },
      { formatVersion: 0 },
      { formatVersion: '1' },
      { stores: {} },
      { stores: [{ file: 1, storeKey: 'shop.example' }] },
    ]) {
      expect(() => readIndex(with_(change)), JSON.stringify(change)).toThrow(NotABackup);
    }
    for (const json of ['', 'null', '[]', '{}', 'not json']) {
      expect(() => readIndex(json), json).toThrow(NotABackup);
    }
  });

  it('[F13] the file is named by the local time it was made, and by no store', () => {
    expect(backupName(Date.UTC(2026, 11, 28, 21, 5), 300)).toBe(
      'StoreScan/store-scan-history_2026-12-29-0205.zip',
    );
  });
});

describe('values read back (F13, §11.2)', () => {
  it('[F13] are built from the fields we know, or refused whole', () => {
    const pair = shape<{ a: string; b?: number }>({ a: text, b: maybe(count) });
    expect(pair({ a: 'x', b: 2, more: 1 })).toEqual({ a: 'x', b: 2 });
    expect(pair({ a: 'x' })).toEqual({ a: 'x' });
    // A field of the prototype is no field.
    expect(readOrNull(pair, Object.create({ a: 'x' }))).toBeNull();
    for (const value of [null, [], 'x', {}, { a: 1 }, { a: 'x', b: -1 }, { a: 'x', b: null }]) {
      expect(readOrNull(pair, value), JSON.stringify(value)).toBeNull();
    }
    expect(() => pair(null)).toThrow(BadShape);
    expect(() =>
      readOrNull(() => {
        throw new RangeError('a fault of ours');
      }, 1),
    ).toThrow(RangeError);
  });

  it('[F13] times a clock can show, whole counts and known words only', () => {
    expect(orNull(time)(null)).toBeNull();
    expect(time(1_800_000_000_000)).toBe(1_800_000_000_000);
    for (const value of [8.7e15, 1.5, Number.NaN, '1']) {
      expect(readOrNull(time, value)).toBeNull();
    }
    const word = oneOf({ high: true, low: true });
    expect(word('low')).toBe('low');
    for (const value of ['toString', '__proto__', 'High', 1]) {
      expect(readOrNull(word, value), String(value)).toBeNull();
    }
    const counts = countsOf({ high: true, low: true });
    expect(counts({ low: 3 })).toEqual({ low: 3 });
    expect(readOrNull(counts, { other: 1 })).toBeNull();
    expect(readOrNull(counts, [])).toBeNull();
  });

  it('[F13] a product keeps its exact price text, and one with another type in it is refused', () => {
    const product = {
      id: '1',
      handle: 'shirt',
      tags: ['new'],
      options: [{ name: 'Size', position: 1, values: ['M'] }],
      variants: [{ id: '11', options: ['M'], price: '20.00', compareAtPrice: '25.50' }],
      images: [{ src: 'https://cdn.shopify.com/a.jpg', width: 10, variantIds: ['11'] }],
    };
    expect(productRecord(product)).toEqual(product);
    for (const change of [
      { id: 1 },
      { id: '1a' },
      { tags: [1] },
      { variants: [{ id: '11', options: ['M'], price: 20 }] },
      { variants: [{ id: '11', options: ['M'], price: '20,00' }] },
      { images: [{ variantIds: [] }] },
    ]) {
      const changed = { ...product, ...change };
      expect(readOrNull(productRecord, changed), JSON.stringify(change)).toBeNull();
    }
  });

  it('[F13] reports, profiles and app findings with a word we never wrote are refused', () => {
    const report = {
      reported: null,
      received: 2,
      pagesRead: 1,
      failedPages: [{ page: 2, reason: 'timeout' }],
      duplicates: 0,
      variantsMayBeCut: [],
      warnings: { 'wrong-type': 1 },
      stop: 'last-page',
      emptyButReported: false,
    };
    expect(catalogReport(report)).toEqual(report);
    expect(readOrNull(catalogReport, { ...report, stop: 'done' })).toBeNull();
    expect(readOrNull(catalogReport, { ...report, failedPages: [{ page: 2 }] })).toBeNull();
    const beyond = {
      listed: null,
      failedFiles: 0,
      fromCollections: 3,
      fromProducts: 0,
      collectionsUnread: 1,
      missing: null,
      named: [],
      done: false,
    };
    const further = { ...report, stop: 'refused', variantsRead: 2, beyond };
    expect(catalogReport(further)).toEqual(further);
    for (const wrong of [{ missing: 'some' }, { named: [4] }, { done: 1 }]) {
      const damaged = { ...report, beyond: { ...beyond, ...wrong } };
      expect(readOrNull(catalogReport, damaged), JSON.stringify(wrong)).toBeNull();
    }

    const profile = { name: { value: 'Shop', source: 'meta' } };
    expect(storeProfile(profile)).toEqual(profile);
    expect(readOrNull(storeProfile, { name: 'Shop' })).toBeNull();
    expect(readOrNull(storeProfile, { name: { value: 'Shop', source: 'web' } })).toBeNull();

    const findings = { fingerprintVersion: 3, apps: [], pages: [] };
    expect(appFindings(findings)).toEqual(findings);
    expect(readOrNull(appFindings, { ...findings, pages: [{ on: 'cart' }] })).toBeNull();
  });
});
