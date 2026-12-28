// Screenshots from the click to the file (SRS F12; docs/DESIGN.md §10), with the real worker, the real
// locks and a real folder (OPFS). Chrome's capture and the page's helper are stand-ins; the end-to-end
// tests have the real ones.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Screenshots, type ShotDeps, type ShotOrder, type ShotState } from '../../src/app/shots';
import type { Capture } from '../../src/platform/capture';
import type { HelperEvents } from '../../src/platform/helper';

const TAB = 7;
const PLAIN: ShotOrder = {
  rules: { format: 'png', oneX: false },
  caption: false,
  hideFixed: false,
};
const VIEW = {
  type: 'view',
  id: 1,
  url: 'https://shop.example/new?x=1',
  title: 'New arrivals',
  hidden: false,
  width: 200,
  height: 100,
  left: 0,
  contentWidth: 185,
  contentHeight: 100,
  pinch: 1,
  ratio: 1,
};

/** A window: red on the left half, blue on the right, and a green scrollbar. */
async function pictureOf(scale = 1): Promise<Capture> {
  const canvas = new OffscreenCanvas(200 * scale, 100 * scale);
  const pen = canvas.getContext('2d');
  if (pen === null) throw new Error('no canvas');
  for (const [colour, from, to] of [
    ['#ff0000', 0, 100],
    ['#0000ff', 100, 185],
    ['#00ff00', 185, 200],
  ] as const) {
    pen.fillStyle = colour;
    pen.fillRect(from * scale, 0, (to - from) * scale, 100 * scale);
  }
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const picture = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
  return { kind: 'taken', picture };
}

interface Bench {
  shots: Screenshots;
  saved: { name: string; file: Blob }[];
  copied: Promise<Blob>[];
  waits: number[];
  events: HelperEvents[];
  /** How many of the page's ports are still open. */
  open(): number;
  states: ShotState['kind'][];
}

function bench(deps: Partial<ShotDeps> & { view?: object | null } = {}): Bench {
  const { view = VIEW, ...rest } = deps;
  const saved: Bench['saved'] = [];
  const copied: Bench['copied'] = [];
  const waits: number[] = [];
  const events: HelperEvents[] = [];
  const states: Bench['states'] = [];
  let open = 0;
  const shots = new Screenshots({
    copyPicture: (picture) => {
      copied.push(picture);
      return picture.then(
        () => true,
        () => false,
      );
    },
    open: (_tab, heard) => {
      events.push(heard);
      open += 1;
      return Promise.resolve({
        kind: 'open',
        port: {
          send: () => {
            if (view !== null) queueMicrotask(() => heard.message({ v: 1, ...view }));
          },
          close: () => {
            open -= 1;
          },
        },
      });
    },
    capture: () => pictureOf(),
    saveFile: (file, name) => {
      saved.push({ name, file });
      return Promise.resolve({ kind: 'saved', name: name.split('/').pop() ?? '' });
    },
    waitFor: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    ...rest,
  });
  shots.follow(() => {
    const { kind } = shots.of(TAB) ?? {};
    if (kind !== undefined) states.push(kind);
  });
  return { shots, saved, copied, waits, events, states, open: () => open };
}

/** The colour at a place, as `r,g,b`. */
async function coloursOf(file: Blob, places: readonly [number, number][]) {
  const picture = await createImageBitmap(file);
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  const pen = canvas.getContext('2d');
  pen?.drawImage(picture, 0, 0);
  return {
    width: picture.width,
    height: picture.height,
    at: places.map(([x, y]) => [...(pen?.getImageData(x, y, 1, 1).data ?? [])].slice(0, 3).join()),
  };
}

const fileOf = ({ saved }: Bench): Blob => saved[0]?.file ?? new Blob();

afterEach(async () => {
  const root = await navigator.storage.getDirectory();
  await root.removeEntry('StoreScan', { recursive: true }).catch(() => undefined);
});

describe('the file', () => {
  it('[F12] [F11] has the page without its scrollbar, and says how wide and how sharp', async () => {
    const at = bench();
    await at.shots.save(TAB, PLAIN, null);
    expect(at.states).toEqual(['taking', 'saving', 'done']);
    expect(at.shots.of(TAB)).toMatchObject({
      kind: 'done',
      saved: { folder: 'Downloads/StoreScan/shop.example/screenshots' },
      pageWidth: 200,
      width: 185,
      height: 100,
      scale: 1,
      large: false,
    });
    expect(at.saved[0]?.name).toMatch(
      /^StoreScan\/shop\.example\/screenshots\/shop\.example_New arrivals_\d{4}-\d\d-\d\d-\d{6}\.png$/,
    );
    expect(
      await coloursOf(fileOf(at), [
        [0, 0],
        [99, 50],
        [100, 50],
        [184, 99],
      ]),
    ).toEqual({
      width: 185,
      height: 100,
      at: ['255,0,0', '255,0,0', '0,0,255', '0,0,255'],
    });
    // The page's helper goes at once, and with it whatever it changed there.
    expect(at.open()).toBe(0);
  });

  it('[F12] a sharper display: as it is, or at the page’s own size', async () => {
    const asIs = bench({ capture: () => pictureOf(2) });
    await asIs.shots.save(TAB, PLAIN, null);
    expect(asIs.shots.of(TAB)).toMatchObject({ width: 370, height: 200, scale: 2, oneX: false });
    const down = bench({ capture: () => pictureOf(2) });
    await down.shots.save(TAB, { ...PLAIN, rules: { format: 'png', oneX: true } }, null);
    expect(down.shots.of(TAB)).toMatchObject({ width: 185, height: 100, scale: 2, oneX: true });
    expect(
      (
        await coloursOf(fileOf(down), [
          [50, 50],
          [150, 50],
        ])
      ).at,
    ).toEqual(['255,0,0', '0,0,255']);
  });

  it('[F12] a page zoomed out isn’t made larger by "1× size"', async () => {
    const at = bench({ capture: () => pictureOf(0.5) });
    await at.shots.save(TAB, { ...PLAIN, rules: { format: 'png', oneX: true } }, null);
    expect(at.shots.of(TAB)).toMatchObject({ width: 92, height: 50, scale: 0.5 });
  });

  it('[F12] a JPG is one, with its name to match', async () => {
    const at = bench();
    await at.shots.save(TAB, { ...PLAIN, rules: { format: 'jpeg', oneX: false } }, null);
    expect(at.saved[0]?.name).toMatch(/\.jpg$/);
    const head = new Uint8Array(await fileOf(at).slice(0, 18).arrayBuffer());
    expect([...head.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    // 96 an inch: this display has one pixel for each of the page's.
    expect(new DataView(head.buffer).getUint16(14)).toBe(96);
  });

  it('[F12] the caption goes above the picture, which stays whole', async () => {
    const at = bench();
    await at.shots.save(TAB, { ...PLAIN, caption: true }, null);
    const done = at.shots.of(TAB);
    const height = done?.kind === 'done' ? done.height : 0;
    expect(height).toBeGreaterThan(130);
    const top = height - 100;
    const { at: colours } = await coloursOf(fileOf(at), [
      [1, 1],
      [0, top - 2],
      [0, top],
      [184, height - 1],
    ]);
    expect(colours).toEqual(['255,255,255', '255,255,255', '255,0,0', '0,0,255']);
    // Something is written there.
    const picture = await createImageBitmap(fileOf(at));
    const pen = new OffscreenCanvas(185, top).getContext('2d');
    pen?.drawImage(picture, 0, 0);
    const dark = [...(pen?.getImageData(0, 0, 185, top - 2).data ?? [])].filter(
      (value, i) => i % 4 === 0 && value < 100,
    );
    expect(dark.length).toBeGreaterThan(50);
  });
});

describe('where it goes', () => {
  it('[F12] [F11] a folder of the user’s: nothing there is written over', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 24, 9, 30, 5) });
    try {
      const root = await navigator.storage.getDirectory();
      const at = bench();
      const names: (string | undefined)[] = [];
      for (let n = 0; n < 3; n += 1) {
        await at.shots.save(TAB, PLAIN, root);
        const done = at.shots.of(TAB);
        names.push(done?.kind === 'done' ? done.saved?.names[0] : undefined);
      }
      const [first = ''] = names;
      expect(names).toEqual([
        first,
        first.replace('.png', '-2.png'),
        first.replace('.png', '-3.png'),
      ]);
      let folder = root;
      for (const part of ['StoreScan', 'shop.example', 'screenshots']) {
        folder = await folder.getDirectoryHandle(part);
      }
      const files: string[] = [];
      for await (const [name] of folder as unknown as AsyncIterable<[string]>) files.push(name);
      expect(files.sort()).toEqual([...names].sort());
      const file = await (await folder.getFileHandle(first)).getFile();
      expect((await coloursOf(file, [])).width).toBe(185);
      expect(at.saved).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('[F12] a folder that is gone, or a full disk, is said', async () => {
    const root = await navigator.storage.getDirectory();
    const gone = await root.getDirectoryHandle('gone', { create: true });
    await root.removeEntry('gone');
    const at = bench();
    await at.shots.save(TAB, PLAIN, gone);
    expect(at.shots.of(TAB)).toEqual({ kind: 'failed', why: 'not-saved', code: 'FOLDER_GONE' });
    const full = bench({
      saveFile: () => Promise.resolve({ kind: 'interrupted', reason: 'FILE_NO_SPACE' }),
    });
    await full.shots.save(TAB, PLAIN, null);
    expect(full.shots.of(TAB)).toEqual({ kind: 'failed', why: 'not-saved', code: 'FILE_NO_SPACE' });
  });

  it('[F12] copied: asked for inside the click, always a PNG, and never saved', async () => {
    const at = bench();
    const copying = at.shots.copy(TAB, { ...PLAIN, rules: { format: 'jpeg', oneX: false } });
    // Before anything was waited for: Chrome only listens during the click (§10.5).
    expect(at.copied).toHaveLength(1);
    await copying;
    expect(at.shots.of(TAB)).toMatchObject({ kind: 'done', saved: null, width: 185 });
    expect((await at.copied[0])?.type).toBe('image/png');
    expect(at.saved).toEqual([]);
  });

  it('[F12] Chrome not copying it is told apart from no picture', async () => {
    const refused = bench({ copyPicture: () => Promise.resolve(false) });
    await refused.shots.copy(TAB, PLAIN);
    expect(refused.shots.of(TAB)).toEqual({ kind: 'failed', why: 'not-copied' });
    const none = bench({ capture: () => Promise.resolve({ kind: 'not-shown' }) });
    await none.shots.copy(TAB, PLAIN);
    expect(none.shots.of(TAB)).toEqual({ kind: 'failed', why: 'not-shown' });
  });
});

describe('Chrome’s limits and the page (§10.2)', () => {
  /** Answers in turn, the last one for good. */
  const inTurn = (...answers: (Capture | 'picture')[]) => {
    let asked = 0;
    const capture = (): Promise<Capture> => {
      const answer = answers[Math.min(asked, answers.length - 1)] ?? 'picture';
      asked += 1;
      return answer === 'picture' ? pictureOf() : Promise.resolve(answer);
    };
    return { capture, asked: () => asked };
  };

  it.each([
    ['refused', 500],
    ['too-many', 1_000],
  ] as const)('[F12] %s: asked once more after a wait', async (kind, ms) => {
    const chrome = inTurn({ kind }, 'picture');
    const at = bench({ capture: chrome.capture });
    await at.shots.save(TAB, PLAIN, null);
    expect(at.shots.of(TAB)?.kind).toBe('done');
    expect(at.waits[0]).toBe(ms);
  });

  it.each([
    ['refused', 'refused', 2],
    ['too-many', 'failed', 2],
    ['failed', 'failed', 1],
    ['not-shown', 'not-shown', 1],
    ['forbidden', 'forbidden', 1],
  ] as const)('[F12] %s for good: said, and nothing is saved', async (kind, why, times) => {
    const chrome = inTurn({ kind });
    const at = bench({ capture: chrome.capture });
    await at.shots.save(TAB, PLAIN, null);
    expect(at.shots.of(TAB)).toEqual({ kind: 'failed', why });
    expect(chrome.asked()).toBe(times);
    expect(at.saved).toEqual([]);
    expect(at.open()).toBe(0);
  });

  it('[F12] a page that moved on, doesn’t answer, isn’t shown or can’t be entered', async () => {
    const moved = bench({
      capture: async () => {
        moved.events[0]?.closed();
        return pictureOf();
      },
    });
    await moved.shots.save(TAB, PLAIN, null);
    expect(moved.shots.of(TAB)).toEqual({ kind: 'failed', why: 'moved' });
    for (const [deps, why] of [
      [{ view: null, answerMs: 20 }, 'no-answer'],
      [{ view: { ...VIEW, width: -1 } }, 'no-answer'],
      [{ view: { ...VIEW, hidden: true } }, 'not-shown'],
      [{ open: () => Promise.resolve({ kind: 'refused' as const }) }, 'refused'],
    ] as const) {
      const at = bench(deps);
      await at.shots.save(TAB, PLAIN, null);
      expect(at.shots.of(TAB)).toEqual({ kind: 'failed', why });
      expect(at.open()).toBe(0);
    }
  });

  it('[F12] a picture that can’t be read, or a worker that crashes, ends it', async () => {
    const odd = bench({
      capture: () => Promise.resolve({ kind: 'taken', picture: 'data:image/png;base64,AAAA' }),
    });
    await odd.shots.save(TAB, PLAIN, null);
    expect(odd.shots.of(TAB)).toEqual({ kind: 'failed', why: 'failed' });
    const crash = bench({
      startWorker: () =>
        new Worker(URL.createObjectURL(new Blob(['throw new Error("gone")'])), { type: 'module' }),
    });
    await crash.shots.save(TAB, PLAIN, null);
    expect(crash.shots.of(TAB)).toEqual({ kind: 'failed', why: 'failed' });
  });

  it('[F12] [D87] one picture at a time for all windows, with a pause after each', async () => {
    let taking = 0;
    let most = 0;
    const capture = async (): Promise<Capture> => {
      taking += 1;
      most = Math.max(most, taking);
      const picture = await pictureOf();
      taking -= 1;
      return picture;
    };
    const one = bench({ capture });
    const other = bench({ capture });
    await Promise.all([
      one.shots.save(TAB, PLAIN, null),
      one.shots.save(TAB + 1, PLAIN, null),
      other.shots.save(TAB, PLAIN, null),
    ]);
    expect(most).toBe(1);
    expect([...one.waits, ...other.waits]).toEqual([550, 550, 550]);
  });

  it('[F12] a second click while one is taken does nothing; a closed tab is forgotten', async () => {
    const at = bench();
    await Promise.all([at.shots.save(TAB, PLAIN, null), at.shots.save(TAB, PLAIN, null)]);
    await at.shots.copy(TAB, PLAIN);
    expect(at.saved).toHaveLength(1);
    at.shots.forget(TAB);
    expect(at.shots.of(TAB)).toBeNull();
  });
});
