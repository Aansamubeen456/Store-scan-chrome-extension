// App-list updates (SRS F15; docs/DESIGN.md §11.5): off until the user allows them, then at most one
// check a week, when a panel opens, or when the user presses "Check now". Two plain requests with
// nothing that tells one user from another. A list is stored only after `judgeUpdate` accepts it,
// and is used from the next time a panel opens, so what a page shows never changes halfway.
import sourceFile from '../../data/update-source.json';
import { readUpdateSource, type UpdateSource } from '../core/fingerprints/source';
import {
  judgeUpdate,
  readVersionHint,
  type CheckResult,
  type Refusal,
} from '../core/fingerprints/update';
import { request, type Expect, type RequestOptions } from '../core/net/request';
import { beginListCheck, endListCheck, storeUpdatedList } from '../db/fingerprints';
import type { StoreScanDb } from '../db/open';
import { logDiagnostic } from '../platform/diagnostics';
import { isOnline } from '../platform/online';
import { manifestVersion } from '../platform/storage';
import { errorName } from '../shared/diagnostics';
import { readSettings } from './settings';

/** Null while this package names no address or no key: updates can't be allowed, or asked for. */
export const UPDATE_SOURCE: UpdateSource | null = readUpdateSource(sourceFile);

export interface UpdateDeps {
  db: StoreScanDb;
  /** Tests pass their own. */
  source?: UpdateSource | null;
  fetchFn?: RequestOptions['fetchFn'];
}

export type CheckOutcome =
  /** Nothing was sent: not allowed or not set up, not due yet, or no connection. */
  'off' | 'not-due' | 'offline' | CheckResult;

const allowed = async (): Promise<boolean> => (await readSettings()).appListUpdates;

/** `asked`: the user pressed "Check now". */
export async function checkForUpdate(
  { db, source = UPDATE_SOURCE, fetchFn }: UpdateDeps,
  asked: boolean,
): Promise<CheckOutcome> {
  if (source === null || !(await allowed())) return 'off';
  if (!isOnline()) return 'offline';
  const startedAt = Date.now();
  const inUse = await beginListCheck(db, startedAt, asked);
  if (inUse === null) return 'not-due';

  const read = async (url: string, expect: Expect): Promise<string | null> => {
    const answer = await request(url, { expect, ...(fetchFn === undefined ? {} : { fetchFn }) });
    // A redirect isn't followed, whatever host it names (F15).
    return answer.kind === 'answer' && answer.status === 200 ? answer.body : null;
  };
  const ended = async (result: CheckResult): Promise<CheckResult> => {
    await endListCheck(db, startedAt, result);
    return result;
  };
  const refused = (reason: Refusal): Promise<CheckResult> => {
    logDiagnostic({ area: 'updates', code: 'fingerprints.update-refused', detail: reason });
    return ended(reason);
  };

  const hintText = await read(source.versionUrl, 'list-version');
  if (hintText === null) return ended('unreachable');
  const hint = readVersionHint(hintText);
  if (hint === null) return refused('malformed');
  if (hint <= inUse) return ended('current');

  // Turned off since the first request: nothing more is sent.
  if (!(await allowed())) return ended('unfinished');
  const file = await read(source.listUrl, 'list');
  if (file === null) return ended('unreachable');
  const verdict = await judgeUpdate(file, {
    keys: source.keys,
    inUse,
    extensionVersion: manifestVersion(),
  });
  if (verdict.kind === 'refused') return refused(verdict.reason);
  try {
    return (await storeUpdatedList(db, verdict.list, startedAt, Date.now()))
      ? 'updated'
      : await ended('current');
  } catch (error) {
    logDiagnostic({ area: 'updates', code: 'fingerprints.check-failed', detail: errorName(error) });
    return ended('unsaved');
  }
}

/** Start-up step 5: the weekly check. It never holds the panel up, and never throws. */
export async function checkAtStartup(deps: UpdateDeps): Promise<void> {
  try {
    await checkForUpdate(deps, false);
  } catch (error) {
    logDiagnostic({ area: 'updates', code: 'fingerprints.check-failed', detail: errorName(error) });
  }
}
