// Choosing on the page, scrolling through it and putting it back (SRS F10; docs/DESIGN.md §4.4, §9.7,
// §11.8; D13, D55), in a real document. The user is played by the test: events made by a script are
// never the user's, which the layer itself checks. The end-to-end tests use Chrome's own mouse.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Overlay, type Choice } from '../../src/inject/overlay';
import { matching, nameOf } from '../../src/inject/places';
import { scanPage, type ScannedImage, type ScanWithin } from '../../src/inject/scan';
import { scrollerOf, scrollPage, type ScrollProgress } from '../../src/inject/scroll';
import { UndoList } from '../../src/inject/undo';

const WORDS = { hint: 'Click a picture', frames: 'Not in here' };
const box = document.createElement('div');
document.body.append(box);
const undo = new UndoList();

function show(html: string, into: Element | ShadowRoot = box): void {
  // eslint-disable-next-line no-restricted-syntax -- a test page of our own markup, not store HTML.
  into.innerHTML = html;
}
const part = (selector: string): HTMLElement => {
  const found = box.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};

afterEach(() => {
  undo.all();
  box.replaceChildren();
  scrollTo(0, 0);
});

describe('what was changed is put back', () => {
  it('[D13] the last change first, each once, and one that fails doesn’t keep the others', () => {
    const list = new UndoList();
    const did: string[] = [];
    list.add(() => void did.push('first'));
    const second = list.add(() => void did.push('second'));
    list.add(() => {
      throw new Error('the page took it away');
    });
    second();
    second();
    expect(did).toEqual(['second']);
    list.all();
    list.all();
    expect(did).toEqual(['second', 'first']);
  });
});

describe('the parts of a page', () => {
  it('[F10] a selector finds them inside open shadow parts too; a wrong one is said', () => {
    show('<p class="x"></p><div id="host"></div>');
    show('<p class="x"></p>', part('#host').attachShadow({ mode: 'open' }));
    expect(matching('p.x')).toHaveLength(2);
    expect(matching('.nothing-like-it')).toEqual([]);
    expect(matching('p >')).toBeNull();
  });

  it('[D55] an element’s name is short, whatever the page calls it', () => {
    show(
      `<ul id="a" class="b c"></ul><form><input name="id"></form><p id="${'x'.repeat(200)}"></p>`,
    );
    expect(nameOf(part('ul'))).toBe('ul#a.b');
    // A field called "id" would stand in for the form's own.
    expect(nameOf(part('form'))).toBe('form');
    expect(nameOf(part('p'))).toHaveLength(80);
  });
});

describe('the layer to choose on', () => {
  const mouse = (type: string, x: number, y: number, more: PointerEventInit = {}): PointerEvent => {
    const event = new PointerEvent(type, {
      clientX: x,
      clientY: y,
      bubbles: true,
      cancelable: true,
      composed: true,
      ...more,
    });
    (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(event);
    return event;
  };
  const key = (name: string, type = 'keydown', more: KeyboardEventInit = {}): KeyboardEvent => {
    const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true, ...more });
    document.body.dispatchEvent(event);
    return event;
  };
  const middle = (element: Element): [number, number] => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return [left + width / 2, top + height / 2];
  };
  const layers = (): Element[] =>
    [...document.querySelectorAll('*')].filter((one) => one.matches(':popover-open'));
  const open = (by: 'element' | 'area', frames = false): Overlay =>
    new Overlay(by, WORDS, frames, undo, () => true);

  const SHELF =
    '<section id="shelf" style="width:300px"><div id="card" style="width:200px;height:100px;position:relative">' +
    '<img width="200" height="100"><a href="#gone" style="position:absolute;inset:0"></a></div>' +
    '<p id="text" style="height:40px">Words</p></section>';

  it('[D55] [F10] closed, named at random, over everything; a page’s made-up click is not the user’s', async () => {
    show(SHELF);
    const names = new Set<string>();
    for (let n = 0; n < 5; n += 1) {
      const layer = new Overlay('element', WORDS, true, undo);
      const [host, ...others] = layers();
      expect(others).toEqual([]);
      expect(host?.shadowRoot).toBeNull();
      expect(host?.localName).toMatch(/^[a-z]{3}-[a-z]{3,7}$/);
      expect(host?.textContent).toBe('');
      names.add(host?.localName ?? '');
      const { width, height } = host?.getBoundingClientRect() ?? {};
      expect([width, height]).toEqual([innerWidth, innerHeight]);
      // Not the user: the page may go on talking to itself.
      const seen = vi.fn();
      part('a').addEventListener('click', seen, { once: true });
      part('a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(seen).toHaveBeenCalledTimes(1);
      expect(layers()).toHaveLength(1);
      layer.cancel();
      expect(await layer.chosen).toBeNull();
      expect(layers()).toEqual([]);
    }
    expect(names.size).toBe(5);
  });

  it('[D55] [F10] a press reaches nothing of the page, and the picture under a link is found', async () => {
    show(SHELF);
    const seen: string[] = [];
    const listen = new AbortController();
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick', 'keydown', 'keyup']) {
      document.addEventListener(type, () => seen.push(type), {
        capture: true,
        signal: listen.signal,
      });
    }
    const layer = open('element');
    const [x, y] = middle(part('#card'));
    for (const type of ['pointermove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      mouse(type, x, y);
    }
    expect(mouse('click', x, y).defaultPrevented).toBe(true);
    // What comes right after, like a double-click, is still caught.
    expect(mouse('dblclick', x, y).defaultPrevented).toBe(true);
    expect(await layer.chosen).toEqual({ by: 'element', element: part('img') });
    expect(layers()).toEqual([]);
    expect(seen).toEqual([]);
    mouse('click', ...middle(part('#text')));
    expect(seen).toEqual(['click']);
    listen.abort();
  });

  it('[F10] [D55] arrows go outwards and back; only its own keys and the page’s shortcuts are kept', async () => {
    show(SHELF);
    const layer = open('element');
    mouse('pointermove', ...middle(part('#card')));
    // No further than the page itself, and back from there.
    for (let n = 0; n < 30; n += 1) layer.press('ArrowUp');
    key('Enter');
    expect(await layer.chosen).toEqual({ by: 'element', element: document.documentElement });

    const again = open('element');
    mouse('pointermove', ...middle(part('#card')));
    // Nothing is drawn between two keys pressed together.
    key('ArrowUp');
    key('ArrowUp');
    key('ArrowUp');
    key('ArrowDown');
    expect(key('b').defaultPrevented).toBe(true);
    for (const [name, more] of [
      ['PageDown', {}],
      ['Tab', {}],
      ['r', { ctrlKey: true }],
    ] as const) {
      expect(key(name, 'keydown', more).defaultPrevented).toBe(false);
    }
    key('Enter');
    expect(await again.chosen).toMatchObject({ by: 'element', element: part('#shelf') });
  });

  it('[F10] [D55] Esc ends it, and the page doesn’t get the key’s release either', async () => {
    const seen = vi.fn();
    const listen = new AbortController();
    document.addEventListener('keyup', seen, { signal: listen.signal });
    const layer = open('area');
    key('Escape');
    expect(await layer.chosen).toBeNull();
    expect(layers()).toEqual([]);
    key('Escape', 'keyup');
    expect(seen).not.toHaveBeenCalled();
    key('Escape', 'keyup');
    expect(seen).toHaveBeenCalledTimes(1);
    listen.abort();
  });

  it('[F10] [D55] an area, drawn from any corner and across a scroll; a click draws none', async () => {
    show('<div style="height:3000px;width:900px"></div>');
    const layer = open('area');
    mouse('pointerdown', 50, 60);
    mouse('pointerup', 52, 62);
    expect(layers()).toHaveLength(1);
    // The other mouse button isn't for drawing.
    mouse('pointerdown', 5, 5, { button: 2 });
    mouse('pointerup', 300, 200, { button: 2 });
    expect(layers()).toHaveLength(1);
    mouse('pointerdown', 200, 150);
    scrollTo(0, 400);
    mouse('pointermove', 120, 90);
    mouse('pointerup', 100, 80);
    expect(await layer.chosen).toEqual({
      by: 'area',
      area: { left: 100, right: 200, top: 150, bottom: 480 },
    } satisfies Choice);
  });

  it('[D13] [D55] in the page’s open dialog; gone with the undo list, or once the page removes it', async () => {
    show(`<dialog><img width="50" height="50"></dialog>${SHELF}`);
    const dialog = box.querySelector('dialog');
    dialog?.showModal();
    const layer = open('element');
    expect(dialog?.contains(layers()[0] ?? null)).toBe(true);
    undo.all();
    expect(await layer.chosen).toBeNull();
    expect(layers()).toEqual([]);
    dialog?.close();

    const other = open('element');
    layers()[0]?.remove();
    // Nothing is kept from the page any more.
    expect(mouse('click', ...middle(part('#text'))).defaultPrevented).toBe(false);
    expect(await other.chosen).toBeNull();
  });
});

describe('a part of the page only', () => {
  async function scan(within: ScanWithin): Promise<string[]> {
    const images: ScannedImage[] = [];
    await scanPage((some) => images.push(...some), new AbortController().signal, {}, within);
    return images.map(({ addresses: [first], source }) =>
      first === undefined ? source : (first.url.split('/').pop() ?? ''),
    );
  }

  it('[F10] what is in an element, itself included, each once; not the page’s icons', async () => {
    show(
      '<div id="a" style="background:url(/x/a.png)"><p id="b"><img src="/x/b.png"></p></div>' +
        '<img id="c" src="/x/c.png"><svg viewBox="0 0 2 2" width="9" height="9"><path id="d" d="M0 0h1v1z"/></svg>',
    );
    expect(await scan({ roots: [part('#a')] })).toEqual(['a.png', 'b.png']);
    // One inside another, and one named twice.
    expect(await scan({ roots: [part('#a'), part('#a'), part('#b')] })).toEqual(['a.png', 'b.png']);
    expect(await scan({ roots: [part('#c')] })).toEqual(['c.png']);
    // Pointing at a line of a drawing means the drawing.
    expect(await scan({ roots: [part('#d')] })).toEqual(['svg']);
    expect(await scan({ roots: [] })).toEqual([]);
  });

  it('[F10] what is at least partly in an area, wherever the page is scrolled to', async () => {
    show(
      '<div style="position:relative;height:3000px">' +
        ['a:0:0', 'b:0:2000', 'c:300:2000', 'd:0:2100']
          .map((one) => {
            const [name, left, top] = one.split(':');
            return `<img src="/x/${name}.png" width="100" height="100" style="position:absolute;left:${left}px;top:${top}px">`;
          })
          .join('') +
        '<img src="/x/hidden.png" style="display:none"></div>',
    );
    const { left, top } = part('div').getBoundingClientRect();
    const from = { left: left + scrollX, top: top + scrollY };
    scrollTo(0, 1_500);
    const area = {
      left: from.left + 90,
      right: from.left + 200,
      top: from.top + 2_050,
      bottom: from.top + 2_101,
    };
    expect(await scan({ area })).toEqual(['b.png', 'd.png']);
  });
});

describe('scrolling through the page', () => {
  const never = new AbortController().signal;
  const fast = { stepMs: 5, endStepMs: 20 };

  function run(some: Partial<Parameters<typeof scrollPage>[0]> = {}) {
    const said: ScrollProgress[] = [];
    const ended = scrollPage({
      say: (progress) => said.push(progress),
      stop: never,
      enough: never,
      undo,
      limits: fast,
      ...some,
    });
    return { said, ended };
  }
  /** A page that grows each time its end is reached, `times` times. */
  function growing(times: number): void {
    show('<div id="long"></div>');
    const long = part('#long');
    let height = innerHeight * 2;
    long.style.height = `${height}px`;
    let left = times;
    const listen = new AbortController();
    undo.add(() => listen.abort());
    window.addEventListener(
      'scroll',
      () => {
        if (left === 0 || scrollY + innerHeight < document.documentElement.scrollHeight - 5) return;
        left -= 1;
        height += innerHeight;
        long.style.height = `${height}px`;
      },
      { signal: listen.signal },
    );
  }

  it('[F10] to the end of a page that grows, then back to where it was, without one click', async () => {
    growing(3);
    scrollTo(0, 40);
    const clicked = vi.fn();
    document.addEventListener('click', clicked, { capture: true });
    const { said, ended } = run();
    const { ended: why, screens } = await ended;
    expect(why).toBe('bottom');
    expect(screens).toBeGreaterThanOrEqual(4);
    expect(said.at(-1)).toEqual({ screens, waiting: false });
    expect(scrollY).toBe(40);
    expect(clicked).not.toHaveBeenCalled();
    document.removeEventListener('click', clicked, { capture: true });
  });

  it('[F10] no further than its limits', async () => {
    growing(200);
    expect(await run({ limits: { ...fast, screens: 5 } }).ended).toEqual({
      ended: 'screens',
      screens: 5,
    });
    expect((await run({ limits: { ...fast, timeMs: 60 } }).ended).ended).toBe('time');
    expect(scrollY).toBe(0);
  });

  it('[F10] [D13] the user’s wheel, the panel, and "enough" each end it; the page always goes back', async () => {
    growing(1_000);
    const isUser = (): boolean => true;
    const wheel = run({ isUser });
    await vi.waitFor(() => expect(wheel.said.length).toBeGreaterThan(2));
    window.dispatchEvent(new WheelEvent('wheel'));
    expect((await wheel.ended).ended).toBe('input');
    expect(scrollY).toBe(0);
    for (const which of ['stop', 'enough'] as const) {
      const over = new AbortController();
      const going = run({ [which]: over.signal });
      await vi.waitFor(() => expect(going.said.length).toBeGreaterThan(2));
      // A page's own made-up wheel isn't the user's.
      window.dispatchEvent(new WheelEvent('wheel'));
      over.abort();
      expect((await going.ended).ended).toBe('stopped');
      expect(scrollY).toBe(0);
    }
  });

  it('[F10] waits while the tab isn’t shown', async () => {
    growing(1_000);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const { said, ended } = run({ limits: { ...fast, screens: 3 } });
    await vi.waitFor(() => expect(said).toEqual([{ screens: 0, waiting: true }]));
    expect(scrollY).toBe(0);
    hidden.mockRestore();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await ended).toEqual({ ended: 'screens', screens: 3 });
    expect(said[1]).toEqual({ screens: 0, waiting: false });
  });

  it('[F10] the large box some pages scroll in; a small list isn’t it, and a short page has nothing', async () => {
    show('<ul style="height:50px;overflow:auto"><li style="height:900px"></li></ul>');
    expect(scrollerOf()).toBeNull();
    expect(await run().ended).toEqual({ ended: 'nothing', screens: 0 });
    show(
      '<main style="position:fixed;inset:0;overflow:auto"><div style="height:5000px"></div></main>',
    );
    const main = part('main');
    main.scrollTop = 70;
    expect(scrollerOf()).toBe(main);
    expect((await run().ended).ended).toBe('bottom');
    expect(main.scrollTop).toBe(70);
  });
});
