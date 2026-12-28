// Comparing two of a store's saved loads (SRS F13; docs/DESIGN.md §7.6): which two, what isn't the same
// about how they were loaded, and then what changed. Under the store's latest load, and in History for
// any saved store and its collections.
import { useId, useMemo, useState } from 'react';
import {
  comparability,
  cutProducts,
  isFinished,
  readMembers,
  sameData,
  type Comparability,
} from '../../core/history/compare';
import { comparisonNotes, summaryText, wordsOf } from '../../core/history/compare-words';
import type { ChangeWords } from '../../core/history/compare-words';
import type { StoreScanDb } from '../../db/open';
import type { LoadRow } from '../../db/saved';
import { STRINGS } from '../../shared/strings';
import { useComparing, type CompareState } from '../compare';
import { Changes } from './Changes';
import { detailsOf, nameOf } from './load-words';
import { dateTimeOf } from './ProfileCard';

const W = STRINGS.compare;

type Comparable = Extract<Comparability, { kind: 'comparable' }>;

function statusText(state: CompareState, words: ChangeWords): string {
  switch (state.kind) {
    case 'idle':
      return '';
    case 'running':
      return W.running;
    case 'compared':
      return summaryText(state.comparison, words);
    case 'in-use':
      return W.inUse;
    case 'gone':
      return W.gone;
    case 'failed':
      return W.failed;
  }
}

/** Entries the worker goes through: products, or collections and the products in each. */
function entriesOf(load: LoadRow, members: boolean): number {
  const inside = load.kind === 'collection-list' && members ? (load.membership?.members ?? 0) : 0;
  return load.report.received + inside;
}

/** One pair of loads: made afresh when another is chosen, or when one of them was enriched. */
function Pair({
  db,
  compareKey,
  before,
  after,
  how,
}: {
  db: StoreScanDb;
  compareKey: string;
  before: LoadRow;
  after: LoadRow;
  how: Comparable;
}) {
  const { state, run, cancel } = useComparing(db, compareKey);
  const pair = useMemo(() => ({ before: before.id, after: after.id }), [before.id, after.id]);
  const cut = useMemo(
    () =>
      before.kind === 'collection-list' || after.kind === 'collection-list'
        ? new Set<string>()
        : cutProducts(before, after),
    [before, after],
  );
  const words = wordsOf(after, how);
  const members = how.members === 'both';
  const progress = words.of === 'collections' ? W.progressLists : W.progress;
  const running = state.kind === 'running';
  return (
    <>
      <div className="browse__selection">
        {/* Never disabled: that would take the keyboard's place away while it runs. */}
        <button type="button" onClick={() => run(pair)}>
          {W.run}
        </button>
        {running ? (
          <button type="button" onClick={cancel}>
            {W.cancel}
          </button>
        ) : null}
      </div>
      {state.kind === 'idle' ? <p className="panel__muted">{W.onlySaved}</p> : null}
      <p role="status">{statusText(state, words)}</p>
      {running ? (
        <p className="panel__muted">
          {progress(state.done, entriesOf(before, members) + entriesOf(after, members))}
        </p>
      ) : null}
      {state.kind === 'compared' ? (
        <>
          <ul className="panel__list">
            {comparisonNotes(before, after, how, dateTimeOf).map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
          <Changes
            db={db}
            compareKey={compareKey}
            pair={pair}
            comparison={state.comparison}
            rules={how.rules}
            cut={cut}
            words={words}
          />
        </>
      ) : null}
    </>
  );
}

function LoadChoice({
  label,
  value,
  loads,
  named,
  onChoose,
}: {
  label: string;
  value: string;
  loads: readonly LoadRow[];
  /** Loads of several things are listed: each says what it is of. */
  named: boolean;
  onChoose(id: string): void;
}) {
  return (
    <label className="browse__field">
      {label}
      <select value={value} onChange={(event) => onChoose(event.target.value)}>
        {loads.map((load) => (
          <option key={load.id} value={load.id}>
            {W.option(
              named
                ? `${nameOf(load)}, ${dateTimeOf(load.finishedAt)}`
                : dateTimeOf(load.finishedAt),
              detailsOf(load),
            )}
          </option>
        ))}
      </select>
    </label>
  );
}

const currencyOf = (load: LoadRow): string =>
  load.kind === 'collection-list' ? '' : (load.currency ?? '');

const enrichedAt = (load: LoadRow): number =>
  load.kind === 'catalog' ? (load.enrichment?.at ?? 0) : 0;

export function CompareBlock({
  db,
  loads,
  hint = false,
}: {
  db: StoreScanDb;
  /** One store's, newest first. */
  loads: readonly LoadRow[];
  /** Says that a second load is needed, where there is only one. */
  hint?: boolean;
}) {
  const heading = useId();
  const [chosen, setChosen] = useState<{ before: string | null; after: string | null }>({
    before: null,
    after: null,
  });
  const finished = useMemo(() => loads.filter(isFinished), [loads]);
  const earlierThan = (load: LoadRow): LoadRow[] =>
    finished.slice(finished.indexOf(load) + 1).filter((other) => sameData(other, load));
  const laters = finished.filter((load) => earlierThan(load).length > 0);
  const after = laters.find(({ id }) => id === chosen.after) ?? laters[0];
  if (after === undefined) {
    return hint && finished.length > 0 ? <p className="panel__muted">{W.once}</p> : null;
  }
  const earliers = earlierThan(after);
  // Two runs that read the collections' products say more than two of which only one did.
  const readToo = (load: LoadRow): boolean => load.kind === 'collection-list' && readMembers(load);
  const before =
    earliers.find(({ id }) => id === chosen.before) ??
    earliers.find((load) => readToo(load) === readToo(after)) ??
    earliers[0];
  if (before === undefined) return null;
  const how = comparability(before, after);
  const named = laters.some(({ kind }) => kind !== 'catalog');
  const key = [before, after].map((load) => `${load.id}:${enrichedAt(load)}`).join(' ');
  return (
    <div className="compare" role="group" aria-labelledby={heading}>
      <h4 id={heading} className="profile__subheading">
        {W.heading}
      </h4>
      <LoadChoice
        label={W.after}
        value={after.id}
        loads={laters}
        named={named}
        onChoose={(id) => setChosen({ before: null, after: id })}
      />
      <LoadChoice
        label={W.before}
        value={before.id}
        loads={earliers}
        named={named}
        onChoose={(id) => setChosen({ before: id, after: after.id })}
      />
      {how.kind === 'not-comparable' ? (
        <p>{W.otherCurrency(currencyOf(before), currencyOf(after))}</p>
      ) : (
        <Pair key={key} db={db} compareKey={key} before={before} after={after} how={how} />
      )}
    </div>
  );
}
