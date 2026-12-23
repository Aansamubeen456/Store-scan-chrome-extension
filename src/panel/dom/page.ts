// Another page of the store, parsed to look for apps on it (SRS F4 signal 7; docs/DESIGN.md §6.5,
// D28, D83). A parsed document is inert: its scripts don't run and nothing in it is fetched. Its own
// address would be the panel's, so the page's is written into it: relative links then lead where
// they lead in the store.
export function parsePage(html: string, url: string): Document {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const own = page.querySelector('base[href]');
  let address = url;
  try {
    address = new URL(own?.getAttribute('href') ?? '', url).href;
  } catch {
    // A page with a broken `<base>` resolves against its own address.
  }
  const base = page.createElement('base');
  base.setAttribute('href', address);
  page.head.prepend(base);
  return page;
}
