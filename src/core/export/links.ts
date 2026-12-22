// Links and pictures in a description that stay with the source store (SRS F8 "Links back to the
// source store"): found and listed, never rewritten — that would change the data (P2).

/** Attributes that hold an address, with their value however it is quoted. */
const ADDRESS = /\b(href|src|srcset|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/** Shopify's own image host: a description's pictures there belong to the source store too. */
const SHOPIFY_CDN = 'cdn.shopify.com';

export interface SourceAddresses {
  /** As written in the description, each once. */
  links: string[];
  images: string[];
}

const withoutWww = (host: string): string => host.replace(/^www\./, '');

/** The hosts a source store answers on, for `sourceAddresses`. */
export function sourceHosts(origin: string, myshopifyDomain: string | null): ReadonlySet<string> {
  const hosts = [new URL(origin).hostname, ...(myshopifyDomain === null ? [] : [myshopifyDomain])];
  return new Set(hosts.map((host) => withoutWww(host.toLowerCase())));
}

/**
 * Every address in a description that points at the source store. A relative one counts: it means
 * the source store there, and would mean the target store after an import.
 */
export function sourceAddresses(
  html: string,
  origin: string,
  hosts: ReadonlySet<string>,
): SourceAddresses {
  const links = new Set<string>();
  const images = new Set<string>();
  for (const [, name = '', double, single, bare] of html.matchAll(ADDRESS)) {
    const value = (double ?? single ?? bare ?? '').replaceAll('&amp;', '&').trim();
    const isLink = name.toLowerCase() === 'href';
    const addresses =
      name.toLowerCase() === 'srcset'
        ? value.split(/,\s+/).map((candidate) => candidate.trim().split(/\s/)[0] ?? '')
        : [value];
    for (const address of addresses) {
      // A place on the same page points nowhere else.
      if (address === '' || address.startsWith('#') || !URL.canParse(address, origin)) continue;
      const { protocol, hostname } = new URL(address, origin);
      if (protocol !== 'https:' && protocol !== 'http:') continue;
      const ofSource = hosts.has(withoutWww(hostname));
      if (isLink) {
        if (ofSource) links.add(address);
      } else if (ofSource || hostname === SHOPIFY_CDN) images.add(address);
    }
  }
  return { links: [...links], images: [...images] };
}
