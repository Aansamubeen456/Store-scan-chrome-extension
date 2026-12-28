// The panel's side of a screenshot at the window's full width (SRS F12; docs/DESIGN.md §10.5, D65): asks
// for it, and shows how it went once it is open again. What is shown is forgotten outside this panel.
import type { FullWidthOrder } from '../shared/full-width';
import { logDiagnostic } from '../platform/diagnostics';
import {
  dropFullWidthRecord,
  followFullWidthRecord,
  orderFullWidth,
  showOnIcon,
  stopFullWidth,
} from '../platform/full-width';
import { tabStatus } from '../platform/tabs';
import { STRINGS } from '../shared/strings';
import type { FullWidthShot } from './full-width';
import { isOver, type NoPicture, type Screenshots } from './shots';

/** Not what the user or the page did. */
const LOGGED: ReadonlySet<NoPicture> = new Set(['failed', 'interrupted', 'not-saved']);

/** One per panel page. */
export class FullWidthResults {
  /** What nobody has seen yet. */
  private left: FullWidthShot | null = null;

  constructor(private readonly shots: Screenshots) {
    followFullWidthRecord((record) => void this.hear(record as FullWidthShot));
  }

  /** The panel is closed as soon as it has begun. */
  async order(order: FullWidthOrder): Promise<void> {
    if (this.shots.isBusy(order.tabId)) return;
    const answer = await orderFullWidth(order);
    if (answer !== 'begun') this.shots.adopt(order.tabId, { kind: 'failed', why: answer });
  }

  /** One that is under way for this tab, though the panel is open. */
  stop(tabId: number): void {
    if (this.left?.tabId === tabId && !isOver(this.left.state)) void stopFullWidth();
  }

  /** Whether there was one for this tab that the user sees only now: it is on the screen. */
  shown(tabId: number): boolean {
    if (this.left?.tabId !== tabId || !isOver(this.left.state)) return false;
    const { state } = this.left;
    // The service worker has no log: it never opens the database (D30).
    if (state.kind === 'failed' && LOGGED.has(state.why)) {
      const code = state.why === 'not-saved' ? 'shots.save-failed' : 'shots.capture-failed';
      logDiagnostic({ area: 'jobs', code, detail: state.code ?? state.why });
    }
    this.forget();
    return true;
  }

  closed(tabId: number): void {
    if (this.left?.tabId === tabId && isOver(this.left.state)) this.forget();
  }

  private async hear(record: FullWidthShot): Promise<void> {
    const { tabId, state } = record;
    this.left = record;
    this.shots.adopt(tabId, state);
    // Nobody can come back to it: the icon would say so until Chrome is closed.
    if (isOver(state) && (await tabStatus(tabId)) === 'gone' && this.left === record) this.forget();
  }

  private forget(): void {
    this.left = null;
    void dropFullWidthRecord();
    void showOnIcon('', STRINGS.appName);
  }
}
