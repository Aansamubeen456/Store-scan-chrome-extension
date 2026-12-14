// HTML is parsed in the panel, which has `DOMParser` (docs/DESIGN.md §6.5, D28). A parsed
// document is inert: its scripts don't run and nothing in it is fetched. Only the text of its
// inline scripts is kept; the document is dropped when this returns.
export function inlineScripts(html: string): string[] {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const texts: string[] = [];
  for (const script of document.querySelectorAll('script:not([src])')) {
    const text = script.textContent;
    if (text !== null && text.includes('Shopify')) texts.push(text);
  }
  return texts;
}
