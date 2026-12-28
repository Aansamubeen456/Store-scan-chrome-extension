// The parts of a store's view, one tab each (docs/DESIGN.md §12.5): which one shows, and what the tabs
// say about the ones that don't.
import { createContext } from 'react';

export const SECTIONS = [
  'overview',
  'products',
  'collections',
  'apps',
  'images',
  'screenshots',
] as const;
export type SectionId = (typeof SECTIONS)[number];

export interface SectionTools {
  /** The one that shows; null on a page without tabs, where all of them do. */
  shown: SectionId | null;
  /** Goes to it, where there are tabs. */
  show(id: SectionId): void;
  /** A number for its tab, or null for none. */
  count(id: SectionId, n: number | null): void;
}

export const SectionsContext = createContext<SectionTools>({
  shown: null,
  show: () => undefined,
  count: () => undefined,
});
