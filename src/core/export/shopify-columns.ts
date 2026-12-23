// The Shopify import CSV's columns and value spellings (SRS F8; docs/DESIGN.md §8.3), from one lock
// file made from a real export of Shopify's admin (R304). Which value goes in a column comes from
// the upload tool's own column table, so the two can't drift apart (D11).
import { COLUMN_BY_HEADER, type ColumnKey } from '../../../vendor/upload-tool-core/headers/columns';
import lock from './shopify-columns.lock.json';

export type HeaderSet = 'legacy' | 'current';

export const SHOPIFY_VALUES = lock.values;

export interface ShopifyColumn {
  key: ColumnKey;
  header: string;
}

function columnsOf(headers: readonly string[]): readonly ShopifyColumn[] {
  return headers.map((header) => {
    const column = COLUMN_BY_HEADER.get(header);
    if (column === undefined) throw new Error(`Unknown Shopify column: ${header}`);
    return { key: column.key, header };
  });
}

/**
 * Shopify's import takes it anywhere in the file, but never exports it, so it isn't in the lock: it
 * goes last, and only when the user chose a rule for it (SRS F6, F14).
 */
const COLLECTION = columnsOf(['Collection']);

export const SHOPIFY_COLUMNS: Readonly<Record<HeaderSet, readonly ShopifyColumn[]>> = {
  legacy: columnsOf(lock.headers.legacy),
  current: columnsOf(lock.headers.current),
};

export const shopifyColumns = (
  headers: HeaderSet,
  withCollection: boolean,
): readonly ShopifyColumn[] =>
  withCollection ? [...SHOPIFY_COLUMNS[headers], ...COLLECTION] : SHOPIFY_COLUMNS[headers];
