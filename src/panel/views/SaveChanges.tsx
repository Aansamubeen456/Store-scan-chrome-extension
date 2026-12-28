// Saving a comparison as a file (SRS F13 "Comparison export"): all changes, or the kind the list shows.
// The file and its report go to the Downloads folder, as every export's do (F8).
import { useId } from 'react';
import type { ComparePair } from '../../app/compare';
import type { ChangesFormat } from '../../core/export/changes';
import type { ChangeGroup, Comparison } from '../../core/history/changes';
import { groupText, type ChangeWords } from '../../core/history/compare-words';
import type { StoreScanDb } from '../../db/open';
import { STRINGS } from '../../shared/strings';
import { useSaveView, useSavingChanges, type SavingState } from '../compare';
import { SeparatorSelect } from './SettingSelect';

const W = STRINGS.compare;
const FORMATS: readonly ChangesFormat[] = ['analysis-csv', 'json'];

function stateText(state: SavingState): string {
  switch (state.kind) {
    case 'idle':
      return '';
    case 'running':
      return W.save.running;
    case 'saved':
      return state.names.map((name) => STRINGS.export.saved(name)).join(' ');
    case 'in-use':
      return W.inUse;
    case 'gone':
      return W.gone;
    case 'stopped':
      return W.save.stopped;
    case 'disk-full':
      return W.save.full;
    case 'failed':
      return W.save.failed;
  }
}

function Choice({
  name,
  checked,
  text,
  onChoose,
}: {
  name: string;
  checked: boolean;
  text: string;
  onChoose(): void;
}) {
  return (
    <label>
      <input type="radio" name={name} checked={checked} onChange={onChoose} /> {text}
    </label>
  );
}

export function SaveChanges({
  db,
  compareKey,
  pair,
  comparison,
  group,
  words,
}: {
  db: StoreScanDb;
  compareKey: string;
  pair: ComparePair;
  comparison: Comparison;
  /** The kind of change the list shows, or null for all. */
  group: ChangeGroup | null;
  words: ChangeWords;
}) {
  const id = useId();
  const [view, change] = useSaveView(compareKey);
  const { state, save, cancel } = useSavingChanges(db);
  const running = state.kind === 'running';
  // As an export does: from the narrowest choice the user has made (F8 "Scopes").
  const only = group !== null && !view.all ? group : null;
  return (
    <div className="export__block">
      <button type="button" aria-expanded={view.open} onClick={() => change({ open: !view.open })}>
        {W.save.open}
      </button>
      {view.open ? (
        <section className="export" aria-label={W.save.heading}>
          {group === null ? null : (
            <fieldset>
              <legend>{W.save.which}</legend>
              <Choice
                name={`${id}-which`}
                checked={only === null}
                text={W.all}
                onChoose={() => change({ all: true })}
              />
              <Choice
                name={`${id}-which`}
                checked={only !== null}
                text={W.save.only(groupText(group, words))}
                onChoose={() => change({ all: false })}
              />
            </fieldset>
          )}
          <fieldset>
            <legend>{STRINGS.export.format}</legend>
            {FORMATS.map((format) => (
              <Choice
                key={format}
                name={`${id}-format`}
                checked={view.format === format}
                text={W.save.formats[format]}
                onChoose={() => change({ format })}
              />
            ))}
          </fieldset>
          {view.format === 'analysis-csv' ? <SeparatorSelect /> : null}
          <div className="browse__selection">
            <button
              type="button"
              onClick={() => save(pair, comparison, { format: view.format, group: only })}
            >
              {W.save.start}
            </button>
            {running ? (
              <button type="button" onClick={cancel}>
                {W.cancel}
              </button>
            ) : null}
          </div>
          <p role="status">{stateText(state)}</p>
        </section>
      ) : null}
    </div>
  );
}
