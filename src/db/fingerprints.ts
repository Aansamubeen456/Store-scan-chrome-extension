// The app and theme list in use (SRS F15; docs/DESIGN.md §7.2 `fingerprints`, §4.6 step 2).
import { readFingerprintList, worksWith, type FingerprintList } from '../core/fingerprints/list';
import type { StoreScanDb } from './open';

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
  await tx.store.put({ list: bundled, source: 'bundled', storedAt: now }, ACTIVE);
  await tx.done;
  return bundled;
}
