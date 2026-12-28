// A sorted page of the store's products, parsed for their order (SRS F7b; docs/DESIGN.md §6.5, D28):
// its inline scripts' text and where its links lead. Nothing in it is run or fetched, and the parsed
// document is dropped when this returns.
import type { ListingPage } from '../../core/shopify/bestsellers';
import { parsePage } from './page';

/** Parts of the page that link to products for other reasons: menus, the cart, "you may also like". */
const AROUND = 'header, nav, footer, aside, dialog, [role="dialog"], cart-drawer';

export function parseListing(html: string, url: string): ListingPage {
  const page = parsePage(html, url);
  const scripts = Array.from(page.querySelectorAll('script:not([src])'), (script) =>
    (script.textContent ?? '').includes('meta') ? (script.textContent ?? '') : '',
  ).filter(Boolean);
  const main = page.querySelector('main, [role="main"]') ?? page.body;
  const links = Array.from(main.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .filter((link) => link.closest(AROUND) === null)
    .map((link) => link.href);
  return { scripts, links };
}
