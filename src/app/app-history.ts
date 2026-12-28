// Keeping a visit's apps with its profile snapshot (SRS F4 "Change tracking", F13; docs/DESIGN.md
// §7.2, V364). Only while history is on, and only for a visit that was itself saved.
import type { AppReading } from '../core/fingerprints/findings';
import type { FingerprintList } from '../core/fingerprints/list';
import type { StoreScanDb } from '../db/open';
import { saveApps, type SavedVisit } from '../db/profiles';
import { extensionVersion } from '../platform/storage';
import { readSettings } from './settings';

/**
 * One visit (F13): a fresh store check, and the pages of that store the user moves through while it
 * is kept. `saved`: the snapshot it is kept in, once everything asked for so far is saved; null
 * when the visit isn't in history. It never rejects.
 */
export interface VisitRecord {
  saved: Promise<SavedVisit | null>;
  /** Called whenever more of the visit was saved. */
  onSaved: Set<() => void>;
}

export const visitRecord = (saved: Promise<SavedVisit | null>): VisitRecord => ({
  saved,
  onSaved: new Set(),
});
export const unsavedVisit = (): VisitRecord => visitRecord(Promise.resolve(null));

/** Tells those showing the visit that more of it is saved. */
export function visitSaved({ onSaved }: VisitRecord): void {
  for (const tell of onSaved) tell();
}

/** Saves wait for each other: each builds on the snapshot the last one left. */
export async function saveVisitApps(
  db: StoreScanDb,
  visit: VisitRecord,
  origin: string,
  list: FingerprintList,
  readings: readonly AppReading[],
): Promise<void> {
  const earlier = visit.saved;
  const next = earlier.then(async (saved) => {
    if (saved === null) return null;
    // Asked each time: the user may have turned history off since the visit was saved.
    const { keepHistory } = await readSettings();
    if (!keepHistory) return saved;
    return saveApps(db, saved, readings, { origin, list, extensionVersion: extensionVersion() });
  });
  visit.saved = next.catch(() => earlier);
  await next;
  visitSaved(visit);
}
