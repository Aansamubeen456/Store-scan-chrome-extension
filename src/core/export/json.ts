// The JSON export (SRS F8 format 3; docs/DESIGN.md §8.4): a header saying where the data comes
// from, then one product per line, so the file is written and can be read as a stream. The
// collections list (`collections.ts`) has the same shape.
import type { ProductRecord } from '../catalog/record';
import type { ProductFacts } from './analysis';

/** Raised when the file's shape changes. */
export const JSON_FORMAT_VERSION = 1;

export interface JsonMeta {
  store: { host: string; origin: string };
  scope: { kind: string; collection?: { handle: string; title?: string } };
  /** Products the file is for; the report says if one couldn't be written. */
  products: number;
  /** ISO times in UTC. */
  scan: {
    startedAt: string;
    finishedAt: string;
    status: string;
    sources: readonly string[];
    extensionVersion: string;
    /** Products the load saved, and the store's own count of them: null when it gave none (P2). */
    productsLoaded: number;
    storeCount: number | null;
  };
  /** Public visitor: no cookies, no sign-in (P9). */
  requestMode: 'public';
  currency: { code: string | null; confirmed: boolean };
  /** `/` is the store's default market and language; otherwise the prefix it was read under. */
  marketPrefix: string;
  /** Exported although something was missing: the user chose "Export anyway". */
  exportedAnyway: boolean;
}

/** A file's header and the start of its list, `"<name>":[`. */
export function jsonFileHead(
  format: string,
  name: string,
  meta: object,
  exportedAt: number,
  version: string,
): string {
  const head = {
    format,
    formatVersion: JSON_FORMAT_VERSION,
    exportedAt: new Date(exportedAt).toISOString(),
    exportedBy: `Store Scan ${version}`,
    ...meta,
  };
  return `{"meta":${JSON.stringify(head)},\n"${name}":[`;
}

export const jsonHead = (meta: JsonMeta, exportedAt: number, version: string): string =>
  jsonFileHead('store-scan-products', 'products', meta, exportedAt, version);

/** A product as Store Scan holds it, with where and when it was read (P8). */
export function jsonProduct(product: ProductRecord, facts: ProductFacts, first: boolean): string {
  const written = {
    ...product,
    source: facts.source,
    fetchedAt: new Date(facts.fetchedAt).toISOString(),
    ...(facts.enriched === undefined
      ? {}
      : {
          enriched: {
            source: facts.enriched.source,
            at: new Date(facts.enriched.at).toISOString(),
            fields: facts.enriched.fields,
          },
        }),
    ...(facts.moreVariants === undefined
      ? {}
      : {
          moreVariants: {
            source: facts.moreVariants.source,
            at: new Date(facts.moreVariants.at).toISOString(),
            added: facts.moreVariants.added,
          },
        }),
    ...(facts.variantsMayBeCut === true ? { variantsMayBeCut: true } : {}),
  };
  return `${first ? '\n' : ',\n'}${JSON.stringify(written)}`;
}

export const JSON_TAIL = '\n]}\n';
