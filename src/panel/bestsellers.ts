// The store's best-selling order for the product list (SRS F7b): followed while the list is on screen,
// and read a page at a time when the user asks.
import { useMemo, useSyncExternalStore } from 'react';
import { bestsellersOf, type BestsellersState } from '../app/bestsellers';
import type { BrowseItem } from '../core/model/browse';
import { ranksOf } from '../core/shopify/bestsellers';
import type { CatalogTools } from './catalog';
import { parseListing } from './dom/listing';

export interface BestsellersView extends BestsellersState {
  /** The loaded products' places, by id; null while none has one, so there is no order to show. */
  ranks: ReadonlyMap<string, number> | null;
  /** Products in the order that the loaded list doesn't have. */
  notLoaded: number;
  /** Reads the first page, or the next: true once it was read. */
  read(): Promise<boolean>;
}

export function useBestsellers(
  tools: CatalogTools,
  origin: string,
  /** The viewing prefix (D66). */
  root: string,
  items: readonly BrowseItem[],
): BestsellersView {
  const store = useMemo(() => bestsellersOf(origin, root), [origin, root]);
  const state = useSyncExternalStore(store.follow, store.state);
  const { found } = state;
  const placed = useMemo(() => (found === null ? null : ranksOf(found, items)), [found, items]);
  return {
    ...state,
    ranks: placed === null || placed.ranks.size === 0 ? null : placed.ranks,
    notLoaded: placed?.notLoaded ?? 0,
    read: () => store.read({ parseListing, accessEnded: (asked) => tools.access.hasEnded(asked) }),
  };
}
