// What a report names for one reason (docs/DESIGN.md §8.6, SRS R296): all of it counted, the first of
// it kept.
import { EXPORT_NAMED_MAX } from '../../shared/limits';

/** Products by handle, or a line each. */
export interface Named {
  count: number;
  names: string[];
}

export const noNames = (): Named => ({ count: 0, names: [] });

export function nameIn(list: Named, name: string): void {
  list.count += 1;
  if (list.names.length < EXPORT_NAMED_MAX) list.names.push(name);
}
