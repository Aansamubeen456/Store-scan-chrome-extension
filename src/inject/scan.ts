// Every image on the page (SRS F10; docs/DESIGN.md §9.7). It only reads what the page already has: no
// request, no change, no click. The page is walked in short slices so that it stays quick to use,
// within a time budget, and the result says how much of it was covered. What it finds is page data:
// the panel checks all of it again (core/images/found.ts).
import {
  INLINE_IMAGE_MAX_BYTES,
  SCAN_ADDRESS_MAX,
  SCAN_BATCH_CHARS,
  SCAN_BATCH_IMAGES,
  SCAN_BUDGET_MS,
  SCAN_IMAGES_MAX,
  SCAN_INLINE_CHARS,
  SCAN_SLICE_MS,
  SVG_MAX_CHARS,
} from '../shared/limits';
import { parentOf, type Box } from './places';
import { complete } from './svg';

export type ScannedSource =
  'img' | 'lazy' | 'background' | 'poster' | 'svg' | 'sprite' | 'link' | 'icon' | 'meta';

/** One address of an image, with the size the page states for it or that it was loaded at. */
export interface ScannedAddress {
  url: string;
  width?: number;
  height?: number;
}

export interface ScannedImage {
  source: ScannedSource;
  /** The largest first (F10 "One entry per image"). None for a drawing in the page itself. */
  addresses: ScannedAddress[];
  /** The one the page has loaded, for a preview (B8); `sized`: its size is the file's own. */
  loaded?: string;
  sized?: true;
  /** On the page, but nowhere to be seen on it. */
  hidden: boolean;
  alt?: string;
  /** A drawing's text, and the size it gives itself. */
  svg?: string;
  width?: number;
  height?: number;
  /** Held by the page itself, and too large to hand over: its address is cut off. */
  tooLarge?: true;
}

export interface ScanCoverage {
  elements: number;
  total: number;
  /** What ended it: the whole page was seen, the time was up, or there were too many images. */
  ended: 'done' | 'time' | 'images';
  /** What can't be read: other pages shown inside this one, pictures drawn by scripts, and parts of
   * the page that are closed to everyone else. */
  frames: number;
  canvases: number;
  closed: number;
}

export interface ScanLimits {
  budgetMs: number;
  sliceMs: number;
  images: number;
  inlineChars: number;
}

const LIMITS: ScanLimits = {
  budgetMs: SCAN_BUDGET_MS,
  sliceMs: SCAN_SLICE_MS,
  images: SCAN_IMAGES_MAX,
  inlineChars: SCAN_INLINE_CHARS,
};

/** Base64 takes four letters for three bytes. */
const DATA_CHARS_MAX = Math.ceil((INLINE_IMAGE_MAX_BYTES * 4) / 3) + 200;
const ALT_MAX = 500;

const IMAGE_FILE = /\.(jpe?g|jfif|png|gif|webp|avif|svg|bmp|ico|tiff?|hei[cf])$/i;

/** Where scripts that load images late keep the address meanwhile (F10 "lazy attributes"). */
const LAZY = [
  'data-src',
  'data-lazy-src',
  'data-lazy',
  'data-original',
  'data-bg',
  'data-background',
  'data-background-image',
] as const;
const LAZY_SETS = ['data-srcset', 'data-lazy-srcset', 'data-bgset'] as const;

/** Never shows a background, or is read in another way. */
const NO_BACKGROUND: ReadonlySet<string> = new Set([
  'base',
  'br',
  'head',
  'link',
  'meta',
  'noscript',
  'option',
  'param',
  'picture',
  'script',
  'source',
  'style',
  'template',
  'title',
  'track',
]);

interface Candidate {
  text: string;
  width?: number;
  density?: number;
}

/** The addresses of a `srcset`, each with its width or density; an address may hold commas. */
export function readSrcset(text: string): Candidate[] {
  const found: Candidate[] = [];
  const address = /[\s,]*(\S+)/y;
  const descriptor = /([^,(]|\([^)]*\))*,?/y;
  for (let at = 0; at < text.length;) {
    address.lastIndex = at;
    const [, first] = address.exec(text) ?? [];
    if (first === undefined) break;
    at = address.lastIndex;
    const bare = first.replace(/,+$/, '');
    const one: Candidate = { text: bare };
    if (bare.length === first.length) {
      descriptor.lastIndex = at;
      const words = descriptor.exec(text)?.[0] ?? '';
      at = Math.max(at + 1, descriptor.lastIndex);
      const width = /(?:^|\s)(\d+)w(?=[\s,]|$)/.exec(words)?.[1];
      const density = /(?:^|\s)(\d*\.?\d+)x(?=[\s,]|$)/.exec(words)?.[1];
      if (width !== undefined) one.width = Number(width);
      else if (density !== undefined) one.density = Number(density);
    }
    if (bare !== '') found.push(one);
  }
  return found;
}

const unescaped = (text: string): string => text.replace(/\\(.)/g, '$1');

/**
 * The images a computed style names: one entry for each layer, and for an `image-set()` all its
 * densities. Chrome writes every address as `url("…")`, in full.
 */
export function readStyleImages(value: string): Candidate[][] {
  if (!value.includes('url(')) return [];
  const layers: Candidate[][] = [];
  const piece = /(-webkit-)?image-set\(|url\("((?:[^"\\]|\\.)*)"\)(?:\s+([\d.]+)(?:x|dppx))?|\)/g;
  let set: Candidate[] | null = null;
  for (const [whole, , address, density] of value.matchAll(piece)) {
    if (address === undefined) {
      set = whole === ')' ? null : [];
      if (set !== null) layers.push(set);
      continue;
    }
    const one: Candidate = { text: unescaped(address) };
    if (density !== undefined) one.density = Number(density);
    if (set === null) layers.push([one]);
    else set.push(one);
  }
  return layers.filter((layer) => layer.length > 0);
}

type Checked = { url: string; tooLarge?: true } | null;

/** An address as it is asked for; null for one that can't be an image's (F10 "untrusted"). */
function check(text: string, base: string): Checked {
  const raw = text.trim();
  if (/^data:/i.test(raw)) {
    if (!/^data:image\//i.test(raw)) return null;
    return raw.length > DATA_CHARS_MAX ? { url: raw.slice(0, 100), tooLarge: true } : { url: raw };
  }
  if (raw === '' || raw.length > SCAN_ADDRESS_MAX) return null;
  const url = URL.parse(raw, base);
  if (url === null || url.href.length > SCAN_ADDRESS_MAX) return null;
  return ['http:', 'https:', 'blob:'].includes(url.protocol) ? { url: url.href } : null;
}

const CUT: ReadonlySet<string> = new Set(['hidden', 'clip']);
const SCROLLS: ReadonlySet<string> = new Set(['auto', 'scroll']);

/**
 * Whether an element is nowhere to be seen on the page: not drawn, without a size, left of or above
 * the page, or cut off by something around it, like a carousel's other slides. Further down the page
 * is visible, and so is what the user can scroll to.
 */
export function isHidden(element: Element): boolean {
  if (!element.checkVisibility({ visibilityProperty: true })) return true;
  const { left, right, top, bottom } = element.getBoundingClientRect();
  if (right <= left || bottom <= top) return true;
  if (right + scrollX <= 0 || bottom + scrollY <= 0) return true;
  let box: Box = { left, right, top, bottom };
  for (let up = parentOf(element), n = 0; up !== null && n < 60; up = parentOf(up), n += 1) {
    if (up === document.body || up === document.documentElement) return false;
    const { overflowX, overflowY } = getComputedStyle(up);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const around = up.getBoundingClientRect();
    if (CUT.has(overflowX) && (box.right <= around.left || box.left >= around.right)) return true;
    if (CUT.has(overflowY) && (box.bottom <= around.top || box.top >= around.bottom)) return true;
    // Scrolled there it can be seen: from here on it is where the scrolling box is.
    if (SCROLLS.has(overflowX)) box = { ...box, left: around.left, right: around.right };
    if (SCROLLS.has(overflowY)) box = { ...box, top: around.top, bottom: around.bottom };
  }
  return false;
}

/** Parts of a drawing that show nothing by themselves. */
const UNSEEN: ReadonlySet<string> = new Set([
  'clipPath',
  'defs',
  'desc',
  'filter',
  'linearGradient',
  'marker',
  'mask',
  'metadata',
  'pattern',
  'radialGradient',
  'script',
  'style',
  'symbol',
  'title',
]);

/** A drawing as a text of its own; null for a mere store of icons other drawings point at. */
function drawingText(svg: SVGSVGElement): string | null {
  if (!Array.from(svg.children).some(({ localName }) => !UNSEEN.has(localName))) return null;
  // Into a document that is shown nowhere: a copy made in the page's own would load its pictures.
  const copy = document.implementation.createDocument(null, null).importNode(svg, true);
  const root = svg.getRootNode();
  complete(copy, (id) => {
    const inRoot = root instanceof ShadowRoot ? root.getElementById(id) : null;
    return inRoot ?? document.getElementById(id);
  });
  const { fill, stroke, color } = getComputedStyle(svg);
  // The page's style sheet colours most icons through these three; the file has no style sheet.
  const paint = { fill, stroke, color };
  for (const [name, value] of Object.entries(paint)) {
    const plain = name === 'stroke' ? 'none' : 'rgb(0, 0, 0)';
    if (value !== plain && !value.includes('url(') && !copy.hasAttribute(name)) {
      copy.setAttribute(name, value);
    }
  }
  if (!copy.hasAttribute('viewBox') && !copy.hasAttribute('width')) {
    const { width, height } = svg.getBoundingClientRect();
    if (width > 0 && height > 0) {
      copy.setAttribute('width', String(Math.round(width)));
      copy.setAttribute('height', String(Math.round(height)));
    }
  }
  copy.removeAttribute('class');
  return new XMLSerializer().serializeToString(copy);
}

/** The size a drawing states for itself, in pixels: any other unit depends on where it is shown. */
function statedSize(svg: Element): { width: number; height: number } | null {
  const [width, height] = ['width', 'height'].map((name) => {
    const text = /^\s*(\d*\.?\d+)(?:px)?\s*$/.exec(svg.getAttribute(name) ?? '')?.[1];
    return Math.round(Number(text ?? 0));
  });
  return width && height ? { width, height } : null;
}

/** The largest width an old theme names for an address written with `{width}` in it. */
function filledIn(text: string, element: Element): string {
  if (!text.includes('{width}')) return text;
  const widths = (element.getAttribute('data-widths') ?? '').match(/\d+/g)?.map(Number) ?? [];
  return text.replaceAll('{width}', String(widths.length === 0 ? 1024 : Math.max(...widths)));
}

const numberOf = (text: string | null | undefined): number | undefined => {
  const n = Number(text);
  return text !== null && text !== undefined && Number.isInteger(n) && n > 0 ? n : undefined;
};

class Scan {
  private batch: ScannedImage[] = [];
  private batchChars = 0;
  private inlineChars = 0;
  private count = 0;
  private readonly base: string;
  /** What the page has loaded, as far as Chrome remembers: 250 files unless the page asks for more. */
  private readonly loaded: ReadonlySet<string>;
  readonly coverage: ScanCoverage = {
    elements: 0,
    total: 0,
    ended: 'done',
    frames: 0,
    canvases: 0,
    closed: 0,
  };

  constructor(
    private readonly send: (images: ScannedImage[]) => void,
    private readonly limits: ScanLimits,
  ) {
    // An element named "baseURI" would stand in for the page's own.
    const { baseURI } = document;
    this.base = typeof baseURI === 'string' ? baseURI : location.href;
    // One that is known to have failed was asked for, not loaded.
    const files = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    this.loaded = new Set(
      files.filter(({ responseStatus }) => responseStatus < 400).map(({ name }) => name),
    );
  }

  get full(): boolean {
    return this.count >= this.limits.images;
  }

  flush(): void {
    if (this.batch.length === 0) return;
    this.send(this.batch);
    this.batch = [];
    this.batchChars = 0;
  }

  private push(image: ScannedImage): void {
    if (this.full) return;
    const chars =
      (image.svg?.length ?? 0) +
      image.addresses.reduce((sum, { url }) => sum + (url.startsWith('data:') ? url.length : 0), 0);
    this.inlineChars += chars;
    let sent = image;
    if (this.inlineChars > this.limits.inlineChars && chars > 0) {
      this.inlineChars -= chars;
      const [first] = image.addresses;
      const { svg: _dropped, ...rest } = image;
      sent = {
        ...rest,
        addresses: first === undefined ? [] : [{ ...first, url: first.url.slice(0, 100) }],
        tooLarge: true,
      };
    } else this.batchChars += chars;
    this.count += 1;
    this.batch.push(sent);
    if (this.batch.length >= SCAN_BATCH_IMAGES || this.batchChars >= SCAN_BATCH_CHARS) this.flush();
  }

  /**
   * One image with all its addresses, the largest first: those of a known width, then by density,
   * then as they are given.
   */
  private image(
    source: ScannedSource,
    candidates: readonly Candidate[],
    more: Omit<ScannedImage, 'source' | 'addresses'>,
    /** The loaded image's own size, as the page shows it at density 1. */
    natural?: { width: number; height: number },
  ): void {
    const seen = new Map<string, { width?: number; density: number; tooLarge?: true }>();
    for (const { text, width, density } of candidates) {
      const checked = check(text, this.base);
      if (checked === null) continue;
      const known = seen.get(checked.url);
      const stated =
        width ??
        (density !== undefined && natural !== undefined
          ? Math.round(natural.width * density)
          : undefined);
      if (known !== undefined) {
        if (known.width === undefined && stated !== undefined) known.width = stated;
        continue;
      }
      seen.set(checked.url, {
        ...(stated === undefined ? {} : { width: stated }),
        density: density ?? 0,
        ...(checked.tooLarge === undefined ? {} : { tooLarge: true }),
      });
    }
    // A tiny picture written into the page only holds the place of the real one.
    if ([...seen.keys()].some((url) => !url.startsWith('data:'))) {
      for (const url of [...seen.keys()]) if (url.startsWith('data:')) seen.delete(url);
    }
    if (seen.size === 0) return;
    const { loaded } = more;
    if (loaded !== undefined && natural !== undefined) {
      const at = seen.get(loaded);
      if (at !== undefined && at.width === undefined) at.width = natural.width;
    }
    const ratio = natural === undefined ? undefined : natural.height / natural.width;
    const ranked = [...seen].toSorted(
      ([, a], [, b]) => (b.width ?? 0) - (a.width ?? 0) || b.density - a.density,
    );
    // The one a script would load later beats the small one shown now, whatever its size.
    if (source === 'lazy' && ranked.length > 1 && ranked[0]?.[0] === loaded) {
      ranked.push(...ranked.splice(0, 1));
    }
    const tooLarge = ranked[0]?.[1].tooLarge;
    this.push({
      ...more,
      source,
      addresses: ranked.map(([url, { width }]) => ({
        url,
        ...(width === undefined
          ? {}
          : {
              width,
              ...(ratio === undefined ? {} : { height: Math.max(1, Math.round(width * ratio)) }),
            }),
      })),
      ...(tooLarge === undefined ? {} : { tooLarge: true }),
    });
  }

  private lazyOf(element: Element): Candidate[] {
    const isImage = element.localName === 'img';
    const found: Candidate[] = [];
    for (const name of LAZY_SETS) {
      const set = element.getAttribute(name);
      if (set !== null) found.push(...readSrcset(filledIn(set, element)));
    }
    for (const name of LAZY) {
      const text = element.getAttribute(name);
      // Any word would do as an address: it has to look like a file's.
      if (text === null || (isImage ? !/[/.]/.test(text) : !this.isImageFile(text))) continue;
      found.push({ text: filledIn(text, element) });
    }
    return found;
  }

  private isImageFile(text: string): boolean {
    if (text.length > SCAN_ADDRESS_MAX) return false;
    const url = URL.parse(text, this.base);
    return url !== null && IMAGE_FILE.test(url.pathname);
  }

  private img(element: HTMLImageElement): void {
    const { currentSrc, complete: ended, naturalWidth: width, naturalHeight: height } = element;
    const isLoaded = ended && width > 0 && height > 0 && currentSrc !== '';
    const sets = [element.getAttribute('srcset')];
    if (element.parentElement?.localName === 'picture') {
      for (const source of element.parentElement.children) {
        if (source.localName !== 'source') continue;
        sets.push(source.getAttribute('srcset'), source.getAttribute('data-srcset'));
      }
    }
    const stated = sets.flatMap((set) => (set === null ? [] : readSrcset(set)));
    const late = this.lazyOf(element);
    const src = element.getAttribute('src');
    const alt = element.getAttribute('alt')?.trim().slice(0, ALT_MAX);
    const own = stated.some(({ width: w, density }) => w !== undefined || density !== undefined);
    // Still to be loaded by a script: what is there now, if anything, holds its place.
    const waits = late.some(({ text }) => check(text, this.base)?.url !== currentSrc) && !own;
    this.image(
      waits ? 'lazy' : 'img',
      [...stated, ...late, { text: currentSrc }, ...(src === null ? [] : [{ text: src }])],
      {
        hidden: isHidden(element),
        ...(isLoaded ? { loaded: currentSrc } : {}),
        // With widths given, Chrome tells the size on the page, not the file's.
        ...(isLoaded && !own ? { sized: true as const } : {}),
        ...(alt === undefined || alt === '' ? {} : { alt }),
      },
      isLoaded ? { width, height } : undefined,
    );
  }

  /** An image of which only the address is known, and maybe that the page loaded it. */
  private named(source: ScannedSource, candidates: readonly Candidate[], hidden: boolean): void {
    const loaded = candidates
      .map(({ text }) => check(text, this.base)?.url)
      .find((url) => url !== undefined && (this.loaded.has(url) || url.startsWith('data:')));
    this.image(source, candidates, { hidden, ...(loaded === undefined ? {} : { loaded }) });
  }

  private backgrounds(element: Element): void {
    const layers = readStyleImages(getComputedStyle(element).backgroundImage);
    for (const pseudo of ['::before', '::after']) {
      const { content, backgroundImage } = getComputedStyle(element, pseudo);
      if (content === 'none' || content === 'normal') continue;
      layers.push(...readStyleImages(backgroundImage), ...readStyleImages(content));
    }
    if (layers.length === 0) return;
    const hidden = isHidden(element);
    for (const layer of layers) this.named('background', layer, hidden);
  }

  private drawing(svg: SVGSVGElement): void {
    const hidden = isHidden(svg);
    const alt = (svg.getAttribute('aria-label') ?? svg.querySelector('title')?.textContent ?? '')
      .trim()
      .slice(0, ALT_MAX);
    const about = { hidden, ...(alt === '' ? {} : { alt }) };
    const uses = Array.from(svg.querySelectorAll('use'), (use) =>
      (use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '').trim(),
    );
    const elsewhere = uses.filter((link) => link !== '' && !link.startsWith('#'));
    if (elsewhere.length > 0) {
      // Kept in a file of its own: that one is asked for when the icon is saved.
      for (const text of elsewhere) this.image('sprite', [{ text }], about);
      return;
    }
    const text = drawingText(svg);
    if (text === null) return;
    const source = uses.length > 0 ? 'sprite' : 'svg';
    this.push(
      text.length > SVG_MAX_CHARS
        ? { source, addresses: [], ...about, tooLarge: true }
        : { source, addresses: [], ...about, svg: text, ...statedSize(svg) },
    );
  }

  /** Everything one element shows. */
  element(element: Element): void {
    const name = element.localName;
    if (element instanceof SVGElement) {
      if (element instanceof SVGSVGElement && element.ownerSVGElement === null) {
        this.drawing(element);
      } else if (name === 'image') {
        const link = element.getAttribute('href') ?? element.getAttribute('xlink:href');
        if (link !== null) this.named('img', [{ text: link }], isHidden(element));
      }
      return;
    }
    if (NO_BACKGROUND.has(name)) return;
    switch (name) {
      case 'img':
        if (element instanceof HTMLImageElement) this.img(element);
        break;
      case 'input': {
        const src = element.getAttribute('type') === 'image' ? element.getAttribute('src') : null;
        if (src !== null) this.named('img', [{ text: src }], isHidden(element));
        break;
      }
      case 'video': {
        const poster = element.getAttribute('poster');
        if (poster !== null) this.named('poster', [{ text: poster }], isHidden(element));
        break;
      }
      case 'a': {
        const href = element.getAttribute('href');
        // The image a link leads to isn't on the page itself.
        if (href !== null && this.isImageFile(href)) this.named('link', [{ text: href }], true);
        break;
      }
      case 'canvas':
        this.coverage.canvases += 1;
        break;
      case 'iframe':
      case 'frame':
        if (!isHidden(element)) this.coverage.frames += 1;
        break;
      default: {
        const late = this.lazyOf(element);
        if (late.length > 0) this.named('lazy', late, isHidden(element));
      }
    }
    this.backgrounds(element);
  }

  /** The page's icons, and the pictures it offers to sites that link to it: in its head, unseen. */
  head(): void {
    for (const link of document.querySelectorAll('link[rel][href]')) {
      if (!/(^|\s)(apple-touch-|mask-|fluid-)?icon(\s|$)/i.test(link.getAttribute('rel') ?? ''))
        continue;
      const width = Math.max(
        0,
        ...((link.getAttribute('sizes') ?? '').match(/\d+(?=x)/gi)?.map(Number) ?? []),
      );
      this.named(
        'icon',
        [{ text: link.getAttribute('href') ?? '', ...(width > 0 ? { width } : {}) }],
        true,
      );
    }
    let last: Candidate[] | null = null;
    const end = (): void => {
      if (last !== null) this.named('meta', last, true);
      last = null;
    };
    for (const meta of document.querySelectorAll('meta[content]')) {
      const name = (meta.getAttribute('property') ?? meta.getAttribute('name') ?? '').toLowerCase();
      const text = meta.getAttribute('content') ?? '';
      if (/^(og:image|twitter:image)(:url|:src)?$/.test(name)) {
        end();
        last = [{ text }];
      } else if (name === 'og:image:secure_url') last = [{ text }, ...(last ?? [])];
      else if (name === 'og:image:width') {
        const width = numberOf(text);
        for (const one of last ?? []) if (width !== undefined) one.width = width;
      }
    }
    end();
  }
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Elements that can be closed to scripts, by the name a site gives its own: `my-gallery`. */
const isClosed = (element: Element): boolean => {
  if (!element.localName.includes('-') || !(element instanceof HTMLElement)) return false;
  try {
    return element.shadowRoot === null && chrome.dom.openOrClosedShadowRoot(element) !== null;
  } catch {
    return false;
  }
};

/** The part of the page to read; all of it when neither is given. */
export interface ScanWithin {
  /** In the page's order, as a selector gives them. */
  roots?: readonly Element[];
  /** From the page's corner: whatever is at least partly in it. */
  area?: Box;
}

/** Where to start: a part of a drawing stands for the drawing, and one inside another is in it. */
function startsOf({ roots }: ScanWithin): (Document | ShadowRoot | Element)[] {
  if (roots === undefined) return [document];
  const starts: Element[] = [];
  for (const root of roots) {
    let element = root;
    while (element instanceof SVGElement && element.ownerSVGElement !== null) {
      element = element.ownerSVGElement;
    }
    if (starts.at(-1)?.contains(element) !== true) starts.push(element);
  }
  // Taken from the end.
  return starts.reverse();
}

function* elementsOf(start: Document | ShadowRoot | Element): Generator<Element> {
  if (start instanceof Element) yield start;
  const walker = document.createTreeWalker(start, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) yield node as Element;
}

function isIn({ left, right, top, bottom }: Box, element: Element): boolean {
  const box = element.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return false;
  return (
    box.left + scrollX < right &&
    box.right + scrollX > left &&
    box.top + scrollY < bottom &&
    box.bottom + scrollY > top
  );
}

/** Reads the page, handing over what it finds a batch at a time; ends early when `signal` stops it. */
export async function scanPage(
  send: (images: ScannedImage[]) => void,
  signal: AbortSignal,
  limits: Partial<ScanLimits> = {},
  within: ScanWithin = {},
): Promise<ScanCoverage> {
  const { budgetMs, sliceMs, ...rest } = { ...LIMITS, ...limits };
  const scan = new Scan(send, { budgetMs, sliceMs, ...rest });
  const { coverage } = scan;
  const started = performance.now();
  const { area } = within;
  const roots = startsOf(within);
  let sliceStarted = started;
  walk: for (let root = roots.pop(); root !== undefined; root = roots.pop()) {
    coverage.total += root.querySelectorAll('*').length + (root instanceof Element ? 1 : 0);
    for (const element of elementsOf(root)) {
      coverage.elements += 1;
      try {
        // Its box may be empty and what is inside it not.
        if (element.shadowRoot instanceof ShadowRoot) roots.push(element.shadowRoot);
        if (area === undefined || isIn(area, element)) {
          scan.element(element);
          if (isClosed(element)) coverage.closed += 1;
        }
      } catch {
        // One element the page made unreadable never costs the rest.
      }
      if (scan.full) {
        coverage.ended = 'images';
        break walk;
      }
      const now = performance.now();
      if (now - started > budgetMs) {
        coverage.ended = 'time';
        break walk;
      }
      if (now - sliceStarted < sliceMs) continue;
      await nextTurn();
      if (signal.aborted) return coverage;
      sliceStarted = performance.now();
    }
  }
  // Said to be complete only when nothing was added meanwhile that the walk didn't reach.
  coverage.total = Math.max(coverage.total, coverage.elements);
  // The page's icons and sharing pictures are in no part of it.
  if (within.roots === undefined && area === undefined) scan.head();
  scan.flush();
  return coverage;
}
