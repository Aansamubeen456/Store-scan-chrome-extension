// Screenshots without a browser (SRS F12; docs/DESIGN.md §10.2): which part of Chrome's picture is the
// page, what files are called, the scale written into them, the caption's lines, and Chrome's part
// with a stand-in for its API: a picture of another tab never gets through (D52).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withDensity } from '../../src/core/shots/density';
import { boxIn, frameOf, readPart, readView, type PageView } from '../../src/core/shots/frame';
import { shotNames } from '../../src/core/shots/names';
import { captionLines, pictureRules } from '../../src/core/shots/picture';
import { captureTab } from '../../src/platform/capture';
import { SAVED_PATH_MAX } from '../../src/shared/limits';

const VIEW: PageView = {
  width: 1_000,
  height: 600,
  left: 0,
  contentWidth: 985,
  contentHeight: 600,
  pinch: 1,
  ratio: 1,
};

describe('the frame (F12 "Scale")', () => {
  it('[F12] measures the scale and leaves out the scrollbar', () => {
    expect(frameOf({ width: 1_000, height: 600 }, VIEW)).toEqual({
      x: 0,
      y: 0,
      width: 985,
      height: 600,
      scale: 1,
    });
    expect(frameOf({ width: 1_500, height: 900 }, VIEW)).toMatchObject({
      width: 1_477,
      height: 900,
      scale: 1.5,
    });
    // Zoomed out: fewer pixels than the page counts.
    expect(frameOf({ width: 500, height: 300 }, VIEW)).toMatchObject({ width: 492, scale: 0.5 });
  });

  it('[F12] the page’s own ratio is exact, and used only where the picture bears it out', () => {
    // 764 pixels wide at 150 %: 509⅓ of the page's, which it says are 509.
    const view = { ...VIEW, width: 509, height: 323, ratio: 1.5 };
    expect(frameOf({ width: 764, height: 485 }, view).scale).toBe(1.5);
    // A window of another size than the page was told, as developer tools can make it.
    expect(frameOf({ width: 1_018, height: 646 }, view).scale).toBe(2);
  });

  it('[F12] leaves out room kept on the left too, and a scrollbar at the bottom', () => {
    const view = { ...VIEW, left: 15, contentWidth: 970, contentHeight: 585 };
    expect(frameOf({ width: 2_000, height: 1_200 }, view)).toEqual({
      x: 30,
      y: 0,
      width: 1_940,
      height: 1_170,
      scale: 2,
    });
  });

  it('[F12] a pinched page is kept whole, at its real scale', () => {
    expect(frameOf({ width: 1_000, height: 600 }, { ...VIEW, pinch: 2 })).toEqual({
      x: 0,
      y: 0,
      width: 1_000,
      height: 600,
      scale: 2,
    });
  });

  it('never keeps more than there is', () => {
    const view = { ...VIEW, contentWidth: 5_000, contentHeight: 5_000 };
    expect(frameOf({ width: 1_000, height: 600 }, view)).toMatchObject({
      width: 1_000,
      height: 600,
    });
  });

  it('[F12] an area drawn on it: in the picture’s pixels, and never outside it', () => {
    const frame = frameOf({ width: 2_000, height: 1_200 }, VIEW);
    expect(boxIn({ x: 10, y: 20, width: 100, height: 50 }, frame)).toEqual({
      x: 20,
      y: 40,
      width: 200,
      height: 100,
    });
    expect(boxIn({ x: 980, y: 590, width: 500, height: 500 }, frame)).toEqual({
      x: 1_960,
      y: 1_180,
      width: 10,
      height: 20,
    });
    expect(boxIn({ x: 5_000, y: 5_000, width: 1, height: 1 }, frame)).toMatchObject({
      width: 1,
      height: 1,
    });
    const area = { partLeft: 1, partTop: 2, partWidth: 30, partHeight: 40 };
    expect(readPart(area)).toEqual({ x: 1, y: 2, width: 30, height: 40 });
    for (const wrong of [
      { partLeft: -1 },
      { partWidth: 0 },
      { partHeight: 'x' },
      { partTop: null },
    ]) {
      expect(readPart({ ...area, ...wrong })).toBeNull();
    }
  });

  it('page data that can’t be a window’s size is refused', () => {
    expect(readView({ ...VIEW })).toEqual(VIEW);
    for (const wrong of [
      { width: 0 },
      { height: 'tall' },
      { contentWidth: Number.NaN },
      { contentHeight: 1e9 },
      { left: -1 },
      { pinch: 0 },
      { pinch: undefined },
      { ratio: -2 },
    ]) {
      expect(readView({ ...VIEW, ...wrong })).toBeNull();
    }
  });
});

describe('names (F12 "Output", F11)', () => {
  const at = Date.UTC(2026, 11, 24, 9, 30, 5);

  it('[F12] [F11] site, page title and time, to the second', () => {
    expect(
      shotNames({ host: 'shop.example', title: '  New\n arrivals ', at, extension: 'png' }, 300),
    ).toEqual({
      folder: 'StoreScan/shop.example/screenshots',
      file: 'shop.example_New arrivals_2026-12-24-143005.png',
    });
  });

  it('[F12] [F11] safe on Windows, and short enough with a part’s number to come', () => {
    const { folder, file } = shotNames(
      {
        host: `${'long-'.repeat(12)}name.example`,
        title: `CON: "Sale" / 50 %? ${'é'.repeat(80)}`,
        at,
        extension: 'jpg',
      },
      0,
    );
    expect(file).toMatch(/^[^<>:"/\\|?*]+\.jpg$/);
    expect(`${folder}/${file}_part12_incomplete`.length).toBeLessThanOrEqual(SAVED_PATH_MAX);
    expect(shotNames({ host: '', title: '', at, extension: 'png' }, 0)).toEqual({
      folder: 'StoreScan/file/screenshots',
      file: 'file_page_2026-12-24-093005.png',
    });
  });
});

describe('the scale in the file (F12)', () => {
  it('[F12] a PNG gets it as a chunk of its own, with a right check sum', async () => {
    // The smallest PNG head there is: signature, header chunk, and something after it.
    const head = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489',
      'hex',
    );
    const png = new Uint8Array([...head, 1, 2, 3]);
    const parts = withDensity(png, 'png', 1.5);
    const whole = Buffer.concat(parts);
    expect(whole).toHaveLength(png.length + 21);
    expect(whole.subarray(0, 33)).toEqual(head);
    expect(whole.toString('latin1', 37, 41)).toBe('pHYs');
    // 144 pixels an inch, as macOS writes for a display of twice the pixels at half its size.
    expect(whole.readUInt32BE(41)).toBe(5_669);
    expect(whole.readUInt8(49)).toBe(1);
    const { crc32 } = await import('node:zlib');
    expect(whole.readUInt32BE(50)).toBe(crc32(whole.subarray(37, 50)));
    expect([...whole.subarray(54)]).toEqual([1, 2, 3]);
  });

  it('[F12] a JPEG has room for it; anything else stays as it is', () => {
    const jpeg = new Uint8Array([
      ...Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'),
      7,
    ]);
    const whole = Buffer.concat(withDensity(jpeg, 'jpeg', 2));
    expect(whole).toHaveLength(jpeg.length);
    expect(whole.readUInt8(13)).toBe(1);
    expect(whole.readUInt16BE(14)).toBe(192);
    expect(whole.readUInt16BE(16)).toBe(192);
    const other = new Uint8Array(40);
    expect(withDensity(other, 'jpeg', 2)).toEqual([other]);
    expect(withDensity(other, 'png', 2)).toEqual([other]);
  });
});

describe('options', () => {
  it('[F12] a JPG is a JPEG', () => {
    expect(pictureRules({ screenshotFormat: 'jpg', oneXSize: true })).toEqual({
      format: 'jpeg',
      oneX: true,
    });
    expect(pictureRules({ screenshotFormat: 'png', oneXSize: false })).toEqual({
      format: 'png',
      oneX: false,
    });
  });

  it('[F12] the caption breaks where the room ends, and says when it was cut', () => {
    const widthOf = (text: string): number => [...text].length;
    expect(captionLines('abcdefgh', 10, 3, widthOf)).toEqual(['abcdefgh']);
    expect(captionLines('abcdefgh', 3, 3, widthOf)).toEqual(['abc', 'def', 'gh']);
    expect(captionLines('abcdefghijk', 3, 3, widthOf)).toEqual(['abc', 'def', 'gh…']);
    expect(captionLines('', 3, 3, widthOf)).toEqual([]);
    // Too narrow for a single letter: still one, never an endless wait.
    expect(captionLines('ab', 0, 5, widthOf)).toEqual(['a', 'b']);
    expect(captionLines('😀😀', 1, 5, widthOf)).toEqual(['😀', '😀']);
  });
});

describe('Chrome’s picture (§10.2, D52)', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** `active`: the tab the window shows, each time it is asked. */
  const chromeWith = (
    active: number[],
    take: () => Promise<string>,
    { state = 'normal' }: { state?: string } = {},
  ) => {
    const captureVisibleTab = vi.fn((_window: number, _options: object) => take());
    vi.stubGlobal('chrome', {
      tabs: {
        get: (id: number) =>
          id === 7 ? Promise.resolve({ windowId: 3 }) : Promise.reject(new Error('No tab')),
        query: () => Promise.resolve([{ id: active.length > 1 ? active.shift() : active[0] }]),
        captureVisibleTab,
      },
      windows: { get: () => Promise.resolve({ state }) },
    });
    return captureVisibleTab;
  };
  const PNG = 'data:image/png;base64,AAAA';

  it('[F12] [D52] takes the window of the tab, as a PNG', async () => {
    const take = chromeWith([7], () => Promise.resolve(PNG));
    expect(await captureTab(7)).toEqual({ kind: 'taken', picture: PNG });
    expect(take).toHaveBeenCalledExactlyOnceWith(3, { format: 'png' });
  });

  it('[F12] [D52] a window that shows another tab isn’t taken', async () => {
    const take = chromeWith([8], () => Promise.resolve(PNG));
    expect(await captureTab(7)).toEqual({ kind: 'not-shown' });
    expect(take).not.toHaveBeenCalled();
    // The tab is gone.
    expect(await captureTab(9)).toEqual({ kind: 'not-shown' });
  });

  it('[F12] [D52] a picture taken while the user went to another tab is thrown away', async () => {
    chromeWith([7, 8], () => Promise.resolve(PNG));
    expect(await captureTab(7)).toEqual({ kind: 'not-shown' });
  });

  it('[F12] a minimised window has nothing to show', async () => {
    const take = chromeWith([7], () => Promise.resolve(PNG), { state: 'minimized' });
    expect(await captureTab(7)).toEqual({ kind: 'not-shown' });
    expect(take).not.toHaveBeenCalled();
  });

  it.each([
    ['refused', "Either the '<all_urls>' or 'activeTab' permission is required."],
    ['too-many', 'This request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota.'],
    ['forbidden', 'Taking screenshots has been disabled'],
    ['failed', 'Failed to capture tab: image readback failed'],
  ])('[F12] Chrome’s refusal is known for what it is: %s', async (kind, words) => {
    chromeWith([7], () => Promise.reject(new Error(words)));
    expect(await captureTab(7)).toEqual({ kind });
  });

  it('an answer that is no picture counts as none', async () => {
    chromeWith([7], () => Promise.resolve(''));
    expect(await captureTab(7)).toEqual({ kind: 'failed' });
  });
});
