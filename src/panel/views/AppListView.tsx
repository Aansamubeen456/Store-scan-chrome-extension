// The app and theme list in use and its updates (SRS F15 "Status shown", F14): version and day, where the
// copy came from, the choice to allow updates, "Check now", and how the last check ended.
import { useCallback, useEffect, useState } from 'react';
import { checkForUpdate, UPDATE_SOURCE } from '../../app/updates';
import { readFingerprintRow } from '../../db/fingerprints';
import type { StoreScanDb } from '../../db/open';
import type { FingerprintRow } from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import { useSetting } from '../settings';
import { UpdatesChoice } from './UpdatesChoice';

const W = STRINGS.appList;

const dayOf = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString([], { dateStyle: 'medium', timeZone: 'UTC' });
const timeOf = (at: number): string =>
  new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** A check older than this was cut off. */
const STILL_RUNNING_MS = 60_000;
const LOOK_AGAIN_MS = 1_000;

export interface AppList {
  /** Null until it is read, and if it can't be. */
  row: FingerprintRow | null;
  /** What a check is doing, or why there was none. */
  note: string | null;
  checking: boolean;
  check(): void;
}

export function useAppList(db: StoreScanDb): AppList {
  const [row, setRow] = useState<FingerprintRow | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const refresh = useCallback(
    () => readFingerprintRow(db).then(setRow, () => setNote(W.failed)),
    [db],
  );
  useEffect(() => void refresh(), [refresh]);
  // The check a panel starts with (F15) may still be running: how it ends is read once it has.
  useEffect(() => {
    const last = row?.lastCheck;
    if (last?.result !== 'unfinished' || Date.now() - last.time > STILL_RUNNING_MS) return;
    const timer = setTimeout(() => void refresh(), LOOK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [row, refresh]);

  const check = (): void => {
    if (checking) return;
    setChecking(true);
    setNote(W.checking);
    checkForUpdate({ db }, true)
      .then(
        (outcome) => setNote(outcome === 'offline' ? W.offline : null),
        () => setNote(W.failed),
      )
      .then(refresh)
      .finally(() => setChecking(false));
  };
  return { row, note, checking, check };
}

/** `inUse`: the version this panel started with; an update waits for the next opening. */
export function StoredList({ list, inUse }: { list: AppList; inUse: number }) {
  if (list.row === null) return null;
  const { list: stored, source, storedAt } = list.row;
  return (
    <p>
      {W.inUse(stored.version, dayOf(stored.publishedAt), stored.apps.length, stored.themes.length)}{' '}
      {source === 'bundled' ? W.bundled : W.updated(timeOf(storedAt))}
      {stored.version === inUse ? null : ` ${W.nextTime(inUse)}`}
    </p>
  );
}

export function lastCheckText({ row }: Pick<AppList, 'row'>): string {
  const last = row?.lastCheck;
  return last === undefined ? W.never : W.last(timeOf(last.time), W.result[last.result]);
}

export function AppListView({ list, inUse }: { list: AppList; inUse: number }) {
  const allowed = useSetting('appListUpdates');
  return (
    <>
      <StoredList list={list} inUse={inUse} />
      {UPDATE_SOURCE === null ? (
        <p className="panel__muted">{W.notSetUp}</p>
      ) : (
        <>
          <UpdatesChoice host={UPDATE_SOURCE.host} />
          {allowed === true ? (
            <button type="button" aria-disabled={list.checking} onClick={list.check}>
              {W.checkNow}
            </button>
          ) : null}
          <p role="status">{list.note ?? lastCheckText(list)}</p>
        </>
      )}
    </>
  );
}
