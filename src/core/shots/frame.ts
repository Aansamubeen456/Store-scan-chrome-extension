// A screenshot's frame (SRS F12 "Scale", "Capture width"; docs/DESIGN.md §10.2): what the page says of
// its own window, and which part of Chrome's picture shows the page rather than its scrollbars. Sizes
// of the page are in its own pixels, which are not the picture's: how many of those go to one is
// measured, never assumed.

/** The page's window, as its helper measured it just before the picture. */
export interface PageView {
  /** As the page is laid out: what its styles go by. */
  width: number;
  height: number;
  /** Without the scrollbars, and where that begins: a page may keep room for one on its left too. */
  left: number;
  contentWidth: number;
  contentHeight: number;
  /** Pinched larger with two fingers: 1 when it isn't. */
  pinch: number;
  /** The page's own word on its scale (`devicePixelRatio`): believed only if the picture bears it out. */
  ratio: number;
}

export interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Frame extends PixelBox {
  /** Pixels of the picture for each of the page's. */
  scale: number;
}

const SIDE_MAX = 100_000;

const sizeIn = (value: unknown, least: number): number | null =>
  typeof value === 'number' && value >= least && value <= SIDE_MAX ? value : null;

/** Page data: null when it can't be a window's size. */
export function readView(fields: Readonly<Record<string, unknown>>): PageView | null {
  const width = sizeIn(fields['width'], 1);
  const height = sizeIn(fields['height'], 1);
  const left = sizeIn(fields['left'], 0);
  const contentWidth = sizeIn(fields['contentWidth'], 1);
  const contentHeight = sizeIn(fields['contentHeight'], 1);
  const { pinch, ratio } = fields;
  if (width === null || height === null || left === null) return null;
  if (contentWidth === null || contentHeight === null) return null;
  if (typeof pinch !== 'number' || !(pinch > 0) || pinch > 100) return null;
  if (typeof ratio !== 'number' || !(ratio > 0) || ratio > 100) return null;
  return { width, height, left, contentWidth, contentHeight, pinch, ratio };
}

/**
 * A window's width comes in whole pixels, so at 150 % what is measured is off by up to a thousandth:
 * enough to move one frame of a long page against the next. The page's own ratio is exact.
 */
function scaleOf(pictureWidth: number, { width, pinch, ratio }: PageView): number {
  const agrees = Math.abs(pictureWidth - width * ratio) <= Math.max(1, ratio);
  return (agrees ? ratio : pictureWidth / width) * pinch;
}

/** The part of a picture to keep. */
export function frameOf(picture: { width: number; height: number }, view: PageView): Frame {
  const scale = scaleOf(picture.width, view);
  // Pinched, the picture shows a part of the window, and where its scrollbars are isn't known.
  if (view.pinch !== 1) return { x: 0, y: 0, ...sizeOf(picture), scale };
  const x = Math.min(picture.width - 1, Math.ceil(view.left * scale));
  // Rounded down: half a pixel of scrollbar would be a line along the edge.
  const side = (length: number, most: number): number =>
    Math.max(1, Math.min(most, Math.floor(length * scale + 0.01)));
  return {
    x,
    y: 0,
    width: side(view.contentWidth, picture.width - x),
    height: side(view.contentHeight, picture.height),
    scale,
  };
}

/**
 * A box of the page's in the part of the picture that is kept, never outside it. Its edges are rounded
 * as Chrome rounds them when it draws one.
 */
export function boxIn({ x, y, width, height }: PixelBox, frame: Frame): PixelBox {
  const { scale } = frame;
  const rightmost = frame.x + frame.width;
  const lowest = frame.y + frame.height;
  const edge = (at: number, least: number, most: number): number =>
    Math.min(most, Math.max(least, Math.round(at * scale)));
  const left = edge(x, frame.x, rightmost - 1);
  const top = edge(y, frame.y, lowest - 1);
  return {
    x: left,
    y: top,
    width: edge(x + width, left + 1, rightmost) - left,
    height: edge(y + height, top + 1, lowest) - top,
  };
}

/** The part of the window that the user drew, as the page's helper says it is now; null without one. */
export function readPart(fields: Readonly<Record<string, unknown>>): PixelBox | null {
  const x = sizeIn(fields['partLeft'], 0);
  const y = sizeIn(fields['partTop'], 0);
  const width = sizeIn(fields['partWidth'], 1);
  const height = sizeIn(fields['partHeight'], 1);
  return x === null || y === null || width === null || height === null
    ? null
    : { x, y, width, height };
}

const sizeOf = ({ width, height }: { width: number; height: number }) => ({ width, height });
