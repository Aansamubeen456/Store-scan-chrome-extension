// History controls (SRS F13, F14 "Keep a history of stores I open"): the setting, how many stores
// are saved, and deleting all history. Export, import and deleting one store come with the History
// screen (M6).
import { useCallback, useEffect, useState } from 'react';
import { deleteAllHistory } from '../../app/history';
import { followSettings, readSettings, writeSetting } from '../../app/settings';
import type { StoreScanDb } from '../../db/open';
import { countStores } from '../../db/profiles';
import { STRINGS } from '../../shared/strings';

export function HistoryView({ db }: { db: StoreScanDb }) {
  const [keep, setKeep] = useState<boolean | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void readSettings().then((settings) => {
      if (live) setKeep(settings.keepHistory);
    });
    const stop = followSettings((settings) => setKeep(settings.keepHistory));
    return () => {
      live = false;
      stop();
    };
  }, []);

  const refreshCount = useCallback(() => {
    countStores(db).then(setCount, () => setCount(null));
  }, [db]);

  const deleteAll = (): void => {
    setConfirming(false);
    setNote(STRINGS.history.deleting);
    deleteAllHistory(db, Date.now, ({ waiting }) =>
      setNote(waiting ? STRINGS.history.waiting : STRINGS.history.deleting),
    ).then(
      () => {
        setCount(0);
        setNote(STRINGS.history.deleted);
      },
      () => setNote(STRINGS.history.failed),
    );
  };

  return (
    <details
      className="history"
      onToggle={(event) => {
        if (event.currentTarget.open) refreshCount();
      }}
    >
      <summary>{STRINGS.history.heading}</summary>
      <label className="history__keep">
        <input
          type="checkbox"
          checked={keep ?? false}
          disabled={keep === null}
          onChange={(event) => {
            // Shown at once; put back if the setting couldn't be stored.
            const next = event.currentTarget.checked;
            setNote(null);
            setKeep(next);
            writeSetting('keepHistory', next).catch(() => {
              setKeep(!next);
              setNote(STRINGS.history.failed);
            });
          }}
        />{' '}
        {STRINGS.history.keep}
      </label>
      {keep === false ? <p className="panel__muted">{STRINGS.history.off}</p> : null}
      {count === null ? null : <p>{STRINGS.history.count(count)}</p>}
      {confirming ? (
        <div role="group" aria-label={STRINGS.history.delete}>
          <p>{STRINGS.history.confirm}</p>
          <button type="button" onClick={deleteAll}>
            {STRINGS.history.confirmDelete}
          </button>{' '}
          <button type="button" onClick={() => setConfirming(false)}>
            {STRINGS.history.cancel}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setNote(null);
            setConfirming(true);
          }}
        >
          {STRINGS.history.delete}
        </button>
      )}
      {note === null ? null : <p role="status">{note}</p>}
      <p className="panel__muted">{STRINGS.history.uninstall}</p>
    </details>
  );
}
