// Which page the panel shows, and what it is (SRS F1, B5; docs/DESIGN.md §4.2). The panel follows
// its own window: the active tab, each tab switch and each finished load, and each click on the
// icon (D35). No network request is made here — S3–S6 need `/meta.json`, the next step's work.
import { classifyPage, type PageReading } from '../core/page/classify';
import { classifyRefusal } from '../core/page/injection';
import { parseProbeResult, type ProbeResult } from '../core/page/probe-result';
import { followConnectHandoff } from '../platform/connect';
import { newerHandoff, type ConnectHandoff } from '../shared/connect';
import { logDiagnostic } from '../platform/diagnostics';
import { runProbe, type ProbeOutcome } from '../platform/probe';
import { activeTabId, currentWindowId, followTabs, tabStatus } from '../platform/tabs';
import { PAGE_LOAD_WAIT_MS, PAGE_STATUS_RECHECK_MS, PROBE_TIMEOUT_MS } from '../shared/limits';

export type PageState =
  | { kind: 'starting' }
  /** The tab is still loading; after 20 s the user may scan anyway (F1). */
  | { kind: 'waiting'; tabId: number; canScanAnyway: boolean }
  | { kind: 'reading'; tabId: number }
  /** S0. */
  | { kind: 'restricted'; tabId: number; pdf: boolean }
  /** S1. */
  | { kind: 'not-connected'; tabId: number | null }
  /** The probe took longer than 2 s (D14). */
  | { kind: 'no-answer'; tabId: number }
  /** The probe answered with something that isn't a reading. */
  | { kind: 'unreadable'; tabId: number }
  /** S2, a special case (admin, theme editor, Buy Button) or a page with a Shopify signal. */
  | { kind: 'read'; tabId: number; reading: PageReading; probe: ProbeResult };

/**
 * Why a page is read: the panel follows its window's tabs, the user clicked the icon on it, or the
 * user asked to read a page that is still loading ("Scan anyway").
 */
type ReadMode = 'follow' | 'clicked' | 'anyway';

export interface PageWatch {
  /** "Scan anyway" while a page is still loading (F1). */
  scanAnyway(): void;
  stop(): void;
}

export function watchPage(onState: (state: PageState) => void): PageWatch {
  const startedAt = Date.now();
  let stopped = false;
  let windowId: number | null = null;
  let bound: number | null = null;
  /** Bumped on every new reading; an answer for an older one is dropped. */
  let generation = 0;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let recheckTimer: ReturnType<typeof setInterval> | undefined;
  let stopTabs = (): void => undefined;

  const show = (state: PageState): void => {
    if (!stopped) onState(state);
  };

  const stopWaiting = (): void => {
    clearTimeout(waitTimer);
    clearInterval(recheckTimer);
  };

  /** `clicked`: the tab had finished loading when its icon was clicked, so it has access if any. */
  const outcomeState = (
    tabId: number,
    outcome: ProbeOutcome,
    clicked: boolean,
  ): PageState | 'gone' => {
    if (outcome.kind === 'timeout') {
      logDiagnostic({ area: 'page', code: 'probe.timeout' });
      return { kind: 'no-answer', tabId };
    }
    if (outcome.kind === 'refused') {
      const refusal = classifyRefusal(outcome.message);
      if (refusal === 'gone') return 'gone';
      // Chrome doesn't always say why it refuses (a blank tab gets the same words as a page
      // without access), but a page still refused right after its click is one Chrome keeps us
      // out of: S0, not "click the icon" again.
      return refusal === 'restricted' || clicked
        ? { kind: 'restricted', tabId, pdf: false }
        : { kind: 'not-connected', tabId };
    }
    const probe = parseProbeResult(outcome.value);
    if (probe === null) {
      logDiagnostic({ area: 'page', code: 'probe.malformed' });
      return { kind: 'unreadable', tabId };
    }
    const reading = classifyPage(probe);
    return reading.kind === 'pdf'
      ? { kind: 'restricted', tabId, pdf: true }
      : { kind: 'read', tabId, reading, probe };
  };

  async function read(tabId: number, mode: ReadMode): Promise<void> {
    generation += 1;
    const current = generation;
    stopWaiting();
    let clicked = false;
    if (mode !== 'anyway') {
      const status = await tabStatus(tabId);
      if (current !== generation) return;
      if (status === 'gone') return followActiveTab();
      if (status === 'loading') {
        show({ kind: 'waiting', tabId, canScanAnyway: false });
        waitTimer = setTimeout(() => {
          if (current === generation) show({ kind: 'waiting', tabId, canScanAnyway: true });
        }, PAGE_LOAD_WAIT_MS);
        // Chrome's "complete" event is the usual signal; this catches one that was missed.
        recheckTimer = setInterval(() => {
          void tabStatus(tabId).then((next) => {
            if (current === generation && next !== 'loading') void read(tabId, 'follow');
          });
        }, PAGE_STATUS_RECHECK_MS);
        return;
      }
      clicked = mode === 'clicked';
    }
    show({ kind: 'reading', tabId });
    const outcome = await runProbe(tabId, PROBE_TIMEOUT_MS);
    if (current !== generation) return;
    const state = outcomeState(tabId, outcome, clicked);
    if (state === 'gone') return followActiveTab();
    show(state);
  }

  async function bind(tabId: number | null, mode: ReadMode = 'follow'): Promise<void> {
    bound = tabId;
    if (tabId === null) {
      generation += 1;
      stopWaiting();
      show({ kind: 'not-connected', tabId: null });
      return;
    }
    await read(tabId, mode);
  }

  async function followActiveTab(): Promise<void> {
    if (windowId === null) return;
    const tabId = await activeTabId(windowId);
    if (!stopped) await bind(tabId);
  }

  void (async () => {
    windowId = await currentWindowId();
    if (stopped) return;
    if (windowId === null) {
      show({ kind: 'not-connected', tabId: null });
      return;
    }
    stopTabs = followTabs(windowId, {
      activated: (tabId) => void bind(tabId),
      // Loading shows "Waiting for page…"; a finished load is read again. Same-site navigation
      // keeps the click's access; another site loses it (→ S1).
      status: (tabId) => {
        if (tabId === bound) void read(tabId, 'follow');
      },
      left: (tabId) => {
        if (tabId === bound) void followActiveTab();
      },
    });
    await followActiveTab();
  })();

  // A click on the icon after this panel opened: connect to that tab, now with access (D35). A
  // hand-off from before is the click that opened this panel, already covered by the active tab.
  // The stored value and the message can arrive in either order, and twice: only a newer one counts.
  let latest: ConnectHandoff | null = null;
  const stopHandoff = followConnectHandoff((handoff) => {
    if (handoff.at < startedAt || newerHandoff(latest, handoff) !== handoff) return;
    if (latest !== null && latest.at === handoff.at && latest.tabId === handoff.tabId) return;
    latest = handoff;
    void bind(handoff.tabId, 'clicked');
  });

  return {
    scanAnyway() {
      if (bound !== null) void read(bound, 'anyway');
    },
    stop() {
      stopped = true;
      stopWaiting();
      stopTabs();
      stopHandoff();
    },
  };
}
