// F2's fallback: Shopify's object as the store's home page writes it, for a page whose own
// `window.Shopify` couldn't be read (docs/DESIGN.md §6.1 `pageHtml`, §6.5). Only asked when
// `/meta.json` showed an online store: no headless store in the store matrix had the object in its
// home page. Requested under the viewing prefix (D66): a home page that still redirects is not
// read (§5.5).
import { readEmbeddedShopify } from '../core/shopify/embedded';
import type { ProbeShopify } from '../core/page/probe-result';
import { storeRequest, type StoreRequestOptions } from './net';

export interface HomeOptions {
  signal: AbortSignal;
  onWait: StoreRequestOptions['onWait'];
  /** The panel's HTML parser (§6.5): the inline scripts' text. */
  inlineScripts(html: string): string[];
}

/** `root`: the viewing prefix, from `viewingRoot` (§6.1 `pageHtml`). */
export async function readHomeShopify(
  origin: string,
  root: string,
  options: HomeOptions,
): Promise<ProbeShopify | null> {
  const outcome = await storeRequest(new URL(root, origin).href, {
    expect: 'html',
    signal: options.signal,
    onWait: options.onWait,
  });
  if (outcome.kind !== 'html') return null;
  return readEmbeddedShopify(options.inlineScripts(outcome.text));
}
