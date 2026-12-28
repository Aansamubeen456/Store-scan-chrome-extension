// The collection list's export dialog (SRS F6 "Collections export", F8 format 4; docs/DESIGN.md
// §8.1): which file, what the data is, what is missing. An incomplete list is exported only with
// "Export anyway", and the report saved beside the file repeats every warning shown here.
import { useId, useState } from 'react';
import { readSettings } from '../../app/settings';
import {
  listFacts,
  listNeedsAnyway,
  listWarnings,
  type ListFormat,
} from '../../core/export/collections';
import type { CollectionListSnapshotRow } from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { useExportView } from '../exportView';
import type { ExportBusy } from './ExportBlock';
import { Icon } from './Icon';
import { whenOf } from './JobRow';
import { Note } from './Message';
import { SeparatorSelect } from './SettingSelect';

const E = STRINGS.export;
const C = E.collections;
const FORMATS: readonly ListFormat[] = ['analysis-csv', 'json'];

function ListExportForm({
  tools,
  list,
  busy,
  format,
  onFormat,
}: {
  tools: CatalogTools;
  list: CollectionListSnapshotRow;
  busy: ExportBusy;
  format: ListFormat;
  onFormat: (format: ListFormat) => void;
}) {
  const [anyway, setAnyway] = useState(false);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const group = useId();
  const gate = listNeedsAnyway(list);

  const start = (): void => {
    setStarting(true);
    setNote(null);
    void readSettings()
      .then((settings) => tools.exports.startList({ source: list, format, anyway }, settings))
      .then(
        (result) => setNote(result.kind === 'queued' ? E.queued : null),
        () => setNote(E.startFailed),
      )
      .finally(() => setStarting(false));
  };

  return (
    <div className="export">
      <p>{C.count(list.report.received)}</p>
      <fieldset>
        <legend>{E.format}</legend>
        {FORMATS.map((one) => (
          <label key={one}>
            <input
              type="radio"
              name={`${group}-format`}
              checked={one === format}
              onChange={() => onFormat(one)}
            />{' '}
            {C.formats[one]}
          </label>
        ))}
        <p className="panel__muted">{E.notForShopify}</p>
      </fieldset>
      {format === 'analysis-csv' ? <SeparatorSelect /> : null}
      <p className="panel__muted">{C.loadedHint}</p>
      <h4 className="browse__subheading">{E.facts}</h4>
      <ul className="panel__list">
        {listFacts(list, [whenOf(list.startedAt), whenOf(list.finishedAt)]).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <h4 className="browse__subheading">{E.warnings}</h4>
      <ul className="panel__list">
        {listWarnings(list).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {gate ? (
        <>
          <label>
            <input
              type="checkbox"
              checked={anyway}
              onChange={(event) => setAnyway(event.target.checked)}
            />{' '}
            {E.anyway}
          </label>
          <p className="panel__muted">{E.anywayHint}</p>
        </>
      ) : null}
      <button
        type="button"
        disabled={busy !== null || starting || (gate && !anyway)}
        onClick={start}
      >
        {busy === 'exporting' ? E.starting : E.start}
      </button>
      {busy === 'loading' ? <p className="panel__muted">{C.busy}</p> : null}
      <Note text={note} />
    </div>
  );
}

export function ListExportBlock({
  tools,
  list,
  busy,
}: {
  tools: CatalogTools;
  list: CollectionListSnapshotRow;
  busy: ExportBusy;
}) {
  const [view, change] = useExportView(list.id);
  return (
    <div className="export__block">
      <button type="button" aria-expanded={view.open} onClick={() => change({ open: !view.open })}>
        <Icon name="download" />
        {C.open}
      </button>
      {view.open ? (
        <section aria-label={C.heading}>
          <ListExportForm
            tools={tools}
            list={list}
            busy={busy}
            format={view.format === 'json' ? 'json' : 'analysis-csv'}
            onFormat={(format) => change({ format })}
          />
        </section>
      ) : null}
    </div>
  );
}
