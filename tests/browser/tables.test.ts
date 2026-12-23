// The small tables beside history, against a real IndexedDB: the diagnostics log's limits
// (docs/DESIGN.md §7.2, §11.7) and the stored app and theme list (SRS F15).
import { describe, expect, it } from 'vitest';
import type { FingerprintList } from '../../src/core/fingerprints/list';
import {
  addDiagnostic,
  clearDiagnostics,
  entrySize,
  listDiagnostics,
  pruneDiagnostics,
} from '../../src/db/diagnostics';
import { seedFingerprints } from '../../src/db/fingerprints';
import type { DiagnosticEntry } from '../../src/shared/diagnostics';
import { DIAGNOSTICS_MAX_AGE_MS, DIAGNOSTICS_MAX_BYTES } from '../../src/shared/limits';
import { testDb } from './support';

const test = testDb();

const entry = (id: string, time: number): DiagnosticEntry => ({
  id,
  time,
  area: 'db',
  code: 'db.blocked',
});
const ids = async (): Promise<string[]> => (await listDiagnostics(test.db)).map(({ id }) => id);

describe('the diagnostics log (DESIGN §11.7)', () => {
  it('lists the oldest first, and is emptied on request', async () => {
    await addDiagnostic(test.db, entry('second', 2));
    await addDiagnostic(test.db, entry('first', 1));
    expect(await ids()).toEqual(['first', 'second']);
    await clearDiagnostics(test.db);
    expect(await ids()).toEqual([]);
  });

  it('drops what is older than 7 days, on a write and at clean-up', async () => {
    await addDiagnostic(test.db, entry('old', 0));
    await addDiagnostic(test.db, entry('edge', 1));
    await addDiagnostic(test.db, entry('new', DIAGNOSTICS_MAX_AGE_MS + 1));
    expect(await ids()).toEqual(['edge', 'new']);
    await pruneDiagnostics(test.db, DIAGNOSTICS_MAX_AGE_MS + 2);
    expect(await ids()).toEqual(['new']);
  });

  it('never holds more than 1 MB: the newest stay, with no gap in time', async () => {
    // One entry of a third of the budget at a time: the fourth pushes the first out.
    const large = (id: string, time: number): DiagnosticEntry => ({
      ...entry(id, time),
      detail: 'x'.repeat(Math.floor(DIAGNOSTICS_MAX_BYTES / 3) - 200),
    });
    await addDiagnostic(test.db, entry('small', 1));
    for (const n of [2, 3, 4, 5]) await addDiagnostic(test.db, large(`large-${n}`, n));
    // The small one would still fit, but the one after it is gone: so is everything older.
    expect(await ids()).toEqual(['large-3', 'large-4', 'large-5']);
    const sizes = (await listDiagnostics(test.db)).map(entrySize);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(DIAGNOSTICS_MAX_BYTES);
  });
});

describe('the stored app and theme list (SRS F15)', () => {
  const list = (version: number, min = '0.0.0'): FingerprintList => ({
    version,
    publishedAt: '2026-12-01',
    compatibleExtensionVersions: { min },
    apps: [],
    themes: [],
  });
  const seed = (bundled: FingerprintList) => seedFingerprints(test.db, bundled, '0.0.1', 5);
  const stored = async () => (await test.db.get('fingerprints', 'active'))?.list;

  it('[F15] the shipped list is stored first, and a newer shipped one replaces it', async () => {
    expect((await seed(list(1))).version).toBe(1);
    expect((await seed(list(2))).version).toBe(2);
    expect(await stored()).toEqual(list(2));
  });

  it('[F15] an older shipped list never replaces a newer stored one', async () => {
    await seed(list(3));
    expect((await seed(list(2))).version).toBe(3);
    expect(await stored()).toEqual(list(3));
  });

  it.each<[string, unknown]>([
    ['made for a later Store Scan', list(9, '5.0.0')],
    ['damaged', { version: 9 }],
  ])('[F15] a stored list that is %s gives way to the shipped one', async (_, bad) => {
    await test.db.put(
      'fingerprints',
      { list: bad as FingerprintList, source: 'bundled', storedAt: 1 },
      'active',
    );
    expect((await seed(list(1))).version).toBe(1);
    expect(await stored()).toEqual(list(1));
  });
});
