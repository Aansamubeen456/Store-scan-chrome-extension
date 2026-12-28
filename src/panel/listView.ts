// How the product list is being viewed (SRS F7): search, filters, sort, the product open and the
// scroll position, kept per store for as long as the panel page is open. Switching to another tab
// and back re-reads the page and rebuilds the store's view (F1); this keeps the list as it was.
// Like the selection (selection.ts), nothing here is written to disk.
import { useEffect, useState } from 'react';
import { NO_FILTERS, type BrowseFilters, type BrowseSort } from '../core/model/browse';

export interface ListView {
  query: string;
  filters: BrowseFilters;
  sort: BrowseSort;
  /** Whether the filters are unfolded. */
  filtersOpen: boolean;
  /** Whether the statistics are: they are worked out only then. */
  statsOpen: boolean;
  /** The product whose details are shown, or null for the list. */
  open: string | null;
}

const START: ListView = {
  query: '',
  filters: NO_FILTERS,
  sort: 'store',
  filtersOpen: false,
  statsOpen: false,
  open: null,
};
const views = new Map<string, ListView>();
const scrolls = new Map<string, number>();

export function useListView(storeKey: string): [ListView, (change: Partial<ListView>) => void] {
  const [view, setView] = useState<ListView>(() => views.get(storeKey) ?? START);
  useEffect(() => {
    views.set(storeKey, view);
  }, [storeKey, view]);
  return [view, (change) => setView((before) => ({ ...before, ...change }))];
}

/** The list's scroll position: read when the list is drawn, written as it scrolls. */
export const scrollOf = (storeKey: string): number => scrolls.get(storeKey) ?? 0;
export const rememberScroll = (storeKey: string, top: number): void => {
  scrolls.set(storeKey, top);
};
