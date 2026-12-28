// What a screenshot is made of and into (SRS F12; docs/DESIGN.md §10.1): the options, what the panel
// and the screenshot worker say to each other, and how the caption strip's text is broken into lines.
import { CANVAS_AREA_MAX, SHOT_PART_ROWS } from '../../shared/limits';
import type { FarFile } from '../../shared/full-width';
import type { Settings } from '../settings/schema';
import type { PixelBox } from './frame';

export interface PictureRules {
  format: 'png' | 'jpeg';
  /** One pixel for each of the page's, on a display that has more. */
  oneX: boolean;
}

/** One worker for each screenshot: `start`, a `piece` for each screen, then `finish`. */
export type PictureRequest =
  | {
      kind: 'start';
      rules: PictureRules;
      /** The strip above the picture: the page's address, and when it was taken. */
      caption: readonly [address: string, time: string] | null;
      /** Pixels of Chrome's picture for each of the page's. */
      scale: number;
      /** How many rows it will have, as far as is known: it may become more, or less. */
      rows: number;
    }
  /** `frame`: Chrome's picture of the window, as a `data:` address. `box`: what of it goes below. */
  | { kind: 'piece'; frame: string; box: PixelBox }
  | { kind: 'finish' };

export interface PicturePart {
  /** `FarFile`: made in the offscreen document, with the panel closed (§10.5, D65). */
  file: Blob | FarFile;
  width: number;
  height: number;
  /** Nothing follows it. */
  last: boolean;
}

export type PictureAnswer =
  /** The piece is in. */
  | { kind: 'added' }
  /** A file is finished: it is as high as one may be, or the last. */
  | ({ kind: 'part' } & PicturePart)
  | { kind: 'failed' };

/** How many rows go into one file, for a picture so many pixels wide (F12 "Memory and length"). */
export const rowsInPart = (width: number): number =>
  Math.max(1, Math.min(SHOT_PART_ROWS, Math.floor(CANVAS_AREA_MAX / width)));

export const pictureRules = (
  settings: Pick<Settings, 'screenshotFormat' | 'oneXSize'>,
): PictureRules => ({
  format: settings.screenshotFormat === 'jpg' ? 'jpeg' : 'png',
  oneX: settings.oneXSize,
});

/** Broken where the room ends: an address has no spaces. The last line allowed ends with `…`. */
export function captionLines(
  text: string,
  room: number,
  most: number,
  widthOf: (text: string) => number,
): string[] {
  const letters = [...text];
  const lines: string[] = [];
  let at = 0;
  while (at < letters.length) {
    const last = lines.length === most - 1;
    // The most letters that fit, found by halving. At least one, however narrow the page.
    let fits = 1;
    let over = letters.length - at + 1;
    while (over - fits > 1) {
      const middle = (fits + over) >> 1;
      const line = letters.slice(at, at + middle).join('');
      const cut = last && at + middle < letters.length;
      if (widthOf(cut ? `${line}…` : line) <= room) fits = middle;
      else over = middle;
    }
    const line = letters.slice(at, at + fits).join('');
    at += fits;
    if (last) return [...lines, at < letters.length ? `${line}…` : line];
    lines.push(line);
  }
  return lines;
}
