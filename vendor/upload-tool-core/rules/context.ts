import type { Finding, Fix } from '../findings';
import type { CatalogFacts } from '../catalog/types';
import type { ProductDraft, Cell } from '../model/types';

/** Per-run choices (per store defaults, overridable per run). */
export interface RunSettings {
  /** Apply Title / Description changes to existing products (off by default). */
  updateContentFields: boolean;
  /** Create products with the CSV's Status / Published (blank Status = draft). */
  honorCsvStatus: boolean;
  /** 'add' merges CSV tags into live tags; 'replace' makes them equal. */
  tagsMode: 'add' | 'replace';
  /**
   * Inventory for this run (Phase 2a): off (default; CSV quantities are ignored),
   * set (the CSV quantity becomes "available") or adjust (added to it), at one location.
   */
  inventoryMode?: 'off' | 'set' | 'adjust';
  inventoryLocationId?: string;
  inventoryLocationName?: string;
  /** Phase 2b: create collections the CSV names that the store doesn't have (off by default). */
  createCollections?: boolean;
  /** Phase 2b: create missing metaobject entries when a name is enough (off by default). */
  createMetaobjects?: boolean;
}

export const DEFAULT_SETTINGS: RunSettings = {
  updateContentFields: false,
  honorCsvStatus: true,
  tagsMode: 'add',
  inventoryMode: 'off',
};

/** True when the run writes inventory (a mode and a location are set). */
export function inventoryOn(s: RunSettings): s is RunSettings & {
  inventoryMode: 'set' | 'adjust';
  inventoryLocationId: string;
} {
  return (s.inventoryMode === 'set' || s.inventoryMode === 'adjust') && !!s.inventoryLocationId;
}

export interface CategoryMatch {
  id: string;
  fullName: string;
}

/**
 * Facts about the target store, fetched by the caller (API or CLI) and passed
 * in as plain data so the core stays free of network calls. Missing facts make
 * the rules that need them report "skipped".
 */
export interface StoreFacts {
  /**
   * Sales channels "Published" refers to (the store's chosen channels, else the
   * Online Store). Undefined when unknown: Published is then not compared.
   */
  publicationIds?: readonly string[];
  /** Number of active locations. */
  locationsCount?: number;
  /** CSV "Product category" value → taxonomy match (null = no match). */
  categories?: ReadonlyMap<string, CategoryMatch | null>;
  /** Closest taxonomy suggestion per unmatched value. */
  categorySuggestions?: ReadonlyMap<string, CategoryMatch>;
  /**
   * Phase 2b: metafield definitions, metaobject entries and collections the file
   * needs. Undefined when not read: metafields and collections are then not compared.
   */
  catalog?: CatalogFacts;
}

export interface RuleContext {
  settings: RunSettings;
  facts: StoreFacts;
}

export interface ProductRule {
  id: string;
  description: string;
  check(product: ProductDraft, ctx: RuleContext): Finding[];
}

export interface FileRule {
  id: string;
  description: string;
  check(products: readonly ProductDraft[], ctx: RuleContext): Finding[];
}

/** A fix that rewrites one cell. */
export function cellFix(ruleId: string, cell: Cell, to: string, label?: string): Fix {
  return {
    id: `${ruleId}:${cell.line}:${cell.column}`,
    label: label ?? `Change "${cell.raw.trim()}" to "${to}"`,
    patches: [{ kind: 'cell', line: cell.line, column: cell.column, from: cell.raw, to }],
  };
}
