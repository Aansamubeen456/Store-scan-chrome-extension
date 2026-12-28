// What every screenshot needs (SRS F12; docs/DESIGN.md §10.2): the talk with the page being taken, and
// Chrome's camera, which all windows share. The page's side undoes whatever it changed as soon as this
// one closes, whichever way that happens (D13).
import { sizeOfPicture } from '../core/shots/long';
import { captureTab, type Capture } from '../platform/capture';
import { logDiagnostic } from '../platform/diagnostics';
import { openHelper, type HelperPort } from '../platform/helper';
import { FRAME_BUSY_MS, FRAME_GAP_MS, FRAME_REFUSED_MS, VIEW_ANSWER_MS } from '../shared/limits';

export type ShotFailure =
  /** The tab isn't the one its window shows, or the window is minimised. */
  | 'not-shown'
  /** Chrome ended the click's access, or never gave any. */
  | 'refused'
  | 'forbidden'
  /** The page doesn't answer: one that never pauses, say. */
  | 'no-answer'
  /** The tab went to another page meanwhile. */
  | 'moved'
  /** The user used the page while it was scrolled for them. */
  | 'input'
  /** The panel's own button. */
  | 'stopped'
  /** Pinched larger with two fingers: its screens wouldn't fit together. */
  | 'pinched'
  /** The part of the page that was chosen isn't there any more, or can't be seen. */
  | 'gone'
  | 'failed'
  | 'not-saved'
  | 'not-copied';

export class NoShot extends Error {
  constructor(
    readonly why: ShotFailure,
    /** Why the file couldn't be written, in Chrome's words or ours. */
    readonly code?: string,
  ) {
    super(why);
  }
}

type Fields = Readonly<Record<string, unknown>>;

interface Question {
  id: number;
  answered(fields: Fields): void;
  waiting(): void;
  failed(why: NoShot): void;
}

export interface PageDeps {
  open?: typeof openHelper;
  answerMs?: number;
  /** How long a page that isn't shown is waited for; without it, until the user is back or stops it. */
  unshownMs?: number;
}

export class ShotPage {
  private port: HelperPort | null = null;
  private question: Question | null = null;
  private asked = 0;
  private over: NoShot | null = null;
  private readonly ended: Promise<never>;
  private end: (why: NoShot) => void = () => undefined;

  private constructor(
    private readonly answerMs: number,
    private readonly unshownMs: number,
  ) {
    this.ended = new Promise<never>((_, reject) => {
      this.end = (why) => {
        this.over ??= why;
        reject(this.over);
      };
    });
    this.ended.catch(() => undefined);
  }

  /** `stop`: nothing more is wanted of it. */
  static async open(
    tabId: number,
    { open = openHelper, answerMs = VIEW_ANSWER_MS, unshownMs = Infinity }: PageDeps,
    stop?: AbortSignal,
  ): Promise<ShotPage> {
    const page = new ShotPage(answerMs, unshownMs);
    const opened = await open(tabId, {
      message: (fields) => page.hear(fields),
      closed: () => page.end(new NoShot('moved')),
    });
    if (opened.kind === 'refused') throw new NoShot('refused');
    page.port = opened.port;
    const stopped = (): void => {
      page.end(new NoShot('stopped'));
      page.close();
    };
    if (stop?.aborted === true) stopped();
    stop?.addEventListener('abort', stopped);
    return page;
  }

  /** `waiting`: the page isn't shown, or the user is to choose: no answer before that. */
  async ask(
    request: { type: string } & Record<string, unknown>,
    waiting: () => void = () => undefined,
  ): Promise<Fields> {
    this.check();
    const id = (this.asked += 1);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = new Promise<Fields>((resolve, reject) => {
      const wait = (ms: number, why: ShotFailure): void => {
        clearTimeout(timer);
        if (ms < Infinity) timer = setTimeout(() => reject(new NoShot(why)), ms);
      };
      wait(this.answerMs, 'no-answer');
      this.question = {
        id,
        answered: resolve,
        failed: reject,
        waiting: () => {
          wait(this.unshownMs, 'not-shown');
          waiting();
        },
      };
    });
    try {
      this.port?.send({ ...request, id });
      return await Promise.race([answer, this.ended]);
    } finally {
      clearTimeout(timer);
      this.question = null;
    }
  }

  /** Something that needs no answer. */
  tell(message: { type: string } & Record<string, unknown>): void {
    this.port?.send(message);
  }

  /** What Chrome took last may be the next page already, or this one with the user's hand on it. */
  check(): void {
    if (this.over !== null) throw this.over;
  }

  close(): void {
    this.port?.close();
    this.port = null;
  }

  private hear(fields: Fields): void {
    if (fields['type'] === 'input') this.end(new NoShot('input'));
    if (fields['id'] !== this.question?.id) return;
    // Both mean that the user is to do something first, however long that takes.
    if (fields['type'] === 'waiting' || fields['type'] === 'choosing') this.question?.waiting();
    else if (fields['type'] === 'gone') this.question?.failed(new NoShot('gone'));
    else this.question?.answered(fields);
  }
}

/** One picture at a time for all windows together, and a pause after each: Chrome counts them so. */
const FRAME_LOCK = 'frame';

export interface CameraDeps {
  capture?: (tabId: number) => Promise<Capture>;
  waitFor?: (ms: number) => Promise<void>;
}

export interface Shot {
  /** Chrome's picture of the window, as a `data:` address. */
  picture: string;
  size: { width: number; height: number };
}

export class Camera {
  constructor(private readonly deps: CameraDeps) {}

  waitFor(ms: number): Promise<void> {
    const { waitFor = (time) => new Promise((resolve) => setTimeout(resolve, time)) } = this.deps;
    return waitFor(ms);
  }

  /** Resolves as soon as `take` does; the next one, in any window, waits a little longer. */
  inTurn<T>(take: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      navigator.locks
        .request(FRAME_LOCK, async () => {
          try {
            resolve(await take());
          } catch (error) {
            reject(error as Error);
          }
          await this.waitFor(FRAME_GAP_MS);
        })
        .catch(reject);
    });
  }

  /** In its turn only. "Too many" and "no access" are each asked once more (§10.2). */
  async take(tabId: number): Promise<Shot> {
    const { capture = captureTab } = this.deps;
    let taken = await capture(tabId);
    if (taken.kind === 'too-many' || taken.kind === 'refused') {
      await this.waitFor(taken.kind === 'refused' ? FRAME_REFUSED_MS : FRAME_BUSY_MS);
      taken = await capture(tabId);
    }
    const size = taken.kind === 'taken' ? sizeOfPicture(taken.picture) : null;
    if (taken.kind === 'taken' && size !== null) return { picture: taken.picture, size };
    if (taken.kind === 'taken' || taken.kind === 'too-many' || taken.kind === 'failed') {
      const detail = taken.kind === 'too-many' ? 'TooMany' : 'Failed';
      logDiagnostic({ area: 'jobs', code: 'shots.capture-failed', detail });
      throw new NoShot('failed');
    }
    throw new NoShot(taken.kind);
  }
}
