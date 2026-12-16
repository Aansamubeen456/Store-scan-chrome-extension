// The product selection (SRS F7): kept by product id per store, so it survives filter changes and
// rescans — a new load of the same store keeps it — for as long as the panel page is open. It feeds
// the exports and image saving (F8, F9).
import { useSyncExternalStore } from 'react';

const EMPTY: ReadonlySet<string> = new Set();
const selections = new Map<string, ReadonlySet<string>>();
/** How many selected products the latest finished load no longer held, per store. */
const droppedOut = new Map<string, number>();
const listeners = new Set<() => void>();

function change(storeKey: string, next: ReadonlySet<string>): void {
  if (next.size === 0) selections.delete(storeKey);
  else selections.set(storeKey, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export interface Selection {
  selected: ReadonlySet<string>;
  /** Products taken out because a finished load no longer holds them (F7): the panel says so. */
  dropped: number;
  toggle(id: string): void;
  add(ids: readonly string[]): void;
  dropOut(ids: readonly string[]): void;
  clear(): void;
}

export function useSelection(storeKey: string): Selection {
  const selected = useSyncExternalStore(subscribe, () => selections.get(storeKey) ?? EMPTY);
  const dropped = useSyncExternalStore(subscribe, () => droppedOut.get(storeKey) ?? 0);
  const current = () => selections.get(storeKey) ?? EMPTY;
  return {
    selected,
    dropped,
    toggle: (id) => {
      const next = new Set(current());
      if (!next.delete(id)) next.add(id);
      change(storeKey, next);
    },
    add: (ids) => change(storeKey, new Set([...current(), ...ids])),
    dropOut: (ids) => {
      const next = new Set(current());
      for (const id of ids) next.delete(id);
      droppedOut.set(storeKey, ids.length);
      change(storeKey, next);
    },
    clear: () => {
      droppedOut.delete(storeKey);
      change(storeKey, EMPTY);
    },
  };
}
