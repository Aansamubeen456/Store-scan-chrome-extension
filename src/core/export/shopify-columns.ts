// The Shopify import CSV's columns and value spellings (SRS F8; docs/DESIGN.md §8.3), from one lock
// file. It is provisional: made from the sample CSVs we have, which another tool wrote (R297). A
// real export from our own store replaces the file, not this code. Which value goes in a column
// comes from the upload tool's own column table, so the two can't drift apart (D11).
import { COLUMN_BY_HEADER, type ColumnKey } from '../../../vendor/upload-tool-core/headers/columns';
import lock from './shopify-columns.lock.json';

export type HeaderSet = 'legacy' | 'current';

export const SHOPIFY_VALUES = lock.values;

/** The format still waits for a real admin export: the dialog and the report say so. */
export const FORMAT_IS_PROVISIONAL: boolean = lock.provisional;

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

export const SHOPIFY_COLUMNS: Readonly<Record<HeaderSet, readonly ShopifyColumn[]>> = {
  legacy: columnsOf(lock.headers.legacy),
  current: columnsOf(lock.headers.current),
};
