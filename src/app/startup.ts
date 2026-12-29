// Panel start-up tasks (docs/DESIGN.md §4.6, D30, D42), each time a panel opens. Every step is safe
// to run twice, so two windows opening at once do no harm.
//
// Step 1 (settings upgrade, database open or upgrade), step 2 (seeding the bundled theme list),
// step 3 (pausing the jobs of a closed panel, M2), step 4 (clean-up) and step 5 (the weekly check
// for a newer app list, only if the user allowed it).
import type { FingerprintList } from '../core/fingerprints/list';
import type { JobRecord } from '../core/jobs/job';
import { addDiagnostic, pruneDiagnostics } from '../db/diagnostics';
import { openForStartup, type StoreScanDb } from '../db/open';
import {
  attachDiagnosticsWriter,
  logDiagnostic,
  setDiagnosticsEnabled,
} from '../platform/diagnostics';
import {
  readDataMadeBy,
  readSessionNumber,
  recordDataMadeBy,
  writeSessionNumber,
} from '../platform/storage';
import { errorName } from '../shared/diagnostics';
import { CLEANUP_INTERVAL_MS } from '../shared/limits';
import { activeFingerprints } from './fingerprints';
import { cleanUpSavedData } from './history';
import { pauseOrphanedJobs } from './jobs';
import { followSettings, readSettings, upgradeSettings } from './settings';
import { checkAtStartup } from './updates';

export type StartupState =
  | { kind: 'starting' }
  /** Another window still has the old database open (§7.3). */
  | { kind: 'blocked' }
  /**
   * `fingerprints`: the app and theme list in use (F15). `stopped`: jobs of a closed panel that the
   * full disk had no room to save as paused (§7.4).
   */
  | {
      kind: 'ready';
      db: StoreScanDb;
      fingerprints: FingerprintList;
      stopped: readonly JobRecord[];
    }
  /** A newer Store Scan made this data: nothing starts, nothing is deleted (D62). */
  | { kind: 'newer-data'; madeBy: string | null }
  /** The upgrade was rolled back; the old data is open read-only, if there was any (§7.3). */
  | { kind: 'upgrade-failed'; db: StoreScanDb | null; firstRun: boolean }
  /** Another window upgraded the database: this panel must reload to use it. */
  | { kind: 'reload-needed' }
  /** Start-up stopped on an error outside the database (storage, locks). */
  | { kind: 'failed' };

const CLEANUP_KEY = 'cleanup:lastRunAt';

let latest: StartupState = { kind: 'starting' };
let started = false;
const listeners = new Set<(state: StartupState) => void>();

function emit(state: StartupState): void {
  latest = state;
  for (const listener of listeners) listener(state);
}

/**
 * Runs the start-up tasks once per panel page, however many components ask, and reports the
 * current state now and each change after (a database closed by another window's upgrade).
 */
export function followStartup(onState: (state: StartupState) => void): () => void {
  listeners.add(onState);
  onState(latest);
  if (!started) {
    started = true;
    runStartup(emit).then(emit, (error: unknown) => {
      logDiagnostic({ area: 'startup', code: 'startup.failed', detail: errorName(error) });
      emit({ kind: 'failed' });
    });
  }
  return () => {
    listeners.delete(onState);
  };
}

async function runStartup(onState: (state: StartupState) => void): Promise<StartupState> {
  // Step 1a: settings upgrades, under the `settings` lock.
  const settingsUpgrade = await upgradeSettings();
  if (settingsUpgrade.kind === 'newer') logDiagnostic({ area: 'settings', code: 'settings.newer' });
  const settings = await readSettings();
  setDiagnosticsEnabled(settings.diagnosticsLog);

  // Step 1b: open the database, creating or upgrading it.
  const opened = await openForStartup({
    onBlocked() {
      logDiagnostic({ area: 'db', code: 'db.blocked' });
      onState({ kind: 'blocked' });
    },
    onClosedForUpgrade() {
      logDiagnostic({ area: 'db', code: 'db.closed-for-upgrade' });
      onState({ kind: 'reload-needed' });
    },
    onTerminated() {
      logDiagnostic({ area: 'db', code: 'db.closed-by-browser' });
      onState({ kind: 'reload-needed' });
    },
  });

  if (opened.kind === 'newer-data') {
    logDiagnostic({ area: 'db', code: 'db.newer-data' });
    return { kind: 'newer-data', madeBy: await readDataMadeBy() };
  }
  if (opened.kind === 'upgrade-failed') {
    if (opened.db) attachWriter(opened.db, false);
    return { kind: 'upgrade-failed', db: opened.db, firstRun: opened.db === null };
  }

  const { db } = opened;
  if (opened.created || opened.upgradedFrom !== null) await recordDataMadeBy();
  attachWriter(db, settings.diagnosticsLog);
  followSettings((next) => setDiagnosticsEnabled(next.diagnosticsLog));

  // Step 2: the bundled theme list, unless a copy at least as new is stored.
  const fingerprints = await activeFingerprints(db);

  // Step 3: a job left running by a closed or crashed panel is paused, and offers Resume.
  let stopped: readonly JobRecord[] = [];
  try {
    ({ stopped } = await pauseOrphanedJobs(db, Date.now()));
  } catch (error) {
    logDiagnostic({ area: 'startup', code: 'jobs.startup-failed', detail: errorName(error) });
  }

  // Step 4: clean-up, at most once an hour; never blocks the panel.
  void cleanUp(db);

  // Step 5: app-list updates (F15), off until the user allows them; never blocks the panel.
  void checkAtStartup({ db });

  return { kind: 'ready', db, fingerprints, stopped };
}

function attachWriter(db: StoreScanDb, enabled: boolean): void {
  attachDiagnosticsWriter((entry) => addDiagnostic(db, entry), enabled);
}

/**
 * Clean-up (§7.4): the diagnostics age limit, deletes left unfinished, data kept while history was
 * off and now expired, finished jobs past their window. Held under the browser lock `cleanup`,
 * taken only if free, so two windows never clean up at once.
 */
async function cleanUp(db: StoreScanDb): Promise<void> {
  try {
    const now = Date.now();
    const last = await readSessionNumber(CLEANUP_KEY);
    if (last !== null && now - last < CLEANUP_INTERVAL_MS) return;
    await navigator.locks.request('cleanup', { ifAvailable: true }, async (lock) => {
      if (lock === null) return;
      await pruneDiagnostics(db, now);
      await cleanUpSavedData(db, now);
      await writeSessionNumber(CLEANUP_KEY, now);
    });
  } catch (error) {
    logDiagnostic({ area: 'startup', code: 'cleanup.failed', detail: errorName(error) });
  }
}
