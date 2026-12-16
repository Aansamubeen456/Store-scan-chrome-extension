// Product search (SRS F7): title, handle, vendor, type, tags and SKUs, case- and accent-insensitive
// with Unicode normalisation, so Urdu, Arabic and other non-Latin titles match. Invisible format
// characters — U+2062–U+2064 sit around translated Arabic titles (spike 14, R214) — are ignored.
import type { ProductRecord } from '../catalog/record';

/**
 * Marks dropped as accents: only those on a letter of a script that writes accents or optional
 * vowel marks as marks (Latin, Greek, Cyrillic, Arabic, Hebrew). Elsewhere a mark is part of the
 * letter — a Japanese voicing mark (が ≠ か), an Indic vowel sign — and is kept.
 */
const ACCENTS =
  /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}])\p{M}+/gu;
const FORMAT = /\p{Cf}/gu;
/** Between fields, so a query can't match across two of them. */
const FIELD_BREAK = '\u0001';

/**
 * The form both a query and the searched text are brought to: compatibility-decomposed (full-width
 * letters and ligatures become plain ones), lower case, accents and format characters dropped,
 * runs of white space made one space.
 */
export function searchKey(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(ACCENTS, '$1')
    .replace(FORMAT, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** The text a product is searched in, already in search form. */
export function productSearchText(product: ProductRecord): string {
  const fields = [
    product.title ?? '',
    product.handle,
    product.vendor ?? '',
    product.productType ?? '',
    ...product.tags,
    ...product.variants.map((variant) => variant.sku ?? ''),
  ];
  return fields
    .map(searchKey)
    .filter((field) => field !== '')
    .join(FIELD_BREAK);
}

/** A query's words, in search form: a product matches when it holds every one. */
export function queryWords(query: string): string[] {
  return searchKey(query)
    .split(' ')
    .filter((word) => word !== '');
}

export function matchesWords(searchText: string, words: readonly string[]): boolean {
  return words.every((word) => searchText.includes(word));
}
