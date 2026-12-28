// A screenshot at the window's full width (SRS F12 "Capture at full width"; docs/DESIGN.md §10.5, D65):
// the one piece of work that runs in the service worker, because the panel, which narrows the page, is
// closed for it. The capture itself is the panel's own (`shots.ts`); its worker and its files are in the
// offscreen document. How it goes is on the icon, and how it went is there for the next panel.
import type { FullWidthOrder, FullWidthRecord } from '../shared/full-width';
import {
  closePanel,
  keepAwake,
  readFullWidthRecord,
  showOnIcon,
  writeFullWidthRecord,
} from '../platform/full-width';
import { closeOffscreen, FarWorker, openOffscreen } from '../platform/far-worker';
import { pageWidth } from '../platform/tabs';
import { FULL_WIDTH_UNSHOWN_MS, LAID_OUT_MAX_MS, LAID_OUT_STEADY_MS } from '../shared/limits';
import { STRINGS } from '../shared/strings';
import { isOver, Screenshots, type ShotDeps, type ShotState } from './shots';

const S = STRINGS.screenshots.icon;

export type FullWidthShot = FullWidthRecord<ShotState>;

interface Run {
  windowId: number;
  tabId: number;
  shots: Screenshots;
  stopped: boolean;
}

/** On the icon: per cent, of which three figures fit, then "done". */
function iconOf(state: ShotState): readonly [badge: string, title: string] {
  switch (state.kind) {
    case 'done':
      return [S.done, S.doneTitle];
    case 'failed':
      return [S.failed, S.failedTitle];
    case 'scrolling':
      if (state.waiting) return [S.waiting, S.waitingTitle];
      if (state.of > 0) {
        // Not a hundred before the file is there.
        const part = `${Math.min(99, Math.floor((100 * state.done) / state.of))}%`;
        return [part, S.takingTitle];
      }
  }
  return [S.waiting, S.takingTitle];
}

const LOOK_AGAIN_MS = 50;
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class FullWidth {
  private run: Run | null = null;

  /** For tests; the service worker uses the real ones. */
  constructor(private readonly deps: Partial<ShotDeps> = {}) {}

  /** Chrome may end a service worker at any time: nobody is taking the screenshot any more then. */
  async recover(): Promise<void> {
    const left = (await readFullWidthRecord()) as FullWidthShot | null;
    // Begun meanwhile: that one is alive.
    if (left === null || isOver(left.state) || this.run !== null) return;
    await Promise.all([this.say(left, { kind: 'failed', why: 'interrupted' }), closeOffscreen()]);
  }

  /** False while another one is under way. */
  begin(order: FullWidthOrder): boolean {
    if (this.run !== null) return false;
    const { tabId, windowId } = order;
    const shots = new Screenshots({
      copyPicture: () => Promise.resolve(false),
      startWorker: () => new FarWorker(),
      // Nobody may come back to the page for hours, and it would begin to scroll by itself then.
      unshownMs: FULL_WIDTH_UNSHOWN_MS,
      ...this.deps,
      fullWidth: true,
    });
    this.run = { tabId, windowId, shots, stopped: false };
    void this.take(order, this.run);
    return true;
  }

  /** The panel is opened in that window: the page gets narrower, so what there is has to do. */
  panelOpens(windowId: number): void {
    if (this.run?.windowId === windowId) this.stop();
  }

  stop(): void {
    if (this.run === null) return;
    this.run.stopped = true;
    this.run.shots.stop(this.run.tabId);
  }

  private async take(order: FullWidthOrder, run: Run): Promise<void> {
    const { tabId, windowId, whole, format, oneX, caption, hideFixed, screens } = order;
    const { shots } = run;
    const sleep = keepAwake();
    let end: ShotState = { kind: 'failed', why: 'stopped' };
    try {
      void this.say(order, { kind: 'taking' });
      // While the panel is there to say so, if this can't be done.
      await openOffscreen();
      const before = await pageWidth(tabId);
      if (!run.stopped) {
        await closePanel(windowId);
        await this.laidOut(tabId, before);
      }
      if (!run.stopped) {
        shots.follow(() => {
          const now = shots.of(tabId);
          if (now !== null && !isOver(now)) void this.say(order, now);
        });
        const what = { rules: { format, oneX }, caption, hideFixed };
        await (whole ? shots.savePage(tabId, what, null, screens) : shots.save(tabId, what, null));
        end = shots.of(tabId) ?? end;
      }
    } catch {
      end = { kind: 'failed', why: 'failed' };
    }
    await closeOffscreen();
    this.run = null;
    await this.say(order, end);
    sleep();
  }

  /**
   * The page gets the panel's room a moment after Chrome says that the panel is closed. Its width is
   * waited for, and then until it stays: it never changes where there was no panel beside the page.
   */
  private async laidOut(tabId: number, before: number | null): Promise<void> {
    const began = performance.now();
    let last = before;
    let steadyFrom = Infinity;
    for (;;) {
      await wait(LOOK_AGAIN_MS);
      const width = await pageWidth(tabId);
      const now = performance.now();
      if (width !== last) steadyFrom = now;
      last = width;
      if (now - steadyFrom >= LAID_OUT_STEADY_MS || now - began >= LAID_OUT_MAX_MS) return;
    }
  }

  /** For the next panel, and on the icon. */
  private async say({ tabId, windowId }: Run | FullWidthOrder | FullWidthShot, state: ShotState) {
    const record: FullWidthShot = { tabId, windowId, state };
    await Promise.all([writeFullWidthRecord(record), showOnIcon(...iconOf(state))]).catch(
      () => undefined,
    );
  }
}
