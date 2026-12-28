// SVG drawings as the image jobs need them (SRS F10 "SVG safety", F11; docs/DESIGN.md §9.5, §11.3).
// The panel does the work, because only it has a document to read them with (`panel/dom/svg.ts`).
import type { ConvertRules, WrittenType } from '../core/images/convert';
import type { ImageSize } from '../core/images/size';
import { DRAWING_WIDTH, IMAGE_DECODED_BYTES } from '../shared/limits';

export { iconOf } from '../inject/svg';

export type CleanedSvg =
  | {
      kind: 'clean';
      text: string;
      /** The size the drawing gives itself, if it does. */
      size: ImageSize | null;
      /** Height for a width of 1, from its own size or the area it is drawn in. */
      ratio: number;
    }
  /** `svg-entities`: it declares entities, which can be used to fill the memory. */
  | { kind: 'refused'; reason: 'svg-entities' | 'svg-unreadable' | 'svg-too-large' };

export interface DrawOrder extends ImageSize {
  to: WrittenType;
  quality: number;
  background: string;
}

export interface Drawings {
  /** `icon`: the id of the one drawing wanted from a file that holds many. */
  clean(text: string, icon?: string): CleanedSvg;
  /** Draws a cleaned one; null when Chrome can't. */
  draw(text: string, order: DrawOrder): Promise<Uint8Array<ArrayBuffer> | null>;
}

/**
 * The size a drawing is turned into a picture at (F11): its own, or 1,024 pixels wide when it has
 * none, and never larger than the longest side asked for. Null past the limit for one picture (D50).
 */
export function drawnSize(
  { size, ratio }: Pick<Extract<CleanedSvg, { kind: 'clean' }>, 'size' | 'ratio'>,
  { maxSide }: Pick<ConvertRules, 'maxSide'>,
): ImageSize | null {
  const own = size ?? { width: DRAWING_WIDTH, height: DRAWING_WIDTH * ratio };
  const longest = Math.max(own.width, own.height);
  const scale = maxSide > 0 && longest > maxSide ? maxSide / longest : 1;
  const drawn = {
    width: Math.max(1, Math.round(own.width * scale)),
    height: Math.max(1, Math.round(own.height * scale)),
  };
  return drawn.width * drawn.height * 4 > IMAGE_DECODED_BYTES ? null : drawn;
}
