// Which other pages of a store are read for its apps (SRS F4 signal 7; docs/DESIGN.md §4.4, D83):
// its home page, one product page and one collection page, except the kind the user is looking at.
// Their addresses are built here from a link's handle and the viewing prefix (D66), never taken
// whole from the page.
import { isPrefixSegment } from '../shopify/prefix';

export const OTHER_PAGES = ['home', 'product', 'collection'] as const;
export type OtherPageKind = (typeof OTHER_PAGES)[number];
/** `other`: any page of none of these kinds, such as the cart. */
export type PageKind = OtherPageKind | 'other';

const PRODUCT = /^(?:collections\/[^/]+\/)?products\/([^/]+)\/?$/;
const COLLECTION = /^collections\/([^/]+)\/?$/;
/** Shopify's own listings by vendor and type: empty without a query. */
const LISTINGS = new Set(['vendors', 'types']);

/** A path without the viewing prefix; null when it is under another market's or language's. */
function under(root: string, path: string): string | null {
  if (path.startsWith(root)) return path.slice(root.length);
  if (`${path}/` === root) return '';
  const first = path.split('/')[1] ?? '';
  return isPrefixSegment(first) ? null : path.slice(1);
}

/** The kind of page an address shows; null for any other page, such as the cart. */
export function pageKindOf(path: string, root: string): OtherPageKind | null {
  const rest = under(root, path);
  if (rest === null) return null;
  if (rest === '') return 'home';
  if (PRODUCT.test(rest)) return 'product';
  // A collection narrowed by a tag is still one: `collections/shirts/red`.
  return /^collections\/[^/]+(?:\/[^/]+)?\/?$/.test(rest) ? 'collection' : null;
}

/**
 * The path to ask for, from the links seen so far (origin + path); null when none leads to a page
 * of that kind. Every online store lists its products at `collections/all`, so a store without a
 * link to a collection still has one; a headless store needn't.
 */
export function pathTo(
  kind: OtherPageKind,
  page: { origin: string; root: string; headless: boolean },
  links: readonly string[],
): string | null {
  const { origin, root } = page;
  if (kind === 'home') return root;
  for (const link of links) {
    if (!link.startsWith(`${origin}/`)) continue;
    const rest = under(root, link.slice(origin.length)) ?? '';
    if (kind === 'product') {
      const handle = PRODUCT.exec(rest)?.[1];
      if (handle !== undefined) return `${root}products/${handle}`;
    } else {
      const handle = COLLECTION.exec(rest)?.[1];
      if (handle !== undefined && !LISTINGS.has(handle)) return `${root}collections/${handle}`;
    }
  }
  return kind === 'collection' && !page.headless ? `${root}collections/all` : null;
}
