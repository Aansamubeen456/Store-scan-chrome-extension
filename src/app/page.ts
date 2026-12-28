// Which page the panel shows, and what it is (SRS F1, B5; docs/DESIGN.md §4.2). The panel follows
// its own window: the active tab, each tab switch and each finished load, and each click on the
// icon (D35). Probe first, network second: only a page with a Shopify signal gets one `/meta.json`
// request, which decides S3–S6 (F1 step 2c), and its profile (F2): a saved one first, labelled
// "as of", then the fresh one, saved while history is on (F2 step 4, F13).
import { classifyPage, type PageReading } from '../core/page/classify';
import { classifyRefusal } from '../core/page/injection';
import { parseProbeResult, type ProbeResult, type ProbeShopify } from '../core/page/probe-result';
import { isMetaAnswer, metaUrl } from '../core/shopify/meta';
import { viewingRoot } from '../core/shopify/prefix';
import { buildProfile, type StoreProfile } from '../core/shopify/profile';
import { checkPage, checkStore, type StoreCheck } from '../core/shopify/store-check';
import type { StoreScanDb } from '../db/open';
import { latestProfile, saveProfile } from '../db/profiles';
import { followConnectHandoff } from '../platform/connect';
import { newerHandoff, type ConnectHandoff } from '../shared/connect';
import { errorName } from '../shared/diagnostics';
import { logDiagnostic } from '../platform/diagnostics';
import { whenOnline } from '../platform/online';
import { runProbe, type ProbeOutcome } from '../platform/probe';
import { extensionVersion } from '../platform/storage';
import { activeTabId, currentWindowId, followTabs, tabStatus } from '../platform/tabs';
import {
  PAGE_LOAD_WAIT_MS,
  PAGE_STATUS_RECHECK_MS,
  PROBE_TIMEOUT_MS,
  STORE_CHECKS_KEPT,
} from '../shared/limits';
import type { ClickAccess } from './access';
import { unsavedVisit, visitSaved, type VisitRecord } from './app-history';
import { readHomeShopify } from './home';
import { storeRequest } from './net';
import { readSettings } from './settings';

type ShopifyReading = Extract<PageReading, { kind: 'shopify' }>;

/** The `/meta.json` check of a page with a Shopify signal. */
export type StoreStatus =
  /** `wait`: the store asked us to wait, or a failed request is about to be retried (§5.4). */
  | { kind: 'checking'; wait: { reason: 'limited' | 'retry'; until: number } | null }
  /**
   * `profile`: S3 and S4 only, null when no source gave a value. `saveFailed`: history is on but
   * this visit couldn't be saved. `visit`: where its apps are kept too, the same for every page the
   * user moves to while this check is kept.
   */
  | {
      kind: 'checked';
      check: StoreCheck;
      profile: StoreProfile | null;
      saveFailed: boolean;
      visit: VisitRecord;
    };

/** The store's newest saved profile, shown at once on a revisit while history is on (F2 step 4). */
export interface SavedProfile {
  profile: StoreProfile;
  /** The latest visit that found it. */
  lastSeenAt: number;
}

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
  /** S2, or a special case (admin, theme editor, Buy Button): no request is made. */
  | {
      kind: 'read';
      tabId: number;
      reading: Exclude<PageReading, ShopifyReading>;
      /** The page's; its images can be listed whatever the page is (F10). */
      origin: string;
    }
  /** A page with a Shopify signal: S3–S6 once its check is done. */
  | {
      kind: 'store';
      tabId: number;
      reading: ShopifyReading;
      probe: ProbeResult;
      status: StoreStatus;
      saved: SavedProfile | null;
    };

/**
 * Why a page is read: the panel follows its window's tabs, the user clicked the icon on it, the
 * user asked to read a page that is still loading ("Scan anyway"), or to check the store again.
 * Following reuses a store's earlier check; the other three check it afresh.
 */
type ReadMode = 'follow' | 'clicked' | 'anyway' | 'recheck';

export interface PageDeps {
  db: StoreScanDb;
  /** The panel's HTML parser (docs/DESIGN.md §6.5): the inline scripts' text. */
  inlineScripts(html: string): string[];
  /** The theme list in use, recorded with each saved profile (F15). */
  fingerprintVersion: number;
  /** The panel's record of the click's store access (§12.3); jobs read it. */
  access?: ClickAccess;
  /** A visit was saved: History shows it if it is open (F13). */
  onSaved?: () => void;
}

export interface PageWatch {
  /** "Scan anyway" while a page is still loading (F1). */
  scanAnyway(): void;
  /** "Try again" after a check that couldn't finish or a store that limited us. */
  recheck(): void;
  stop(): void;
}

/**
 * Checks kept per origin while the panel is open, so moving around a store doesn't ask it again
 * on every page (P4). A click on the icon, "Scan anyway" and "Try again" always ask afresh.
 */
const keepCheck = (check: StoreCheck): boolean => check.state !== 'unchecked';

/** A check kept for its origin, with the home page's copy of `Shopify` if it was read. */
interface KeptCheck {
  check: StoreCheck;
  home: ProbeShopify | null;
  visit: VisitRecord;
}

function profileOf(kept: KeptCheck, probe: ProbeResult): StoreProfile | null {
  const { check, home } = kept;
  if (check.state !== 'online' && check.state !== 'headless') return null;
  return buildProfile({
    page: probe.shopify,
    meta: check.state === 'online' ? check.meta : null,
    home,
  });
}

/** The diagnostics log names a store by host only (§11.7). */
function hostOf(origin: string): string {
  return new URL(origin).hostname;
}

export function watchPage(onState: (state: PageState) => void, deps: PageDeps): PageWatch {
  const startedAt = Date.now();
  let stopped = false;
  let windowId: number | null = null;
  let bound: number | null = null;
  /** Bumped on every new reading; an answer for an older one is dropped. */
  let generation = 0;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let recheckTimer: ReturnType<typeof setInterval> | undefined;
  let stopTabs = (): void => undefined;
  /** The store check in flight, stopped when another reading starts. */
  let checking: AbortController | null = null;
  let stopOnline = (): void => undefined;
  const checks = new Map<string, KeptCheck>();

  const show = (state: PageState): void => {
    if (!stopped) onState(state);
  };

  const stopWaiting = (): void => {
    clearTimeout(waitTimer);
    clearInterval(recheckTimer);
    checking?.abort();
    checking = null;
    stopOnline();
  };

  const remember = (origin: string, check: KeptCheck): void => {
    checks.delete(origin);
    checks.set(origin, check);
    for (const oldest of checks.keys()) {
      if (checks.size <= STORE_CHECKS_KEPT) break;
      checks.delete(oldest);
    }
  };

  /**
   * One `/meta.json` request decides S3–S6 (F1 step 2c, F2 step 2; §4.2 step 4). An online store
   * whose page gave no `Shopify.shop` also has its home page read (F2 fallback). The store's
   * password page is S5 by itself: nothing is asked, and nothing kept for the next page (D69).
   */
  async function check(
    tabId: number,
    reading: ShopifyReading,
    probe: ProbeResult,
    fresh: boolean,
    current: number,
  ): Promise<void> {
    const { origin } = probe;
    const storeKey = new URL(origin).host;
    let status: StoreStatus = { kind: 'checking', wait: null };
    let saved: SavedProfile | null = null;
    const render = (): void => {
      if (current === generation) show({ kind: 'store', tabId, reading, probe, status, saved });
    };

    const fromPage = checkPage(reading);
    const kept = fresh || fromPage !== null ? undefined : checks.get(origin);
    if (kept === undefined && fromPage === null) render();
    const { keepHistory } = await readSettings();
    if (current !== generation) return;
    if (keepHistory) {
      latestProfile(deps.db, storeKey).then(
        (row) => {
          saved = row === null ? null : { profile: row.profile, lastSeenAt: row.lastSeenAt };
          if (saved !== null) render();
        },
        (error: unknown) => {
          logDiagnostic({
            area: 'store',
            code: 'profile.read-failed',
            storeDomain: hostOf(origin),
            detail: errorName(error),
          });
        },
      );
    }

    const startedAt = Date.now();
    let result: KeptCheck;
    if (fromPage !== null) {
      result = { check: fromPage, home: null, visit: unsavedVisit() };
    } else if (kept !== undefined) {
      result = kept;
    } else {
      const controller = new AbortController();
      checking = controller;
      const onWait = (reason: 'limited' | 'retry', until: number): void => {
        status = { kind: 'checking', wait: { reason, until } };
        render();
      };
      const outcome = await storeRequest(metaUrl(origin), {
        expect: 'json',
        signal: controller.signal,
        accept: isMetaAnswer,
        onWait,
      });
      if (current !== generation) return;
      const checked = checkStore(reading, probe.path, outcome);
      if (checked.state === 'online' && checked.problem === 'changed') {
        logDiagnostic({ area: 'store', code: 'meta.changed', storeDomain: hostOf(origin) });
      }
      let home: ProbeShopify | null = null;
      if (checked.state === 'online' && reading.strength !== 'store') {
        status = { kind: 'checking', wait: null };
        const root = viewingRoot(probe.path, probe.shopify?.routesRoot);
        home = await readHomeShopify(origin, root, {
          signal: controller.signal,
          onWait,
          inlineScripts: deps.inlineScripts,
        });
        if (current !== generation) return;
      }
      checking = null;
      result = { check: checked, home, visit: unsavedVisit() };
      if (keepCheck(checked)) remember(origin, result);
      if (checked.state === 'unchecked' && checked.reason === 'offline') {
        // Checked again by itself once Chrome is back online, if this page is still shown (§5.4).
        stopOnline = whenOnline(() => {
          if (current === generation) void read(tabId, 'recheck');
        });
      }
    }

    const profile = profileOf(result, probe);
    const { visit } = result;
    status = { kind: 'checked', check: result.check, profile, saveFailed: false, visit };
    render();
    // A visit is a fresh check; moving around a store with a kept check saves nothing (F13).
    if (kept !== undefined || profile === null || !keepHistory) return;
    try {
      const saving = saveProfile(deps.db, {
        storeKey,
        origin,
        profile,
        startedAt,
        finishedAt: Date.now(),
        extensionVersion: extensionVersion(),
        fingerprintVersion: deps.fingerprintVersion,
      });
      // Set before the first look for apps can end, so what it finds waits for this snapshot.
      visit.saved = saving.catch(() => null);
      await saving;
      visitSaved(visit);
      deps.onSaved?.();
    } catch (error) {
      logDiagnostic({
        area: 'store',
        code: 'profile.save-failed',
        storeDomain: hostOf(origin),
        detail: errorName(error),
      });
      status = { ...status, saveFailed: true };
      render();
    }
  }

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
    if (reading.kind === 'pdf') return { kind: 'restricted', tabId, pdf: true };
    if (reading.kind === 'shopify') {
      return {
        kind: 'store',
        tabId,
        reading,
        probe,
        status: { kind: 'checking', wait: null },
        saved: null,
      };
    }
    return { kind: 'read', tabId, reading, origin: probe.origin };
  };

  /**
   * What a reading says about the click's access (§12.3, D56): a page read means access to its
   * origin (and, on another site, that the tab left its store); a refused page means the tab's
   * access has ended.
   */
  function noteAccess(tabId: number, outcome: ProbeOutcome): void {
    const access = deps.access;
    if (access === undefined || outcome.kind === 'timeout') return;
    if (outcome.kind === 'refused') {
      void access.lost(tabId);
      return;
    }
    const probe = parseProbeResult(outcome.value);
    if (probe !== null) access.readable(tabId, probe.origin);
  }

  /** A store tab in the background finished a load: read it only to notice a store left. */
  async function readQuietly(tabId: number): Promise<void> {
    const outcome = await runProbe(tabId, PROBE_TIMEOUT_MS);
    if (!stopped && tabId !== bound) noteAccess(tabId, outcome);
  }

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
    noteAccess(tabId, outcome);
    if (current !== generation) return;
    const state = outcomeState(tabId, outcome, clicked);
    if (state === 'gone') return followActiveTab();
    if (state.kind === 'store') {
      return check(tabId, state.reading, state.probe, mode !== 'follow', current);
    }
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
      status: (tabId, status) => {
        if (tabId === bound) void read(tabId, 'follow');
        else if (status === 'complete' && deps.access?.watches(tabId) === true) {
          void readQuietly(tabId);
        }
      },
      left: (tabId) => {
        if (tabId === bound) void followActiveTab();
      },
      closed: (tabId) => void deps.access?.lost(tabId),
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
    recheck() {
      if (bound !== null) void read(bound, 'recheck');
    },
    stop() {
      stopped = true;
      stopWaiting();
      stopTabs();
      stopHandoff();
    },
  };
}
