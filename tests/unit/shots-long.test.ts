// The arithmetic of a picture of the whole page (SRS F12 "Stitching without seams"; docs/DESIGN.md
// §10.2, §10.4): each row once, whatever the scale, and what can't be joined is said.
import { describe, expect, it } from 'vitest';
import {
  LongPicture,
  readScreen,
  sizeOfPicture,
  type Placed,
  type ScreenNow,
} from '../../src/core/shots/long';
import { shotNames } from '../../src/core/shots/names';
import { rowsInPart } from '../../src/core/shots/picture';

const HEIGHT = 600;

const screenAt = (top: number, more: Partial<ScreenNow> & { ratio?: number } = {}): ScreenNow => {
  const { ratio = 1, ...rest } = more;
  return {
    view: {
      width: 1_000,
      height: HEIGHT,
      left: 0,
      contentWidth: 985,
      contentHeight: HEIGHT,
      pinch: 1,
      ratio,
    },
    top,
    total: 2_000,
    box: { x: 0, y: 0, width: 985, height: HEIGHT },
    inner: false,
    part: false,
    cut: false,
    shift: 0,
    unloaded: 0,
    ...rest,
  };
};
const PICTURE = { width: 1_000, height: HEIGHT };
const rowsOf = (placed: Placed): [number, number] | string =>
  placed.kind === 'piece' ? [placed.piece.y, placed.piece.height] : placed.kind;

/** Scrolls through a page the way Chrome does: never past its end. */
function through(total: number, ratio: number, snap: (top: number) => number = (top) => top) {
  const picture = new LongPicture(100);
  const size = { width: Math.round(1_000 * ratio), height: Math.floor(HEIGHT * ratio) };
  let rows = 0;
  let screens = 0;
  for (; screens < 200; screens += 1) {
    const top = Math.min(snap(picture.next), Math.max(0, total - HEIGHT));
    const now = screenAt(top, { total, ratio });
    if (screens > 0 && picture.isWhole(now)) break;
    const placed = picture.place(now, size);
    if (placed.kind !== 'piece') return placed.kind;
    rows += placed.piece.height;
  }
  return { rows, screens };
}

describe('joining the screens', () => {
  it.each([1, 1.1, 1.25, 1.5, 1.75, 2, 0.9, 0.5])(
    '[F12] every row once, at %s pixels for each of the page’s',
    (ratio) => {
      for (const total of [600, 601, 1_199, 1_200, 5_003, 9_999]) {
        const { rows, screens } = through(total, ratio) as { rows: number; screens: number };
        // A page's height is rounded to whole pixels: one of them may not be there at all.
        expect(Math.abs(rows - total * ratio)).toBeLessThan(Math.max(1, ratio) + 0.01);
        expect(screens).toBe(Math.ceil(total / HEIGHT - 0.005));
      }
    },
  );

  it('[F12] the actual position counts, not the one asked for', () => {
    // A page that only stops at every 100 pixels: a part of each screen is there already.
    const stops = through(5_000, 1, (top) => Math.floor(top / 100) * 100);
    expect(stops).toMatchObject({ rows: 5_000 });
    // One that goes further than told leaves something out.
    expect(through(5_000, 1, (top) => (top === 0 ? 0 : top + 40))).toBe('stuck');
    const stays = new LongPicture(100);
    expect(rowsOf(stays.place(screenAt(0), PICTURE))).toEqual([0, 600]);
    expect(rowsOf(stays.place(screenAt(0), PICTURE))).toBe('stuck');
    // Chrome's rounding by one row is none of that.
    const near = new LongPicture(100);
    near.place(screenAt(0), PICTURE);
    expect(rowsOf(near.place(screenAt(601), PICTURE))).toEqual([0, 600]);
  });

  it('[F12] a page that can’t be scrolled to its top begins where it is', () => {
    const picture = new LongPicture(100);
    expect(rowsOf(picture.place(screenAt(350), PICTURE))).toEqual([0, 600]);
    expect(picture.next).toBe(950);
  });

  it('[F12] a box that scrolls by itself: what is above it once, what is beside it never', () => {
    const picture = new LongPicture(100);
    const box = { x: 200, y: 80, width: 700, height: 500 };
    const now = (top: number) => screenAt(top, { inner: true, box, total: 1_200 });
    expect(picture.place(now(0), PICTURE)).toEqual({
      kind: 'piece',
      piece: { x: 200, y: 0, width: 700, height: 580 },
    });
    expect(picture.next).toBe(500);
    expect(rowsOf(picture.place(now(500), PICTURE))).toEqual([80, 500]);
    // The last one overlaps by 300.
    expect(rowsOf(picture.place(now(700), PICTURE))).toEqual([380, 200]);
    expect(picture.isWhole(now(700))).toBe(true);
    // Never outside Chrome's picture.
    const odd = new LongPicture(100).place(
      screenAt(0, { inner: true, box: { x: 990, y: 590, width: 5_000, height: 5_000 } }),
      PICTURE,
    );
    expect(odd).toMatchObject({ piece: { x: 984, y: 0, width: 1, height: 600 } });
  });

  describe('one part of the page (F12 "Element mode")', () => {
    /** 300 pixels wide, 100 from the window's left. */
    const box = { x: 100, y: 0, width: 300, height: HEIGHT };
    const partAt = (top: number, total: number, more: object = {}): ScreenNow =>
      screenAt(top, { part: true, box, total, ...more });

    it('[F12] on the screen as a whole: cropped to it', () => {
      const picture = new LongPicture(100);
      // It begins 150 pixels down the window.
      expect(picture.place(partAt(-150, 200), PICTURE)).toEqual({
        kind: 'piece',
        piece: { x: 100, y: 150, width: 300, height: 200 },
      });
      expect(picture.isWhole(partAt(-150, 200))).toBe(true);
      expect(picture.progress(partAt(-150, 200))).toEqual({ done: 1, of: 1 });
    });

    it('[F12] higher than the window: joined, and nothing from below it', () => {
      const picture = new LongPicture(100);
      expect(rowsOf(picture.place(partAt(0, 1_350), PICTURE))).toEqual([0, 600]);
      expect(picture.isWhole(partAt(0, 1_350))).toBe(false);
      expect(rowsOf(picture.place(partAt(600, 1_350), PICTURE))).toEqual([0, 600]);
      // The page ends soon after it: what is on the screen twice is cut off, and so is the rest.
      expect(rowsOf(picture.place(partAt(1_000, 1_350), PICTURE))).toEqual([200, 150]);
      expect(picture.isWhole(partAt(1_000, 1_350))).toBe(true);
    });

    it('[F12] its edges are where Chrome draws them', () => {
      const picture = new LongPicture(100);
      const size = { width: 1_500, height: 900 };
      const odd = { box: { ...box, x: 100.4, width: 300.4 }, ratio: 1.5 };
      // From 150.6 to 601.2, and from 15.3 to 165.3.
      expect(picture.place(partAt(-10.2, 100, odd), size)).toEqual({
        kind: 'piece',
        piece: { x: 151, y: 15, width: 450, height: 150 },
      });
    });

    it('[F12] it may move about as a whole, but not get wider', () => {
      const picture = new LongPicture(100);
      picture.place(partAt(0, 1_200), PICTURE);
      const moved = { box: { ...box, x: 140 } };
      expect(picture.place(partAt(600, 1_200, moved), PICTURE)).toMatchObject({
        piece: { x: 140, height: 600 },
      });
      const wider = new LongPicture(100);
      wider.place(partAt(0, 1_200), PICTURE);
      const other = { box: { ...box, width: 320 } };
      expect(rowsOf(wider.place(partAt(600, 1_200, other), PICTURE))).toBe('changed');
    });

    it('[F12] not on the screen at all: nothing to join', () => {
      const picture = new LongPicture(100);
      expect(rowsOf(picture.place(partAt(-700, 200), PICTURE))).toBe('stuck');
      expect(rowsOf(picture.place(partAt(300, 200), PICTURE))).toBe('stuck');
      // As if it hadn't been tried.
      expect(rowsOf(picture.place(partAt(0, 200), PICTURE))).toEqual([0, 200]);
    });
  });

  it('[F12] content that came in above moves what comes next, up or down', () => {
    const picture = new LongPicture(100);
    picture.place(screenAt(0), PICTURE);
    picture.follow(70);
    expect(picture.next).toBe(670);
    expect(rowsOf(picture.place(screenAt(670), PICTURE))).toEqual([0, 600]);
    picture.follow(-100);
    expect(picture.next).toBe(1_170);
    // 30 pixels less than before: all there is to see is in it.
    expect(picture.isWhole(screenAt(570, { total: 1_170 }))).toBe(true);
    expect(picture.isWhole(screenAt(570, { total: 1_300 }))).toBe(false);
  });

  it('[F12] another zoom or window width in between can’t be joined', () => {
    const begun = () => {
      const picture = new LongPicture(100);
      picture.place(screenAt(0), PICTURE);
      return picture;
    };
    expect(rowsOf(begun().place(screenAt(600), { width: 1_500, height: 900 }))).toBe('changed');
    const { view } = screenAt(600);
    const wider = { view: { ...view, width: 1_200, contentWidth: 1_185 } };
    expect(rowsOf(begun().place(screenAt(600, wider), { width: 1_200, height: 600 }))).toBe(
      'changed',
    );
    const scrollbar = { view: { ...view, contentWidth: 1_000 } };
    expect(rowsOf(begun().place(screenAt(600, scrollbar), PICTURE))).toBe('changed');
    // Another height only makes more or fewer screens.
    const lower = { view: { ...view, height: 400, contentHeight: 400 } };
    expect(rowsOf(begun().place(screenAt(600, lower), { width: 1_000, height: 400 }))).toEqual([
      0, 400,
    ]);
  });

  it('[F12] [F14] ends at the length allowed, and says how far it is', () => {
    const picture = new LongPicture(3);
    const now = (top: number) => screenAt(top, { total: 6_000 });
    picture.place(now(0), PICTURE);
    expect(picture.progress(now(0))).toEqual({ done: 1, of: 3 });
    expect(picture.rowsOf(now(0))).toBe(2_400);
    picture.place(now(600), PICTURE);
    expect(picture.isFull()).toBe(false);
    picture.place(now(1_200), PICTURE);
    expect(picture.isFull()).toBe(true);
    expect(picture.progress(now(1_200))).toEqual({ done: 3, of: 3 });
    const short = new LongPicture(100);
    short.place(screenAt(0, { total: 300 }), PICTURE);
    expect(short.progress(screenAt(0, { total: 300 }))).toEqual({ done: 1, of: 1 });
    expect(new LongPicture(3).isFull()).toBe(false);
  });
});

describe('what the page says', () => {
  const FIELDS = {
    ...screenAt(0).view,
    top: 0,
    total: 2_000,
    boxLeft: 0,
    boxTop: 0,
    boxWidth: 985,
    boxHeight: HEIGHT,
    inner: false,
    shift: 0,
    unloaded: 0,
  };

  it('[F12] is read, and refused where it can’t be true', () => {
    expect(readScreen(FIELDS)).toEqual(screenAt(0));
    for (const wrong of [
      { width: 'wide' },
      { top: -1 },
      { top: Number.NaN },
      { total: 0 },
      { total: 1e12 },
      { boxLeft: -5 },
      { boxTop: 700 },
      { boxWidth: 0 },
      { boxHeight: undefined },
      { shift: '3' },
      { unloaded: -1 },
      { part: true, top: -1e12 },
    ]) {
      expect(readScreen({ ...FIELDS, ...wrong })).toBeNull();
    }
    expect(readScreen({ ...FIELDS, part: true, top: -80, cut: true })).toEqual(
      screenAt(-80, { part: true, cut: true }),
    );
  });
});

describe('Chrome’s picture', () => {
  const pngOf = (width: number, height: number, type = 'IHDR'): string => {
    const head = Buffer.alloc(40);
    Buffer.from('89504e470d0a1a0a0000000d', 'hex').copy(head);
    head.write(type, 12, 'latin1');
    head.writeUInt32BE(width, 16);
    head.writeUInt32BE(height, 20);
    return `data:image/png;base64,${head.toString('base64')}`;
  };

  it('[F12] its size is in the file’s head', () => {
    expect(sizeOfPicture(pngOf(1_920, 969))).toEqual({ width: 1_920, height: 969 });
    expect(sizeOfPicture(pngOf(0, 969))).toBeNull();
    expect(sizeOfPicture(pngOf(10, 10, 'IDAT'))).toBeNull();
    expect(sizeOfPicture('data:image/png;base64,AAAA')).toBeNull();
    expect(sizeOfPicture('')).toBeNull();
  });

  it('[F12] no file is higher than Chrome can draw, or than spike 19 confirmed', () => {
    expect(rowsInPart(1_920)).toBe(16_384);
    expect(rowsInPart(7_680)).toBe(16_384);
    expect(rowsInPart(32_768)).toBe(8_192);
  });
});

describe('names', () => {
  it('[F12] [F11] say which part it is, and that something is missing', () => {
    const naming = { host: 'shop.example', title: 'New', at: 0, extension: 'png' as const };
    const fileOf = (more: object) => shotNames({ ...naming, ...more }, 0).file;
    expect(fileOf({ part: 2 })).toBe('shop.example_New_1970-01-01-000000_part2.png');
    expect(fileOf({ incomplete: true })).toBe('shop.example_New_1970-01-01-000000_incomplete.png');
    expect(fileOf({ part: 12, incomplete: true })).toBe(
      'shop.example_New_1970-01-01-000000_part12_incomplete.png',
    );
  });
});
