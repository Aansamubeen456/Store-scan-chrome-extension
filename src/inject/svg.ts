// A drawing on the page as a file of its own (SRS F10 "Sprite `<use>` icons"; docs/DESIGN.md §9.7,
// §11.3). An icon often only points at a drawing kept elsewhere on the page: what it points at is
// copied into it, so the file shows the same picture. Nothing on the page is changed. The panel
// cleans the result before it is shown or saved.

const SVG = 'http://www.w3.org/2000/svg';
/** Parts one drawing may borrow from the rest of its document. */
const PARTS_MAX = 100;

const linkOf = (element: Element): string | null =>
  element.getAttribute('href') ?? element.getAttribute('xlink:href');

/** The ids an element points at, by a link or as `url(#…)` in any attribute. */
function* idsIn(root: Element): Generator<string> {
  for (const element of [root, ...root.querySelectorAll('*')]) {
    const link = linkOf(element);
    if (link?.startsWith('#') === true) yield link.slice(1);
    for (const { value } of element.attributes) {
      if (!value.includes('url(')) continue;
      for (const [, id] of value.matchAll(/url\(\s*["']?#([^"')]+)["']?\s*\)/g)) if (id) yield id;
    }
  }
}

/** Adds to `svg`, already a copy in a document that loads nothing, everything it points at and doesn't hold; `find` looks it up. */
export function complete(svg: Element, find: (id: string) => Element | null): void {
  const own = new Set(Array.from(svg.querySelectorAll('[id]'), ({ id }) => id));
  const defs = svg.ownerDocument.createElementNS(SVG, 'defs');
  const waiting = [...idsIn(svg)];
  while (waiting.length > 0 && defs.childElementCount < PARTS_MAX) {
    const id = waiting.pop() ?? '';
    if (own.has(id)) continue;
    own.add(id);
    const part = find(id);
    // A part of a drawing only: an id can name anything on the page.
    if (part === null || part.namespaceURI !== SVG) continue;
    const copy = svg.ownerDocument.importNode(part, true);
    for (const inner of copy.querySelectorAll('[id]')) own.add(inner.id);
    defs.append(copy);
    waiting.push(...idsIn(copy));
  }
  if (defs.childElementCount > 0) svg.prepend(defs);
}

/** One icon of a file that holds many, by its id; null when it isn't there. */
export function iconOf(file: Element, id: string): Element | null {
  const find = (wanted: string): Element | null =>
    file.querySelector(`[id="${CSS.escape(wanted)}"]`);
  const icon = find(id);
  if (icon === null) return null;
  const svg = file.ownerDocument.createElementNS(SVG, 'svg');
  const box = icon.getAttribute('viewBox') ?? file.getAttribute('viewBox');
  if (box !== null) svg.setAttribute('viewBox', box);
  const use = file.ownerDocument.createElementNS(SVG, 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  complete(svg, find);
  return svg;
}
