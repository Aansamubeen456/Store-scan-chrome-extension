// A screenshot of the whole page, or of one part of it that may be higher than the window (SRS F12; docs/
// DESIGN.md §10.2–§10.5): sends the page to one screen after another, has each taken and joined below the last, and hands over every file as soon as it is full.
// Whatever ends it early, what there is by then is finished and kept.
import { LongPicture, readScreen, type ScreenNow } from '../core/shots/long';
import type { PicturePart, PictureRequest } from '../core/shots/picture';
import { logDiagnostic } from '../platform/diagnostics';
import { errorName } from '../shared/diagnostics';
import { FRAME_GAP_MS, SHOT_SETTLE_MS, SHOT_UNSHOWN_MS } from '../shared/limits';
import { Painter, type ShotWorker } from './shot-painter';
import { NoShot, type Camera, type Shot, type ShotFailure, type ShotPage } from './shot-page';

export type LongEnd =
  | 'whole'
  /** As long as the setting allows. */
  | 'length'
  /** The page wouldn't scroll where it was told to. */
  | 'stuck'
  /** The window or its zoom changed, twice. */
  | 'changed'
  | ShotFailure;

export interface LongProgress {
  done: number;
  of: number;
  leftMs: number;
  /** The page isn't shown: it goes on once it is. */
  waiting: boolean;
  /** Begun once more, because the page or its window changed. */
  again: boolean;
}

export interface LongResult {
  ended: LongEnd;
  /** With `not-saved`: why. */
  code?: string;
  screens: number;
  /** It changed above what was taken already, and nothing could be done about that. */
  seams: boolean;
  /** Images that hadn't loaded when they were taken. */
  unloaded: number;
  /** It got longer while it was taken. */
  grew: boolean;
  /** Some of the part that was wanted can't be seen on the page, so it isn't in the picture. */
  cut: boolean;
  scale: number;
  pageWidth: number;
}

export interface LongShot {
  tabId: number;
  page: ShotPage;
  camera: Camera;
  startWorker(): ShotWorker;
  rules: Extract<PictureRequest, { kind: 'start' }>['rules'];
  hideFixed: boolean;
  /** At most so many screens (F14). */
  screens: number;
  /** The first screen is known: the strip above the picture, if there is to be one. */
  caption(fields: Readonly<Record<string, unknown>>): readonly [string, string] | null;
  say(progress: LongProgress): void;
  /** `part`: which file this is, or null when there is only one. Rejects with a `NoShot`. */
  save(file: PicturePart, part: number | null, incomplete: boolean): Promise<void>;
}

/** Tries before a page that won't keep still is given up. */
const TRIES = 3;
/** Files waiting to be written: more would fill the memory. */
const UNSAVED_MAX = 2;

type Outcome = LongEnd | 'again';

class Files {
  private made = 0;
  private unsaved = 0;
  private saving = Promise.resolve();
  failure: NoShot | null = null;
  incomplete = false;

  constructor(private readonly save: LongShot['save']) {}

  /** Once there is one, there is no going back to the beginning. */
  get any(): boolean {
    return this.made > 0;
  }

  readonly add = (file: PicturePart): void => {
    this.made += 1;
    this.unsaved += 1;
    const part = file.last && this.made === 1 ? null : this.made;
    const incomplete = file.last && this.incomplete;
    this.saving = this.saving
      .then(() => (this.failure === null ? this.save(file, part, incomplete) : undefined))
      .catch((error: unknown) => {
        this.failure ??= error instanceof NoShot ? error : new NoShot('failed');
      })
      .finally(() => {
        this.unsaved -= 1;
      });
  };

  async settle(most = 0): Promise<void> {
    if (this.unsaved > most) await this.saving;
  }
}

export async function takeWholePage(shot: LongShot): Promise<LongResult> {
  const { page, startWorker } = shot;
  const files = new Files((file, part, incomplete) => shot.save(file, part, incomplete));
  const result: LongResult = {
    ended: 'whole',
    screens: 0,
    seams: false,
    unloaded: 0,
    grew: false,
    cut: false,
    scale: 1,
    pageWidth: 0,
  };
  let again = false;
  for (;;) {
    const painter = new Painter(startWorker, files.add);
    try {
      const pass = new Pass(shot, painter, files, result, again);
      const outcome = await pass.run();
      if (outcome === 'again') {
        again = true;
        continue;
      }
      // The page is itself again while the last file is still being made.
      page.close();
      result.ended = outcome;
      files.incomplete = outcome !== 'whole' && outcome !== 'length';
      if (pass.failure !== null) result.code = pass.failure.code;
      // Nothing was taken: there is no file to speak of.
      if (result.screens === 0) throw pass.failure ?? new NoShot('failed');
      try {
        if (files.failure === null) await painter.finish();
      } catch (error) {
        // The worker broke. What was saved before is still there.
        if (!files.any) throw error;
        result.ended = 'failed';
      }
      await files.settle();
      if (files.failure !== null) {
        result.ended = files.failure.why;
        result.code = files.failure.code;
      }
      return result;
    } finally {
      painter.end();
    }
  }
}

/** From the top of the page down, once. */
class Pass {
  failure: NoShot | null = null;
  private readonly picture: LongPicture;
  private painting = Promise.resolve();
  private last: ScreenNow | null = null;
  private firstTotal = 0;
  private busyMs = 0;

  constructor(
    private readonly shot: LongShot,
    private readonly painter: Painter,
    private readonly files: Files,
    private readonly result: LongResult,
    private readonly again: boolean,
  ) {
    this.picture = new LongPicture(shot.screens);
    result.screens = 0;
    result.seams = false;
  }

  async run(): Promise<Outcome> {
    try {
      const outcome = await this.scroll();
      await this.painting;
      return outcome;
    } catch (error) {
      this.failure = error instanceof NoShot ? error : new NoShot('failed');
      if (!(error instanceof NoShot)) {
        logDiagnostic({ area: 'jobs', code: 'shots.capture-failed', detail: errorName(error) });
      }
      // The last piece may still be on its way into the picture.
      await this.painting.catch(() => undefined);
      return this.failure.why;
    }
  }

  private get isFirst(): boolean {
    return this.result.screens === 0;
  }

  private async scroll(): Promise<Outcome> {
    const { picture, result } = this;
    let tries = 0;
    for (;;) {
      const began = performance.now();
      const { now, fields } = await this.screen();
      if (!this.isFirst) {
        if (now.shift !== 0) {
          if (await this.canRestart()) return 'again';
          result.seams = true;
          picture.follow(now.shift);
          if ((tries += 1) < TRIES) continue;
          return 'stuck';
        }
        // Asked for after the last screen too: pages that grow at their end have had time to.
        if (picture.isWhole(now)) return 'whole';
        if (picture.isFull()) return 'length';
      }
      const taken = await this.take();
      if (taken === null) continue;
      if (Math.abs(taken.top - now.top) > 0.5) {
        // Something of the page's moved it under the camera.
        if ((tries += 1) < TRIES) continue;
        return 'stuck';
      }
      tries = 0;
      const { shot } = taken;
      const placed = picture.place(now, shot.size);
      if (placed.kind === 'changed') return (await this.canRestart()) ? 'again' : 'changed';
      if (placed.kind === 'stuck') return 'stuck';
      if (this.isFirst) this.begin(now, fields);
      await this.painting;
      await this.files.settle(UNSAVED_MAX - 1);
      if (this.files.failure !== null) throw this.files.failure;
      this.painting = this.painter.add(shot.picture, placed.piece);
      this.painting.catch(() => undefined);
      result.screens += 1;
      result.unloaded = now.unloaded;
      result.grew = now.total - this.firstTotal > now.box.height;
      this.last = now;
      result.cut ||= now.cut;
      this.busyMs += performance.now() - began;
      this.say(false);
      // Unlike a page, one part of it doesn't grow at its end when that is reached.
      if (now.part && picture.isWhole(now)) return 'whole';
    }
  }

  private begin(now: ScreenNow, fields: Readonly<Record<string, unknown>>): void {
    const { picture, painter, shot, result } = this;
    this.firstTotal = now.total;
    result.scale = picture.scale;
    result.pageWidth = Math.round(now.view.width);
    painter.begin({
      rules: shot.rules,
      caption: shot.caption(fields),
      scale: picture.scale,
      rows: picture.rowsOf(now),
    });
  }

  private async canRestart(): Promise<boolean> {
    await this.painting;
    return !this.again && !this.files.any;
  }

  private async screen(): Promise<{ now: ScreenNow; fields: Readonly<Record<string, unknown>> }> {
    const { page, hideFixed } = this.shot;
    const step = { type: 'step', top: this.picture.next, first: this.isFirst, hideFixed };
    const fields = await page.ask(step, () => this.say(true));
    const now = readScreen(fields);
    if (now === null) throw new NoShot('no-answer');
    if (now.view.pinch !== 1) throw new NoShot('pinched');
    return { now, fields };
  }

  /** Chrome's picture, and where the page was right after it; null while the page isn't shown. */
  private async take(): Promise<{ shot: Shot; top: number } | null> {
    const { tabId, page, camera } = this.shot;
    let shot: Shot;
    try {
      shot = await camera.inTurn(() => camera.take(tabId));
    } catch (error) {
      page.check();
      if (!(error instanceof NoShot) || error.why !== 'not-shown') throw error;
      this.say(true);
      await camera.waitFor(SHOT_UNSHOWN_MS);
      return null;
    }
    // Asked, not only looked at: word of the user's hand on the page may still be under way.
    const { top } = await page.ask({ type: 'still' });
    if (typeof top !== 'number') throw new NoShot('no-answer');
    return { shot, top };
  }

  private say(waiting: boolean): void {
    const { last, picture, result, again } = this;
    const { done, of } = last === null ? { done: 0, of: 0 } : picture.progress(last);
    const each =
      result.screens === 0 ? FRAME_GAP_MS + SHOT_SETTLE_MS : this.busyMs / result.screens;
    this.shot.say({ done, of, leftMs: (of - done) * each, waiting, again });
  }
}
