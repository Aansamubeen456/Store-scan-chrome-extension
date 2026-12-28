// Screenshots (SRS F12; docs/DESIGN.md §10): takes the picture, has the worker make its files, and saves
// or copies it. Pictures are only ever in memory, and nothing of them is kept: no address, no title,
// and the files' names only while the panel is open (§10.6).
//
// Not a job of the engine (V428): a job is something the database can carry on with later, and none of
// this may be in the database.
import { localTime, utcOffset } from '../core/export/names';
import { boxIn, frameOf, readPart, readView, type PixelBox } from '../core/shots/frame';
import { shotNames, type ShotNames } from '../core/shots/names';
import type { PicturePart, PictureRules } from '../core/shots/picture';
import { logDiagnostic } from '../platform/diagnostics';
import { saveFarFile, saveFile, type SaveOutcome } from '../platform/downloads';
import { errorName } from '../shared/diagnostics';
import type { FarFile } from '../shared/full-width';
import { LARGE_PICTURE_BYTES } from '../shared/limits';
import { STRINGS } from '../shared/strings';
import { chosenFolder, folderReason, inDownloadTurn, newFile } from './destination';
import { takeWholePage, type LongProgress, type LongResult } from './long-shot';
import {
  Camera,
  NoShot,
  ShotPage,
  type CameraDeps,
  type PageDeps,
  type Shot,
  type ShotFailure,
} from './shot-page';
import { Painter, startShotWorker, type ShotWorker } from './shot-painter';

export type { ShotFailure } from './shot-page';

export interface ShotOrder {
  rules: PictureRules;
  caption: boolean;
  /** F12 "Hide fixed elements in every frame": cookie banners, chat bubbles, headers that stay. */
  hideFixed: boolean;
}

export interface ShotDone {
  kind: 'done';
  /** Null when it was copied. */
  saved: { names: string[]; folder: string } | null;
  /** How wide the page was laid out, in its own pixels (F12 "Capture width"). */
  pageWidth: number;
  width: number;
  /** Of all its files together. */
  height: number;
  scale: number;
  oneX: boolean;
  bytes: number;
  /** A PNG that would be a lot smaller as a JPG. */
  large: boolean;
  /** For a picture of more than one screen, or of one element: how that went. */
  long: LongResult | null;
  /** What the user chose on the page; null for what it shows, or all of it. */
  part: ShotPart | null;
  /** Taken while the panel was closed (D65). */
  fullWidth: boolean;
}

/** F12 "Element mode", "Area mode". */
export type ChooseBy = 'element' | 'area';

export interface ShotPart {
  by: ChooseBy;
  /** What the page calls the element: only ever shown as text. */
  name: string;
  /** Some of it can't be seen on the page. */
  cut: boolean;
}

/** Beside a failure of its own, what only happens to one that is taken without the panel (D65). */
export type NoPicture =
  | ShotFailure
  /** Chrome ended the service worker that took it. */
  | 'interrupted'
  /** The service worker is taking another one. */
  | 'busy';

export type ShotState =
  /** `ready`: the layer to choose on is there. */
  | { kind: 'choosing'; by: ChooseBy; ready: boolean }
  | { kind: 'taking' }
  /** `part`: of one element rather than the whole page. */
  | ({ kind: 'scrolling'; part: boolean } & LongProgress)
  | { kind: 'saving' }
  | ShotDone
  /** `code`: why the file couldn't be written, in Chrome's words or ours. */
  | { kind: 'failed'; why: NoPicture; code?: string };

export const isOver = ({ kind }: ShotState): boolean => kind === 'done' || kind === 'failed';

/** Where the files go: Chrome's Downloads folder, or the one the user chose. */
export type ShotPlace = FileSystemDirectoryHandle | null;

export interface ShotDeps extends PageDeps, CameraDeps {
  copyPicture(picture: Promise<Blob>): Promise<boolean>;
  /** The panel was just closed for it (D65): what the page loads for its new width is waited for. */
  fullWidth?: boolean;
  startWorker?: () => ShotWorker;
  /** For tests. */
  saveFile?: typeof saveFile;
}

type Fields = Readonly<Record<string, unknown>>;

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** What names its files, and stands in the strip above it. */
interface Origin {
  url: string;
  title: string;
  at: number;
}

const originOf = ({ url, title }: Fields): Origin => ({
  url: textOf(url),
  title: textOf(title),
  at: Date.now(),
});

const captionOf = ({ url, at }: Origin): readonly [string, string] => [
  url,
  `${localTime(at)} (${utcOffset(at)})`,
];

interface Taken {
  origin: Origin;
  file: PicturePart;
  scale: number;
  pageWidth: number;
  cut: boolean;
}

const NAME_MAX = 80;
const BEGUN: LongProgress = { done: 0, of: 0, leftMs: 0, waiting: false, again: false };

/** One per panel page. */
export class Screenshots {
  private readonly states = new Map<number, ShotState>();
  private readonly listeners = new Set<() => void>();
  private readonly running = new Map<number, AbortController>();
  /** The tabs whose screenshot the service worker is taking (D65). */
  private readonly elsewhere = new Set<number>();
  /** The pages the user is choosing on. */
  private readonly choosing = new Map<number, ShotPage>();
  private readonly camera: Camera;

  constructor(private readonly deps: ShotDeps) {
    this.camera = new Camera(deps);
  }

  /** What a tab's last screenshot came to; the same object until something changes. */
  of(tabId: number): ShotState | null {
    return this.states.get(tabId) ?? null;
  }

  readonly follow = (onChange: () => void): (() => void) => {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  };

  isBusy(tabId: number): boolean {
    return this.running.has(tabId) || this.elsewhere.has(tabId);
  }

  /** How one goes, or went, that isn't taken here (D65). */
  adopt(tabId: number, state: ShotState): void {
    if (isOver(state)) this.elsewhere.delete(tabId);
    else this.elsewhere.add(tabId);
    this.put(tabId, state);
  }

  /** Saves what the tab shows now (F12 "visible part"). */
  async save(tabId: number, order: ShotOrder, place: ShotPlace): Promise<void> {
    await this.run(tabId, { kind: 'taking' }, async (stop) => {
      const taken = await this.take(tabId, order, { stop });
      return this.keep(tabId, taken, order, place);
    });
  }

  /**
   * Has the user choose on the page, and saves that (F12 "Element mode", "Area mode"): an element as
   * high as it is, up to `screens`; an area as far as it is on the screen.
   */
  async savePart(
    tabId: number,
    order: ShotOrder,
    place: ShotPlace,
    screens: number,
    by: ChooseBy,
  ): Promise<void> {
    await this.run(tabId, { kind: 'choosing', by, ready: false }, async (stop) => {
      const page = await ShotPage.open(tabId, this.deps, stop);
      this.choosing.set(tabId, page);
      try {
        const words = { hint: STRINGS.screenshots.hints[by], frames: '' };
        const chosen = await page.ask({ type: 'choose', by, words }, () =>
          this.put(tabId, { kind: 'choosing', by, ready: true }),
        );
        // By a key on the page, or because the page moved on.
        if (chosen['type'] === 'cancelled') throw new NoShot('stopped');
        this.choosing.delete(tabId);
        const name = textOf(chosen['name']).slice(0, NAME_MAX);
        if (by === 'element') {
          return await this.takeLong(tabId, page, order, place, screens, { by, name });
        }
        this.put(tabId, { kind: 'taking' });
        const taken = await this.take(tabId, order, { page });
        return await this.keep(tabId, taken, order, place, { by, name, cut: taken.cut });
      } finally {
        this.choosing.delete(tabId);
        page.close();
      }
    });
  }

  /** A key for the layer on the page: until the user clicks there, the panel has the keyboard. */
  press(tabId: number, key: string): void {
    if (key === 'Escape') this.stop(tabId);
    else this.choosing.get(tabId)?.tell({ type: 'key', key });
  }

  /** Copies it as a PNG. Called inside the click, or Chrome refuses (§10.5). */
  async copy(tabId: number, { rules, ...order }: ShotOrder): Promise<void> {
    await this.run(tabId, { kind: 'taking' }, async () => {
      const png = { ...order, rules: { ...rules, format: 'png' as const } };
      const taking = this.take(tabId, png);
      const blob = taking.then(({ file: { file } }) => {
        if (file instanceof Blob) return file;
        throw new NoShot('not-copied');
      });
      const copying = this.deps.copyPicture(blob);
      const { file, ...taken } = await taking;
      if (!(await copying)) throw new NoShot('not-copied');
      return this.done({ ...taken, files: [file] }, png, null);
    });
  }

  /** Saves the whole page, at most `screens` of it (F12 "full page"). */
  async savePage(
    tabId: number,
    order: ShotOrder,
    place: ShotPlace,
    screens: number,
  ): Promise<void> {
    await this.run(tabId, { kind: 'scrolling', part: false, ...BEGUN }, async (stop) => {
      const page = await ShotPage.open(tabId, this.deps, stop);
      try {
        return await this.takeLong(tabId, page, order, place, screens, null);
      } finally {
        page.close();
      }
    });
  }

  private async takeLong(
    tabId: number,
    page: ShotPage,
    order: ShotOrder,
    place: ShotPlace,
    screens: number,
    part: Omit<ShotPart, 'cut'> | null,
  ): Promise<ShotDone> {
    let origin: Origin | null = null;
    const names: string[] = [];
    const files: PicturePart[] = [];
    let folder = '';
    const say = (progress: LongProgress): void =>
      this.put(tabId, { kind: 'scrolling', part: part !== null, ...progress });
    if (part !== null) say(BEGUN);
    const long = await takeWholePage({
      tabId,
      page,
      camera: this.camera,
      startWorker: this.deps.startWorker ?? startShotWorker,
      rules: order.rules,
      hideFixed: order.hideFixed,
      screens,
      caption: (fields) => {
        origin = originOf(fields);
        return order.caption ? captionOf(origin) : null;
      },
      say,
      save: async (file, number, incomplete) => {
        if (origin === null) throw new NoShot('failed');
        if (file.last) this.put(tabId, { kind: 'saving' });
        const which = { ...(number === null ? {} : { part: number }), incomplete };
        const written = await this.write(file.file, origin, order, place, which);
        names.push(written.name);
        files.push(file);
        ({ folder } = written);
      },
    });
    if (names.length === 0)
      throw new NoShot(long.ended === 'not-saved' ? 'not-saved' : 'failed', long.code);
    const saved = { names, folder };
    const what = part === null ? null : { ...part, cut: long.cut };
    return this.done({ ...long, files }, order, saved, { long, part: what });
  }

  /** One file, saved. */
  private async keep(
    tabId: number,
    { file, ...taken }: Taken,
    order: ShotOrder,
    place: ShotPlace,
    part: ShotPart | null = null,
  ): Promise<ShotDone> {
    this.put(tabId, { kind: 'saving' });
    const { name, folder } = await this.write(file.file, taken.origin, order, place);
    const saved = { names: [name], folder };
    return this.done({ ...taken, files: [file] }, order, saved, { part });
  }

  /** Ends the choosing, or a picture of the whole page: what there is of that is kept. */
  stop(tabId: number): void {
    this.running.get(tabId)?.abort();
  }

  forget(tabId: number): void {
    this.elsewhere.delete(tabId);
    if (this.states.delete(tabId)) this.notify();
  }

  private put(tabId: number, state: ShotState): void {
    this.states.set(tabId, state);
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  /** One at a time in each tab. */
  private async run(
    tabId: number,
    first: ShotState,
    shoot: (stop: AbortSignal) => Promise<ShotDone>,
  ): Promise<void> {
    if (this.isBusy(tabId)) return;
    const stop = new AbortController();
    this.running.set(tabId, stop);
    this.put(tabId, first);
    try {
      this.put(tabId, await shoot(stop.signal));
    } catch (error) {
      const { why, code } = error instanceof NoShot ? error : new NoShot('failed');
      if (!(error instanceof NoShot)) {
        logDiagnostic({ area: 'jobs', code: 'shots.capture-failed', detail: errorName(error) });
      }
      // Stopped before there was anything of it: as if it had never begun.
      if (why === 'stopped') this.forget(tabId);
      else this.put(tabId, { kind: 'failed', why, ...(code === undefined ? {} : { code }) });
    } finally {
      this.running.delete(tabId);
    }
  }

  private done(
    { files, scale, pageWidth }: { files: PicturePart[]; scale: number; pageWidth: number },
    { rules }: ShotOrder,
    saved: ShotDone['saved'],
    { long = null, part = null }: Partial<Pick<ShotDone, 'long' | 'part'>> = {},
  ): ShotDone {
    const sizes = files.map(({ file }) => file.size);
    return {
      kind: 'done',
      saved,
      pageWidth,
      width: files[0]?.width ?? 0,
      height: files.reduce((all, { height }) => all + height, 0),
      scale,
      oneX: rules.oneX,
      bytes: sizes.reduce((all, size) => all + size, 0),
      large: saved !== null && rules.format === 'png' && Math.max(...sizes) > LARGE_PICTURE_BYTES,
      long,
      part,
      fullWidth: this.deps.fullWidth ?? false,
    };
  }

  /** What the page shows, as one file; `page`: only the area the user drew on this one. */
  private async take(
    tabId: number,
    { rules, caption, hideFixed }: ShotOrder,
    { page, stop }: { page?: ShotPage; stop?: AbortSignal } = {},
  ): Promise<Taken> {
    const look = (): ReturnType<typeof this.look> => this.look(tabId, hideFixed, page, stop);
    const { view, origin, shot, area, cut } = await this.camera.inTurn(look);
    const { scale, ...frame } = frameOf(shot.size, view);
    const box = area === null ? frame : boxIn(area, { ...frame, scale });
    let file: PicturePart | null = null;
    const painter = new Painter(this.deps.startWorker ?? startShotWorker, (made) => {
      file = made;
    });
    try {
      const strip = caption ? captionOf(origin) : null;
      painter.begin({ rules, caption: strip, scale, rows: box.height });
      await painter.add(shot.picture, box);
      await painter.finish();
    } finally {
      painter.end();
    }
    if (file === null) throw new NoShot('failed');
    return { origin, file, scale, pageWidth: Math.round(view.width), cut };
  }

  /** The page's own word on its size, and Chrome's picture of it straight after. */
  private async look(tabId: number, hideFixed: boolean, chosenOn?: ShotPage, stop?: AbortSignal) {
    const page = chosenOn ?? (await ShotPage.open(tabId, this.deps, stop));
    try {
      const loaded = this.deps.fullWidth ?? false;
      const fields = await page.ask({ type: 'view', hideFixed, loaded });
      if (fields['hidden'] === true) throw new NoShot('not-shown');
      const view = readView(fields);
      if (view === null) throw new NoShot('no-answer');
      const area: PixelBox | null = chosenOn === undefined ? null : readPart(fields);
      if (chosenOn !== undefined) {
        if (area === null) throw new NoShot('no-answer');
        // Where it is in the picture isn't known then.
        if (view.pinch !== 1) throw new NoShot('pinched');
      }
      const shot: Shot = await this.camera.take(tabId);
      page.check();
      return { view, origin: originOf(fields), shot, area, cut: fields['cut'] === true };
    } finally {
      // The page puts back whatever we changed on it once the port is gone.
      page.close();
    }
  }

  private async write(
    file: Blob | FarFile,
    { url, title, at }: Origin,
    { rules }: ShotOrder,
    place: ShotPlace,
    which: { part?: number; incomplete?: boolean } = {},
  ): Promise<{ name: string; folder: string }> {
    const extension = rules.format === 'png' ? 'png' : 'jpg';
    const host = URL.parse(url)?.host ?? '';
    const names = shotNames({ host, title, at, extension, ...which });
    const { outcome, folder } =
      place === null || !(file instanceof Blob)
        ? await this.toDownloads(file, names)
        : await this.toFolder(file, names, place);
    if (outcome.kind === 'saved') return { name: outcome.name, folder };
    const code = outcome.kind === 'interrupted' ? outcome.reason : 'USER_CANCELED';
    logDiagnostic({ area: 'jobs', code: 'shots.save-failed', detail: code });
    throw new NoShot('not-saved', code);
  }

  private async toDownloads(
    file: Blob | FarFile,
    { folder, file: name }: ShotNames,
  ): Promise<{ outcome: SaveOutcome; folder: string }> {
    const { saveFile: save = saveFile } = this.deps;
    const { signal } = new AbortController();
    const path = `${folder}/${name}`;
    const outcome = await inDownloadTurn(signal, () =>
      file instanceof Blob ? save(file, path, signal) : saveFarFile(file, path, signal),
    );
    return { outcome, folder: `Downloads/${folder}` };
  }

  private async toFolder(
    file: Blob,
    { folder, file: wanted }: ShotNames,
    root: FileSystemDirectoryHandle,
  ): Promise<{ outcome: SaveOutcome; folder: string }> {
    const to = chosenFolder(root, folder);
    try {
      // A name of its own: nothing the user has there is ever written over.
      const name = await newFile(root, folder, wanted);
      const outcome = await to.save(file, name, new AbortController().signal);
      if (outcome.kind !== 'saved') await to.discard(name).catch(() => undefined);
      return { outcome, folder: to.folder };
    } catch (error) {
      const reason = folderReason(error instanceof Error ? error.name : '');
      return { outcome: { kind: 'interrupted', reason }, folder: to.folder };
    }
  }
}
