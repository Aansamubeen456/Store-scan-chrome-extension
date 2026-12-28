// A screenshot of the whole page (SRS F12; docs/DESIGN.md §10.2–§10.5), with the real worker and locks.
// The page and Chrome's camera are made up, so everything that goes wrong can be had when it is
// wanted; the end-to-end tests have the real ones.
import { describe, expect, it } from 'vitest';
import { Screenshots, type ShotOrder, type ShotState } from '../../src/app/shots';
import type { Capture } from '../../src/platform/capture';
import type { HelperEvents } from '../../src/platform/helper';

const TAB = 7;
const WIDTH = 40;
const SCREEN = 100;
const PLAIN: ShotOrder = {
  rules: { format: 'png', oneX: false },
  caption: false,
  hideFixed: false,
};

/** Every row of the made-up page has a colour that says which it is. */
const colourOf = (row: number): string => `rgb(${row % 251}, ${Math.floor(row / 251)}, 77)`;

interface MadeUp {
  total: number;
  scale: number;
  pinch: number;
  shift: number;
  unloaded: number;
  /** Where it really goes when it is told to. */
  goes(top: number): number;
}

class Bench {
  readonly page: MadeUp = {
    total: 1_000,
    scale: 1,
    pinch: 1,
    shift: 0,
    unloaded: 0,
    goes: (top) => top,
  };
  readonly saved: { name: string; file: Blob }[] = [];
  readonly states: ShotState[] = [];
  readonly steps: Record<string, unknown>[] = [];
  readonly waits: number[] = [];
  open = 0;
  top = 0;
  heard: HelperEvents | null = null;
  /** Called before each picture, counted from 1: what else happens then. */
  meanwhile: (n: number) => Capture | void = () => undefined;
  afterStep: () => void = () => undefined;
  save: (name: string, n: number) => string | null = () => null;
  /** What the user does on the layer: chooses at once. */
  onChoose: (id: unknown) => void = (id) => {
    this.heard?.message({ type: 'choosing', id });
    this.heard?.message({ type: 'chosen', id, name: 'ul#menu' });
  };
  readonly keys: unknown[] = [];
  /** Where in the window the area is. */
  area: object = {};
  /** An element that begins so far above the page's top edge: negative further down. */
  partFrom = 0;
  stepIs: object = {};
  private taken = 0;

  readonly shots = new Screenshots({
    copyPicture: () => Promise.resolve(false),
    answerMs: 500,
    open: (_tab, heard) => {
      this.open += 1;
      this.heard = heard;
      return Promise.resolve({
        kind: 'open',
        port: {
          send: (message) => queueMicrotask(() => this.answer(message)),
          close: () => {
            this.open -= 1;
          },
        },
      });
    },
    capture: async () => {
      this.taken += 1;
      return this.meanwhile(this.taken) ?? { kind: 'taken', picture: await this.picture() };
    },
    saveFile: async (file, name) => {
      const reason = this.save(name, this.saved.length + 1);
      if (reason !== null) return { kind: 'interrupted', reason };
      this.saved.push({ name, file });
      return Promise.resolve({ kind: 'saved', name: name.split('/').pop() ?? '' });
    },
    waitFor: (ms) => {
      this.waits.push(ms);
      return Promise.resolve();
    },
  });

  constructor(page: Partial<MadeUp> = {}) {
    Object.assign(this.page, page);
    this.shots.follow(() => {
      const state = this.shots.of(TAB);
      if (state !== null) this.states.push(state);
    });
  }

  run(order: ShotOrder = PLAIN, screens = 100): Promise<void> {
    return this.shots.savePage(TAB, order, null, screens);
  }

  get done(): Extract<ShotState, { kind: 'done' }> {
    const state = this.shots.of(TAB);
    if (state?.kind !== 'done') throw new Error(`not done: ${JSON.stringify(state)}`);
    return state;
  }

  private answer(message: Record<string, unknown>): void {
    const { id, type } = message;
    const { total, scale, pinch, shift, unloaded, goes } = this.page;
    if (type === 'still') this.heard?.message({ type, id, top: this.top + this.partFrom });
    if (type === 'choose') return this.onChoose(id);
    if (type === 'key') this.keys.push(message['key']);
    if (type === 'view') {
      const size = { width: WIDTH, height: SCREEN, contentWidth: WIDTH, contentHeight: SCREEN };
      const where = { url: 'https://shop.example/a', title: 'A', left: 0, pinch, ratio: scale };
      this.heard?.message({ type, id, ...size, ...where, ...this.area });
    }
    if (type !== 'step') return;
    this.steps.push(message);
    this.top = Math.max(0, Math.min(goes(Number(message['top'])), total - SCREEN));
    const height = SCREEN;
    const size = { width: WIDTH, height, contentWidth: WIDTH, contentHeight: height };
    const box = { boxLeft: 0, boxTop: 0, boxWidth: WIDTH, boxHeight: height, inner: false };
    const where = { url: 'https://shop.example/a', title: 'A', left: 0, pinch, ratio: scale };
    const now = { top: this.top, total, shift, unloaded };
    this.heard?.message({ type, id, ...size, ...box, ...where, ...now, ...this.stepIs });
    this.page.shift = 0;
    this.afterStep();
  }

  private async picture(): Promise<string> {
    const { scale } = this.page;
    const canvas = new OffscreenCanvas(WIDTH * scale, SCREEN * scale);
    const pen = canvas.getContext('2d');
    if (pen === null) throw new Error('no canvas');
    for (let y = 0; y < SCREEN; y += 1) {
      pen.fillStyle = colourOf(this.top + y);
      pen.fillRect(0, y * scale, WIDTH * scale, scale);
    }
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(blob);
    });
  }
}

/** Which rows of the page a file has, from its colours. */
async function rowsIn(file: Blob | undefined): Promise<number[]> {
  const picture = await createImageBitmap(file ?? new Blob());
  const pen = new OffscreenCanvas(1, picture.height).getContext('2d');
  pen?.drawImage(picture, 0, 0);
  const data = pen?.getImageData(0, 0, 1, picture.height).data ?? new Uint8ClampedArray();
  return Array.from({ length: picture.height }, (_, y) => {
    const [red = 0, green = 0, blue = 0] = data.subarray(y * 4);
    return blue === 77 ? green * 251 + red : -1;
  });
}
const count = (from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, n) => from + n);
const nameOf = (at: Bench, n = 0): string => at.saved[n]?.name.replace(/^.*\d{6}/, '') ?? '';

describe('from the top to the end', () => {
  it('[F12] every row once, with progress, and the page let go before the file is made', async () => {
    const at = new Bench({ total: 730, unloaded: 2 });
    await at.run();
    expect(await rowsIn(at.saved[0]?.file)).toEqual(count(0, 730));
    expect(nameOf(at)).toBe('.png');
    expect(at.done).toMatchObject({
      width: WIDTH,
      height: 730,
      pageWidth: WIDTH,
      saved: { folder: 'Downloads/StoreScan/shop.example/screenshots' },
      long: { ended: 'whole', screens: 8, seams: false, unloaded: 2, grew: false },
    });
    const told = at.states.flatMap((state) =>
      state.kind === 'scrolling' ? [`${state.done}/${state.of}`] : [],
    );
    expect(told).toEqual(['0/0', ...count(1, 9).map((n) => `${n}/8`)]);
    expect(at.states.map(({ kind }) => kind).slice(-2)).toEqual(['saving', 'done']);
    // Only the first screen may show what stays in place.
    expect(at.steps.map(({ first }) => first)).toEqual([true, ...count(0, 8).map(() => false)]);
    expect(at.open).toBe(0);
    // Chrome's pause after each picture (§10.2).
    expect(at.waits).toEqual(count(0, 8).map(() => 550));
  });

  it('[F12] higher than one file: each saved as it is full, the caption on the first', async () => {
    const at = new Bench({ total: 17_000 });
    await at.run({ ...PLAIN, caption: true }, 200);
    expect(at.saved.map((_, n) => nameOf(at, n))).toEqual(['_part1.png', '_part2.png']);
    const first = await rowsIn(at.saved[0]?.file);
    const strip = first.length - 16_384;
    expect(strip).toBeGreaterThan(30);
    expect(first.slice(strip)).toEqual(count(0, 16_384));
    expect(await rowsIn(at.saved[1]?.file)).toEqual(count(16_384, 17_000));
    expect(at.done).toMatchObject({ height: 17_000 + strip, saved: { names: { length: 2 } } });
  }, 60_000);

  it('[F12] exactly one file’s height is one file, without a number', async () => {
    const at = new Bench({ total: 16_384 });
    await at.run(PLAIN, 200);
    expect(at.saved).toHaveLength(1);
    expect(nameOf(at)).toBe('.png');
  }, 60_000);

  it('[F12] "1× size" scales what was joined, not each piece', async () => {
    const at = new Bench({ total: 333, scale: 2 });
    await at.run({ ...PLAIN, rules: { format: 'png', oneX: true } });
    expect(await rowsIn(at.saved[0]?.file)).toEqual(count(0, 333));
    expect(at.done).toMatchObject({ width: WIDTH, height: 333, scale: 2 });
  });

  it('[F12] [F14] a page that grows is followed, up to the length allowed', async () => {
    const at = new Bench({ total: 300 });
    at.afterStep = () => {
      at.page.total = Math.max(at.page.total, at.top + 350);
    };
    await at.run(PLAIN, 12);
    expect(at.done.long).toMatchObject({ ended: 'length', screens: 12, grew: true });
    expect(await rowsIn(at.saved[0]?.file)).toEqual(count(0, 1_200));
    // Nothing went wrong: the user said how long it may be.
    expect(nameOf(at)).toBe('.png');
    const long = new Bench({ total: 5_000 });
    await long.run(PLAIN, 10);
    expect(long.done.long).toMatchObject({ ended: 'length', screens: 10, grew: false });
  });
});

describe('what changes meanwhile (§10.2, §10.4)', () => {
  it('[F12] above what is taken: begun once more, then followed and said', async () => {
    const at = new Bench();
    at.meanwhile = (n) => {
      if (n === 3) at.page.shift = 25;
    };
    await at.run();
    expect(at.done.long).toMatchObject({ ended: 'whole', screens: 10, seams: false });
    expect(await rowsIn(at.saved[0]?.file)).toEqual(count(0, 1_000));
    expect(at.states.some((state) => state.kind === 'scrolling' && state.again)).toBe(true);

    const twice = new Bench();
    twice.meanwhile = (n) => {
      if (n !== 3 && n !== 6) return;
      twice.page.shift = 25;
      twice.page.total += 25;
    };
    await twice.run();
    expect(twice.done.long).toMatchObject({ ended: 'whole', seams: true });
    // 25 rows came in above the 300 there were: it goes on after them.
    expect(await rowsIn(twice.saved[0]?.file)).toEqual([...count(0, 300), ...count(325, 1_050)]);
  });

  it('[F12] once a file is saved there is no beginning anew', async () => {
    const at = new Bench({ total: 17_000 });
    at.meanwhile = (n) => {
      if (n === 168) at.page.shift = 30;
    };
    await at.run(PLAIN, 200);
    expect(at.done.long).toMatchObject({ seams: true });
    expect(at.saved).toHaveLength(2);
    expect(at.states.some((state) => state.kind === 'scrolling' && state.again)).toBe(false);
  }, 60_000);

  it('[F12] the zoom: begun once more, then ended', async () => {
    const at = new Bench({ total: 500 });
    at.meanwhile = (n) => {
      if (n === 2) at.page.scale = 2;
    };
    await at.run();
    expect(at.done).toMatchObject({ scale: 2, height: 1_000, long: { ended: 'whole' } });
    const twice = new Bench({ total: 500 });
    twice.meanwhile = (n) => {
      if (n === 2 || n === 4) twice.page.scale += 1;
    };
    await twice.run();
    expect(twice.done).toMatchObject({ long: { ended: 'changed', screens: 1 } });
    expect(nameOf(twice)).toBe('_incomplete.png');
  });

  it('[F12] a page something else moves is asked again, and given up if it never rests', async () => {
    const at = new Bench({ total: 500 });
    let pushed = false;
    at.meanwhile = (n) => {
      if (n !== 2 || pushed) return;
      pushed = true;
      at.top += 7;
    };
    await at.run();
    expect(await rowsIn(at.saved[0]?.file)).toEqual(count(0, 500));
    const never = new Bench({ total: 500 });
    never.meanwhile = (n) => {
      if (n > 1) never.top += 7;
    };
    await never.run();
    expect(never.done.long).toMatchObject({ ended: 'stuck', screens: 1 });
  });

  it('[F12] [D52] not shown: it waits, and goes on where it was', async () => {
    const at = new Bench({ total: 500 });
    at.meanwhile = (n) => {
      if (n === 3 || n === 4) return { kind: 'not-shown' };
    };
    await at.run();
    expect(await rowsIn(at.saved[0]?.file)).toEqual(count(0, 500));
    expect(at.states.some((state) => state.kind === 'scrolling' && state.waiting)).toBe(true);
    expect(at.waits.filter((ms) => ms === 500)).toHaveLength(2);
  });
});

describe('ended early (§10.4)', () => {
  const REFUSED = { kind: 'refused' } as const;

  it.each([
    ['input', (at: Bench): void => at.heard?.message({ type: 'input' })],
    ['moved', (at: Bench): void => at.heard?.closed()],
    ['stopped', (at: Bench): void => at.shots.stop(TAB)],
    ['pinched', (at: Bench): void => void (at.page.pinch = 1.4)],
  ] as const)('[F12] %s: what there was before is kept, marked as incomplete', async (why, act) => {
    const at = new Bench({ total: 2_000 });
    at.meanwhile = (n) => {
      if (n === 4) act(at);
    };
    await at.run();
    const { long } = at.done;
    expect(long?.ended).toBe(why);
    // The picture taken at that very moment isn't in it, unless the page still said it was right.
    expect(await rowsIn(at.saved[0]?.file)).toEqual(count(0, why === 'pinched' ? 400 : 300));
    expect(nameOf(at)).toBe('_incomplete.png');
    expect(at.open).toBe(0);
  });

  it('[F12] before there is anything: said, or as if it had never begun', async () => {
    for (const [why, act] of [
      ['input', (at: Bench) => at.heard?.message({ type: 'input' })],
      ['refused', () => REFUSED],
      ['forbidden', () => ({ kind: 'forbidden' }) as const],
      ['failed', () => ({ kind: 'failed' }) as const],
    ] as const) {
      const at = new Bench();
      at.meanwhile = () => act(at) ?? undefined;
      await at.run();
      expect(at.shots.of(TAB)).toEqual({ kind: 'failed', why });
      expect(at.saved).toEqual([]);
      expect(at.open).toBe(0);
    }
    const stopped = new Bench();
    stopped.meanwhile = () => stopped.shots.stop(TAB);
    await stopped.run();
    expect(stopped.shots.of(TAB)).toBeNull();
    const pinched = new Bench({ pinch: 2 });
    await pinched.run();
    expect(pinched.shots.of(TAB)).toEqual({ kind: 'failed', why: 'pinched' });
  });

  it('[F12] Chrome’s "no" twice in a row ends it; once doesn’t', async () => {
    const once = new Bench({ total: 500 });
    once.meanwhile = (n): Capture | undefined => (n === 3 ? REFUSED : undefined);
    await once.run();
    expect(once.done.long?.ended).toBe('whole');
    const twice = new Bench({ total: 500 });
    twice.meanwhile = (n): Capture | undefined => (n >= 3 ? REFUSED : undefined);
    await twice.run();
    expect(twice.done.long).toMatchObject({ ended: 'refused', screens: 2 });
  });

  it('[F12] a file that can’t be written ends it; those before are there', async () => {
    const none = new Bench();
    none.save = () => 'FILE_NO_SPACE';
    await none.run();
    expect(none.shots.of(TAB)).toEqual({ kind: 'failed', why: 'not-saved', code: 'FILE_NO_SPACE' });
    const second = new Bench({ total: 17_000 });
    second.save = (_, n) => (n === 2 ? 'FILE_NO_SPACE' : null);
    await second.run(PLAIN, 200);
    expect(second.done).toMatchObject({
      saved: { names: { length: 1 } },
      long: { ended: 'not-saved', code: 'FILE_NO_SPACE' },
    });
  }, 60_000);

  it('[F12] one at a time in a tab, and nothing left of a closed one', async () => {
    const at = new Bench({ total: 300 });
    await Promise.all([at.run(), at.run(), at.shots.save(TAB, PLAIN, null)]);
    expect(at.saved).toHaveLength(1);
    at.shots.stop(TAB);
    at.shots.forget(TAB);
    expect(at.shots.of(TAB)).toBeNull();
  });
});

describe('one part of the page (F12 "Element mode", "Area mode")', () => {
  const AREA = { partLeft: 10, partTop: 20, partWidth: 25, partHeight: 30, cut: false };
  const choose = (at: Bench, by: 'element' | 'area', order = PLAIN): Promise<void> =>
    at.shots.savePart(TAB, order, null, 100, by);

  it('[F12] an area: one picture, cropped, on the page the user drew on', async () => {
    const at = new Bench({ scale: 2 });
    at.area = AREA;
    await choose(at, 'area');
    expect(at.done).toMatchObject({
      width: 50,
      height: 60,
      long: null,
      part: { by: 'area', cut: false },
    });
    // Two pixels for each row, from the 20th on.
    const rows = await rowsIn(at.saved[0]?.file);
    expect(rows).toEqual(count(20, 50).flatMap((n) => [n, n]));
    expect(
      at.states.map((state) => [state.kind, state.kind === 'choosing' && state.ready]),
    ).toEqual([
      ['choosing', false],
      ['choosing', true],
      ['taking', false],
      ['saving', false],
      ['done', false],
    ]);
    expect(at.open).toBe(0);
  });

  it('[F12] an element: as high as it is, by its name, and what of it can’t be seen', async () => {
    const at = new Bench({ total: 260 });
    at.stepIs = { part: true, cut: true, boxLeft: 5, boxWidth: 30 };
    await choose(at, 'element');
    expect(at.done).toMatchObject({
      width: 30,
      height: 260,
      long: { ended: 'whole', screens: 3, cut: true },
      part: { by: 'element', name: 'ul#menu', cut: true },
    });
    expect(await rowsIn(at.saved[0]?.file)).toEqual(count(0, 260));
    // Whole after its last screen: there is nothing more to look for.
    expect(at.steps).toHaveLength(3);
    expect(nameOf(at)).toBe('.png');
  });

  it('[F12] called off: from the panel, on the page, or as nothing is there', async () => {
    const panel = new Bench();
    panel.onChoose = (id) => {
      panel.heard?.message({ type: 'choosing', id });
      panel.shots.press(TAB, 'ArrowUp');
      setTimeout(() => panel.shots.press(TAB, 'Escape'), 0);
    };
    await choose(panel, 'element');
    expect(panel.keys).toEqual(['ArrowUp']);
    expect(panel.shots.of(TAB)).toBeNull();
    expect(panel.open).toBe(0);
    // Nobody is choosing any more: a key goes nowhere.
    panel.shots.press(TAB, 'ArrowUp');
    expect(panel.keys).toHaveLength(1);

    const page = new Bench();
    page.onChoose = (id) => page.heard?.message({ type: 'cancelled', id });
    await choose(page, 'area');
    expect(page.shots.of(TAB)).toBeNull();
    expect(page.saved).toEqual([]);

    const moved = new Bench();
    moved.onChoose = () => moved.heard?.closed();
    await choose(moved, 'area');
    expect(moved.shots.of(TAB)).toEqual({ kind: 'failed', why: 'moved' });
  });

  it('[F12] choosing takes as long as it takes; a page that says nothing doesn’t', async () => {
    const slow = new Bench();
    slow.area = AREA;
    slow.onChoose = (id) => {
      slow.heard?.message({ type: 'choosing', id });
      // Longer than any other answer may take here.
      setTimeout(() => slow.heard?.message({ type: 'chosen', id, name: '' }), 700);
    };
    await choose(slow, 'area');
    expect(slow.done.part).toEqual({ by: 'area', name: '', cut: false });
    const silent = new Bench();
    silent.onChoose = () => undefined;
    await choose(silent, 'area');
    expect(silent.shots.of(TAB)).toEqual({ kind: 'failed', why: 'no-answer' });
  });

  it('[F12] gone from the page: said, with what there was of it', async () => {
    const at = new Bench({ total: 500 });
    at.stepIs = { part: true };
    at.meanwhile = (n) => {
      if (n === 3) at.stepIs = { type: 'gone' };
    };
    await choose(at, 'element');
    expect(at.done.long).toMatchObject({ ended: 'gone', screens: 3 });
    expect(nameOf(at)).toBe('_incomplete.png');
    const none = new Bench();
    none.stepIs = { type: 'gone' };
    await choose(none, 'element');
    expect(none.shots.of(TAB)).toEqual({ kind: 'failed', why: 'gone' });
    // An area that isn't a place in the window, and a page made larger with two fingers.
    const odd = new Bench();
    await choose(odd, 'area');
    expect(odd.shots.of(TAB)).toEqual({ kind: 'failed', why: 'no-answer' });
    const pinched = new Bench({ pinch: 2 });
    pinched.area = AREA;
    await choose(pinched, 'area');
    expect(pinched.shots.of(TAB)).toEqual({ kind: 'failed', why: 'pinched' });
  });
});
