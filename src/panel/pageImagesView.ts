// How the list of a page's images is being used (SRS F10): filters, the selection, the save dialog
// and the scroll position, kept per tab for as long as the panel page is open. The selection is by
// the picture, not by its place, so it is still there after another scan. Nothing here is written to
// disk.
import { useSyncExternalStore } from 'react';
import { NO_FOUND_FILTERS, type FoundFilters, type FoundWithin } from '../core/images/found';

/** A URL rule being written (F10): kept as the user goes to look at an image in another tab. */
export interface RuleDraft {
  /** The rule's own, or a new one's. */
  id: string;
  name: string;
  find: string;
  replace: string;
  place: 'here' | 'sites' | 'selector';
  /** As typed. */
  sites: string;
  selector: string;
}

export interface PageImagesView {
  /** What to look at next (F10 "Modes"), and whether the page is scrolled through first. */
  by: FoundWithin['by'];
  selector: string;
  scroll: boolean;
  filters: FoundFilters;
  /** Whether the filters are unfolded. */
  filtersOpen: boolean;
  /** Whether images of unknown size are listed after those that match a size (F10). */
  unsized: boolean;
  selected: ReadonlySet<string>;
  saving: boolean;
  /** Whether the URL rules in the save dialog are unfolded. */
  rulesOpen: boolean;
  draft: RuleDraft | null;
}

const START: PageImagesView = {
  by: 'page',
  selector: '',
  scroll: false,
  filters: NO_FOUND_FILTERS,
  filtersOpen: false,
  unsized: true,
  selected: new Set(),
  saving: false,
  rulesOpen: false,
  draft: null,
};
const views = new Map<number, PageImagesView>();
const scrolls = new Map<number, number>();
const listeners = new Set<() => void>();

function follow(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePageImagesView(
  tabId: number,
): [PageImagesView, (change: Partial<PageImagesView>) => void] {
  const view = useSyncExternalStore(follow, () => views.get(tabId) ?? START);
  const change = (some: Partial<PageImagesView>): void => {
    views.set(tabId, { ...(views.get(tabId) ?? START), ...some });
    for (const listener of listeners) listener();
  };
  return [view, change];
}

export const pageScrollOf = (tabId: number): number => scrolls.get(tabId) ?? 0;
export const rememberPageScroll = (tabId: number, top: number): void => {
  scrolls.set(tabId, top);
};
