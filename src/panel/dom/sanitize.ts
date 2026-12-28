// A description's HTML, formatted (SRS F7 "Formatted"; docs/DESIGN.md §11.3, D6). Two layers:
// 1. DOMPurify's HTML profile, without forms, media or links, keeps markup that only shows text;
//    a hook decides every image:
//    - on Shopify's image CDN: kept, loaded without cookies or a referrer;
//    - on the store's own address: taken out and read by the panel itself, through the store's
//      limiter and without cookies, then shown inline as a `data:` address — a sandboxed frame
//      can't load the panel's `blob:` addresses (measured, V279);
//    - anywhere else (a tracking pixel, say): never loaded, marked "external image blocked".
// 2. The result is shown in a frame with no sandbox permissions — no scripts, no origin, no
//    navigation — whose own policy lets images come only from the CDN and `data:`. If the hook
//    missed something, the policy still blocks the load.
// This file is the only one allowed to write a frame's `srcdoc` (eslint.config.js).
import DOMPurify from 'dompurify';
import { imageAddress, SHOPIFY_IMAGE_CDN } from '../../core/shopify/images';
import { DESCRIPTION_IMAGES_MAX } from '../../shared/limits';

const purify = DOMPurify(window);

/** What a description holds once cleaned, before the store's own images are read. */
export interface CleanDescription {
  /** Cleaned HTML: store images carry `data-store-image`, blocked ones `data-blocked`. */
  html: string;
  /** Addresses of the store's own images, in the order the description shows them. */
  storeImages: string[];
  /** Images from any other host: never requested. */
  blocked: number;
}

const FORBID_TAGS = [
  // Forms (§11.3) and what only works inside one.
  'form',
  'input',
  'button',
  'select',
  'option',
  'optgroup',
  'textarea',
  'datalist',
  'output',
  'fieldset',
  'legend',
  'label',
  'meter',
  'progress',
  // Media and embeds: loaded outside the image rules.
  'audio',
  'video',
  'source',
  'track',
  'picture',
  'iframe',
  'frame',
  'object',
  'embed',
  'link',
  'meta',
  'base',
  // A stylesheet can ask for images and fonts (`url()`, `@import`); inline styles are checked below.
  'style',
  'svg',
  'math',
];

const FORBID_ATTR = [
  'srcset',
  'sizes',
  'background',
  'poster',
  'longdesc',
  'usemap',
  'action',
  'formaction',
  'ping',
  'target',
];

/** An inline style that could load something: `url()`, `image-set()`, an escape hiding either. */
const LOADING_STYLE = /url|image|\\|@|src/i;

let current: { origin: string; storeImages: string[]; blocked: number } | null = null;

purify.addHook('afterSanitizeAttributes', (node) => {
  if (current === null || !(node instanceof Element)) return;
  // No navigation: a link's text stays, its address goes (§11.3).
  node.removeAttribute('href');
  node.removeAttribute('xlink:href');
  const style = node.getAttribute('style');
  if (style !== null && LOADING_STYLE.test(style)) node.removeAttribute('style');
  if (node.tagName !== 'IMG') return;
  const src = node.getAttribute('src') ?? '';
  node.removeAttribute('src');
  const url = imageAddress(src, current.origin);
  if (url !== null && url.hostname === SHOPIFY_IMAGE_CDN) {
    node.setAttribute('src', url.href);
    node.setAttribute('crossorigin', 'anonymous');
    node.setAttribute('referrerpolicy', 'no-referrer');
    node.setAttribute('loading', 'lazy');
  } else if (
    url !== null &&
    url.origin === current.origin &&
    current.storeImages.length < DESCRIPTION_IMAGES_MAX
  ) {
    node.setAttribute('data-store-image', String(current.storeImages.length));
    current.storeImages.push(url.href);
  } else if (url !== null && url.origin === current.origin) {
    // Past the cap: not read, shown as unavailable.
    node.setAttribute('data-store-image', 'none');
  } else {
    node.setAttribute('data-blocked', 'external');
    current.blocked += 1;
  }
});

/** `origin`: the store's, from the connected address (never from store data). */
export function cleanDescription(html: string, origin: string): CleanDescription {
  current = { origin, storeImages: [], blocked: 0 };
  try {
    const cleaned = purify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS,
      FORBID_ATTR,
      // The store's own `data-` attributes could pose as ours.
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: true,
    });
    return { html: cleaned, storeImages: current.storeImages, blocked: current.blocked };
  } finally {
    current = null;
  }
}

/** A document made only by `describedDocument`: the one thing `showInFrame` accepts. */
export interface FrameDocument {
  readonly html: string;
  readonly brand: 'frame-document';
}

export interface FrameLabels {
  externalBlocked: string;
  storeImageUnavailable: string;
  storeImageReading: string;
}

const DATA_IMAGE = /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/]*={0,2}$/;

/** The frame's own policy: images only from Shopify's CDN and inline, styles only inline. */
export const FRAME_POLICY = `default-src 'none'; img-src https://${SHOPIFY_IMAGE_CDN} data:; style-src 'unsafe-inline'`;

/** Light, dark, or as the computer says (F14): the frame doesn't take it from the panel around it. */
export type FrameColours = 'light dark' | 'light' | 'dark';

const frameStyle = (colours: FrameColours): string => `
:root { color-scheme: ${colours}; font: 14px/1.5 system-ui, sans-serif; }
body { margin: 8px; overflow-wrap: anywhere; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; max-width: 100%; }
.store-scan-label { display: inline-block; padding: 2px 6px; border: 1px dashed currentColor; font-size: 12px; }
`;

/**
 * The frame's document. `images`: what the panel read for each store image, by index — a `data:`
 * address, `null` (not available) or `undefined` (still being read).
 */
export function describedDocument(
  clean: CleanDescription,
  images: readonly (string | null | undefined)[],
  labels: FrameLabels,
  colours: FrameColours = 'light dark',
): FrameDocument {
  const doc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><head></head><body>${clean.html}</body></html>`,
    'text/html',
  );
  const label = (text: string): HTMLElement => {
    const span = doc.createElement('span');
    span.className = 'store-scan-label';
    span.textContent = text;
    return span;
  };
  for (const img of [...doc.querySelectorAll('img[data-blocked]')]) {
    const alt = img.getAttribute('alt');
    img.replaceWith(label(alt ? `${labels.externalBlocked}: ${alt}` : labels.externalBlocked));
  }
  for (const img of [...doc.querySelectorAll('img[data-store-image]')]) {
    const index = Number(img.getAttribute('data-store-image'));
    const found = Number.isInteger(index) ? images[index] : null;
    if (typeof found === 'string' && DATA_IMAGE.test(found)) {
      img.removeAttribute('data-store-image');
      img.setAttribute('src', found);
    } else {
      img.replaceWith(
        label(found === undefined ? labels.storeImageReading : labels.storeImageUnavailable),
      );
    }
  }
  // Anything else that names an address the hook didn't set is dropped again: the second look.
  for (const img of [...doc.querySelectorAll('img[src]')]) {
    const src = img.getAttribute('src') ?? '';
    if (!src.startsWith(`https://${SHOPIFY_IMAGE_CDN}/`) && !DATA_IMAGE.test(src)) img.remove();
  }
  const meta = doc.createElement('meta');
  meta.setAttribute('http-equiv', 'Content-Security-Policy');
  meta.setAttribute('content', FRAME_POLICY);
  const charset = doc.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const referrer = doc.createElement('meta');
  referrer.setAttribute('name', 'referrer');
  referrer.setAttribute('content', 'no-referrer');
  const style = doc.createElement('style');
  style.textContent = frameStyle(colours);
  // The policy comes first, so it covers everything after it.
  doc.head.append(meta, charset, referrer, style);
  return { html: `<!DOCTYPE html>${doc.documentElement.outerHTML}`, brand: 'frame-document' };
}

/** Shows the document in a frame the caller made with `sandbox=""` (no permissions). */
export function showInFrame(frame: HTMLIFrameElement, document: FrameDocument): void {
  if (frame.getAttribute('sandbox') !== '') throw new Error('The frame must be fully sandboxed.');
  frame.srcdoc = document.html;
}
