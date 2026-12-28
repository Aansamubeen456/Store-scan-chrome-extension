// The images of the page in a tab (SRS F10; docs/DESIGN.md §4.3, §9.7): asks the page's helper for
// them, keeps one list per tab while the panel is open, and says when the page has moved on since.
// The list is never replaced by itself. Nothing is requested here until the user asks for sizes.
import {
  FoundImages,
  readCoverage,
  readScroll,
  readWithin,
  type FoundImage,
  type FoundScroll,
  type FoundWithin,
  type ScanCoverage,
} from '../core/images/found';
import { readDataUrl, type InlineImage } from '../core/images/inline';
import { imageSize, type ImageSize } from '../core/images/size';
import { imageTypeOf, type ImageType } from '../core/images/type';
import type { Outcome } from '../core/net/limiter';
import { SHOPIFY_IMAGE_CDN } from '../core/shopify/images';
import { readBlobInPage } from '../inject/blob-reader';
import type { Within } from '../inject/helper';
import { openHelper, type HelperPort } from '../platform/helper';
import { runInPage } from '../platform/probe';
import {
  BLOB_READ_MS,
  INLINE_IMAGE_MAX_BYTES,
  OTHER_REQUESTS_MAX,
  SCAN_SILENCE_MS,
  SCANS_KEPT,
} from '../shared/limits';
import { STRINGS } from '../shared/strings';
import { asOtherSite, storeRequest, type StoreRequestOptions } from './net';

/** What the user asks for (F10 "Modes"). */
export interface Look {
  by: FoundWithin['by'];
  selector?: string;
  /** Scrolls through the page first (F10 "Auto-scroll"). */
  scroll?: boolean;
}

/** Why there is no list: Chrome keeps us out of the page, or the page stopped answering. */
export type ScanFailure = 'refused' | 'no-answer' | 'bad-selector';

/** What goes on in a tab before its page is read: a list made earlier stays until then. */
export type PageStep =
  /** `ready`: the layer to choose on is there. */
  | { kind: 'choosing'; by: 'element' | 'area'; ready: boolean }
  | { kind: 'scrolling'; screens: number; waiting: boolean }
  | { kind: 'failed'; why: ScanFailure };

export interface PageScan {
  tabId: number;
  state: 'scanning' | 'done' | 'failed';
  why?: ScanFailure;
  /** What the list shows, and when it was read (F10 "What the list represents"). */
  url: string;
  origin: string;
  title: string;
  at: number;
  within: FoundWithin;
  scrolled: FoundScroll | null;
  images: readonly FoundImage[];
  coverage: ScanCoverage | null;
  /** The page went elsewhere, or shows something else, since then. */
  changed: boolean;
  measuring: { done: number; of: number } | null;
}

export interface PageImagesDeps {
  /** Whether the click's access to a site has ended (§12.3). */
  access: { hasEnded(origin: string): boolean };
  /** The other sites there is lasting access to. */
  sites: { list(): readonly string[] };
  /** Drawings are measured by their own text, which only the panel can read. */
  drawingSize(svg: string): ImageSize | null;
  /** The rest is for tests; the panel uses the real ones. */
  open?: typeof openHelper;
  request?: (url: string, options: StoreRequestOptions) => Promise<Outcome>;
  inPage?: typeof runInPage;
  silenceMs?: number;
}

/** One tab's helper, and who waits for an answer of its. */
interface Link {
  tabId: number;
  port: HelperPort;
  blobs: Map<number, (image: InlineImage | 'gone' | 'too-large' | 'failed') => void>;
  matches: Map<number, (found: readonly unknown[]) => void>;
}

export type BlobRead = InlineImage | 'gone' | 'too-large';

/** An address tried out for a URL rule (F10 "Preview + test"). */
export interface TriedImage {
  type: ImageType;
  bytes: number;
  size: ImageSize | null;
}

const emptyScan = (tabId: number, at: number): PageScan => ({
  tabId,
  state: 'scanning',
  url: '',
  origin: '',
  title: '',
  at,
  within: { by: 'page' },
  scrolled: null,
  images: [],
  coverage: null,
  changed: false,
  measuring: null,
});

/** One per panel page. */
export class PageImages {
  private readonly scans = new Map<number, PageScan>();
  private readonly links = new Map<number, Link>();
  /** Which tab each `blob:` image is in: it lives only as long as its page. */
  private readonly blobTabs = new Map<string, number>();
  private readonly found = new Map<number, { id: number; images: FoundImages }>();
  private readonly silence = new Map<number, ReturnType<typeof setTimeout>>();
  /** What each tab's helper was asked last: an answer to anything before it changes nothing. */
  private readonly asked = new Map<number, number>();
  private readonly steps = new Map<number, PageStep>();
  private readonly scrolls = new Map<number, FoundScroll>();
  /** Selectors asked about already, for the page as it was read. */
  private readonly known = new Map<number, Map<string, boolean>>();
  private readonly measures = new Map<number, AbortController>();
  private readonly listeners = new Set<() => void>();
  private nextId = 1;

  constructor(private readonly deps: PageImagesDeps) {}

  /** A tab's scan as it is now; the same object until something changes. */
  of(tabId: number): PageScan | null {
    return this.scans.get(tabId) ?? null;
  }

  /** What it is doing before that; the same object until something changes. */
  stepOf(tabId: number): PageStep | null {
    return this.steps.get(tabId) ?? null;
  }

  readonly follow = (onChange: () => void): (() => void) => {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  };

  /** Reads the page now in the tab: only ever because the user asked. */
  async scan(tabId: number, look: Look = { by: 'page' }): Promise<void> {
    this.stopMeasuring(tabId);
    const id = this.nextId;
    this.nextId += 1;
    this.asked.set(tabId, id);
    this.scrolls.delete(tabId);
    const { by, scroll = false } = look;
    if (by === 'element' || by === 'area') this.step(tabId, { kind: 'choosing', by, ready: false });
    else if (scroll) this.step(tabId, { kind: 'scrolling', screens: 0, waiting: false });
    else this.begin(tabId);
    this.listen(tabId);
    const link = this.links.get(tabId) ?? (await this.open(tabId));
    // Called off meanwhile, or asked for something else.
    if (this.asked.get(tabId) !== id) return;
    if (link === null) this.fail(tabId, 'refused');
    else link.port.send({ type: 'scan', id, within: this.withinOf(look), scroll });
  }

  private withinOf({ by, selector = '' }: Look): Within {
    const { hints, framesHint } = STRINGS.pageImages;
    if (by === 'page') return { by };
    return by === 'selector'
      ? { by, selector }
      : { by, words: { hint: hints[by], frames: framesHint } };
  }

  /** An empty list, in place of any other. */
  private begin(tabId: number): void {
    this.steps.delete(tabId);
    this.found.delete(tabId);
    this.scans.delete(tabId);
    this.put(emptyScan(tabId, Date.now()));
  }

  private step(tabId: number, step: PageStep | null): void {
    if (step === null) this.steps.delete(tabId);
    else this.steps.set(tabId, step);
    this.notify();
  }

  private fail(tabId: number, why: ScanFailure): void {
    // Nothing was read yet: a list from before stays.
    if (this.steps.has(tabId)) {
      this.hush(tabId);
      this.step(tabId, { kind: 'failed', why });
    } else this.end(tabId, { state: 'failed', why });
  }

  /** Calls off choosing or scrolling: the page is put back, and the list stays as it was. */
  stop(tabId: number): void {
    this.asked.delete(tabId);
    this.hush(tabId);
    this.links.get(tabId)?.port.send({ type: 'stop' });
    this.step(tabId, null);
  }

  /** Enough scrolled: the page is put back and read. */
  enough(tabId: number): void {
    this.links.get(tabId)?.port.send({ type: 'enough' });
  }

  /** A key for the layer on the page: until the user clicks there, the panel has the keyboard. */
  press(tabId: number, key: string): void {
    if (key === 'Escape') this.stop(tabId);
    else this.links.get(tabId)?.port.send({ type: 'key', key });
  }

  /**
   * Whether each selector matches anything on the page the list is of (F10 "URL rules"). A page that
   * is gone can't be asked: what it said before counts, and otherwise nothing matches.
   */
  async matching(tabId: number, selectors: readonly string[]): Promise<boolean[]> {
    const known = this.known.get(tabId) ?? new Map<string, boolean>();
    this.known.set(tabId, known);
    const fresh = [...new Set(selectors)].filter((one) => !known.has(one));
    const link = this.links.get(tabId);
    if (fresh.length > 0 && link !== undefined) {
      const id = this.nextId;
      this.nextId += 1;
      const found = await new Promise<readonly unknown[]>((resolve) => {
        const timer = setTimeout(() => resolve([]), this.deps.silenceMs ?? SCAN_SILENCE_MS);
        link.matches.set(id, (answer) => {
          clearTimeout(timer);
          resolve(answer);
        });
        link.port.send({ type: 'matches', id, selectors: fresh });
      });
      link.matches.delete(id);
      for (const [at, selector] of fresh.entries()) {
        const one = found[at];
        if (typeof one === 'boolean') known.set(selector, one);
      }
    }
    return selectors.map((one) => known.get(one) ?? false);
  }

  private async open(tabId: number): Promise<Link | null> {
    const blobs: Link['blobs'] = new Map();
    const opened = await (this.deps.open ?? openHelper)(tabId, {
      message: (message) => this.heard(tabId, message),
      closed: () => this.closed(tabId),
    });
    if (opened.kind === 'refused') return null;
    // Asked for twice in a row: the first port is enough.
    const before = this.links.get(tabId);
    if (before !== undefined) {
      opened.port.close();
      return before;
    }
    const link: Link = { tabId, port: opened.port, blobs, matches: new Map() };
    this.links.set(tabId, link);
    return link;
  }

  private heard(tabId: number, message: Record<string, unknown>): void {
    const { type, id } = message;
    if (type === 'moved') return this.change(tabId, { changed: true });
    if (typeof id !== 'number') return;
    if (type === 'blob' || type === 'no-blob') return this.blobAnswer(tabId, id, message);
    if (type === 'matches') {
      const { found } = message;
      this.links.get(tabId)?.matches.get(id)?.(Array.isArray(found) ? found : []);
      return;
    }
    if (this.asked.get(tabId) !== id) return;
    const step = this.steps.get(tabId);
    if (type === 'choosing') {
      // As long as it takes: the user is looking at the page now.
      this.hush(tabId);
      if (step?.kind === 'choosing') this.step(tabId, { ...step, ready: true });
      return;
    }
    if (type === 'cancelled') return this.stop(tabId);
    if (type === 'bad-selector') return this.fail(tabId, 'bad-selector');
    if (type === 'scrolling') {
      const waiting = message['waiting'] === true;
      if (waiting) this.hush(tabId);
      else this.listen(tabId);
      return this.step(tabId, { kind: 'scrolling', waiting, screens: readScroll(message).screens });
    }
    if (type === 'scrolled') {
      this.scrolls.set(tabId, readScroll(message));
      return this.listen(tabId);
    }
    if (type === 'page') {
      if (this.steps.has(tabId)) this.begin(tabId);
      this.known.delete(tabId);
      const url = URL.parse(typeof message['url'] === 'string' ? message['url'] : '');
      // A page of the disk has no site to save from.
      if (url === null || !url.protocol.startsWith('http')) {
        return this.end(tabId, { state: 'failed', why: 'refused' });
      }
      this.found.set(tabId, { id, images: new FoundImages(url.origin) });
      const title = typeof message['title'] === 'string' ? message['title'].slice(0, 500) : '';
      this.listen(tabId);
      this.change(tabId, {
        url: url.href,
        origin: url.origin,
        title,
        at: Date.now(),
        within: readWithin(message['within']),
        scrolled: this.scrolls.get(tabId) ?? null,
      });
      return;
    }
    const found = this.found.get(tabId);
    // An answer to a scan that another one took the place of.
    if (found === undefined || found.id !== id) return;
    if (type === 'images') {
      this.listen(tabId);
      found.images.add(message['images']);
      this.change(tabId, { images: this.listed(tabId, found.images) });
    } else if (type === 'done') {
      this.end(tabId, { state: 'done', coverage: readCoverage(message['coverage']) });
    }
  }

  private listed(tabId: number, found: FoundImages): FoundImage[] {
    const images = found.list();
    for (const { url } of images) if (url.startsWith('blob:')) this.blobTabs.set(url, tabId);
    return images;
  }

  /** A page that stops answering — one that never pauses, say — doesn't keep the list waiting. */
  private listen(tabId: number): void {
    clearTimeout(this.silence.get(tabId));
    this.silence.set(
      tabId,
      setTimeout(() => {
        this.links.get(tabId)?.port.send({ type: 'stop' });
        if (this.steps.has(tabId)) return this.fail(tabId, 'no-answer');
        const some = (this.scans.get(tabId)?.images.length ?? 0) > 0;
        this.end(tabId, some ? { state: 'done' } : { state: 'failed', why: 'no-answer' });
      }, this.deps.silenceMs ?? SCAN_SILENCE_MS),
    );
  }

  private hush(tabId: number): void {
    clearTimeout(this.silence.get(tabId));
    this.silence.delete(tabId);
  }

  private end(tabId: number, change: Partial<PageScan>): void {
    this.hush(tabId);
    this.change(tabId, change);
  }

  /** The page is gone, and its `blob:` images with it. */
  private closed(tabId: number): void {
    const link = this.links.get(tabId);
    this.links.delete(tabId);
    for (const [url, tab] of this.blobTabs) if (tab === tabId) this.blobTabs.delete(url);
    for (const answer of link?.blobs.values() ?? []) answer('gone');
    for (const answer of link?.matches.values() ?? []) answer([]);
    const { kind } = this.steps.get(tabId) ?? {};
    // What was to be chosen from, or scrolled through, is gone.
    if (kind === 'choosing' || kind === 'scrolling') {
      this.hush(tabId);
      this.step(tabId, null);
    }
    const scan = this.scans.get(tabId);
    if (scan === undefined) return;
    if (scan.state === 'scanning') {
      this.end(
        tabId,
        scan.images.length > 0 ? { state: 'done' } : { state: 'failed', why: 'no-answer' },
      );
    }
    this.change(tabId, { changed: true });
  }

  /** A tab that closed: its list goes too. */
  forget(tabId: number): void {
    this.stopMeasuring(tabId);
    this.hush(tabId);
    for (const kept of [this.asked, this.steps, this.scrolls, this.known, this.found]) {
      kept.delete(tabId);
    }
    if (this.scans.delete(tabId)) this.notify();
    this.links.get(tabId)?.port.close();
    this.closed(tabId);
  }

  private put(scan: PageScan): void {
    this.scans.set(scan.tabId, scan);
    for (const { tabId, state } of this.scans.values()) {
      if (this.scans.size <= SCANS_KEPT) break;
      if (tabId !== scan.tabId && state !== 'scanning') this.scans.delete(tabId);
    }
    this.notify();
  }

  private change(tabId: number, change: Partial<PageScan>): void {
    const scan = this.scans.get(tabId);
    if (scan === undefined) return;
    this.scans.set(tabId, { ...scan, ...change });
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  /**
   * An image that exists only inside its page (F10 `blob:`): read by the helper, or, failing that, in
   * the page's own world (D32).
   */
  readonly readBlob = async (url: string, signal: AbortSignal): Promise<BlobRead> => {
    const tabId = this.blobTabs.get(url);
    const link = tabId === undefined ? undefined : this.links.get(tabId);
    if (tabId === undefined || link === undefined) return 'gone';
    const id = this.nextId;
    this.nextId += 1;
    const read = await new Promise<BlobRead | 'failed'>((resolve) => {
      const timer = setTimeout(() => resolve('failed'), BLOB_READ_MS);
      const stop = (): void => resolve('failed');
      signal.addEventListener('abort', stop, { once: true });
      link.blobs.set(id, (answer) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        resolve(answer);
      });
      link.port.send({ type: 'blob', id, url });
    });
    link.blobs.delete(id);
    if (read !== 'failed' && read !== 'gone') return read;
    if (signal.aborted || !this.links.has(tabId)) return 'gone';
    const asked = { url, maxBytes: INLINE_IMAGE_MAX_BYTES };
    const again = await (this.deps.inPage ?? runInPage)(tabId, readBlobInPage, asked, BLOB_READ_MS);
    const image =
      again.kind === 'read' && typeof again.value === 'string' ? readDataUrl(again.value) : null;
    return image ?? 'gone';
  };

  private blobAnswer(tabId: number, id: number, { data, why }: Record<string, unknown>): void {
    const answer = this.links.get(tabId)?.blobs.get(id);
    if (answer === undefined) return;
    if (typeof data === 'string') answer(readDataUrl(data) ?? 'gone');
    else answer(why === 'too-large' ? 'too-large' : 'gone');
  }

  /** Whether the panel can ask for this image itself: its size can be measured then. */
  readonly canRead = ({ url }: Pick<FoundImage, 'url'>, origin: string): boolean => {
    if (!url.startsWith('http')) return true;
    const from = new URL(url);
    if (from.origin === origin) return !this.deps.access.hasEnded(origin);
    return from.hostname === SHOPIFY_IMAGE_CDN || this.deps.sites.list().includes(from.origin);
  };

  /** "Measure sizes" (F10): one request for each image whose size isn't known, and only then. */
  async measure(tabId: number, keys: ReadonlySet<string>): Promise<void> {
    const scan = this.scans.get(tabId);
    if (scan === undefined || scan.state !== 'done' || scan.measuring !== null) return;
    const waiting = scan.images.filter(
      (image) =>
        keys.has(image.key) && image.width === undefined && this.canRead(image, scan.origin),
    );
    const of = waiting.length;
    if (of === 0) return;
    const stop = new AbortController();
    this.measures.set(tabId, stop);
    this.change(tabId, { measuring: { done: 0, of } });
    let done = 0;
    const lane = async (): Promise<void> => {
      for (let image = waiting.shift(); image !== undefined; image = waiting.shift()) {
        const size = await this.sizeOf(image, scan.origin, stop.signal);
        if (stop.signal.aborted) return;
        done += 1;
        const { key } = image;
        const images = (this.scans.get(tabId)?.images ?? []).map((one) =>
          size !== null && one.key === key ? { ...one, ...size } : one,
        );
        this.change(tabId, { images, measuring: { done, of } });
      }
    };
    await Promise.all(Array.from({ length: OTHER_REQUESTS_MAX }, lane));
    if (this.measures.get(tabId) !== stop) return;
    this.measures.delete(tabId);
    this.change(tabId, { measuring: null });
  }

  /** One request, for one address a URL rule made; null when it isn't an image we can read. */
  async tryAddress(url: string, origin: string, signal: AbortSignal): Promise<TriedImage | null> {
    const file = await this.read(url, origin, signal);
    const type = file === null ? null : imageTypeOf(file.bytes, file.contentType);
    if (file === null || type === null) return null;
    const size = type === 'svg' ? null : imageSize(file.bytes, type);
    return { type, size, bytes: file.bytes.byteLength };
  }

  stopMeasuring(tabId: number): void {
    const stop = this.measures.get(tabId);
    if (stop === undefined) return;
    this.measures.delete(tabId);
    stop.abort();
    this.change(tabId, { measuring: null });
  }

  private async sizeOf(
    { url, svg }: FoundImage,
    origin: string,
    signal: AbortSignal,
  ): Promise<ImageSize | null> {
    const file = svg === undefined ? await this.read(url, origin, signal) : null;
    if (file === null) return svg === undefined ? null : this.deps.drawingSize(svg);
    const type = imageTypeOf(file.bytes, file.contentType);
    if (type === null) return null;
    return type === 'svg'
      ? this.deps.drawingSize(new TextDecoder().decode(file.bytes))
      : imageSize(file.bytes, type);
  }

  private async read(
    url: string,
    origin: string,
    signal: AbortSignal,
  ): Promise<InlineImage | null> {
    if (url.startsWith('data:')) return readDataUrl(url);
    if (url.startsWith('blob:')) {
      const read = await this.readBlob(url, signal);
      return typeof read === 'string' ? null : read;
    }
    const from = new URL(url);
    if (from.origin !== origin && from.hostname !== SHOPIFY_IMAGE_CDN) asOtherSite(from.host);
    const outcome = await (this.deps.request ?? storeRequest)(url, {
      expect: 'image-file',
      signal,
      ...(from.origin === origin ? { accessEnded: () => this.deps.access.hasEnded(origin) } : {}),
    });
    return outcome.kind === 'image-file'
      ? { bytes: outcome.bytes, contentType: outcome.contentType }
      : null;
  }

  close(): void {
    for (const tabId of [...this.links.keys()]) this.forget(tabId);
    this.listeners.clear();
  }
}
