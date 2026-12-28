// The backup's lines written from the database and saved in it again, without the worker and the ZIP
// around them (SRS F13; docs/DESIGN.md §7.5): `backup.test.ts` tries the whole.
import { describe, expect, it } from 'vitest';
import { deleteAllHistory, finishDeletes } from '../../src/app/history';
import { hold } from '../../src/app/locks';
import { NotABackup, readLine } from '../../src/core/history/backup';
import type { ExportedCounts } from '../../src/core/history/backup-protocol';
import { snapshotLockName } from '../../src/core/jobs/job';
import { savedStoreKeys, storeLines } from '../../src/db/backup-export';
import { HistoryImport } from '../../src/db/backup-import';
import {
  catalog,
  historyOf,
  id,
  list,
  NOTHING,
  product,
  range,
  seed,
  seedHistory,
  seedList,
  SHOP,
  storeRow,
  visit,
} from './backup-seed';
import { present, testDb } from './support';

const test = testDb();
const all = () => historyOf(test.db);
const forget = (): Promise<void> => deleteAllHistory(test.db, Date.now);
const quiet = () => undefined;

/** Each store's lines, and what they hold. */
async function written(): Promise<{ files: Map<string, string[]>; counts: ExportedCounts }> {
  const counts = { stores: 0, visits: 0, loads: 0, inUse: 0 };
  const files = new Map<string, string[]>();
  for (const storeKey of await savedStoreKeys(test.db)) {
    let text = '';
    for await (const part of storeLines(test.db, storeKey, counts, quiet)) text += part;
    files.set(storeKey, text.split('\n').filter(Boolean));
  }
  return { files, counts };
}

async function read(files: Map<string, readonly string[]>) {
  const into = new HistoryImport(test.db, quiet);
  try {
    for (const [storeKey, lines] of files) {
      into.startStore(storeKey);
      for (const line of lines) await into.line(readLine(line), line.length);
      await into.endStore();
    }
    await into.commit();
    return into.counts;
  } finally {
    into.release();
    await finishDeletes(test.db);
  }
}

const only = (lines: readonly string[]) => read(new Map([[SHOP, lines]]));
const counted = (counts: Partial<Record<string, number>>) => ({
  stores: 0,
  visits: 0,
  loads: 0,
  known: 0,
  damaged: 0,
  products: 0,
  ...counts,
});

describe('the lines of the saved history (F13)', () => {
  it('[F13] [D18] written and read give the same tables, and only once', async () => {
    await seedHistory(test.db);
    // A load its panel was closed in.
    await seed(test.db, catalog(9, 1, { status: 'in-progress' }), [product(5)]);
    const before = await all();
    const { files, counts } = await written();
    expect(counts).toEqual({ stores: 2, visits: 2, loads: 6, inUse: 0 });
    await forget();
    expect(await read(files)).toEqual(counted({ stores: 2, visits: 2, loads: 6 }));
    expect(await all()).toEqual(before);
    expect(await read(files)).toEqual(counted({ known: 8 }));
    expect(await all()).toEqual(before);
  });

  it('[F13] [D44] [D46] leave out what is being saved, deleted or kept for a day', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await test.db.put('snapshots', visit(1));
    await seed(test.db, catalog(2, 1), [product(1)]);
    await seed(test.db, catalog(3, 1, { status: 'deleting' }), [product(1)]);
    await seed(test.db, catalog(4, 1, { deleteAfter: 1e15 }), [product(1)]);
    const saving = await hold(snapshotLockName(id(2)));
    const { files, counts } = await written();
    saving.release();
    expect(counts).toEqual({ stores: 1, visits: 1, loads: 0, inUse: 1 });
    expect(files.get(SHOP)).toHaveLength(2);
    // A store deleted meanwhile has no lines at all.
    const none: string[] = [];
    for await (const part of storeLines(test.db, 'gone.example', counts, quiet)) none.push(part);
    expect(none).toEqual([]);
  });

  it('[F13] products of a load that is here already are still there for a later load', async () => {
    await test.db.put('stores', storeRow(SHOP));
    const products = range(1, 621).map((n) => product(n));
    await seed(test.db, catalog(1, 620), products);
    await seed(test.db, catalog(2, 620), products);
    const { files } = await written();
    await forget();
    await seed(test.db, catalog(1, 1), [product(1, '7.00')]);
    expect(await read(files)).toEqual(counted({ stores: 1, loads: 1, known: 1 }));
    const now = await all();
    expect(now['snapshots']).toHaveLength(2);
    expect(now['productRecords']).toHaveLength(621);
    expect(now['snapshotProducts']).toHaveLength(621);
  });

  it('[F13] with an error halfway, nothing shows and the clean-up takes it all', async () => {
    await seedHistory(test.db);
    const { files } = await written();
    await forget();
    const lines = present(files.get(SHOP));
    await expect(only([...lines, '{"store":{}}'])).rejects.toBeInstanceOf(NotABackup);
    expect(await all()).toEqual(NOTHING);
  });

  it('[F13] lines that can’t follow each other are no backup', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await test.db.put('snapshots', visit(1));
    await seed(test.db, catalog(2, 1), [product(1)]);
    await seedList(test.db, list(3, 1, 1), [['7', ['1']]]);
    const { files } = await written();
    await forget();
    const lines = present(files.get(SHOP));
    const one = (start: string): string => present(lines.find((line) => line.startsWith(start)));
    const [store, member] = [one('{"store"'), one('{"member"')];
    const profile = present(lines.find((line) => line.includes('"kind":"profile"')));
    const products = present(lines.find((line) => line.includes('"kind":"catalog"')));
    for (const wrong of [
      [profile],
      [store, store],
      [store, member],
      [store, profile, member],
      [store, products, member],
      [store, profile, profile],
      [store, profile, one('{"product"')],
      [store.replace(SHOP, 'evil.example')],
    ]) {
      await expect(only(wrong), wrong.join().slice(0, 200)).rejects.toBeInstanceOf(NotABackup);
      expect(await all()).toEqual(NOTHING);
    }
  });

  it('[F13] what is damaged is left out by itself, and a load says what it lacks', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await test.db.put('snapshots', visit(1));
    await seed(test.db, catalog(2, 3), [product(1), product(2), product(3)]);
    await seed(test.db, { ...catalog(3, 1), status: 'incomplete' }, [product(4)]);
    await seedList(test.db, list(4, 2, 2), [
      ['7', ['1', '2']],
      ['8', []],
    ]);
    const { files } = await written();
    const lines = present(files.get(SHOP));
    const swap = (from: string, to: string): string[] => {
      const after = lines.map((line) => line.replace(from, to));
      expect(after, from).not.toEqual(lines);
      return after;
    };
    const rest = { stores: 1, visits: 1, loads: 3 };
    for (const [from, to, counts] of [
      ['"handle":"p-2"', '"handle":"p-x"', { ...rest, products: 1 }],
      ['"handle":"p-2"', '"handle":2', { ...rest, products: 1 }],
      ['{"productId":"2","hash"', '{"productId":"02x","hash"', { ...rest, products: 1 }],
      ['"received":3', '"received":2', { ...rest, loads: 2, damaged: 1 }],
      ['"collectionId":"8"', '"collectionId":"6"', { ...rest, loads: 2, damaged: 1 }],
      [
        '"productId":"2","position"',
        '"productId":"0","position"',
        { ...rest, loads: 2, damaged: 1 },
      ],
      ['"lastSeenAt":', '"lastSeen":', { ...rest, visits: 0, damaged: 1 }],
    ] as const) {
      await forget();
      expect(await only(swap(from, to)), `${from} → ${to}`).toEqual(counted(counts));
    }
    await forget();
    await only(swap('"handle":"p-2"', '"handle":"p-x"'));
    expect(await test.db.get('snapshots', id(2))).toMatchObject({
      status: 'incomplete',
      report: { received: 2, failedProducts: 1 },
    });
    // A load that had gaps before says so as before.
    expect(await test.db.get('snapshots', id(3))).toEqual({
      ...catalog(3, 1),
      status: 'incomplete',
    });
  });
});
