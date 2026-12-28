// Which saved loads go beyond the number the user keeps (SRS F13 "Retention"), and when space is
// short (B7; docs/DESIGN.md §7.4). Both only say so: nothing is deleted without asking.
import { FREE_SPACE_LOW_BYTES } from '../../shared/limits';

/** What of a load's header decides it. */
export interface KeptLoad {
  id: string;
  storeKey: string;
  kind: 'catalog' | 'collection' | 'collection-list';
  status: 'in-progress' | 'complete' | 'incomplete' | 'deleting';
  pinned: 0 | 1;
  finishedAt: number;
  deleteAfter?: number;
}

/**
 * The catalog loads beyond the newest `keep` of each store. Pinned ones don't count, nor do those
 * that go by themselves (history off, D44); one that isn't over yet is not a load to delete.
 */
export function loadsBeyond<Load extends KeptLoad>(loads: readonly Load[], keep: number): Load[] {
  const counted = new Map<string, number>();
  return loads
    .filter(
      ({ kind, status, pinned, deleteAfter }) =>
        kind === 'catalog' &&
        (status === 'complete' || status === 'incomplete') &&
        pinned === 0 &&
        deleteAfter === undefined,
    )
    .toSorted((a, b) => b.finishedAt - a.finishedAt)
    .filter(({ storeKey }) => {
      const nth = (counted.get(storeKey) ?? 0) + 1;
      counted.set(storeKey, nth);
      return nth > keep;
    });
}

export interface DiskSpace {
  used: number;
  /** What this disk has left. */
  free: number;
}

/**
 * B7 "Warn at 80 %". What Chrome allows us is the disk's free space and what we use already, so
 * 80 % alone would come far too late (V325): little space left is enough by itself (D88).
 */
export const isSpaceLow = ({ used, free }: DiskSpace): boolean =>
  free < FREE_SPACE_LOW_BYTES || used >= 0.8 * (used + free);
