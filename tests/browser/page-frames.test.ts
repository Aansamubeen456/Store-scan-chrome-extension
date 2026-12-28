// The page while a screenshot of all of it is taken (SRS F12 "Page restore", "Fixed and sticky
// elements", "Animations"; docs/DESIGN.md §10.2–§10.4; D25, D53), in a real document.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  areaNow,
  hideFixed,
  ignorePointer,
  PageFrames,
  type StepNow,
} from '../../src/inject/frames';
import { UndoList } from '../../src/inject/undo';

const box = document.createElement('div');
document.body.append(box);
let undo = new UndoList();
let stop = new AbortController();

function show(html: string, into: Element | ShadowRoot = box): void {
  // eslint-disable-next-line no-restricted-syntax -- a test page of our own markup, not store HTML.
  into.innerHTML = html;
}
const part = (selector: string): HTMLElement => {
  const found = box.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};
const TALL = '<div class="tall" style="height: 5000px">tall</div>';
const isSeen = (selector: string): boolean =>
  part(selector).checkVisibility({ opacityProperty: true, visibilityProperty: true });

const step = async (
  frames: PageFrames,
  top: number,
  { first = top === 0, always = false, waiting = () => undefined as void } = {},
): Promise<StepNow> => {
  const now = await frames.step({ top, first, hideFixed: always }, stop.signal, waiting);
  if (now === null || now === 'gone') throw new Error(now ?? 'ended');
  return now;
};

beforeEach(() => {
  undo = new UndoList();
  stop = new AbortController();
});
afterEach(() => {
  stop.abort();
  undo.all();
  box.replaceChildren();
  document.adoptedStyleSheets = [];
  scrollTo(0, 0);
});

describe('one screen after another', () => {
  it('[F12] goes where it is told, at once, and says where that is', async () => {
    show(`<style>html { scroll-behavior: smooth }</style>${TALL}`);
    const frames = new PageFrames(undo);
    const total = document.documentElement.scrollHeight;
    expect(await step(frames, 0)).toMatchObject({ top: 0, total, inner: false, shift: 0 });
    expect(await step(frames, 700)).toMatchObject({ top: 700, boxTop: 0 });
    // Never further than there is.
    const { top, boxHeight } = await step(frames, 90_000);
    expect(Math.abs(top + boxHeight - total)).toBeLessThanOrEqual(1);
    expect(frames.top).toBe(top);
  });

  it('[F12] [F10] a box that holds the page: its part of the window', async () => {
    show(
      `<div style="position: relative; height: 40px">head</div>
       <div class="main" style="height: ${innerHeight - 100}px; width: 80%; margin-left: 30px;
         overflow-y: auto; border: 5px solid">${TALL}</div>`,
    );
    const main = part('.main');
    main.scrollTop = 333;
    const frames = new PageFrames(undo);
    const now = await step(frames, 0);
    const edge = main.getBoundingClientRect();
    expect(now).toMatchObject({
      inner: true,
      top: 0,
      total: main.scrollHeight,
      boxLeft: edge.left + 5,
      boxTop: edge.top + 5,
      boxHeight: main.clientHeight,
      boxWidth: main.clientWidth,
    });
    expect((await step(frames, 400)).top).toBe(400);
    undo.all();
    expect(main.scrollTop).toBe(333);
  });

  it('[F12] content that comes in above says by how much it moved', async () => {
    show(`<div class="above"></div>${Array.from({ length: 60 }, () => '<p>line</p>').join('')}`);
    const frames = new PageFrames(undo);
    await step(frames, 0);
    await step(frames, innerHeight);
    part('.above').style.height = '64px';
    expect((await step(frames, 2 * innerHeight)).shift).toBe(64);
    // Below the last screen's end it is none of ours.
    const late = document.createElement('div');
    late.style.height = '500px';
    box.append(late);
    expect((await step(frames, 2 * innerHeight + 64)).shift).toBe(0);
    // Drawn elsewhere, as pages do while they are scrolled, isn't moved.
    box.style.transform = 'translateY(30px)';
    expect((await step(frames, 2 * innerHeight + 80)).shift).toBe(0);
    box.style.transform = '';
  });

  it('[F12] ends at once when it is stopped', async () => {
    show(TALL);
    const frames = new PageFrames(undo);
    const going = frames.step({ top: 500, first: false, hideFixed: false }, stop.signal, () => {
      throw new Error('it is shown');
    });
    stop.abort();
    expect(await going).toBeNull();
  });
});

describe('what stays in place (F12 "Fixed and sticky elements")', () => {
  const FIXED = 'position: fixed; left: 0; width: 50px; height: 20px';

  it('[F12] [D53] is there once, then hidden; looked at anew on every screen', async () => {
    show(`<div class="head" style="${FIXED}; top: 0">
        <i class="inside" style="visibility: visible">x</i></div>
      <div class="later" style="height: 20px">later</div>${TALL}`);
    const frames = new PageFrames(undo);
    await step(frames, 0);
    expect(isSeen('.head')).toBe(true);
    await step(frames, 600);
    expect(isSeen('.head')).toBe(false);
    // Visible whatever its parent says: gone all the same.
    expect(isSeen('.inside')).toBe(false);
    expect(isSeen('.later')).toBe(true);
    // A header that only stays once the page is scrolled.
    part('.later').style.position = 'fixed';
    await step(frames, 1_200);
    expect(isSeen('.later')).toBe(false);
    part('.later').style.position = '';
    await step(frames, 1_800);
    expect(isSeen('.later')).toBe(true);
    // Begun once more: it belongs to the first screen again.
    await step(frames, 0);
    expect(isSeen('.head')).toBe(true);
    undo.all();
    expect(isSeen('.inside')).toBe(true);
  });

  it('[F12] "in every frame": on the first too, and for what is shown now', async () => {
    show(`<div class="chat" style="${FIXED}; bottom: 0">chat</div>${TALL}`);
    await step(new PageFrames(undo), 0, { always: true });
    expect(isSeen('.chat')).toBe(false);
    undo.all();
    expect(isSeen('.chat')).toBe(true);
    hideFixed(undo);
    expect(isSeen('.chat')).toBe(false);
  });

  it('[F12] what only looks like it stays: inside a part that moves, behind the page, or the page', async () => {
    show(`<div style="transform: translateX(0)">
        <b class="moves" style="${FIXED}; top: 0">moves</b></div>
      <div class="behind" style="position: fixed; inset: 0; z-index: -1">picture</div>${TALL}`);
    hideFixed(undo);
    expect(isSeen('.moves')).toBe(true);
    expect(isSeen('.behind')).toBe(true);
    undo.all();
    show(
      `<div class="all" style="position: fixed; inset: 0">${'<p><b>text</b></p>'.repeat(400)}</div>`,
    );
    hideFixed(undo);
    expect(isSeen('.all')).toBe(true);
  });

  it('[F12] what sticks goes back to its own place, in open shadow parts too', async () => {
    show(`<div style="height: 300px"></div>
      <div class="bar" style="position: sticky; top: 0; height: 20px">bar</div>
      <div class="host"></div>${TALL}`);
    const root = part('.host').attachShadow({ mode: 'open' });
    show('<b style="position: sticky; top: 0; display: block">inside</b>', root);
    const inside = root.querySelector('b');
    if (inside === null) throw new Error('no inside');
    const offset = box.offsetTop;
    const frames = new PageFrames(undo);
    await step(frames, 0);
    await step(frames, 900);
    expect(part('.bar').getBoundingClientRect().top + scrollY).toBe(300 + offset);
    expect(getComputedStyle(inside).position).toBe('relative');
    undo.all();
    expect(getComputedStyle(part('.bar')).position).toBe('sticky');
    expect(getComputedStyle(inside).position).toBe('sticky');
    expect(root.adoptedStyleSheets).toEqual([]);
  });

  it('[F12] an open dialog and the shade behind it', () => {
    show('<dialog>Take 10 % off</dialog>');
    const dialog = part('dialog') as HTMLDialogElement;
    dialog.showModal();
    hideFixed(undo);
    expect(isSeen('dialog')).toBe(false);
    expect(getComputedStyle(dialog, '::backdrop').opacity).toBe('0');
    undo.all();
    expect(getComputedStyle(dialog, '::backdrop').opacity).toBe('1');
    dialog.close();
  });
});

describe('what moves (F12 "Animations")', () => {
  it('[F12] without an end stands still; with one it is waited for', async () => {
    show(`<style>
        @keyframes spin { to { rotate: 1turn } }
        @keyframes appear { from { opacity: 0 } }
        .spin { animation: spin 1s linear infinite }
        .spin::before { content: 'x'; animation: spin 1s linear infinite }
        .appear { animation: appear 0.7s linear both }
      </style><i class="spin">o</i><b class="appear">new</b>${TALL}`);
    const frames = new PageFrames(undo);
    await step(frames, 0);
    expect(getComputedStyle(part('.appear')).opacity).toBe('1');
    const states = (): string[] => {
      const spins = [part('.spin'), part('.spin')].flatMap((one) =>
        one.getAnimations({ subtree: true }),
      );
      return [...new Set(spins.map(({ playState }) => playState))];
    };
    expect(states()).toEqual(['paused']);
    // Still paused: a paused one has no end either.
    await step(frames, 600);
    expect(states()).toEqual(['paused']);
    undo.all();
    expect(states()).toEqual(['running']);
  });

  it('[F12] images on the screen have their time to load; those that don’t are counted once', async () => {
    show(`<img class="never" alt="" width="50" height="50">${TALL}`);
    Object.defineProperties(part('.never'), {
      complete: { value: false },
      decode: { value: () => new Promise(() => undefined) },
    });
    const frames = new PageFrames(undo);
    const began = performance.now();
    expect((await step(frames, 0)).unloaded).toBe(1);
    expect(performance.now() - began).toBeGreaterThan(1_400);
    expect((await step(frames, 0, { first: false })).unloaded).toBe(1);
    // Out of sight it isn't waited for.
    const then = performance.now();
    expect((await step(frames, 2_000)).unloaded).toBe(1);
    expect(performance.now() - then).toBeLessThan(1_200);
  });
});

describe('the page as it was (D25)', () => {
  it('[F12] [D25] [D53] our sheet beside the page’s own, put in again if the page drops it', async () => {
    show(`<div class="head" style="position: fixed; top: 0">head</div>${TALL}`);
    const own = new CSSStyleSheet();
    document.adoptedStyleSheets = [own];
    const before = box.innerHTML;
    scrollTo(0, 250);
    const frames = new PageFrames(undo);
    await step(frames, 600, { first: false });
    expect(document.adoptedStyleSheets).toHaveLength(2);
    expect(document.adoptedStyleSheets[0]).toBe(own);
    // A page that sets its list anew takes ours away.
    document.adoptedStyleSheets = [own];
    await step(frames, 1_200);
    expect(isSeen('.head')).toBe(false);
    // What the page itself changes meanwhile stays.
    part('.head').classList.add('scrolled');
    undo.all();
    expect(document.adoptedStyleSheets).toEqual([own]);
    expect(box.innerHTML).toBe(before.replace('class="head"', 'class="head scrolled"'));
    expect(scrollY).toBe(250);
    undo.all();
  });

  it('[F12] back to what the user was looking at, though the page got longer above it', async () => {
    show(
      `<div class="above"></div>${Array.from({ length: 90 }, (_, n) => `<p>line ${n}</p>`).join('')}`,
    );
    scrollTo(0, 800);
    const lineAt = (): string | undefined =>
      document.elementsFromPoint(innerWidth / 2, innerHeight / 2)[0]?.textContent ?? undefined;
    const seen = lineAt();
    const frames = new PageFrames(undo);
    await step(frames, 0);
    part('.above').style.height = '120px';
    await step(frames, 400);
    undo.all();
    expect(scrollY).toBe(920);
    expect(lineAt()).toBe(seen);
  });
});

describe('one part of the page (F12 "Element mode")', () => {
  const framesOf = (selector: string): PageFrames => new PageFrames(undo, part(selector));

  it('[F12] on the screen already: stays where it is, and its box is the part’s', async () => {
    show(`<div style="height: 200px"></div>
      <div class="card" style="width: 120px; height: 80px; margin-left: 40px">card</div>${TALL}`);
    scrollTo(0, 50);
    const edge = part('.card').getBoundingClientRect();
    const now = await step(framesOf('.card'), 0);
    expect(scrollY).toBe(50);
    expect(now).toMatchObject({
      part: true,
      cut: false,
      top: -edge.top,
      total: 80,
      boxLeft: edge.left,
      boxWidth: 120,
      boxTop: 0,
    });
  });

  it('[F12] elsewhere, or higher than the window: scrolled to its beginning', async () => {
    show(`<div style="height: 1500px"></div>
      <div class="long" style="height: ${2 * innerHeight + 100}px">long</div>${TALL}`);
    const frames = framesOf('.long');
    expect(await step(frames, 0)).toMatchObject({ top: 0, total: 2 * innerHeight + 100 });
    expect((await step(frames, innerHeight)).top).toBe(innerHeight);
    expect(frames.top).toBe(innerHeight);
    undo.all();
    expect(scrollY).toBe(0);
  });

  it('[F12] nothing that stays in place lies over it, but what stays in place can be taken', async () => {
    show(`<div class="head" style="position: fixed; top: 0; left: 0; width: 100%; height: 60px">
        <b class="logo">logo</b></div>
      <div class="bar" style="position: sticky; top: 0; height: 30px">bar</div>
      <div class="card" style="height: 100px"><i class="badge"
        style="position: fixed; right: 0; bottom: 0; width: 9px; height: 9px">!</i>card</div>${TALL}`);
    scrollTo(0, 20);
    await step(framesOf('.card'), 0);
    expect(isSeen('.head')).toBe(false);
    // In the part that is wanted: there once, as on a whole page.
    expect(isSeen('.badge')).toBe(true);
    undo.all();
    scrollTo(0, 400);
    const now = await step(framesOf('.logo'), 0);
    expect(isSeen('.head')).toBe(true);
    // It stays where it is, wherever the page is.
    expect(scrollY).toBe(400);
    expect(now.top).toBeCloseTo(-part('.logo').getBoundingClientRect().top, 5);
    undo.all();
    // One that sticks is taken from its own place in the page.
    expect((await step(framesOf('.bar'), 0)).total).toBe(30);
    expect(scrollY).toBeLessThan(400);
  });

  it('[F12] in a box that scrolls: that is scrolled, brought into view, and all is put back', async () => {
    show(`<div style="height: 1200px"></div>
      <div class="list" style="height: 200px; overflow-y: auto">
        <div style="height: 700px"></div><div class="item" style="height: 90px">item</div>
        <div style="height: 700px"></div></div>${TALL}`);
    const list = part('.list');
    list.scrollTop = 33;
    const now = await step(framesOf('.item'), 0);
    expect(now).toMatchObject({ inner: true, top: 0, total: 90, boxHeight: 200, cut: false });
    expect(now.boxTop).toBeGreaterThanOrEqual(0);
    expect(now.boxTop + 200).toBeLessThanOrEqual(innerHeight + 1);
    expect(list.scrollTop).toBe(700);
    undo.all();
    expect([list.scrollTop, scrollY]).toEqual([33, 0]);
  });

  it('[F12] what the parts around it hide isn’t in it, and that is said', async () => {
    show(`<div class="slides" style="width: 200px; height: 100px; overflow: hidden">
        <div class="track" style="width: 900px; height: 160px">track</div></div>
      <div style="height: 40px; overflow: hidden"><div style="position: relative">
        <p class="free" style="position: absolute; margin: 0; height: 30px; width: 50px">free</p>
      </div></div>
      <div style="height: 0; overflow: hidden"><b class="none" style="display: block">none</b></div>
      ${TALL}`);
    const track = await step(framesOf('.track'), 0);
    expect(track).toMatchObject({ boxWidth: 200, total: 100, cut: true });
    undo.all();
    expect(await step(framesOf('.free'), 0)).toMatchObject({ boxWidth: 50, total: 30, cut: false });
    undo.all();
    const ask = { top: 0, first: true, hideFixed: false };
    expect(await framesOf('.none').step(ask, stop.signal, () => undefined)).toBe('gone');
    undo.all();
    const frames = framesOf('.track');
    await step(frames, 0);
    part('.track').remove();
    expect(frames.top).toBeNull();
    expect(await frames.step(ask, stop.signal, () => undefined)).toBe('gone');
  });

  it('[F12] a link in the line of text hides nothing of the picture in it, whatever its style says', async () => {
    show(`<p><a href="#x" style="overflow: hidden"><svg class="art" width="70" height="50"></svg></a></p>
      <div style="display: contents; overflow: hidden"><b class="bare" style="display: block">b</b></div>
      <div style="height: 20px; overflow: hidden"><span style="position: relative">s<i class="hung"
        style="position: absolute; top: 0; width: 30px; height: 60px">i</i></span></div>
      ${TALL}`);
    expect(await step(framesOf('.art'), 0)).toMatchObject({ boxWidth: 70, total: 50, cut: false });
    undo.all();
    expect(await step(framesOf('.bare'), 0)).toMatchObject({ cut: false });
    undo.all();
    // But what is placed by it is hidden by what is around it.
    expect(await step(framesOf('.hung'), 0)).toMatchObject({ boxWidth: 30, cut: true });
  });

  it('[F12] pushed down as a whole it hasn’t changed; pushed about inside it has', async () => {
    show(
      `<div class="above"></div><div class="long"><div class="first"></div>${Array.from(
        { length: 80 },
        () => '<div style="height: 40px">line</div>',
      ).join('')}</div>`,
    );
    const frames = framesOf('.long');
    await step(frames, 0);
    part('.above').style.height = '90px';
    const next = await step(frames, innerHeight);
    expect(next).toMatchObject({ shift: 0, top: innerHeight });
    part('.first').style.height = '40px';
    expect((await step(frames, 2 * innerHeight)).shift).toBe(40);
  });

  it('[F12] a drawing, too, and the pointer that rests there changes nothing', async () => {
    show(`<svg class="art" width="70" height="50"><rect width="70" height="50" /></svg>
      <style>a:hover { color: red }</style><a href="#x" style="pointer-events: auto">link</a>${TALL}`);
    expect(await step(framesOf('.art'), 0)).toMatchObject({ boxWidth: 70, total: 50 });
    expect(getComputedStyle(part('a')).pointerEvents).toBe('none');
    undo.all();
    expect(getComputedStyle(part('a')).pointerEvents).toBe('auto');
    ignorePointer(undo);
    expect(getComputedStyle(part('a')).pointerEvents).toBe('none');
  });

  it('[F12] an area is where the page is now, as far as it is in the window', () => {
    show(TALL);
    scrollTo(0, 300);
    const area = { left: 10, right: 110, top: 350, bottom: 400 };
    expect(areaNow(area)).toEqual({
      partLeft: 10,
      partTop: 50,
      partWidth: 100,
      partHeight: 50,
      cut: false,
    });
    expect(areaNow({ ...area, top: 250 })).toMatchObject({
      partTop: 0,
      partHeight: 100,
      cut: true,
    });
    expect(areaNow({ ...area, top: 100, bottom: 200 })).toBeNull();
  });
});
