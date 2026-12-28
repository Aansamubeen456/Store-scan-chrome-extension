// A saved load in words, for History (SRS F13).
import type { LoadRow } from '../../db/saved';
import { STRINGS } from '../../shared/strings';

const H = STRINGS.history;

/** Products it holds, or collections: what its report counted. */
export function countOf(load: LoadRow): number {
  if (load.kind !== 'collection-list') return load.report.received;
  return load.membership?.read ?? load.report.received;
}

export function nameOf(load: LoadRow): string {
  switch (load.kind) {
    case 'catalog':
      return H.load.catalog;
    case 'collection':
      return H.load.collection(load.collection.title ?? load.collection.handle);
    case 'collection-list':
      return load.membership === undefined ? H.load.list : H.load.membership;
  }
}

/** "1,200 products, complete": what is in it and how it ended. */
export function detailsOf(load: LoadRow): string {
  const n = countOf(load);
  const count = load.kind === 'collection-list' ? H.collections(n) : H.products(n);
  return load.status === 'deleting' ? count : `${count}, ${H.status[load.status]}`;
}
