// The "oldest product date" on the store's card (SRS F2 Output). It comes with a product load (F5), so
// the product list, which has the loaded products at hand, tells the card once they are read — and that
// they are gone when they are deleted.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { oldestCreated } from '../core/model/stats';
import type { CatalogSnapshotRow } from '../db/schema';
import type { BrowseRows } from './browseItems';

export interface OldestProduct {
  /** `YYYY-MM-DD`: the store's own day. */
  day: string;
  /** How many loaded products it is the oldest of, whether that is all of them, and when they were loaded. */
  products: number;
  complete: boolean;
  at: number;
}

const known = new Map<string, OldestProduct>();
const listeners = new Set<() => void>();

function tell(storeKey: string, oldest: OldestProduct | null): void {
  if (oldest === null) known.delete(storeKey);
  else known.set(storeKey, oldest);
  for (const listener of listeners) listener();
}

function follow(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Null until the store's latest load is over and read, or when none of its products has a date. */
export const useOldestProduct = (storeKey: string): OldestProduct | null =>
  useSyncExternalStore(follow, () => known.get(storeKey) ?? null);

/** The product list tells it. While a load runs the date would change with every page: not yet. */
export function useTellOldest(snapshot: CatalogSnapshotRow, { items, state }: BrowseRows): void {
  const { storeKey, status, finishedAt } = snapshot;
  const over = state === 'ready' && status !== 'in-progress';
  const day = useMemo(() => (over ? oldestCreated(items) : null), [over, items]);
  useEffect(() => {
    if (day === null) return;
    tell(storeKey, {
      day,
      products: items.length,
      complete: status === 'complete',
      at: finishedAt,
    });
    return () => tell(storeKey, null);
  }, [day, items, storeKey, status, finishedAt]);
}
