// Which apps the store page in a tab shows (SRS F4 "Timing"): a look when the panel connects, a
// second one 10 s later for apps that load late, and one whenever the user asks. None of them makes
// a request: everything comes from the page itself and the app list in use. Only when the user asks
// for the store's other pages are those requested (other-pages.ts).
import { readingOf, type AppReading } from '../core/fingerprints/findings';
import {
  detectApps,
  questionsOf,
  type AppDetection,
  type PageRead,
} from '../core/fingerprints/match';
import type { FingerprintList } from '../core/fingerprints/list';
import { mergeSignals, parseAppSignals, type AppSignals } from '../core/fingerprints/signals';
import { readAppSignals } from '../inject/apps';
import { logDiagnostic } from '../platform/diagnostics';
import { runInPage } from '../platform/probe';
import { errorName } from '../shared/diagnostics';
import { APP_SECOND_LOOK_MS, PROBE_TIMEOUT_MS } from '../shared/limits';
import { APP_PROBE_LIMITS } from './app-probe';
import {
  otherPages,
  type OtherPagesDeps,
  type OtherPagesState,
  type StorePage,
} from './other-pages';

export type AppsState =
  /** The first look, or a new one after a look that failed. */
  | { kind: 'looking' }
  /** No look has worked: the page didn't answer, or we have no access to it any more. */
  | { kind: 'failed' }
  | {
      kind: 'found';
      detection: AppDetection;
      /** The latest look that worked. */
      at: number;
      /** A look is running now. */
      looking: boolean;
      /** The automatic second look is still to come. */
      second: boolean;
      /** A look after `at` didn't work: what is shown is older than it. */
      lastFailed: boolean;
      /** The store's other pages: read, not read and why, or being read. */
      others: OtherPagesState;
      /** History is on, but what was found couldn't be saved to it. */
      saveFailed: boolean;
    };

export interface AppsWatch {
  /** "Scan again": this page only. */
  look(): void;
  /** The store's other pages, once a look has worked: it gives the links to them. */
  readOthers(): void;
  stop(): void;
}

/** `origin`: the store the panel shows; a page of any other is not read into it. */
export interface AppsPage extends StorePage {
  tabId: number;
}

export interface AppsDeps extends OtherPagesDeps {
  /** Keeps what was read with the visit in history (F13). */
  save(readings: readonly AppReading[]): Promise<void>;
}

/** Looks at the page until stopped. What any look at it found stays found. */
export function watchApps(
  page: AppsPage,
  list: FingerprintList,
  deps: AppsDeps,
  onState: (state: AppsState) => void,
): AppsWatch {
  const asked = questionsOf(list);
  const others = otherPages(page, list, asked, deps, () => {
    show();
    if (others.state().reading === null) save();
  });
  let stopped = false;
  let looking = false;
  let second = true;
  let lastFailed = false;
  let seen: { signals: AppSignals; firstAt: number; at: number } | null = null;
  let saveFailed = false;
  /** Saves wait for each other: each builds on what the last one left. */
  let saving = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (): void => {
    if (stopped) return;
    if (seen === null) return onState({ kind: looking ? 'looking' : 'failed' });
    const elsewhere = others.state();
    onState({
      kind: 'found',
      detection: detectApps(
        seen.signals,
        list,
        elsewhere.pages.filter((one): one is typeof one & PageRead => one.kind === 'read'),
      ),
      at: seen.at,
      looking,
      second,
      lastFailed,
      others: elsewhere,
      saveFailed,
    });
  };

  const save = (): void => {
    if (seen === null) return;
    const { signals, firstAt, at } = seen;
    const readings: AppReading[] = [
      // Apps that load late are still missing before the second look.
      readingOf(page, signals, asked, { from: 'open', firstAt, at, settled: !second }),
    ];
    for (const other of others.state().pages) {
      if (other.kind !== 'read') continue;
      const where = { path: other.path, root: page.root };
      const look = { from: 'html', firstAt: other.at, at: other.at, settled: true } as const;
      readings.push(readingOf(where, other.signals, asked, look));
    }
    const done = (failed: boolean): void => {
      if (failed === saveFailed) return;
      saveFailed = failed;
      show();
    };
    saving = saving
      .then(() => deps.save(readings))
      .then(
        () => done(false),
        (error: unknown) => {
          logDiagnostic({
            area: 'store',
            code: 'apps.save-failed',
            storeDomain: new URL(page.origin).hostname,
            detail: errorName(error),
          });
          done(true);
        },
      );
  };

  async function read(): Promise<AppSignals | null> {
    const outcome = await runInPage(
      page.tabId,
      readAppSignals,
      { ...asked, ...APP_PROBE_LIMITS },
      PROBE_TIMEOUT_MS,
    );
    if (stopped) return null;
    if (outcome.kind === 'timeout') logDiagnostic({ area: 'page', code: 'apps.timeout' });
    if (outcome.kind !== 'read') return null;
    const signals = parseAppSignals(outcome.value, asked);
    if (signals === null) logDiagnostic({ area: 'page', code: 'apps.malformed' });
    // The tab may have moved on while we asked; the page watcher follows it.
    return signals?.origin === page.origin ? signals : null;
  }

  async function look(): Promise<void> {
    if (looking || stopped) return;
    looking = true;
    show();
    const signals = await read();
    looking = false;
    lastFailed = signals === null;
    if (signals !== null) {
      const at = Date.now();
      seen = {
        signals: seen === null ? signals : mergeSignals(seen.signals, signals),
        firstAt: seen?.firstAt ?? at,
        at,
      };
    }
    show();
    if (signals !== null) save();
  }

  void look();
  timer = setTimeout(() => {
    second = false;
    // A look the user just asked for is this one; `show` then drops the "looking again" line.
    if (looking) show();
    else void look();
  }, APP_SECOND_LOOK_MS);

  return {
    look: () => void look(),
    readOthers() {
      if (seen !== null) others.read(seen.signals.links);
    },
    stop() {
      stopped = true;
      others.stop();
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
