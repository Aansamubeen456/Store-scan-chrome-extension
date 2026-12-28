// A backup of the saved history, and history from one (SRS F13): the two buttons, how far it is, and
// what came of it in words.
import { useId, useRef } from 'react';
import type { ImportBackupEnd, SaveBackupEnd } from '../../app/backup';
import { STRINGS } from '../../shared/strings';
import type { Backup, BackupState } from '../backup';

const B = STRINGS.history.backup;

function savedText(end: SaveBackupEnd): string {
  switch (end.kind) {
    case 'saved': {
      const { inUse } = end.counts;
      return [
        B.saved(end.name),
        B.holds(end.counts),
        ...(inUse === 0 ? [] : [B.inUse(inUse)]),
      ].join(' ');
    }
    case 'nothing':
      return B.nothing;
    case 'stopped':
      return B.saveStopped;
    case 'disk-full':
      return B.saveFull;
    case 'failed':
      return B.saveFailed;
  }
}

function importedText(end: ImportBackupEnd): string {
  switch (end.kind) {
    case 'imported': {
      const { stores, known, damaged, products } = end.counts;
      return [
        stores === 0 ? B.nothingNew : B.imported(end.counts),
        ...(known === 0 ? [] : [B.known(known)]),
        ...(damaged === 0 ? [] : [B.damaged(damaged)]),
        ...(products === 0 ? [] : [B.products(products)]),
      ].join(' ');
    }
    case 'not-a-backup':
      return B.notABackup;
    case 'newer':
      return B.newer;
    case 'stopped':
      return B.importStopped;
    case 'disk-full':
      return B.importFull;
    case 'failed':
      return B.importFailed;
  }
}

function stateText(state: BackupState): string {
  if (state.kind === 'idle') return '';
  if (state.kind === 'running') {
    return state.stopping ? B.stopping : state.what === 'save' ? B.saving : B.importing;
  }
  return state.what === 'save' ? savedText(state.end) : importedText(state.end);
}

export function BackupBlock({ backup }: { backup: Backup }) {
  const heading = useId();
  const file = useRef<HTMLInputElement>(null);
  const { state, save, cancel } = backup;
  const progress = state.kind === 'running' && !state.stopping ? state.progress : null;
  return (
    <div role="group" aria-labelledby={heading}>
      <h3 id={heading} className="profile__subheading">
        {B.heading}
      </h3>
      <p>{B.about}</p>
      <div className="browse__selection">
        {/* Never disabled: that would take the keyboard's place away while it runs. */}
        <button type="button" onClick={save}>
          {B.save}
        </button>
        <button type="button" onClick={() => file.current?.click()}>
          {B.import}
        </button>
        {state.kind === 'running' ? (
          <button type="button" onClick={cancel}>
            {B.cancel}
          </button>
        ) : null}
        <input
          ref={file}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(event) => {
            const [chosen] = event.currentTarget.files ?? [];
            // The same file can be chosen again.
            event.currentTarget.value = '';
            if (chosen !== undefined) backup.import(chosen);
          }}
        />
      </div>
      <p role="status">{stateText(state)}</p>
      {progress === null ? null : (
        <p className="panel__muted">
          {B.progress(progress.store, progress.stores, progress.products)}
        </p>
      )}
    </div>
  );
}
