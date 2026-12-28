// Changing how parts of the page look while a screenshot is taken (SRS F12 "Page restore"; docs/
// DESIGN.md §10.3, §11.8; D25, D53, D55): each part gets an attribute of ours, named at random, and a
// style sheet of ours says what that means. Both are taken away again in one go; the page's own styles
// are never touched, so whatever the page changed meanwhile stays.
import type { UndoList } from './undo';

export type Mark =
  /** Not to be seen. Its place stays, so nothing else moves. */
  | 'hidden'
  /** Sticks to the window no more: it is where it belongs in the page. */
  | 'inFlow'
  /** Its animations stand still. */
  | 'still'
  /** What is scrolled: it stops where it is told to. */
  | 'scroller'
  /** Doesn't feel the pointer that rests on it, nor does anything in it. */
  | 'untouched';

const RULES: Readonly<Record<Mark, (name: string) => string>> = {
  // Both: a part inside may be `visible` whatever its parent says. A dialog's backdrop inherits nothing.
  hidden: (name) => `
[${name}] { visibility: hidden !important; opacity: 0 !important; transition: none !important; }
[${name}]::backdrop { opacity: 0 !important; }`,
  inFlow: (name) => `[${name}] { position: relative !important; inset: auto !important; }`,
  still: (name) => `
[${name}], [${name}]::before, [${name}]::after { animation-play-state: paused !important; }`,
  scroller: (name) => `
[${name}] { scroll-snap-type: none !important; scroll-behavior: auto !important; }`,
  untouched: (name) => `[${name}], [${name}] * { pointer-events: none !important; }`,
};

const randomName = (): string => {
  const letters = crypto.getRandomValues(new Uint8Array(8));
  return `data-${Array.from(letters, (n) => String.fromCharCode(97 + (n % 26))).join('')}`;
};

const KINDS = Object.keys(RULES) as Mark[];

export class Marks {
  private readonly names: Readonly<Record<Mark, string>>;
  private readonly marked: Readonly<Record<Mark, Set<Element>>>;
  private readonly sheet = new CSSStyleSheet();
  private readonly roots = new Set<Document | ShadowRoot>();

  constructor(undo: UndoList) {
    const each = <T>(of: () => T): Record<Mark, T> => ({
      hidden: of(),
      inFlow: of(),
      still: of(),
      scroller: of(),
      untouched: of(),
    });
    this.names = each(randomName);
    this.marked = each(() => new Set<Element>());
    this.sheet.replaceSync(KINDS.map((kind) => RULES[kind](this.names[kind])).join('\n'));
    undo.add(() => this.clear());
  }

  has(mark: Mark, element: Element): boolean {
    return this.marked[mark].has(element);
  }

  /** Marks these and no others; whether that changed anything. */
  set(mark: Mark, elements: ReadonlySet<Element>): boolean {
    const name = this.names[mark];
    const before = this.marked[mark];
    let changed = false;
    for (const element of before) {
      if (elements.has(element)) continue;
      element.removeAttribute(name);
      before.delete(element);
      changed = true;
    }
    for (const element of elements) {
      this.adopt(element.getRootNode());
      if (before.has(element) && element.hasAttribute(name)) continue;
      element.setAttribute(name, '');
      before.add(element);
      changed = true;
    }
    return changed;
  }

  /** Next to the page's own sheets. Looked at each time: a page may set its list anew. */
  private adopt(root: Node): void {
    if (!(root instanceof Document || root instanceof ShadowRoot)) return;
    this.roots.add(root);
    if (!root.adoptedStyleSheets.includes(this.sheet)) root.adoptedStyleSheets.push(this.sheet);
  }

  private clear(): void {
    for (const kind of KINDS) this.set(kind, new Set());
    for (const root of this.roots) {
      const at = root.adoptedStyleSheets.indexOf(this.sheet);
      if (at !== -1) root.adoptedStyleSheets.splice(at, 1);
    }
    this.roots.clear();
  }
}
