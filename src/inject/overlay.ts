// Choosing on the page itself, by pointing at a part of it or drawing an area (SRS F10 "Picker and area
// overlay"; docs/DESIGN.md §4.4, §11.8; D13, D55). A clear layer lies over the whole page, and every
// press, click and key is stopped before the page sees it, so none of its links or buttons react. The
// layer is in a closed shadow root on an element named at random, made without any HTML text, and it
// always goes away: once something is chosen, on Esc, and whenever the helper stops.
import { AREA_MIN_SIDE, CHOICE_SETTLE_MS } from '../shared/limits';
import { nameOf, parentOf, type Box } from './places';
import type { UndoList } from './undo';

export type Choice = { by: 'element'; element: Element } | { by: 'area'; area: Box };

/** Shown on the layer: the helper has no words of its own. */
export interface OverlayWords {
  hint: string;
  /** Added when the page shows other pages inside it, which can't be read (F1). */
  frames: string;
}

/** `!important` in a shadow root's own style beats the page's, whatever the page says. */
const STYLE = `
:host {
  all: initial !important;
  display: block !important;
  position: fixed !important;
  inset: 0 !important;
  width: auto !important;
  height: auto !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  overflow: hidden !important;
  background: transparent !important;
  z-index: 2147483647 !important;
  cursor: crosshair !important;
  touch-action: none !important;
}
:host::backdrop { display: none !important; }
[hidden] { display: none !important; }
.mark {
  position: absolute;
  box-sizing: border-box;
  border: 2px solid #1d4ed8;
  outline: 2px solid #fff;
  background: rgb(29 78 216 / 0.15);
}
.name, .bar {
  position: absolute;
  box-sizing: border-box;
  padding: 4px 8px;
  border: 1px solid #fff;
  border-radius: 4px;
  background: #111827;
  color: #fff;
  font: 13px/1.4 system-ui, sans-serif;
}
.name {
  max-width: 60vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bar {
  left: 50%;
  top: 12px;
  max-width: 90vw;
  transform: translateX(-50%);
}
.bar--low { top: auto; bottom: 12px; }
.bar div + div { margin-top: 4px; }
`;

const POINTER = [
  'pointerdown',
  'pointerup',
  'pointercancel',
  'pointermove',
  'pointerover',
  'pointerout',
  'mousedown',
  'mouseup',
  'mousemove',
  'mouseover',
  'mouseout',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'touchstart',
  'touchmove',
  'touchend',
  'dragstart',
  'selectstart',
] as const;

const IMAGES =
  'img, svg, video[poster], input[type="image"], [data-src], [data-srcset], [data-bg], [data-bgset]';

/** Whether there may be an image in it, or behind it. */
function mayShowImages(element: Element): boolean {
  return (
    element.matches(IMAGES) ||
    element.querySelector(IMAGES) !== null ||
    (element.shadowRoot?.querySelector(IMAGES) ?? null) !== null ||
    getComputedStyle(element).backgroundImage.includes('url(')
  );
}

/** Everything at a point of the screen, the topmost first, open shadow parts included. */
function stackAt(x: number, y: number, own: Element): Element[] {
  const stack = new Set<Element>();
  const entered = new Set<DocumentOrShadowRoot>();
  const add = (root: DocumentOrShadowRoot): void => {
    entered.add(root);
    for (const element of root.elementsFromPoint(x, y)) {
      if (element === own) continue;
      const { shadowRoot } = element;
      if (shadowRoot instanceof ShadowRoot && !entered.has(shadowRoot)) add(shadowRoot);
      stack.add(element);
    }
  };
  add(document);
  return [...stack];
}

/** Six to ten letters, and the hyphen that makes them an element's name (D55). */
function randomName(): string {
  const letters = Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) =>
    String.fromCharCode(97 + (n % 26)),
  );
  letters.length = 6 + ((crypto.getRandomValues(new Uint8Array(1))[0] ?? 0) % 5);
  return `${letters.slice(0, 3).join('')}-${letters.slice(3).join('')}`;
}

/** The dialog that is open over the page, if any: what isn't inside it can't be used meanwhile. */
const openDialog = (): Element =>
  [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.documentElement;

/** Longer than anybody holds a key they only meant to press. */
const KEY_HELD_MS = 1_000;

const px = (n: number): string => `${Math.round(n)}px`;

export class Overlay {
  /** What the user chose; null when they, the page or the panel ended it. */
  readonly chosen: Promise<Choice | null>;
  private readonly host: HTMLElement;
  private readonly mark = document.createElement('div');
  private readonly name = document.createElement('div');
  private readonly bar = document.createElement('div');
  private readonly listening = new AbortController();
  private readonly takeAway: () => void;
  private end: (choice: Choice | null) => void = () => undefined;
  /** Something is chosen: the layer only still catches what follows, like a second click. */
  private settled = false;
  private pointer: { x: number; y: number } | null = null;
  private drawing: number | null = null;
  /** Pointed at, and how many steps the user went outwards from there. */
  private aimed: Element | null = null;
  private outwards = 0;
  /** Where the area starts, from the page's corner. */
  private corner: { x: number; y: number } | null = null;

  constructor(
    private readonly by: 'element' | 'area',
    { hint, frames }: OverlayWords,
    showFrames: boolean,
    undo: UndoList,
    /** For tests: whose doing an event is. A page's own made-up events are left alone. */
    private readonly isUser: (event: Event) => boolean = ({ isTrusted }) => isTrusted,
    /** What the user is after: a picture under the pointer goes before the link laid over it. */
    private readonly wanted: 'images' | 'anything' = 'images',
  ) {
    this.chosen = new Promise((resolve) => (this.end = resolve));
    this.host = document.createElement(randomName());
    const shadow = this.host.attachShadow({ mode: 'closed' });
    const style = new CSSStyleSheet();
    style.replaceSync(STYLE);
    // Not a `<style>`: a page's own rules can forbid those (D25).
    shadow.adoptedStyleSheets = [style];
    this.mark.className = 'mark';
    this.name.className = 'name';
    this.bar.className = 'bar';
    this.mark.hidden = true;
    this.name.hidden = true;
    this.bar.setAttribute('role', 'status');
    for (const text of [hint, ...(showFrames ? [frames] : [])]) {
      const line = document.createElement('div');
      line.textContent = text;
      this.bar.append(line);
    }
    shadow.append(this.mark, this.name, this.bar);
    openDialog().append(this.host);
    // Over everything, a dialog of the page's included.
    this.host.popover = 'manual';
    this.host.showPopover();
    this.takeAway = undo.add(() => {
      this.listening.abort();
      cancelAnimationFrame(this.drawing ?? 0);
      this.host.remove();
      this.end(null);
    });
    this.listen();
  }

  private listen(): void {
    const { signal } = this.listening;
    const early = { capture: true, passive: false, signal };
    for (const type of POINTER) window.addEventListener(type, this.onPointer, early);
    for (const type of ['keydown', 'keypress', 'keyup'] as const) {
      window.addEventListener(type, this.onKey, early);
    }
    // The page moves under a pointer that stands still.
    const again = { capture: true, passive: true, signal };
    window.addEventListener('scroll', () => this.redraw(), again);
    window.addEventListener('resize', () => this.redraw(), again);
  }

  /** Kept from the page: its own listeners, and what Chrome would do by itself. */
  private readonly keep = (event: Event): void => {
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
  };

  private readonly onPointer = (event: Event): void => {
    if (!this.isUser(event)) return;
    // The page took the layer away: nothing is kept from it any more.
    if (!this.host.isConnected) return this.cancel();
    this.keep(event);
    if (this.settled || !(event instanceof MouseEvent)) return;
    this.pointer = { x: event.clientX, y: event.clientY };
    this.redraw();
    if (event.button > 0) return;
    if (this.by === 'element') {
      if (event.type === 'click') this.take();
      return;
    }
    const { x, y } = this.pointer;
    if (event.type === 'pointerdown') this.corner = { x: x + scrollX, y: y + scrollY };
    else if (event.type === 'pointerup') this.take();
    else if (event.type === 'pointercancel') this.corner = null;
  };

  private readonly onKey = (event: KeyboardEvent): void => {
    if (!this.isUser(event)) return;
    if (!this.host.isConnected) return this.cancel();
    const { key, ctrlKey, metaKey, altKey, type } = event;
    const ours =
      key === 'Escape' || (this.by === 'element' && /^(Arrow(Up|Down)|Enter)$/.test(key));
    // The page's shortcuts, and whatever Enter or Space would press; scrolling and Chrome's own stay.
    const presses = key === 'Enter' || (key.length === 1 && !ctrlKey && !metaKey && !altKey);
    if (!ours && !presses) return;
    this.keep(event);
    if (!ours || type !== 'keydown') return;
    if (key === 'Escape') this.keepRelease();
    this.press(key);
  };

  /** Esc takes the layer away while it is still held down: a dialog of the page's may wait for it. */
  private keepRelease(): void {
    const over = AbortSignal.timeout(KEY_HELD_MS);
    const last = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && this.isUser(event)) this.keep(event);
    };
    window.addEventListener('keyup', last, { capture: true, once: true, signal: over });
  }

  /** One of the layer's keys, pressed here or, as the panel has the keyboard at first, there. */
  press(key: string): void {
    if (this.settled) return;
    if (key === 'Escape') this.cancel();
    else if (this.by !== 'element') return;
    else if (key === 'Enter') this.take();
    else if (key === 'ArrowUp' || key === 'ArrowDown') {
      // From what is pointed at now, which may not have been drawn yet.
      this.aim();
      this.outwards = Math.max(0, this.outwards + (key === 'ArrowUp' ? 1 : -1));
      this.redraw();
    }
  }

  cancel(): void {
    this.end(null);
    this.takeAway();
  }

  private take(): void {
    const choice = this.by === 'element' ? this.pickedElement() : this.drawnArea();
    if (choice === null) return;
    this.settled = true;
    for (const part of [this.mark, this.name, this.bar]) part.hidden = true;
    // The second click of a double-click would otherwise reach a link of the page.
    setTimeout(() => {
      this.end(choice);
      this.takeAway();
    }, CHOICE_SETTLE_MS);
  }

  private pickedElement(): Choice | null {
    this.aim();
    const element = this.target();
    return element === null ? null : { by: 'element', element };
  }

  private drawnArea(): Choice | null {
    const area = this.area();
    this.corner = null;
    // A click, not a drawing: the user may try again.
    const drawn =
      area !== null &&
      area.right - area.left >= AREA_MIN_SIDE &&
      area.bottom - area.top >= AREA_MIN_SIDE;
    return drawn ? { by: 'area', area } : null;
  }

  private area(): Box | null {
    const { corner, pointer } = this;
    if (corner === null || pointer === null) return null;
    const x = pointer.x + scrollX;
    const y = pointer.y + scrollY;
    return {
      left: Math.min(corner.x, x),
      right: Math.max(corner.x, x),
      top: Math.min(corner.y, y),
      bottom: Math.max(corner.y, y),
    };
  }

  /**
   * What is pointed at: the topmost part of the page there, or if images are wanted, the topmost that
   * may have one in it. A link laid over a picture has none, so the picture's own box is found
   * through it.
   */
  private aim(): void {
    if (this.pointer === null) return;
    const stack = stackAt(this.pointer.x, this.pointer.y, this.host);
    const [topmost = null] = stack;
    const aimed = this.wanted === 'images' ? (stack.find(mayShowImages) ?? topmost) : topmost;
    if (aimed === this.aimed) return;
    this.aimed = aimed;
    this.outwards = 0;
  }

  private target(): Element | null {
    let element = this.aimed;
    for (let n = 0; n < this.outwards && element !== null; n += 1) {
      const parent = parentOf(element);
      if (parent === null) {
        this.outwards = n;
        break;
      }
      element = parent;
    }
    return element;
  }

  /** At most once for each picture Chrome draws. */
  private redraw(): void {
    if (this.drawing !== null || this.settled) return;
    this.drawing = requestAnimationFrame(() => {
      this.drawing = null;
      if (!this.settled) this.draw();
    });
  }

  private draw(): void {
    const { pointer, by } = this;
    if (pointer !== null) this.bar.classList.toggle('bar--low', pointer.y < innerHeight / 4);
    if (by === 'area') {
      const area = this.area();
      if (area === null) return this.show(null, '');
      const { left, right, top, bottom } = area;
      const on = {
        left: left - scrollX,
        right: right - scrollX,
        top: top - scrollY,
        bottom: bottom - scrollY,
      };
      return this.show(on, `${Math.round(right - left)} × ${Math.round(bottom - top)}`);
    }
    this.aim();
    const element = this.target();
    if (element === null) return this.show(null, '');
    const box = element.getBoundingClientRect();
    this.show(box, `${nameOf(element)} · ${Math.round(box.width)} × ${Math.round(box.height)}`);
  }

  /** `box`: from the screen's corner. */
  private show(box: Box | null, text: string): void {
    this.mark.hidden = box === null;
    this.name.hidden = box === null;
    if (box === null) return;
    // As far as it is on the screen: the whole of a long page would show no edge at all.
    const left = Math.max(0, box.left);
    const top = Math.max(0, box.top);
    const right = Math.max(left, Math.min(innerWidth, box.right));
    const bottom = Math.max(top, Math.min(innerHeight, box.bottom));
    Object.assign(this.mark.style, {
      left: px(left),
      top: px(top),
      width: px(right - left),
      height: px(bottom - top),
    });
    this.name.textContent = text;
    Object.assign(this.name.style, {
      left: px(Math.min(left, innerWidth * 0.4)),
      top: px(top >= 30 ? top - 30 : top + 4),
    });
  }
}
