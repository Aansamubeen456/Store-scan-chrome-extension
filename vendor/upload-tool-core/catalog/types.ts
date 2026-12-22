/**
 * Phase 2b: store catalog facts (metafield definitions, metaobject entries,
 * collections) read once per run, as plain serialisable data.
 */

/** A product metafield definition, or a standard template that isn't enabled yet. */
export interface MetafieldDef {
  namespace: string;
  key: string;
  name: string;
  /** Metafield type name, e.g. "single_line_text_field", "list.metaobject_reference". */
  type: string;
  /** Validation name → value (e.g. choices → '["a","b"]'). */
  validations: Record<string, string>;
  /** For metaobject references: the referenced metaobject definition type. */
  metaobjectType?: string;
  /** 'enabled' = the store has it; 'standard' = a standard template the run would enable. */
  status: 'enabled' | 'standard';
}

export interface MetaobjectEntry {
  id: string;
  handle: string;
  displayName: string;
}

export interface MetaobjectTypeInfo {
  type: string;
  /** The store has this metaobject definition. */
  exists: boolean;
  /** Field key used as the display name (null = none). */
  displayNameKey: string | null;
  /** Keys of the required fields. */
  required: string[];
  entries: MetaobjectEntry[];
  /** False when the type has more entries than were read (lookups by handle filled the rest). */
  complete: boolean;
}

export interface LiveCollection {
  id: string;
  title: string;
  handle: string;
  /** The first collection-scoped conditions source (manual selections go there); null = none. */
  sourceId: string | null;
}

export interface CatalogFacts {
  /** "namespace.key" → definition. Keys with no definition and no template are absent. */
  metafields: Record<string, MetafieldDef>;
  /** Metaobject type → definition info and entries. */
  metaobjects: Record<string, MetaobjectTypeInfo>;
  /** Lower-case trimmed title → collections with that title. Titles read but not found map to []. */
  collections: Record<string, LiveCollection[]>;
}

/** A store change a product needs before it can be written (approved once per run). */
export type SetupNeed =
  | {
      kind: 'definition';
      namespace: string;
      key: string;
      /** A standard metaobject definition to enable first (for a reference metafield). */
      metaobjectType?: string;
    }
  | { kind: 'metaobject'; type: string; handle: string; name: string }
  | { kind: 'collection'; title: string };

export const needKey = (n: SetupNeed): string =>
  n.kind === 'definition'
    ? `definition:${n.namespace}.${n.key}`
    : n.kind === 'metaobject'
      ? `metaobject:${n.type}/${n.handle}`
      : `collection:${n.title.trim().toLowerCase()}`;

/** Shopify-style handle: lower case, runs of other characters → "-". */
export function slugHandle(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** "product.metafields.shopify.color-pattern" → { namespace, key } (null if not that shape). */
export function parseLinkedTo(v: string): { namespace: string; key: string } | null {
  const m = /^\s*product\.metafields\.([^.\s]+)\.([^\s]+)\s*$/i.exec(v);
  return m ? { namespace: m[1]!, key: m[2]! } : null;
}

/** An entry can be created from a name alone: the display-name field is the only required one. */
export function creatableFromName(t: MetaobjectTypeInfo | undefined): boolean {
  return !!t?.exists && !!t.displayNameKey && t.required.every((k) => k === t.displayNameKey);
}

/** Resolves a CSV value to an entry: by handle first, then by display name (case-insensitive). */
export function resolveEntry(
  t: MetaobjectTypeInfo | undefined,
  value: string,
): { entry: MetaobjectEntry } | { ambiguous: MetaobjectEntry[] } | { missing: true } {
  const v = value.trim().toLowerCase();
  const entries = t?.entries ?? [];
  const byHandle = entries.find((e) => e.handle.toLowerCase() === v);
  if (byHandle) return { entry: byHandle };
  const byName = entries.filter((e) => e.displayName.trim().toLowerCase() === v);
  if (byName.length === 1) return { entry: byName[0]! };
  if (byName.length > 1) return { ambiguous: byName };
  const bySlug = entries.find((e) => e.handle === slugHandle(value));
  if (bySlug) return { entry: bySlug };
  return { missing: true };
}
