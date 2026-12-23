// The app and theme list in use (SRS F15; docs/DESIGN.md §7.2 `fingerprints`, §4.6 step 2), and
// when we last asked for a newer one (§11.5).
import { readFingerprintList, worksWith, type FingerprintList } from '../core/fingerprints/list';
import { isCheckDue, type CheckResult } from '../core/fingerprints/update';
import type { StoreScanDb } from './open';
import type { FingerprintRow } from './schema';

const ACTIVE = 'active';

/**
 * Start-up step 2: stores the bundled list unless the stored copy is at least as new, still reads
 * as a valid list and works with this extension version (F15 version rules). Safe to run twice:
 * one transaction reads and writes. Returns the list now in use.
 */
export async function seedFingerprints(
  db: StoreScanDb,
  bundled: FingerprintList,
  extensionVersion: string,
  now: number,
): Promise<FingerprintList> {
  const tx = db.transaction('fingerprints', 'readwrite');
  const stored = await tx.store.get(ACTIVE);
  const reading = stored === undefined ? null : readFingerprintList(stored.list);
  const keep =
    reading?.kind === 'ok' &&
    reading.list.version >= bundled.version &&
    worksWith(reading.list, extensionVersion);
  if (keep) {
    await tx.done;
    return reading.list;
  }
  const row: FingerprintRow = { list: bundled, source: 'bundled', storedAt: now };
  // Kept, so an extension update doesn't bring the next check forward (F15: at most once a week).
  if (stored?.lastCheck !== undefined) row.lastCheck = stored.lastCheck;
  await tx.store.put(row, ACTIVE);
  await tx.done;
  return bundled;
}

export async function readFingerprintRow(db: StoreScanDb): Promise<FingerprintRow | null> {
  return (await db.get('fingerprints', ACTIVE)) ?? null;
}

/**
 * Notes that a check starts now, before anything is sent, and returns the version in use. Null when
 * none is due (`asked`: the user pressed "Check now", which doesn't wait for the week). One
 * transaction: of two windows opening at once, one checks.
 */
export async function beginListCheck(
  db: StoreScanDb,
  now: number,
  asked: boolean,
): Promise<number | null> {
  const tx = db.transaction('fingerprints', 'readwrite');
  const row = await tx.store.get(ACTIVE);
  const start = row !== undefined && (asked || isCheckDue(row.lastCheck, now));
  if (start) await tx.store.put({ ...row, lastCheck: { time: now, result: 'unfinished' } }, ACTIVE);
  await tx.done;
  return start ? row.list.version : null;
}

/** Records how the check that began at `startedAt` ended, unless another has started since. */
export async function endListCheck(
  db: StoreScanDb,
  startedAt: number,
  result: CheckResult,
): Promise<void> {
  const tx = db.transaction('fingerprints', 'readwrite');
  const row = await tx.store.get(ACTIVE);
  if (row?.lastCheck?.time === startedAt) {
    await tx.store.put({ ...row, lastCheck: { time: startedAt, result } }, ACTIVE);
  }
  await tx.done;
}

/** Puts an accepted update in use. False when the stored list is as new by now: it stays. */
export async function storeUpdatedList(
  db: StoreScanDb,
  list: FingerprintList,
  startedAt: number,
  now: number,
): Promise<boolean> {
  const tx = db.transaction('fingerprints', 'readwrite');
  const row = await tx.store.get(ACTIVE);
  const newer = row === undefined || list.version > row.list.version;
  if (newer) {
    await tx.store.put(
      {
        list,
        source: 'updated',
        storedAt: now,
        lastCheck: { time: startedAt, result: 'updated' },
      },
      ACTIVE,
    );
  }
  await tx.done;
  return newer;
}
