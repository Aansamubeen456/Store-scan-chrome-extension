// What the panel and the comparison worker say to each other (docs/DESIGN.md §4.5, §7.6).
import type { ChangesContent, ChangesCounts } from '../export/changes';
import type { Comparison } from './changes';
import type { CompareRules } from './compare';

export interface CompareRequest {
  /** Snapshot ids: the earlier load and the later one. */
  before: string;
  after: string;
  /** Two loads of products, or two collection lists. */
  what: 'products' | 'lists';
  rules: CompareRules;
  /** Products whose variants past 250 weren't read, in either. */
  cut: readonly string[];
  /** Null: count and list the changes. Otherwise write them to a file. */
  file: ChangesContent | null;
}

export type CompareMessage =
  /** Entries of both loads looked at so far. */
  | { kind: 'progress'; done: number }
  | { kind: 'compared'; comparison: Comparison }
  | { kind: 'written'; file: Blob; counts: ChangesCounts }
  /** An error's name, never store data (§11.7). */
  | { kind: 'failed'; errorName: string };
