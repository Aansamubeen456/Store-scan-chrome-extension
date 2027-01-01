// The saved history backed up and imported by the real worker over a real IndexedDB (SRS F13;
// docs/DESIGN.md §7.5): all that is history comes back as it was, nothing else is in the file, what is
// here already stays as it is, and a file that isn't whole, isn't ours or was changed adds nothing it
// can't answer for.
import {
  BlobReader,
  BlobWriter,
  TextReader,
  TextWriter,
  ZipReader,
  ZipWriter,
} from '@zip.js/zip.js/lib/zip-core-custom.js';
import { describe, expect, it } from 'vitest';
import {
  importBackup,
  saveBackup,
  type ImportBackupEnd,
  type SaveBackupEnd,
} from '../../src/app/backup';
import { deleteAllHistory } from '../../src/app/history';
import { hold } from '../../src/app/locks';
import { isComplete } from '../../src/core/catalog/load';
import type { BackupMessage, BackupProgress } from '../../src/core/history/backup-protocol';
import { snapshotLockName } from '../../src/core/jobs/job';
import type { CatalogSnapshotRow, SnapshotRow } from '../../src/db/schema';
import type { SaveOutcome } from '../../src/platform/downloads';
import {
  catalog,
  historyOf,
  id,
  list,
  NOTHING,
  product,
  report,
  seed,
  seedHistory,
  seedList,
  SHOP,
  storeRow,
  visit,
} from './backup-seed';
import { present, testDb } from './support';

const test = testDb();
const never = new AbortController().signal;
const quiet = () => undefined;
const OPTIONS = { useWebWorkers: false };
const all = () => historyOf(test.db);

/** Saves a backup and gives its file. */
async function backup(
  onProgress: (progress: BackupProgress) => void = quiet,
): Promise<{ file: Blob; end: SaveBackupEnd; path: string }> {
  const saved: { file: Blob; path: string }[] = [];
  const save = (file: Blob, path: string): Promise<SaveOutcome> => {
    saved.push({ file, path });
    return Promise.resolve({ kind: 'saved', name: 'backup.zip' });
  };
  const end = await saveBackup({ db: test.db, version: '9.9.9', save }, never, onProgress);
  return { ...present(saved[0]), end };
}

const load_ = (file: Blob, signal = never): Promise<ImportBackupEnd> =>
  importBackup({ db: test.db }, file, signal, quiet);

const forget = (): Promise<void> => deleteAllHistory(test.db, Date.now);

async function filesOf(file: Blob): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await new ZipReader(new BlobReader(file), OPTIONS).getEntries()) {
    if (!entry.directory) files.set(entry.filename, await entry.getData(new TextWriter()));
  }
  return files;
}

async function zipOf(files: Iterable<readonly [string, string]>): Promise<Blob> {
  const zip = new ZipWriter(new BlobWriter('application/zip'), OPTIONS);
  for (const [name, content] of files) await zip.add(name, new TextReader(content));
  return zip.close();
}

const crc32 = (data: Uint8Array): number => {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
};

/** A backup's list and empty files, `count` in all. By hand: the library takes seconds for thousands. */
function manyFiles(index: string, count: number): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  /** `fields`: the little-endian numbers of a header, by where they are. */
  const header = (size: number, fields: Record<number, readonly [2 | 4, number]>) => {
    const view = new DataView(new ArrayBuffer(size));
    for (const [at, [bytes, value]] of Object.entries(fields)) {
      if (bytes === 2) view.setUint16(Number(at), value, true);
      else view.setUint32(Number(at), value, true);
    }
    return new Uint8Array(view.buffer);
  };
  let at = 0;
  for (let n = 0; n < count; n += 1) {
    const name = new TextEncoder().encode(n === 0 ? 'history.json' : `f${n}`);
    const data = new TextEncoder().encode(n === 0 ? index : '');
    const [named, size, crc] = [
      [2, name.length],
      [4, data.length],
      [4, crc32(data)],
    ] as const;
    parts.push(
      header(30, { 0: [4, 0x04034b50], 4: [2, 20], 14: crc, 18: size, 22: size, 26: named }),
      name,
      data,
    );
    directory.push(
      header(46, {
        0: [4, 0x02014b50],
        4: [2, 20],
        6: [2, 20],
        16: crc,
        20: size,
        24: size,
        28: named,
        42: [4, at],
      }),
      name,
    );
    at += 30 + name.length + data.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const total = [2, count] as const;
  const end = header(22, { 0: [4, 0x06054b50], 8: total, 10: total, 12: [4, size], 16: [4, at] });
  return new Blob([...parts, ...directory, end]);
}

/** The same backup with some of its text changed; `file`: which of its files. */
async function changed(
  backupFile: Blob,
  change: (content: string) => string,
  name = `stores/001_${SHOP}.ndjson`,
): Promise<Blob> {
  const files = await filesOf(backupFile);
  const before = present(files.get(name));
  const after = change(before);
  expect(after, 'the change must change something').not.toBe(before);
  return zipOf(files.set(name, after));
}

const imported = (counts: Partial<Record<string, number>>) => ({
  kind: 'imported',
  counts: { stores: 0, visits: 0, loads: 0, known: 0, damaged: 0, products: 0, ...counts },
});

describe('a backup and back again (F13)', () => {
  it('[F13] [D18] [D43] everything that is history comes back exactly as it was, and once only', async () => {
    await seedHistory(test.db);
    const before = await all();
    const steps: BackupProgress[] = [];
    const { file, end, path } = await backup((step) => steps.push(step));
    expect(end).toEqual({
      kind: 'saved',
      name: 'backup.zip',
      counts: { stores: 2, visits: 2, loads: 5, inUse: 0 },
    });
    expect(path).toMatch(/^StoreScan\/store-scan-history_\d{4}-\d{2}-\d{2}-\d{4}\.zip$/);
    expect(steps.at(-1)).toMatchObject({ stores: 2, products: 1_352 });
    const files = await filesOf(file);
    expect([...files.keys()]).toEqual([
      'history.json',
      'stores/001_other.example-8443.ndjson',
      'stores/002_shop.example.ndjson',
    ]);
    // Each product's content once: 700, and the 13 that changed.
    const text = present(files.get('stores/002_shop.example.ndjson'));
    expect(text.split('"record":{"id"').length - 1).toBeGreaterThanOrEqual(713);
    expect(text.split('"bodyHtml"').length - 1).toBe(713);

    await forget();
    expect(await all()).toEqual(NOTHING);
    expect(await load_(file)).toEqual(imported({ stores: 2, visits: 2, loads: 5 }));
    expect(await all()).toEqual(before);

    // A second time there is nothing to add, and nothing changes.
    expect(await load_(file)).toEqual(imported({ known: 7 }));
    expect(await all()).toEqual(before);
  });

  it('[F13] [D44] settings, jobs, site access and what is kept for a day are never in the file', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await seed(test.db, catalog(1, 1), [product(1)]);
    await seed(test.db, catalog(2, 1, { deleteAfter: Date.now() + 1e9 }), [product(22)]);
    await seed(test.db, catalog(3, 1, { status: 'deleting' }), [product(33)]);
    await seed(test.db, catalog(4, 1), [product(44)]);
    await test.db.put('hostGrants', {
      origin: 'https://secret.example',
      grantedAt: 1,
      remember: true,
      jobs: [],
    });
    await test.db.put('diagnostics', { id: 'secret', time: 1, area: 'db', code: 'db.blocked' });
    // A job is saving something in the fourth.
    const writing = await hold(snapshotLockName(id(4)));
    const { file, end } = await backup();
    writing.release();
    expect(end).toMatchObject({ counts: { stores: 1, visits: 0, loads: 1, inUse: 1 } });
    const text = [...(await filesOf(file)).values()].join('\n');
    expect(text).toContain('p-1');
    for (const secret of ['secret', 'p-22', 'p-33', 'p-44', 'deleteAfter']) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it('[F13] with no saved store there is nothing to back up', async () => {
    await seed(test.db, catalog(1, 1, { deleteAfter: Date.now() + 1e9 }), [product(1)]);
    const save = () => Promise.reject<SaveOutcome>(new Error('no file to save'));
    expect(await saveBackup({ db: test.db, version: '1', save }, never, quiet)).toEqual({
      kind: 'nothing',
    });
  });

  it('[F13] a store known here keeps its first visit and the newer facts', async () => {
    await test.db.put('stores', storeRow(SHOP, { name: 'Old name', firstSeen: 5, lastUsedAt: 50 }));
    await test.db.put('snapshots', visit(1));
    const { file } = await backup();
    await forget();
    await test.db.put(
      'stores',
      storeRow(SHOP, { name: 'New name', firstSeen: 40, lastUsedAt: 90 }),
    );
    expect(await load_(file)).toEqual(imported({ stores: 1, visits: 1 }));
    expect(await test.db.get('stores', SHOP)).toMatchObject({
      name: 'New name',
      firstSeen: 5,
      lastUsedAt: 90,
    });

    await test.db.put('stores', storeRow(SHOP, { name: 'Older', firstSeen: 4, lastUsedAt: 30 }));
    expect(await load_(file)).toEqual(imported({ known: 1 }));
    expect(await test.db.get('stores', SHOP)).toMatchObject({
      name: 'Old name',
      firstSeen: 4,
      lastUsedAt: 50,
    });
  });

  it('[F13] [D18] a load gets a product back that the file gives with a load that is still here', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await seed(test.db, catalog(1, 2), [product(1), product(2)]);
    await seed(test.db, catalog(2, 2), [product(1), product(2)]);
    const { file } = await backup();
    const before = await all();
    // Since then the first load's product was enriched, and the second load deleted.
    await deleteAllHistory(test.db, Date.now);
    await test.db.put('stores', storeRow(SHOP));
    await seed(test.db, catalog(1, 2), [product(1, '99.00'), product(2)]);
    expect(await load_(file)).toEqual(imported({ stores: 1, loads: 1, known: 1 }));
    const second = (rows: unknown[] | undefined) =>
      rows?.filter((row) => (row as { snapshotId: string }).snapshotId === id(2));
    const now = await all();
    expect(second(now['snapshotProducts'])).toEqual(second(before['snapshotProducts']));
    // One of each: as it is in the first load, and as it was. Nothing else is left behind.
    expect(now['productRecords']).toHaveLength(3);
    expect(now['snapshots']).toHaveLength(2);
    expect(now['snapshotProducts']).toHaveLength(4);
  });
});

describe('a file that was changed (F13, §11.2)', () => {
  it('[F13] [D43] a product that isn’t what its hash says is left out, and its load says it has a gap', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await seed(test.db, catalog(1, 3), [product(1), product(2), product(3)]);
    await seed(test.db, catalog(2, 3), [product(1), product(2), product(3, '5.00')]);
    const { file } = await backup();
    await forget();
    // Product 2 is named by both loads: neither can have it now.
    const cheaper = await changed(file, (text) =>
      text.replace(/("handle":"p-2".*?"price":)"20\.00"/, '$1"1.00"'),
    );
    expect(await load_(cheaper)).toEqual(imported({ stores: 1, loads: 2, products: 2 }));
    for (const n of [1, 2]) {
      const row = (await test.db.get('snapshots', id(n))) as CatalogSnapshotRow;
      expect(row.status).toBe('incomplete');
      expect(row.report).toEqual(report(3, { received: 2, failedProducts: 1 }));
      // So no comparison takes the product for gone from the store.
      expect(isComplete(row.report)).toBe(false);
    }
    expect((await all())['snapshotProducts']).toHaveLength(4);
    expect((await all())['productRecords']).toHaveLength(3);
  });

  it('[F13] a check that found nothing missing says nothing of a load that lost a product since', async () => {
    const check = {
      at: 1,
      jobId: 'check-1',
      listed: 3,
      failedFiles: 0,
      missing: 0,
      named: [],
      added: 0,
      known: 0,
      gone: 0,
    };
    await test.db.put('stores', storeRow(SHOP));
    await seed(test.db, catalog(1, 3, { report: report(3, { check }) }), [
      product(1),
      product(2),
      product(3),
    ]);
    const { file } = await backup();
    await forget();
    const without = await changed(file, (text) =>
      text
        .split('\n')
        .filter((line) => !line.includes('{"product":{"productId":"3"'))
        .join('\n'),
    );
    expect(await load_(without)).toEqual(imported({ stores: 1, loads: 1, products: 1 }));
    const row = (await test.db.get('snapshots', id(1))) as CatalogSnapshotRow;
    expect(row.status).toBe('incomplete');
    expect(row.report).toEqual(report(3, { received: 2, failedProducts: 1 }));
  });

  it('[F13] rows that are gone count as gaps too, whatever the load says of itself', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await seed(test.db, catalog(1, 3), [product(1), product(2), product(3)]);
    const { file } = await backup();
    await forget();
    const without = (n: number) => (text: string) =>
      text
        .split('\n')
        .filter((line) => !line.includes(`{"product":{"productId":"${n}"`))
        .join('\n');
    const twice = (text: string): string =>
      text.replace(/(\{"product":\{"productId":"1".*\n)/, '$1$1');
    expect(await load_(await changed(file, (text) => twice(without(3)(text))))).toEqual(
      imported({ stores: 1, loads: 1, products: 1 }),
    );
    expect(await test.db.get('snapshots', id(1))).toMatchObject({
      status: 'incomplete',
      report: { received: 2, failedProducts: 1 },
    });
    // More products than it says it has: nothing of it can be believed.
    await forget();
    const fewer = await changed(file, (text) => text.replace('"received":3', '"received":2'));
    expect(await load_(fewer)).toEqual(imported({ stores: 1, damaged: 1 }));
    expect({ ...(await all()), stores: [] }).toEqual(NOTHING);
  });

  it('[F13] a collection list is taken whole or not at all', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await seedList(test.db, list(1, 2, 3), [
      ['7', ['1', '2']],
      ['8', ['1']],
    ]);
    const { file } = await backup();
    const changes: ((text: string) => string)[] = [
      (text) => text.replace('{"member":{"collectionId":"7","productId":"2","position":1}}\n', ''),
      (text) => text.replace('"productId":"2","position":1', '"productId":"2","position":"1"'),
      (text) => text.replace('"productId":"2","position":1', '"productId":"1","position":1'),
      (text) => text.replace('"collectionId":"8","productId"', '"collectionId":"9","productId"'),
      (text) => text.replace('"collectionId":"8","listIndex"', '"collectionId":"9","listIndex"'),
      (text) => text.replace('"received":2', '"received":1'),
    ];
    for (const [n, change] of changes.entries()) {
      await forget();
      expect(await load_(await changed(file, change)), String(n)).toEqual(
        imported({ stores: 1, damaged: 1 }),
      );
      expect({ ...(await all()), stores: [] }, String(n)).toEqual(NOTHING);
    }
  });

  it('[F13] a visit or load that can’t be read is left out, and the others are taken', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await test.db.put('snapshots', visit(1));
    await test.db.put('snapshots', visit(2));
    await seed(test.db, catalog(3, 1), [product(1)]);
    await seed(test.db, catalog(4, 1), [product(1)]);
    const { file } = await backup();
    await forget();
    const odd = await changed(file, (text) =>
      text
        .replace(
          `{"id":"${id(1)}","storeKey":"${SHOP}"`,
          `{"id":"${id(1)}","storeKey":"evil.example"`,
        )
        .replace(
          `"id":"${id(3)}","kind":"catalog","startedAt":300`,
          `"id":"${id(3)}","kind":"catalog","startedAt":"x"`,
        ),
    );
    // The fourth load’s product came with the third.
    expect(await load_(odd)).toEqual(imported({ stores: 1, visits: 1, loads: 1, damaged: 2 }));
    const now = await all();
    expect((now['snapshots'] as SnapshotRow[]).map((row) => row.id)).toEqual([id(2), id(4)]);
    expect(now['snapshotProducts']).toHaveLength(1);
    expect(now['productRecords']).toHaveLength(1);
    expect(await test.db.get('snapshots', id(4))).toMatchObject({ status: 'complete' });
  });
});

describe('a file that isn’t a backup (F13)', () => {
  it('[F13] adds nothing at all, however far it could be read', async () => {
    await seedHistory(test.db);
    const { file } = await backup();
    await forget();
    const files = await filesOf(file);
    const index = present(files.get('history.json'));
    const shop = 'stores/002_shop.example.ndjson';
    const text = present(files.get(shop));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const flipped = bytes.slice();
    // In the middle of the packed products.
    flipped[Math.floor(flipped.length / 2)] = (flipped[Math.floor(flipped.length / 2)] ?? 0) ^ 0xff;
    const cases: [string, Blob][] = [
      ['nothing', new Blob([])],
      ['no ZIP', new Blob(['PK but no archive'])],
      ['cut short', file.slice(0, file.size - 200)],
      ['one byte changed', new Blob([flipped])],
      ['another ZIP', await zipOf([['readme.txt', 'hello']])],
      [
        'no list of its stores',
        await zipOf([...files].filter(([name]) => name !== 'history.json')),
      ],
      ['a store missing', await zipOf([...files].filter(([name]) => name !== shop))],
      [
        'another kind',
        await zipOf(new Map(files).set('history.json', index.replace('store-scan-history', 'x'))),
      ],
      ['a line that is no JSON', await changed(file, (all_) => `${all_}{"snapshot":\n`, shop)],
      ['a line of no kind', await changed(file, (all_) => `${all_}{"job":{}}\n`, shop)],
      [
        'a store of another name',
        await changed(file, (all_) => all_.replace(SHOP, 'evil.example'), shop),
      ],
      [
        'one snapshot twice',
        await changed(file, (all_) => all_ + present(all_.split('\n')[1]), shop),
      ],
      [
        'products of a visit',
        await changed(
          file,
          (all_) =>
            all_.replace(/(\{"snapshot":\{"id".*?"kind":"profile".*\n)/, '$1{"product":{}}\n'),
          shop,
        ),
      ],
      ['rows of nothing', await changed(file, () => text.split('\n').slice(3).join('\n'), shop)],
    ];
    for (const [what, one] of cases) {
      expect(await load_(one), what).toEqual({ kind: 'not-a-backup' });
      expect(await all(), what).toEqual(NOTHING);
    }
    const later = await changed(
      file,
      (all_) => all_.replace('"formatVersion": 1', '"formatVersion": 2'),
      'history.json',
    );
    expect(await load_(later)).toEqual({ kind: 'newer' });
  });

  it('[F13] a file made to fill the memory or the disk is stopped while it unpacks', async () => {
    const index = JSON.stringify({
      kind: 'store-scan-history',
      formatVersion: 1,
      extensionVersion: '1',
      exportedAt: '',
      stores: [{ file: 'a', storeKey: SHOP }],
    });
    const million = '\n'.repeat(1_000_000);
    const bomb = await zipOf([
      ['history.json', index],
      ['a', million.repeat(40)],
    ]);
    expect(bomb.size).toBeLessThan(100_000);
    expect(await load_(bomb)).toEqual({ kind: 'not-a-backup' });
    // A store like any other, but for the length of its name.
    const named = (name: string): Promise<Blob> =>
      zipOf([
        ['history.json', index],
        ['a', JSON.stringify({ store: storeRow(SHOP, { name }) })],
      ]);
    const noise = Array.from(crypto.getRandomValues(new Uint8Array(50_000)), (n) =>
      String.fromCharCode(65 + (n % 26)),
    ).join('');
    expect(await load_(await named(noise))).toEqual(imported({ stores: 1 }));
    await forget();
    expect(await load_(await named(noise.repeat(601)))).toEqual({ kind: 'not-a-backup' });
    const none = JSON.stringify({ ...(JSON.parse(index) as object), stores: [] });
    expect(await load_(manyFiles(none, 10_000))).toEqual(imported({}));
    expect(await load_(manyFiles(none, 10_001))).toEqual({ kind: 'not-a-backup' });
    expect(await all()).toEqual(NOTHING);
  });
});

describe('an import that ends early (F13)', () => {
  it('[F13] Cancel leaves everything as it was', async () => {
    await seedHistory(test.db);
    const { file } = await backup();
    await forget();
    await test.db.put('stores', storeRow('kept.example'));
    const before = await all();
    const stop = new AbortController();
    const hidden: number[] = [];
    const end = await importBackup({ db: test.db }, file, stop.signal, ({ products }) => {
      if (products === 0 || stop.signal.aborted) return;
      void test.db.count('snapshotProducts').then((n) => hidden.push(n));
      stop.abort();
    });
    expect(end).toEqual({ kind: 'stopped' });
    expect(await all()).toEqual(before);
    // It had begun to write.
    expect(hidden[0]).toBeGreaterThan(0);
    expect(await load_(file)).toEqual(imported({ stores: 2, visits: 2, loads: 5 }));
  });

  it('[F13] what a closed panel left half imported is hidden, and no reason not to import it', async () => {
    await test.db.put('stores', storeRow(SHOP));
    await seed(test.db, catalog(1, 1), [product(1)]);
    const { file } = await backup();
    await forget();
    await seed(test.db, catalog(1, 1, { status: 'deleting' }), [product(2)]);
    expect(await load_(file)).toEqual(imported({ stores: 1, loads: 1 }));
    expect((await all())['productRecords']).toMatchObject([{ product: { id: '1' } }]);
  });

  it('[F13] a full disk, a crash and another failure are told apart; one import runs at a time', async () => {
    const answers = (message: BackupMessage | null) => () =>
      Object.assign(new EventTarget(), {
        terminate: quiet,
        postMessage(this: EventTarget) {
          this.dispatchEvent(
            message === null ? new Event('error') : new MessageEvent('message', { data: message }),
          );
        },
      }) as unknown as Worker;
    const ends = async (message: BackupMessage | null) =>
      importBackup({ db: test.db, start: answers(message) }, new Blob([]), never, quiet);
    expect(await ends({ kind: 'failed', errorName: 'QuotaExceededError' })).toEqual({
      kind: 'disk-full',
    });
    expect(await ends({ kind: 'failed', errorName: 'TypeError' })).toEqual({ kind: 'failed' });
    expect(await ends(null)).toEqual({ kind: 'failed' });

    await test.db.put('stores', storeRow(SHOP));
    const saveWith = (outcome: SaveOutcome) =>
      saveBackup({ db: test.db, version: '1', save: () => Promise.resolve(outcome) }, never, quiet);
    expect(await saveWith({ kind: 'interrupted', reason: 'USER_CANCELED' })).toEqual({
      kind: 'stopped',
    });
    expect(await saveWith({ kind: 'interrupted', reason: 'FILE_NO_SPACE' })).toEqual({
      kind: 'disk-full',
    });
    expect(await saveWith({ kind: 'interrupted', reason: 'FILE_FAILED' })).toEqual({
      kind: 'failed',
    });

    const other = await hold('backup-worker');
    const stop = new AbortController();
    const waiting = load_(new Blob([]), stop.signal);
    stop.abort();
    expect(await waiting).toEqual({ kind: 'stopped' });
    other.release();
    expect(await load_(new Blob([]))).toEqual({ kind: 'not-a-backup' });
  });
});
