// The latest load's products as list rows (SRS F7), read from IndexedDB once and then only what a
// running load adds (docs/DESIGN.md §7.2). Reads run one after another, so no row is lost or read
// twice. The rows of the last few stores stay in memory while the panel is open: switching to
// another tab and back rebuilds the store's view (F1), and reading 25,000 saved products again
// would take seconds (2.3 s measured in Chromium, 2026-12-15).
import { useEffect, useRef, useState } from 'react';
import { readBrowseItems } from '../app/browse';
import type { BrowseItem } from '../core/model/browse';
import type { StoreScanDb } from '../db/open';
import type { CatalogSnapshotRow } from '../db/schema';

export interface BrowseRows {
  snapshotId: string;
  items: BrowseItem[];
  /** Rows whose saved record was missing: counted, not listed. */
  missing: number;
  /** Store order position the next read starts from. */
  next: number;
  state: 'reading' | 'ready' | 'failed';
}

/** How many stores' rows stay in memory; the store used longest ago goes first. */
const KEPT_STORES = 3;
const kept = new Map<string, BrowseRows>();

function keep(storeKey: string, rows: BrowseRows): void {
  kept.delete(storeKey);
  kept.set(storeKey, rows);
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT_STORES) break;
    kept.delete(oldest);
  }
}

/** For one snapshot: the list mounts afresh (a new `key`) when the latest load changes. */
export function useBrowseRows(db: StoreScanDb, snapshot: CatalogSnapshotRow): BrowseRows {
  const { id, storeKey } = snapshot;
  const [rows, setRows] = useState<BrowseRows>(() => {
    const before = kept.get(storeKey);
    return before?.snapshotId === id && before.state === 'ready'
      ? before
      : { snapshotId: id, items: [], missing: 0, next: 0, state: 'reading' };
  });
  const latest = useRef(rows);
  const chain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    chain.current = chain.current.then(async () => {
      const before = latest.current;
      try {
        const more = await readBrowseItems(db, id, before.next);
        latest.current = {
          snapshotId: id,
          items: more.items.length === 0 ? before.items : before.items.concat(more.items),
          missing: before.missing + more.missing,
          next: more.next,
          state: 'ready',
        };
        keep(storeKey, latest.current);
      } catch {
        latest.current = { ...before, state: 'failed' };
      }
      setRows(latest.current);
    });
  }, [db, id, storeKey, snapshot.report.received, snapshot.finishedAt, snapshot.status]);

  return rows;
}
