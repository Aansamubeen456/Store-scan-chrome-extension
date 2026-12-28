// What the panel and the history worker say to each other (docs/DESIGN.md §4.5, §7.4).

/** About how much the saved data takes: the text of its rows, not Chrome's own files around it. */
export interface SavedSizes {
  total: number;
  /** By `storeKey`. What two stores share counts for both, and once in the total. */
  stores: ReadonlyMap<string, number>;
  /** By snapshot id: what deleting that one alone would free. Products it shares stay (D18). */
  frees: ReadonlyMap<string, number>;
}

export type HistoryMessage =
  | { kind: 'measured'; sizes: SavedSizes }
  /** An error's name, never store data (§11.7). */
  | { kind: 'failed'; errorName: string };
