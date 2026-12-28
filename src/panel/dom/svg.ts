// SVG drawings made safe (SRS F10 "SVG safety"; docs/DESIGN.md §11.3, D6). A drawing opened from the
// disk can run scripts and ask for outside files, so every one is cleaned before it is saved or
// shown — and it is only ever shown through an `<img>`, where no script runs:
// - one that declares entities is refused before it is read: they can grow without end;
// - DOMPurify's SVG profile keeps what draws; scripts, foreign content and animations go;
// - links stay only when they point inside the drawing, or are a picture written into it.
import DOMPurify from 'dompurify';
import { iconOf, type CleanedSvg, type DrawOrder } from '../../app/drawings';
import type { ImageSize } from '../../core/images/size';
import { MIME_TYPES } from '../../core/images/type';
import { SVG_PARTS_MAX } from '../../shared/limits';

const SVG = 'http://www.w3.org/2000/svg';
/** Its own instance: the hooks for descriptions (`sanitize.ts`) don't belong here. */
const purify = DOMPurify(window);

/** A picture written into the drawing. Another drawing isn't let in: it wouldn't be cleaned. */
const DATA_PICTURE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,/i;
/** Anything in a style that could name an outside file, or hide that it does. */
const OUTSIDE = /url\((?!\s*["']?#)|@import|@font-face|image-set|\\|src\s*\(/i;

purify.addHook('uponSanitizeElement', (node) => {
  // The rules inside a drawing colour it; one that reaches outside goes as a whole.
  if (node.nodeName.toLowerCase() === 'style' && OUTSIDE.test(node.textContent ?? '')) {
    node.textContent = '';
  }
});

purify.addHook('afterSanitizeAttributes', (node) => {
  for (const { name, value } of Array.from(node.attributes)) {
    const isLink = name === 'href' || name.endsWith(':href') || name === 'src';
    const inside =
      value.startsWith('#') || (node.localName === 'image' && DATA_PICTURE.test(value));
    if (isLink ? !inside : OUTSIDE.test(value) || /^on/i.test(name)) node.removeAttribute(name);
  }
  // Could put a link back once the file is open.
  if (/^(href|xlink:href|on)/i.test(node.getAttribute('attributeName') ?? '')) node.remove();
});

const linkOf = (element: Element): string =>
  element.getAttribute('href') ?? element.getAttribute('xlink:href') ?? '';

/**
 * Elements to draw, those pointed at counted each time: a small file can ask for the same part a
 * billion times by pointing at parts that point at parts.
 */
function drawnParts(root: Element): number {
  const known = new Map<Element, number>();
  const byId = new Map(Array.from(root.querySelectorAll('[id]'), (one) => [one.id, one]));
  const count = (element: Element): number => {
    const before = known.get(element);
    if (before !== undefined) return before;
    // Pointing at itself draws nothing.
    known.set(element, 0);
    let n = 1;
    for (const child of element.children) n += count(child);
    const target = element.localName === 'use' ? byId.get(linkOf(element).slice(1)) : undefined;
    if (target !== undefined) n += count(target);
    known.set(element, n);
    return n;
  };
  try {
    return count(root);
  } catch {
    // Nested deeper than a script can follow.
    return Infinity;
  }
}

function parse(text: string): Element | null {
  const { documentElement: root } = new DOMParser().parseFromString(text, 'image/svg+xml');
  const broken = root.getElementsByTagName('parsererror').length > 0;
  return !broken && root.localName === 'svg' && root.namespaceURI === SVG ? root : null;
}

const lengthOf = (element: Element, name: string): number | null => {
  // Pixels only: a share of the page, or a unit of paper, is no size on a screen.
  const found = /^\s*(\d*\.?\d+)(px)?\s*$/.exec(element.getAttribute(name) ?? '');
  const n = Number(found?.[1] ?? 0);
  return n > 0 ? n : null;
};

/** The size a drawing gives itself, and its shape. */
function sizeOf(root: Element): { size: ImageSize | null; ratio: number } {
  const [, , w = 0, h = 0] = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const boxRatio = w > 0 && h > 0 ? h / w : null;
  const width = lengthOf(root, 'width');
  const height = lengthOf(root, 'height');
  if (width !== null && height !== null) return { size: { width, height }, ratio: height / width };
  const ratio = boxRatio ?? 1;
  if (width !== null) return { size: { width, height: width * ratio }, ratio };
  if (height !== null) return { size: { width: height / ratio, height }, ratio };
  return { size: null, ratio };
}

/** The size a drawing gives itself; null when it gives none, or isn't one. */
export function drawingSize(text: string): ImageSize | null {
  if (/<!ENTITY/i.test(text)) return null;
  const root = parse(text);
  const size = root === null ? null : sizeOf(root).size;
  return size === null
    ? null
    : { width: Math.max(1, Math.round(size.width)), height: Math.max(1, Math.round(size.height)) };
}

export function cleanSvg(text: string, icon?: string): CleanedSvg {
  if (/<!ENTITY/i.test(text)) return { kind: 'refused', reason: 'svg-entities' };
  const file = parse(text);
  const root = file === null || icon === undefined ? file : iconOf(file, icon);
  if (root === null) return { kind: 'refused', reason: 'svg-unreadable' };
  const cleaned = purify.sanitize(root, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['use'],
    FORBID_TAGS: ['script', 'foreignObject', 'a'],
    RETURN_DOM: true,
  });
  const svg = cleaned?.querySelector('svg') ?? null;
  if (svg === null) return { kind: 'refused', reason: 'svg-unreadable' };
  if (drawnParts(svg) > SVG_PARTS_MAX) return { kind: 'refused', reason: 'svg-too-large' };
  // The element alone: what came before it — a style sheet's address, say — is gone with the file.
  const clean = new XMLSerializer().serializeToString(svg);
  return { kind: 'clean', text: clean, ...sizeOf(svg) };
}

/** Draws a cleaned drawing onto a canvas and writes it as a picture (F11 "SVG → PNG", D24). */
export async function drawSvg(
  text: string,
  { to, width, height, quality, background }: DrawOrder,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const root = parse(text);
  if (root === null) return null;
  // Said in the drawing itself, or Chrome makes up a size of its own for it.
  if (!root.hasAttribute('viewBox')) {
    const { size } = sizeOf(root);
    if (size !== null) root.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
  }
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  const file = new Blob([new XMLSerializer().serializeToString(root)], { type: MIME_TYPES.svg });
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image(width, height);
    picture.src = url;
    await picture.decode();
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (context === null) return null;
    if (to === 'jpeg') {
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(picture, 0, 0, width, height);
    const type = MIME_TYPES[to];
    const written = await canvas.convertToBlob({ type, quality: quality / 100 });
    return written.type === type ? new Uint8Array(await written.arrayBuffer()) : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
