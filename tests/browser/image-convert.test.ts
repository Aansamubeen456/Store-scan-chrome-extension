// The image worker with Chrome's own decoders and encoders (SRS F9, F11; docs/DESIGN.md §9.5; D9,
// D24, D34, D50): real files of every type go in, and what comes out is decoded again and looked at.
import { afterEach, describe, expect, it } from 'vitest';
import { ImageConverters } from '../../src/app/convert';
import type {
  Conversion,
  ConvertAnswer,
  ConvertOrder,
  WrittenType,
} from '../../src/core/images/convert';
import { typeFromBytes, type ImageType } from '../../src/core/images/type';
import { SAMPLES } from '../samples/images';

const converters = new ImageConverters();
afterEach(() => converters.drop());
const never = new AbortController().signal;

const order = (
  bytes: Uint8Array,
  to: WrittenType,
  some: Partial<ConvertOrder> = {},
  decoded = 38_400,
): Extract<Conversion, { kind: 'order' }> => ({
  kind: 'order',
  order: {
    from: typeFromBytes(bytes) as ImageType,
    to,
    maxSide: 0,
    quality: 90,
    background: '#ffffff',
    ...some,
  },
  decoded,
});

type Converted = Extract<ConvertAnswer, { kind: 'converted' }>;

async function converted(
  bytes: Uint8Array<ArrayBuffer>,
  to: WrittenType,
  some?: Partial<ConvertOrder>,
): Promise<Converted> {
  const answer = await converters.convert(bytes, order(bytes, to, some), never);
  if (answer?.kind !== 'converted') throw new Error(`not converted: ${JSON.stringify(answer)}`);
  return answer;
}

type Colour = 'red' | 'green' | 'blue' | 'clear' | 'white' | 'yellow' | 'other';

const COLOURS: [Colour, number[]][] = [
  ['red', [200, 30, 30, 255]],
  ['green', [20, 160, 40, 255]],
  ['blue', [30, 60, 200, 255]],
  ['clear', [0, 0, 0, 0]],
  ['white', [255, 255, 255, 255]],
  ['yellow', [255, 204, 0, 255]],
];

/** The colours of a file's four corners, top left first, as Chrome shows it. */
async function corners(bytes: Uint8Array<ArrayBuffer>): Promise<Colour[]> {
  const picture = await createImageBitmap(new Blob([bytes]));
  const { width, height } = picture;
  const context = new OffscreenCanvas(width, height).getContext('2d');
  context?.drawImage(picture, 0, 0);
  const at = (x: number, y: number): Colour => {
    const pixel = context?.getImageData(Math.floor(x), Math.floor(y), 1, 1).data ?? [];
    const near = COLOURS.find(([, wanted]) =>
      wanted.every((value, i) => Math.abs(value - (pixel[i] ?? -99)) <= 12),
    );
    return near?.[0] ?? 'other';
  };
  const [left, right, top, bottom] = [width / 8, (width * 7) / 8, height / 8, (height * 7) / 8];
  return [at(left, top), at(right, top), at(left, bottom), at(right, bottom)];
}

const FOUR: Colour[] = ['green', 'red', 'red', 'blue'];

describe('converting (F11)', () => {
  it('[F11] [D9] [D24] every type Chrome reads becomes a JPEG, a PNG or a WebP', async () => {
    const { jpeg, png, gif, lossyWebp, losslessWebp, avif, bmp, ico } = SAMPLES;
    for (const sample of [jpeg, png, gif, lossyWebp, losslessWebp, avif, bmp, ico]) {
      for (const to of ['jpeg', 'png', 'webp'] as const) {
        const { bytes, was, width, height } = await converted(sample, to);
        expect(typeFromBytes(bytes)).toBe(to);
        expect({ width, height }).toEqual(was);
        // A GIF's few colours were chosen when the sample was made: close, but not these.
        if (sample !== gif) expect(await corners(bytes)).toEqual(FOUR);
      }
    }
  });

  it('[F9] [F9-acceptance] [F11] a transparent image shows the chosen background as a JPEG, never black', async () => {
    for (const sample of [SAMPLES.clearPng, SAMPLES.clearWebp]) {
      const white = await converted(sample, 'jpeg');
      expect(await corners(white.bytes)).toEqual(['white', 'red', 'red', 'blue']);
      const yellow = await converted(sample, 'jpeg', { background: '#ffcc00', maxSide: 60 });
      expect(await corners(yellow.bytes)).toEqual(['yellow', 'red', 'red', 'blue']);
      for (const to of ['png', 'webp'] as const) {
        const { bytes } = await converted(sample, to, { background: '#ffcc00' });
        expect(await corners(bytes)).toEqual(['clear', 'red', 'red', 'blue']);
      }
    }
  });

  it('[F11] shrinks to the longest side asked for, and never enlarges', async () => {
    const half = await converted(SAMPLES.jpeg, 'jpeg', { maxSide: 60 });
    expect(half).toMatchObject({ width: 60, height: 40, was: { width: 120, height: 80 } });
    const seen = await createImageBitmap(new Blob([half.bytes]));
    expect([seen.width, seen.height]).toEqual([60, 40]);
    expect(await corners(half.bytes)).toEqual(FOUR);
    expect(await converted(SAMPLES.png, 'webp', { maxSide: 5000 })).toMatchObject({
      width: 120,
      height: 80,
    });
  });

  it('[F11] a photo its file turns stays the right way up without that note', async () => {
    const upright = await converted(SAMPLES.rotatedJpeg, 'png', { maxSide: 60 });
    // Turned a quarter to the right: its left side is at the top now.
    expect(upright).toMatchObject({ width: 40, height: 60, was: { width: 80, height: 120 } });
    expect(await corners(upright.bytes)).toEqual(['red', 'green', 'blue', 'red']);
  });

  it('[F11] a lower quality makes a smaller file; 100 keeps every pixel in a WebP', async () => {
    const noise = new OffscreenCanvas(200, 200);
    const context = noise.getContext('2d');
    const pixels = context?.createImageData(200, 200);
    if (!context || !pixels) throw new Error('no canvas');
    crypto.getRandomValues(pixels.data.subarray(0, 60_000));
    for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = 255;
    context.putImageData(pixels, 0, 0);
    const png = new Uint8Array(await (await noise.convertToBlob()).arrayBuffer());
    const low = await converted(png, 'webp', { quality: 50 });
    const high = await converted(png, 'webp', { quality: 90 });
    expect(low.bytes.length).toBeLessThan(high.bytes.length * 0.8);
    const whole = await converted(png, 'webp', { quality: 100 });
    context.drawImage(await createImageBitmap(new Blob([whole.bytes])), 0, 0);
    expect(context.getImageData(0, 0, 200, 200).data).toEqual(pixels.data);
  });
});

describe('what is left as it came (F11, P2)', () => {
  const kept = async (
    bytes: Uint8Array<ArrayBuffer>,
    to: WrittenType,
    some?: Partial<ConvertOrder>,
  ): Promise<unknown> => {
    const answer = await converters.convert(bytes, order(bytes, to, some), never);
    return answer?.kind === 'kept' ? answer.reason : answer?.kind;
  };

  it('[F11] [D24] animated GIF, WebP, PNG and AVIF, but not a GIF that stands still', async () => {
    for (const moving of [
      SAMPLES.movingGif,
      SAMPLES.movingWebp,
      SAMPLES.movingPng,
      SAMPLES.movingAvif,
    ]) {
      expect(await kept(moving, 'jpeg')).toBe('animated');
    }
    expect(await kept(SAMPLES.gif, 'jpeg')).toBe('converted');
  });

  it('[F11] a damaged file, and a type Chrome doesn’t read', async () => {
    expect(await kept(SAMPLES.jpeg.slice(0, 700), 'png')).toBe('unreadable');
    expect(await kept(SAMPLES.png.slice(0, 60), 'jpeg')).toBe('unreadable');
    expect(await kept(SAMPLES.tiff, 'jpeg')).toBe('unreadable');
  });

  it('[F11] an image with a side longer than a WebP can have', async () => {
    const long = new OffscreenCanvas(16_400, 4);
    long.getContext('2d')?.fillRect(0, 0, 9, 4);
    const png = new Uint8Array(await (await long.convertToBlob()).arrayBuffer());
    expect(await kept(png, 'webp')).toBe('too-large-to-convert');
    expect(await kept(png, 'jpeg')).toBe('converted');
    expect(await kept(png, 'webp', { maxSide: 8_000 })).toBe('converted');
  });
});

describe('the image workers (DESIGN §4.5, D34)', () => {
  /** Counts workers started and ended; `script` stands in for the real one. */
  function counted(script?: string) {
    const started: Worker[] = [];
    const count = { ended: 0 };
    const start = (): Worker => {
      const worker =
        script === undefined
          ? new Worker(new URL('../../src/workers/image.worker.ts', import.meta.url), {
              type: 'module',
            })
          : new Worker(URL.createObjectURL(new Blob([script])));
      const end = worker.terminate.bind(worker);
      worker.terminate = () => {
        count.ended += 1;
        end();
      };
      started.push(worker);
      return worker;
    };
    return { started, count, start };
  }

  it('[D34] never more than two, used again for the next image, and ended when none is left', async () => {
    const { started, count, start } = counted();
    const pool = new ImageConverters(start);
    const { png } = SAMPLES;
    const answers = await Promise.all(
      Array.from({ length: 9 }, () => pool.convert(png, order(png, 'jpeg'), never)),
    );
    expect(answers.every((answer) => answer?.kind === 'converted')).toBe(true);
    expect(started).toHaveLength(2);
    expect(count.ended).toBe(0);
    pool.drop();
    expect(count.ended).toBe(2);
    // The bytes were copied to the worker, so they are all still here.
    expect(png.length).toBeGreaterThan(0);
  });

  it('[D50] a very large image is converted alone, in its turn', async () => {
    const { started, start } = counted(
      'onmessage = () => setTimeout(() => postMessage({ kind: "kept", reason: "animated" }), 30);',
    );
    let now = 0;
    let most = 0;
    const pool = new ImageConverters(() => {
      const worker = start();
      worker.addEventListener('message', () => (now -= 1));
      const post = worker.postMessage.bind(worker);
      worker.postMessage = (message: unknown) => {
        now += 1;
        most = Math.max(most, now);
        post(message);
      };
      return worker;
    });
    const { png } = SAMPLES;
    const convert = (decoded: number) => pool.convert(png, order(png, 'jpeg', {}, decoded), never);
    await Promise.all([convert(100_000_000), convert(100_000_000), convert(100_000_000)]);
    expect(most).toBe(1);
    await Promise.all([convert(80_000_000), convert(80_000_000), convert(80_000_000)]);
    expect(most).toBe(2);
    expect(started.length).toBeLessThanOrEqual(2);
    pool.drop();
  });

  it('[D50] one that crashes is replaced, and its image is kept as it came', async () => {
    const { started, count, start } = counted('onmessage = () => { throw new Error("x"); };');
    const pool = new ImageConverters(start);
    const { png } = SAMPLES;
    for (let n = 1; n <= 3; n += 1) {
      expect(await pool.convert(png, order(png, 'jpeg'), never)).toEqual({
        kind: 'kept',
        reason: 'convert-failed',
      });
      expect([started.length, count.ended]).toEqual([n, n]);
    }
  });

  it('[F11] stopping the job ends an image in work at once, and those waiting', async () => {
    const { count, start } = counted('onmessage = () => {};');
    const pool = new ImageConverters(start);
    const stop = new AbortController();
    const { png } = SAMPLES;
    const waiting = [1, 2, 3].map(() => pool.convert(png, order(png, 'jpeg'), stop.signal));
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop.abort();
    expect(await Promise.all(waiting)).toEqual([null, null, null]);
    expect(count.ended).toBe(2);
  });
});
