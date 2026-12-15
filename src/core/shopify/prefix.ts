// The viewing prefix (docs/DESIGN.md D66, §6.1 `pageHtml`): HTML pages are requested under the
// market or language prefix of the page the user is viewing, because stores redirect other
// markets' pages to the visitor's own and redirects are never followed (§5.5). The prefix is
// store-written or taken from the address, so it is shape-checked before it goes into a request
// address (§6.4).

/** One path segment of a Shopify market or language prefix: `en`, `de`, `en-ca`, `en-int`. */
const SEGMENT = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i;

export const isPrefixSegment = (segment: string): boolean => SEGMENT.test(segment);

/** A prefix of the right shape: `/`, or one market or language segment between slashes. */
export const isRoot = (value: string): boolean => {
  if (value === '/') return true;
  const match = /^\/([^/]+)\/$/.exec(value);
  return match !== null && SEGMENT.test(match[1] ?? '');
};

/**
 * `Shopify.routes.root` when the page gave one of the right shape; otherwise the page address's
 * first segment when it looks like a prefix (`/en-ca/products/x` → `/en-ca/`); otherwise `/`.
 */
export function viewingRoot(path: string, routesRoot: string | undefined): string {
  if (routesRoot !== undefined && isRoot(routesRoot)) return routesRoot;
  const first = /^\/([^/]+)(?:\/|$)/.exec(path)?.[1];
  return first !== undefined && SEGMENT.test(first) ? `/${first}/` : '/';
}
