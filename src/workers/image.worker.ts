// The image worker (docs/DESIGN.md §4.5, §9.5; D9, D24): decodes one image, shrinks it if asked,
// and writes it as JPEG, PNG or WebP. Animated images are recognised here and left alone.
import {
  fitWithin,
  type ConvertAnswer,
  type ConvertOrder,
  type ConvertRequest,
} from '../core/images/convert';
import { imageSize, type ImageSize } from '../core/images/size';
import { MIME_TYPES } from '../core/images/type';

interface Decoded extends ImageSize {
  picture: VideoFrame | ImageBitmap;
}

/** Null for an animated image. Both ways turn a photo as its file says (V384). */
async function decode({ bytes, order }: ConvertRequest): Promise<Decoded | null> {
  const type = MIME_TYPES[order.from];
  // Icons are the one type `createImageBitmap` reads and `ImageDecoder` doesn't.
  if (!(await ImageDecoder.isTypeSupported(type))) {
    const picture = await createImageBitmap(new Blob([bytes], { type }));
    return { picture, width: picture.width, height: picture.height };
  }
  const decoder = new ImageDecoder({ data: bytes, type });
  try {
    // Before this, Chrome names no track at all, and an animated image would pass for a still one.
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (track === null) throw new Error('no picture');
    // Not the track's `animated`: Chrome says so of a GIF with a single frame too.
    if (track.frameCount > 1) return null;
    const { image } = await decoder.decode();
    return { picture: image, width: image.displayWidth, height: image.displayHeight };
  } finally {
    decoder.close();
  }
}

/**
 * Null when Chrome can't draw or write one this large. The new file's own header is asked: Chrome
 * cuts a WebP off at 16,383 pixels and says nothing (V386).
 */
async function write(
  picture: Decoded['picture'],
  { width, height }: ImageSize,
  { to, quality, background }: ConvertOrder,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const type = MIME_TYPES[to];
  try {
    const canvas = new OffscreenCanvas(width, height);
    // Kept out of the graphics card: the picture is read back at once.
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) return null;
    if (to === 'jpeg') {
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
    }
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, width, height);
    // Before writing, which takes as much memory again.
    picture.close();
    const file = await canvas.convertToBlob({ type, quality: quality / 100 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const written = file.type === type ? imageSize(bytes, to) : null;
    return written?.width === width && written.height === height ? bytes : null;
  } catch {
    return null;
  }
}

async function convert(request: ConvertRequest): Promise<ConvertAnswer> {
  let decoded: Decoded | null;
  try {
    decoded = await decode(request);
  } catch {
    return { kind: 'kept', reason: 'unreadable' };
  }
  if (decoded === null) return { kind: 'kept', reason: 'animated' };
  const { picture, width, height } = decoded;
  const size = fitWithin({ width, height }, request.order.maxSide);
  const bytes = await write(picture, size, request.order);
  picture.close();
  if (bytes === null) return { kind: 'kept', reason: 'too-large-to-convert' };
  return { kind: 'converted', bytes, was: { width, height }, ...size };
}

self.addEventListener('message', (event: MessageEvent<ConvertRequest>) => {
  void convert(event.data).then((answer) =>
    self.postMessage(answer, {
      transfer: answer.kind === 'converted' ? [answer.bytes.buffer] : [],
    }),
  );
});
