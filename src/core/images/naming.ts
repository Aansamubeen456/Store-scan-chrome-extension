// Image file names (SRS F11 "Naming"; docs/DESIGN.md §9.1 step 6): kept from the address or built
// from a template, and always safe on Windows, the strictest common case. Names are given before
// anything is downloaded, so a resumed job uses the same ones; the extension comes later, from the
// bytes (D51). So two names count as the same whatever their extensions.

/** Letters of a path inside the ZIP: unpacking adds the Downloads folder and the ZIP's own name. */
export const IMAGE_PATH_MAX = 100;
/** The part of a path's letters a product's folder may take: enough is left for the file's name. */
const FOLDER_SHARE = 0.6;
/** `.webp`, the longest extension. */
const EXTENSION_MAX = 5;
/** F11: `{alt}`, `{title}` and `{page}` are cut to this many characters. */
const FIELD_MAX = 60;

const FORBIDDEN = /[<>:"/\\|?*\p{Cc}\p{Cs}]/gu;
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?=\.|$)/i;

/** Eight letters that differ when the text does: FNV-1a, for names only. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const tidyEnd = (text: string): string => text.replace(/[. ]+$/, '');

/** Cuts without leaving half a character. */
const cut = (text: string, max: number): string => text.slice(0, max).replace(/\p{Cs}$/u, '');

/** A long name keeps its start and gets a short hash, so two that start alike stay apart (F11). */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${tidyEnd(cut(text, max - 9))}-${shortHash(text)}`;
}

/** One folder or file name, safe on Windows; `fallback` when nothing usable is left. */
export function safeName(text: string, max: number, fallback: string): string {
  const clean = tidyEnd(text.normalize('NFC').replace(FORBIDDEN, '-')).trimStart();
  if (clean === '') return fallback;
  return shorten(
    clean.replace(RESERVED, (name) => `${name}_`),
    max,
  );
}

/** Two names a Windows or macOS disk takes for one: other case, or another way to write "é". */
const folded = (name: string): string => name.normalize('NFC').toLowerCase();

/** Gives each name once: the second `photo` becomes `photo-2` (F11). */
export class UniqueNames {
  private readonly next = new Map<string, number>();

  give(name: string, max: number): string {
    const key = folded(name);
    let n = this.next.get(key);
    if (n === undefined) {
      this.next.set(key, 2);
      return name;
    }
    for (; ; n += 1) {
      const suffix = `-${n}`;
      const candidate = `${shorten(name, max - suffix.length)}${suffix}`;
      if (this.next.has(folded(candidate))) continue;
      this.next.set(key, n + 1);
      this.next.set(folded(candidate), 2);
      return candidate;
    }
  }
}

const IMAGE_EXTENSION = /\.(jpe?g|jfif|pjpeg|png|gif|webp|avif|svg|bmp|ico|tiff?|hei[cf])$/i;

/** The ending an address gives itself, for a file whose bytes we never see (§9.6). */
export function addressExtension(url: string): string {
  const found = IMAGE_EXTENSION.exec(URL.parse(url)?.pathname ?? '');
  return found?.[0].toLowerCase() ?? '.jpg';
}

/** The last part of an address's path, decoded, without its extension; empty when there is none. */
export function originalName(url: string): string {
  let last: string;
  try {
    last = new URL(url).pathname.split('/').pop() ?? '';
  } catch {
    return '';
  }
  try {
    last = decodeURIComponent(last);
  } catch {
    // Not valid percent-encoding: kept as written.
  }
  return last.replace(IMAGE_EXTENSION, '');
}

/** What a template may name for images of a page (F11 "Variables per source"). */
export interface PageNameFields {
  site: string;
  /** The page's title. */
  page: string;
  alt: string;
  /** Its number in the job, from 1. */
  index: string;
  original: string;
}

/** What it may name for product images. */
export interface NameFields {
  handle: string;
  title: string;
  position: string;
  /** The option values its variants share. */
  variant: string;
  alt: string;
  /** Its number in the job, from 1. */
  index: string;
  original: string;
}

const CUT_FIELDS: ReadonlySet<string> = new Set(['alt', 'title', 'page']);

/** A template filled in; an empty field becomes the image's number (F11). */
export function fillTemplate(template: string, fields: NameFields | PageNameFields): string {
  const values = new Map<string, string>(Object.entries(fields));
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = values.get(name)?.trim();
    if (value === undefined) return whole;
    if (value === '') return fields.index;
    return CUT_FIELDS.has(name) ? cut(value, FIELD_MAX).trim() : value;
  });
}

export type ImageFolders = 'perProduct' | 'flat';

export interface NamingRules {
  folders: ImageFolders;
  names: 'original' | 'template';
  template: string;
  /** Letters of a path inside the job's folder; without it, those of a path in a ZIP. */
  pathMax?: number;
}

/** Hands out every path of a job, in the job's order: the same products always get the same ones. */
export class ImageNames {
  private readonly folders = new UniqueNames();
  private readonly flat = new UniqueNames();

  private readonly pathMax: number;

  constructor(private readonly rules: NamingRules) {
    this.pathMax = Math.min(IMAGE_PATH_MAX, rules.pathMax ?? IMAGE_PATH_MAX);
  }

  /** The names of one product's images: call it once per product. */
  forProduct(handle: string): (fields: NameFields) => string {
    const perProduct = this.rules.folders === 'perProduct';
    const folderMax = Math.floor(this.pathMax * FOLDER_SHARE);
    const folder = perProduct
      ? `${this.folders.give(safeName(handle, folderMax, 'product'), folderMax)}/`
      : '';
    const names = perProduct ? new UniqueNames() : this.flat;
    return (fields) => this.path(folder, names, fields);
  }

  /** The name of an image of a page: those are all in one folder. */
  forPage(fields: PageNameFields): string {
    return this.path('', this.flat, fields);
  }

  private path(folder: string, names: UniqueNames, fields: NameFields | PageNameFields): string {
    const max = this.pathMax - folder.length - EXTENSION_MAX;
    const wanted =
      this.rules.names === 'original' ? fields.original : fillTemplate(this.rules.template, fields);
    return folder + names.give(safeName(wanted, max, `image-${fields.index}`), max);
  }
}
