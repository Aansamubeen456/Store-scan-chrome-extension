// The screenshot worker (docs/DESIGN.md §4.5, §10.1): lays the pieces of Chrome's pictures one below
// another, and makes files of them — at the page's own size if asked, with the caption strip if asked.
// A picture higher than a file may be becomes several, each handed over as soon as it is full, so all
// of a long page is never in memory at once (F12 "Memory and length").
import { withDensity } from '../core/shots/density';
import {
  captionLines,
  rowsInPart,
  type PictureAnswer,
  type PictureRequest,
} from '../core/shots/picture';
import { MIME_TYPES } from '../core/images/type';
import { SCREENSHOT_QUALITY } from '../shared/limits';

type Order = Extract<PictureRequest, { kind: 'start' }>;
type Piece = Extract<PictureRequest, { kind: 'piece' }>;
type Pen = OffscreenCanvasRenderingContext2D;

/** In the page's pixels. */
const CAPTION = { font: 12, line: 18, edge: 8, addressLines: 4 };

interface Strip {
  lines: string[];
  height: number;
  draw(pen: Pen, width: number): void;
}

function stripFor(caption: Order['caption'], width: number, scale: number): Strip {
  if (caption === null) return { lines: [], height: 0, draw: () => undefined };
  const [address, time] = caption;
  const { font, line, edge, addressLines } = CAPTION;
  const style = `${font * scale}px system-ui, sans-serif`;
  const pen = new OffscreenCanvas(1, 1).getContext('2d');
  if (pen === null) throw new Error('no canvas');
  pen.font = style;
  const room = width - 2 * edge * scale;
  const widthOf = (text: string): number => pen.measureText(text).width;
  const lines = [
    ...captionLines(address, room, addressLines, widthOf),
    ...captionLines(time, room, 1, widthOf),
  ];
  const height = Math.round((lines.length * line + 2 * edge) * scale);
  return {
    lines,
    height,
    draw(target, whole) {
      target.fillStyle = '#ffffff';
      target.fillRect(0, 0, whole, height);
      target.fillStyle = '#d0d7de';
      const rule = Math.max(1, Math.round(scale));
      target.fillRect(0, height - rule, whole, rule);
      target.fillStyle = '#1f2328';
      target.font = style;
      target.textBaseline = 'middle';
      for (const [n, text] of lines.entries()) {
        target.fillText(text, edge * scale, (edge + (n + 0.5) * line) * scale);
      }
    },
  };
}

/** Kept out of the graphics card: the picture is read back at once. */
function penOn(canvas: OffscreenCanvas): Pen {
  const pen = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (pen === null) throw new Error('no canvas');
  return pen;
}

const answer = (message: PictureAnswer): void => self.postMessage(message);

class Picture {
  /** The file being made; null until something goes into it. */
  private sheet: OffscreenCanvas | null = null;
  private rows = 0;
  private toCome: number;
  private isFirst = true;

  constructor(private readonly order: Order) {
    this.toCome = order.rows;
  }

  async add({ frame, box }: Piece): Promise<void> {
    const picture = await createImageBitmap(await (await fetch(frame)).blob());
    const most = rowsInPart(box.width);
    let done = 0;
    while (done < box.height) {
      // Only now is it known that it isn't the last.
      if (this.rows === most) await this.close(false);
      const height = Math.min(box.height - done, most - this.rows);
      const pen = penOn(this.sheetFor(box.width, this.rows + height, most));
      const { rows } = this;
      pen.drawImage(picture, box.x, box.y + done, box.width, height, 0, rows, box.width, height);
      this.rows += height;
      done += height;
    }
    this.toCome = Math.max(0, this.toCome - box.height);
    picture.close();
  }

  /** Hands over the file as it is. */
  async close(last: boolean): Promise<void> {
    const { sheet, rows, order } = this;
    if (sheet === null) throw new Error('nothing in it');
    const { rules, caption, scale } = order;
    // Never larger than it is: a page zoomed out has fewer pixels than it counts.
    const by = rules.oneX && scale > 1 ? 1 / scale : 1;
    const width = Math.max(1, Math.round(sheet.width * by));
    const height = Math.max(1, Math.round(rows * by));
    const strip = stripFor(this.isFirst ? caption : null, width, scale * by);
    let whole = sheet;
    if (by !== 1 || strip.height > 0 || rows !== sheet.height) {
      whole = new OffscreenCanvas(width, strip.height + height);
      const pen = penOn(whole);
      strip.draw(pen, width);
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(sheet, 0, 0, sheet.width, rows, 0, strip.height, width, height);
    }
    this.sheet = null;
    this.rows = 0;
    this.isFirst = false;
    const type = MIME_TYPES[rules.format];
    const written = await whole.convertToBlob({ type, quality: SCREENSHOT_QUALITY / 100 });
    if (written.type !== type) throw new Error('not written');
    const bytes = new Uint8Array(await written.arrayBuffer());
    const file = new Blob(withDensity(bytes, rules.format, scale * by), { type });
    answer({ kind: 'part', file, width, height: strip.height + height, last });
  }

  /** A canvas with room for so many rows: of the size the picture will need, as far as is known. */
  private sheetFor(width: number, rows: number, most: number): OffscreenCanvas {
    const { sheet } = this;
    if (sheet !== null && sheet.height >= rows) return sheet;
    const wanted = sheet === null ? this.toCome : 2 * sheet.height;
    const larger = new OffscreenCanvas(width, Math.min(most, Math.max(rows, wanted)));
    if (sheet !== null) penOn(larger).drawImage(sheet, 0, 0);
    this.sheet = larger;
    return larger;
  }
}

let picture: Picture | null = null;
let queue = Promise.resolve();

async function handle(request: PictureRequest): Promise<void> {
  if (request.kind === 'start') {
    picture = new Picture(request);
    return;
  }
  if (picture === null) throw new Error('not started');
  if (request.kind === 'finish') return picture.close(true);
  await picture.add(request);
  answer({ kind: 'added' });
}

self.addEventListener('message', (event: MessageEvent<PictureRequest>) => {
  queue = queue.then(() => handle(event.data)).catch(() => answer({ kind: 'failed' }));
});
