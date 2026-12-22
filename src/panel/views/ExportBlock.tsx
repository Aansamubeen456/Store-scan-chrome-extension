// The export dialog (SRS F8; docs/DESIGN.md §8.1): which products, which file, what the data is, and
// what is missing. Incomplete data is exported only with "Export anyway"; the report saved beside
// the file repeats every warning shown here. Shared by the product list and a loaded collection.
import { useId, useState } from 'react';
import { readSettings, writeSetting } from '../../app/settings';
import type { ExportFormat } from '../../core/export/build';
import { exportFacts, exportWarnings, needsExportAnyway } from '../../core/export/notes';
import type { ExportScopeKind } from '../../core/export/report';
import type { ProductsSnapshotRow } from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { useSetting } from '../settings';
import { whenOf } from './JobRow';

const E = STRINGS.export;
const FORMATS: readonly ExportFormat[] = ['analysis-csv', 'json'];
const SEPARATORS = ['comma', 'semicolon'] as const;

/** One way to choose the products; without ids it is everything the load holds. */
export interface ExportChoice {
  kind: ExportScopeKind;
  count: number;
  productIds?: readonly string[];
}

/** Why exporting has to wait: the products are still loading, or an export is being made. */
export type ExportBusy = 'loading' | 'exporting' | null;

function ExportForm({
  tools,
  snapshot,
  choices,
  busy,
}: {
  tools: CatalogTools;
  snapshot: ProductsSnapshotRow;
  choices: readonly ExportChoice[];
  busy: ExportBusy;
}) {
  const [kind, setKind] = useState<ExportScopeKind | null>(null);
  const [format, setFormat] = useState<ExportFormat>('analysis-csv');
  const [anyway, setAnyway] = useState(false);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const separator = useSetting('analysisSeparator');
  const group = useId();

  // The narrowest choice first in line: a selection, then a filter, then everything.
  const choice = choices.find((one) => one.kind === kind) ?? choices.at(-1);
  const warnings = exportWarnings(snapshot);
  const gate = needsExportAnyway(snapshot);
  if (choice === undefined) return null;

  const start = (): void => {
    setStarting(true);
    setNote(null);
    void readSettings()
      .then((settings) =>
        tools.exports.start(
          {
            source: snapshot,
            kind: choice.kind,
            format,
            anyway,
            ...(choice.productIds === undefined ? {} : { productIds: choice.productIds }),
          },
          settings,
        ),
      )
      .then(
        (result) => setNote(result.kind === 'queued' ? E.queued : null),
        () => setNote(E.startFailed),
      )
      .finally(() => setStarting(false));
  };

  return (
    <div className="export">
      <fieldset>
        <legend>{E.scope}</legend>
        {choices.map((one) => (
          <label key={one.kind}>
            <input
              type="radio"
              name={`${group}-scope`}
              checked={one.kind === choice.kind}
              onChange={() => setKind(one.kind)}
            />{' '}
            {E.scopes[one.kind](one.count)}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{E.format}</legend>
        {FORMATS.map((one) => (
          <label key={one}>
            <input
              type="radio"
              name={`${group}-format`}
              checked={one === format}
              onChange={() => setFormat(one)}
            />{' '}
            {E.formats[one]}
          </label>
        ))}
        <p className="panel__muted">{E.shopifyLater}</p>
      </fieldset>
      {format === 'analysis-csv' && separator !== null ? (
        <>
          <label className="browse__field">
            {E.separator}
            <select
              value={separator}
              onChange={(event) => {
                const next = SEPARATORS.find((one) => one === event.target.value);
                if (next !== undefined) void writeSetting('analysisSeparator', next);
              }}
            >
              {SEPARATORS.map((one) => (
                <option key={one} value={one}>
                  {E.separators[one]}
                </option>
              ))}
            </select>
          </label>
          <p className="panel__muted">{E.excelHint}</p>
        </>
      ) : null}
      <h5 className="browse__subheading">{E.facts}</h5>
      <ul className="panel__list">
        {exportFacts(snapshot, [whenOf(snapshot.startedAt), whenOf(snapshot.finishedAt)]).map(
          (line) => (
            <li key={line}>{line}</li>
          ),
        )}
      </ul>
      {warnings.length > 0 ? (
        <>
          <h5 className="browse__subheading">{E.warnings}</h5>
          <ul className="panel__list">
            {warnings.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : null}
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
        disabled={busy !== null || starting || choice.count === 0 || (gate && !anyway)}
        onClick={start}
      >
        {busy === 'exporting' ? E.starting : E.start}
      </button>
      {busy === 'loading' ? <p className="panel__muted">{E.busy}</p> : null}
      {note === null ? null : <p className="panel__muted">{note}</p>}
    </div>
  );
}

export function ExportBlock({
  label = E.open,
  ...form
}: {
  /** The button's text, where several exports are on the page. */
  label?: string;
  tools: CatalogTools;
  snapshot: ProductsSnapshotRow;
  /** Widest first; the last one is chosen at first. */
  choices: readonly ExportChoice[];
  busy: ExportBusy;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="export__block">
      <button type="button" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        {label}
      </button>
      {open ? (
        <section aria-label={E.heading}>
          <ExportForm {...form} />
        </section>
      ) : null}
    </div>
  );
}
