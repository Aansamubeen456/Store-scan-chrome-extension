// The export dialog (SRS F8; docs/DESIGN.md §8.1): which products, which file, what the data is, and
// what is missing. Incomplete data is exported only with "Export anyway"; the report saved beside
// the file repeats every warning shown here. Shared by the product list and a loaded collection.
import { useId, useState } from 'react';
import { hasCollectionColumn } from '../../app/export';
import { readSettings, writeSetting } from '../../app/settings';
import type { ExportFormat } from '../../core/export/build';
import {
  exportFacts,
  exportWarnings,
  importNotes,
  needsExportAnyway,
} from '../../core/export/notes';
import type { PlacingRun } from '../../core/export/placing';
import type { ExportScopeKind } from '../../core/export/report';
import type { ProductsSnapshotRow } from '../../db/schema';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { useExportView, type ExportView } from '../exportView';
import { changeImagesView } from '../imagesView';
import { useMembershipRun } from '../membership';
import { useSetting } from '../settings';
import { Icon } from './Icon';
import { whenOf } from './JobRow';
import { Note } from './Message';
import { SeparatorSelect, SettingSelect, TargetCurrency } from './SettingSelect';

const E = STRINGS.export;
const FORMATS: readonly ExportFormat[] = ['analysis-csv', 'json', 'shopify-csv'];
const HEADER_SETS = ['legacy', 'current'] as const;
const STATUSES = ['draft', 'active'] as const;
const COLLECTION_RULES = ['none', 'firstFound', 'mostSpecific'] as const;

/** Which run names the collections, or that one is needed first (F6 step 4). */
function RunLine({ run }: { run: PlacingRun | null | undefined }) {
  if (run === undefined) return null;
  return run === null ? (
    <p>{E.shopify.needsRun}</p>
  ) : (
    <p className="panel__muted">{E.shopify.runRead(whenOf(run.finishedAt))}</p>
  );
}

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
  view: { kind, format },
  onView,
}: {
  tools: CatalogTools;
  snapshot: ProductsSnapshotRow;
  choices: readonly ExportChoice[];
  busy: ExportBusy;
  view: ExportView;
  onView: (change: Partial<ExportView>) => void;
}) {
  const [anyway, setAnyway] = useState(false);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const csvHeaders = useSetting('csvHeaders');
  const csvStatus = useSetting('csvStatus');
  const collectionColumn = useSetting('collectionColumn');
  const targetCurrency = useSetting('targetCurrency');
  const importSettings =
    format === 'shopify-csv' &&
    csvHeaders !== null &&
    csvStatus !== null &&
    collectionColumn !== null &&
    targetCurrency !== null
      ? { csvHeaders, csvStatus, collectionColumn, targetCurrency }
      : null;
  const newestRun = useMembershipRun(snapshot.storeKey, snapshot.market);
  // The run that names each product's collection, only for a file with that column (F6).
  const placing = importSettings !== null && hasCollectionColumn(format, importSettings);
  const run = placing ? (newestRun ?? null) : null;
  const group = useId();

  // The narrowest choice first in line: a selection, then a filter, then everything.
  const choice = choices.find((one) => one.kind === kind) ?? choices.at(-1);
  const warnings = [
    ...exportWarnings(snapshot),
    ...(importSettings === null ? [] : importNotes(snapshot, importSettings, run)),
  ];
  const gate = needsExportAnyway(snapshot, run);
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
            ...(run === null ? {} : { run }),
          },
          settings,
        ),
      )
      .then(
        ({ kind: result }) =>
          setNote(
            result === 'queued' ? E.queued : result === 'needs-run' ? E.shopify.needsRun : null,
          ),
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
              onChange={() => onView({ kind: one.kind })}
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
              onChange={() => onView({ format: one })}
            />{' '}
            {E.formats[one]}
          </label>
        ))}
        {format === 'shopify-csv' ? null : <p className="panel__muted">{E.notForShopify}</p>}
      </fieldset>
      {format === 'analysis-csv' ? (
        <>
          <SeparatorSelect />
          <p className="panel__muted">{E.excelHint}</p>
        </>
      ) : null}
      {importSettings !== null ? (
        <>
          <SettingSelect
            label={E.shopify.headers}
            value={importSettings.csvHeaders}
            options={HEADER_SETS}
            names={E.shopify.headerSets}
            onPick={(next) => writeSetting('csvHeaders', next)}
          />
          <SettingSelect
            label={E.shopify.status}
            value={importSettings.csvStatus}
            options={STATUSES}
            names={E.shopify.statuses}
            onPick={(next) => writeSetting('csvStatus', next)}
          />
          <SettingSelect
            label={E.shopify.collectionColumn}
            value={importSettings.collectionColumn}
            options={COLLECTION_RULES}
            names={E.shopify.collectionRules}
            onPick={(next) => writeSetting('collectionColumn', next)}
          />
          {placing ? <RunLine run={newestRun} /> : null}
          <TargetCurrency value={importSettings.targetCurrency} />
          <p className="panel__muted">{STRINGS.images.beforeMoving}</p>
          <button
            type="button"
            onClick={() =>
              changeImagesView(snapshot.id, { open: true, kind: choice.kind, focus: true })
            }
          >
            {STRINGS.images.openFromExport}
          </button>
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
        className="primary wide"
        disabled={
          busy !== null ||
          starting ||
          choice.count === 0 ||
          (placing && run === null) ||
          (gate && !anyway)
        }
        onClick={start}
      >
        {busy === 'exporting' ? E.starting : E.start}
      </button>
      {busy === 'loading' ? <p className="panel__muted">{E.busy}</p> : null}
      <Note text={note} />
    </div>
  );
}

export function ExportBlock({
  label = E.open,
  primary = false,
  ...form
}: {
  /** The one thing most people come for here. */
  primary?: boolean;
  /** The button's text, where several exports are on the page. */
  label?: string;
  tools: CatalogTools;
  snapshot: ProductsSnapshotRow;
  /** Widest first; the last one is chosen at first. */
  choices: readonly ExportChoice[];
  busy: ExportBusy;
}) {
  const [view, change] = useExportView(form.snapshot.id);
  return (
    <div className="export__block">
      <button
        type="button"
        className={primary ? 'primary' : undefined}
        aria-expanded={view.open}
        onClick={() => change({ open: !view.open })}
      >
        <Icon name="download" />
        {label}
      </button>
      {view.open ? (
        <section aria-label={E.heading}>
          <ExportForm {...form} view={view} onView={change} />
        </section>
      ) : null}
    </div>
  );
}
