// Finding one's way around a page (docs/DESIGN.md §9.7): open shadow parts are treated as parts of the
// page, everywhere alike.

/** In pixels, from the page's top left corner unless it says otherwise. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const parentOf = (element: Element): Element | null => {
  if (element.parentElement !== null) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
};

/** The page, then every open shadow part of it. */
export function* openRoots(): Generator<Document | ShadowRoot> {
  const roots: (Document | ShadowRoot)[] = [document];
  for (const root of roots) {
    yield root;
    for (const { shadowRoot } of root.querySelectorAll('*')) {
      if (shadowRoot instanceof ShadowRoot) roots.push(shadowRoot);
    }
  }
}

/** Everything a CSS selector matches, open shadow parts included; null when it isn't one. */
export function matching(selector: string): Element[] | null {
  const found: Element[] = [];
  try {
    for (const root of openRoots()) {
      for (const element of root.querySelectorAll(selector)) found.push(element);
    }
  } catch {
    return null;
  }
  return found;
}

/** What to call an element: `ul#gallery.grid`. The page wrote it, so it is only ever shown as text. */
export function nameOf(element: Element): string {
  const id = element.getAttribute('id')?.trim() ?? '';
  const [first] = element.classList;
  const name = `${element.localName}${id === '' ? '' : `#${id}`}${first === undefined ? '' : `.${first}`}`;
  return name.length > 80 ? `${name.slice(0, 79)}…` : name;
}
