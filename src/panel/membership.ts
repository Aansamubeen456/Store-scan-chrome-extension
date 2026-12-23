// The store's newest collection membership (SRS F7 collection filter and "Collection order";
// F6 step 4; D77), read once and again whenever a newer membership run finishes. Kept in memory
// per store while the panel is open, like the list's own rows (browseItems.ts).
import { use, useEffect, useState } from 'react';
import { readMembership, type SavedMembership } from '../app/browse';
import { newestMembership } from '../db/membership';
import type { CollectionListSnapshotRow } from '../db/schema';
import { CatalogContext } from './catalog';

const KEPT_STORES = 3;
const kept = new Map<string, SavedMembership>();

function keep(storeKey: string, saved: SavedMembership): void {
  kept.delete(storeKey);
  kept.set(storeKey, saved);
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT_STORES) break;
    kept.delete(oldest);
  }
}

/** Null while none is read, or when the store has no finished membership run. */
export function useMembership(storeKey: string): SavedMembership | null {
  const tools = use(CatalogContext);
  const [saved, setSaved] = useState<SavedMembership | null>(() => kept.get(storeKey) ?? null);

  useEffect(() => {
    if (tools === null) return;
    let current = true;
    let reading = false;
    // A job change while a read is under way: read again once it ends, or the last one is missed.
    let again = false;
    let shown: string | null = kept.get(storeKey)?.snapshot.id ?? null;
    const refresh = (): void => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      again = false;
      // Only the header is read on every job change; the rows only when a newer run is there.
      void newestMembership(tools.db, storeKey)
        .then(async (newest) => {
          if (newest === null) {
            if (shown !== null) kept.delete(storeKey);
            shown = null;
            if (current) setSaved(null);
            return;
          }
          if (newest.id === shown) return;
          const read = await readMembership(tools.db, storeKey);
          if (read === null) return;
          shown = read.snapshot.id;
          keep(storeKey, read);
          if (current) setSaved(read);
        })
        .catch(() => undefined)
        .finally(() => {
          reading = false;
          if (again && current) refresh();
        });
    };
    refresh();
    const stop = tools.engine.follow(refresh);
    return () => {
      current = false;
      stop();
    };
  }, [tools, storeKey]);

  return saved;
}

/**
 * The header of the store's newest finished run under this market, for an export that names each
 * product's collection (F6): undefined until it is looked up, null when there is none.
 */
export function useMembershipRun(
  storeKey: string,
  market: string,
): CollectionListSnapshotRow | null | undefined {
  const tools = use(CatalogContext);
  const [run, setRun] = useState<CollectionListSnapshotRow | null>();
  useEffect(() => {
    if (tools === null) return;
    let current = true;
    const refresh = (): void => {
      void newestMembership(tools.db, storeKey, market).then(
        (newest) => {
          if (current) setRun((shown) => (shown?.id === newest?.id && shown ? shown : newest));
        },
        () => undefined,
      );
    };
    refresh();
    const stop = tools.engine.follow(refresh);
    return () => {
      current = false;
      stop();
    };
  }, [tools, storeKey, market]);
  return run;
}
