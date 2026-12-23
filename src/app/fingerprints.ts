// The app and theme list the panel uses (SRS F15, F3): the copy shipped in the package, seeded
// into IndexedDB at start-up (docs/DESIGN.md §4.6 step 2), or a newer signed update (updates.ts).
import bundledFile from '../../data/fingerprints.json';
import { EMPTY_LIST, readFingerprintList, type FingerprintList } from '../core/fingerprints/list';
import { seedFingerprints } from '../db/fingerprints';
import type { StoreScanDb } from '../db/open';
import { logDiagnostic } from '../platform/diagnostics';
import { manifestVersion } from '../platform/storage';
import { errorName } from '../shared/diagnostics';

/** The shipped list, read with the same checks as any other copy; a unit test keeps it valid. */
export function bundledList(): FingerprintList | null {
  const reading = readFingerprintList(bundledFile);
  return reading.kind === 'ok' ? reading.list : null;
}

/**
 * Start-up step 2. When the shipped list fails its checks no theme is matched (EMPTY_LIST), so
 * nothing claims an official name (F3); when the database write fails, the shipped list is used.
 */
export async function activeFingerprints(db: StoreScanDb): Promise<FingerprintList> {
  const bundled = bundledList();
  if (bundled === null) {
    logDiagnostic({ area: 'startup', code: 'fingerprints.bundled-invalid' });
    return EMPTY_LIST;
  }
  try {
    return await seedFingerprints(db, bundled, manifestVersion(), Date.now());
  } catch (error) {
    logDiagnostic({ area: 'startup', code: 'fingerprints.seed-failed', detail: errorName(error) });
    return bundled;
  }
}
