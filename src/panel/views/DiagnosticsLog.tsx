// The diagnostics log in Settings (SRS F14; docs/DESIGN.md §11.7): what it holds, in full view, a file of
// it, and an empty one. Nothing of it is sent.
import { useCallback, useEffect, useState } from 'react';
import { clearDiagnostics, readLog, saveLog } from '../../app/diagnostics-log';
import type { StoreScanDb } from '../../db/open';
import type { DiagnosticEntry } from '../../shared/diagnostics';
import { DIAGNOSTICS_SHOWN } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { ConfirmDelete } from './ConfirmDelete';

const L = STRINGS.settings.log;
const F = STRINGS.settings.file;

const timeOf = (at: number): string =>
  new Date(at).toLocaleString([], { dateStyle: 'short', timeStyle: 'medium' });

export function DiagnosticsLog({ db }: { db: StoreScanDb }) {
  const [entries, setEntries] = useState<DiagnosticEntry[] | null>(null);
  const [note, setNote] = useState('');
  const refresh = useCallback(
    () => readLog(db).then(setEntries, () => setNote(L.readFailed)),
    [db],
  );
  useEffect(() => void refresh(), [refresh]);

  const save = (): void => {
    setNote('');
    void saveLog(db).then(
      (end) =>
        setNote(
          end.kind === 'saved'
            ? F.saved(end.name)
            : end.kind === 'cancelled'
              ? F.cancelled
              : F.saveFailed,
        ),
      () => setNote(F.saveFailed),
    );
  };
  const clear = (): void => {
    void clearDiagnostics(db)
      .then(refresh)
      .catch(() => setNote(STRINGS.settings.failed));
  };

  return (
    <>
      <p className="panel__muted">{L.about}</p>
      {entries === null ? null : (
        <>
          <p role="status">{L.count(entries.length)}</p>
          {entries.length === 0 ? null : (
            <details>
              <summary>{L.show}</summary>
              {entries.length > DIAGNOSTICS_SHOWN ? (
                <p className="panel__muted">{L.newest(DIAGNOSTICS_SHOWN)}</p>
              ) : null}
              <ul className="panel__list settings__log" tabIndex={0} aria-label={L.show}>
                {entries.slice(0, DIAGNOSTICS_SHOWN).map((entry) => (
                  <li key={entry.id}>
                    {timeOf(entry.time)} <code>{entry.code}</code>
                    {entry.storeDomain === undefined ? null : ` ${entry.storeDomain}`}
                    {entry.detail === undefined ? null : ` ${entry.detail}`}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <div className="browse__selection">
        <button type="button" onClick={save}>
          {L.save}
        </button>
        <ConfirmDelete
          label={L.clear}
          question={<p>{L.clearQuestion}</p>}
          onAsk={() => setNote('')}
          onConfirm={clear}
        />
      </div>
      <p role="status">{note}</p>
    </>
  );
}
