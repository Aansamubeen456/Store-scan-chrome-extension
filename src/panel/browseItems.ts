// The latest load's products as list rows (SRS F7), read from IndexedDB once and then only what a
// running load adds (docs/DESIGN.md §7.2). The first read fills the list 1,000 products at a time,
// so a large store's list starts at once (§13.8). Reads run one after another, so no row is lost
// or read twice. The rows of the last few stores stay in memory while the panel is open: switching to
// another tab and back rebuilds the store's view (F1), and reading 25,000 saved products again
// would take seconds (2.3 s measured in Chromium, 2026-12-15).
import { useEffect, useMemo, useRef, useState } from 'react';
import { readBrowseItemsAgain, readBrowseSteps } from '../app/browse';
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
  // Products still listed with just the 250 variants Shopify gives: others were completed since.
  const { variantsMayBeCut } = snapshot.report;
  const cut = useMemo(() => variantsMayBeCut.join(), [variantsMayBeCut]);
  const latest = useRef(rows);
  const chain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    chain.current = chain.current.then(async () => {
      try {
        for await (const more of readBrowseSteps(db, id, latest.current.next)) {
          const before = latest.current;
          latest.current = {
            snapshotId: id,
            items: more.items.length === 0 ? before.items : before.items.concat(more.items),
            missing: before.missing + more.missing,
            next: more.next,
            state: before.state,
          };
          // Each step is shown while the next is read; the last one leaves the list "ready".
          setRows(latest.current);
        }
        const still = new Set(cut.split(','));
        const done = latest.current.items.filter((it) => it.variantsMayBeCut && !still.has(it.id));
        if (done.length > 0) {
          const again = await readBrowseItemsAgain(
            db,
            id,
            done.map((it) => it.id),
          );
          const items = latest.current.items.map((it) => again.get(it.id) ?? it);
          latest.current = { ...latest.current, items };
        }
        latest.current = { ...latest.current, state: 'ready' };
        keep(storeKey, latest.current);
      } catch {
        latest.current = { ...latest.current, state: 'failed' };
      }
      setRows(latest.current);
    });
  }, [db, id, storeKey, snapshot.report.received, cut, snapshot.finishedAt, snapshot.status]);

  return rows;
}
