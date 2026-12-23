// The app and theme list in use and its updates (SRS F15 "Status shown", F14 "Check now"): version
// and day, where the copy came from, the choice to allow updates, and how the last check ended.
import { useCallback, useState } from 'react';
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

function Stored({ row, inUse }: { row: FingerprintRow; inUse: number }) {
  const { list, source, storedAt } = row;
  return (
    <p>
      {W.inUse(list.version, dayOf(list.publishedAt), list.apps.length, list.themes.length)}{' '}
      {source === 'bundled' ? W.bundled : W.updated(timeOf(storedAt))}
      {list.version === inUse ? null : ` ${W.nextTime(inUse)}`}
    </p>
  );
}

/** `inUse`: the version this panel started with; an update waits for the next opening. */
export function AppListView({ db, inUse }: { db: StoreScanDb; inUse: number }) {
  const [row, setRow] = useState<FingerprintRow | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const allowed = useSetting('appListUpdates');

  const refresh = useCallback(
    () => readFingerprintRow(db).then(setRow, () => setNote(W.failed)),
    [db],
  );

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

  const last = row?.lastCheck;
  return (
    <details
      className="app-list"
      onToggle={(event) => {
        if (event.currentTarget.open) void refresh();
      }}
    >
      <summary>{W.heading}</summary>
      {row === null ? null : <Stored row={row} inUse={inUse} />}
      {UPDATE_SOURCE === null ? (
        <p className="panel__muted">{W.notSetUp}</p>
      ) : (
        <>
          <UpdatesChoice host={UPDATE_SOURCE.host} />
          {allowed === true ? (
            <button type="button" aria-disabled={checking} onClick={check}>
              {W.checkNow}
            </button>
          ) : null}
          <p role="status">
            {note ??
              (last === undefined ? W.never : W.last(timeOf(last.time), W.result[last.result]))}
          </p>
        </>
      )}
    </details>
  );
}
