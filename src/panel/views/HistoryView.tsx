// History (SRS F13, F14): whether visits are kept, the space the saved data takes, the saved stores,
// the number of product lists kept of each, a backup of it all and history from one, and deleting one
// store or everything.
import { useState, type Ref } from 'react';
import { deleteAllHistory } from '../../app/history';
import { writeSetting } from '../../app/settings';
import { isSpaceLow } from '../../core/history/kept';
import type { SavedHistory } from '../../db/saved';
import { STRINGS } from '../../shared/strings';
import { useBackup } from '../backup';
import { useDeletion, useSavedHistory, type HistoryTools, type ShownHistory } from '../history';
import { useSetting } from '../settings';
import { BackupBlock } from './BackupBlock';
import { ConfirmDelete } from './ConfirmDelete';
import { DeletionNote } from './DeletionNote';
import { SavedStores } from './SavedStores';
import { SettingNumber } from './SettingSelect';

const H = STRINGS.history;

function SpaceLines({ history, sizes, space }: ShownHistory & { history: SavedHistory }) {
  return (
    <>
      {history.stores.length === 0 || sizes === null ? null : (
        <p>{sizes === 'counting' ? H.counting : H.used(sizes.total)}</p>
      )}
      {space === null ? null : isSpaceLow(space) ? (
        <p className="notice">{H.low(space.free)}</p>
      ) : (
        <p className="panel__muted">{H.free(space.free)}</p>
      )}
    </>
  );
}

/** Whether visits are kept: shown at once, put back if it couldn't be stored. */
export function KeepHistory() {
  const saved = useSetting('keepHistory');
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [known, setKnown] = useState(saved);
  if (known !== saved) {
    setKnown(saved);
    setWanted(null);
  }
  const keep = wanted ?? saved;
  return (
    <>
      <label className="settings__check">
        <input
          type="checkbox"
          checked={keep ?? false}
          disabled={keep === null}
          onChange={(event) => {
            const next = event.currentTarget.checked;
            setFailed(false);
            setWanted(next);
            writeSetting('keepHistory', next).catch(() => {
              setWanted(null);
              setFailed(true);
            });
          }}
        />{' '}
        {H.keep}
      </label>
      {failed ? <p role="status">{H.failed}</p> : null}
      {keep === false ? <p className="panel__muted">{H.off}</p> : null}
    </>
  );
}

export function KeepLoads() {
  const keep = useSetting('snapshotsPerStore');
  if (keep === null) return null;
  return (
    <SettingNumber
      label={H.keepLoads}
      value={keep}
      min={1}
      max={20}
      empty={{ value: 5 }}
      hint={H.keepLoadsHint}
      onPick={(next) => writeSetting('snapshotsPerStore', next)}
    />
  );
}

export function HistoryView({
  tools,
  ref,
}: {
  tools: HistoryTools;
  /** Settings opens it (F14). */
  ref?: Ref<HTMLDetailsElement>;
}) {
  const [open, setOpen] = useState(false);
  const { history, sizes, space } = useSavedHistory(tools, open);
  const deletion = useDeletion(tools);
  const backup = useBackup(tools);

  return (
    <details
      ref={ref}
      className="history card fold"
      onToggle={(event) => {
        if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
      }}
    >
      <summary>{H.heading}</summary>
      <KeepHistory />
      {history === null ? null : (
        <>
          <p>{H.count(history.stores.filter(({ listed }) => listed).length)}</p>
          <SpaceLines history={history} sizes={sizes} space={space} />
          <SavedStores
            tools={tools}
            history={history}
            sizes={sizes === 'counting' ? null : sizes}
            deletion={deletion}
          />
          <KeepLoads />
        </>
      )}
      <BackupBlock backup={backup} />
      <ConfirmDelete
        label={H.delete}
        question={<p>{H.confirm}</p>}
        disabled={deletion.busy || backup.importing}
        onAsk={deletion.clear}
        onConfirm={() =>
          deletion.run((onProgress) => deleteAllHistory(tools.db, Date.now, onProgress), H.deleted)
        }
      />
      <DeletionNote note={deletion.note} />
      <p className="panel__muted">{H.uninstall}</p>
    </details>
  );
}
