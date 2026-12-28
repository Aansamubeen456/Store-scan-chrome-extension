// The saved stores and what is kept of each (SRS F13; docs/DESIGN.md §7.2, §7.4): its visits, its
// loads with a pin, the space it takes, and deleting one load or the whole store. Store-supplied text
// is shown as plain text only.
import { useContext, useEffect, useMemo, useState } from 'react';
import { deleteLoads, deleteStoreHistory } from '../../app/history';
import type { SavedSizes } from '../../core/history/protocol';
import { storeEntries, type StoreEntry } from '../../core/history/stores';
import { setPinned } from '../../db/history';
import {
  savedVisits,
  type LoadRow,
  type SavedHistory,
  type SavedStore,
  type SavedVisitLine,
} from '../../db/saved';
import { STRINGS } from '../../shared/strings';
import { FingerprintsContext } from '../fingerprints';
import type { Deletion, HistoryTools } from '../history';
import { CompareBlock } from './CompareBlock';
import { ConfirmDelete } from './ConfirmDelete';
import { detailsOf, nameOf } from './load-words';
import { OlderLoads } from './OlderLoads';
import { dateTimeOf } from './ProfileCard';
import { themeOf, visitChangeTexts } from './visit-words';

const H = STRINGS.history;
const VISITS_SHOWN = 5;

function visitText({ firstAt, lastAt, theme, apps, productCount }: SavedVisitLine): string {
  const themeName = theme === null ? null : themeOf(theme);
  return [
    H.visit(dateTimeOf(firstAt), dateTimeOf(lastAt)),
    ...(themeName === null ? [] : [H.visitTheme(themeName)]),
    ...(apps === null ? [] : [H.visitApps(apps)]),
    ...(productCount === null ? [] : [H.visitProducts(productCount)]),
  ].join(' · ');
}

function VisitItem({
  visit,
  before,
}: {
  visit: SavedVisitLine;
  before: SavedVisitLine | undefined;
}) {
  const changes = visitChangeTexts(visit, before);
  return (
    <li>
      {visitText(visit)}
      {changes.length === 0 ? null : (
        <>
          <p>{H.changed.sinceBefore}</p>
          <ul className="panel__list">
            {changes.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </>
      )}
    </li>
  );
}

/** `history` only says when to read them again. */
function Visits({
  tools,
  storeKey,
  history,
}: {
  tools: HistoryTools;
  storeKey: string;
  history: SavedHistory;
}) {
  const [visits, setVisits] = useState<SavedVisitLine[] | null>(null);
  const [all, setAll] = useState(false);
  const list = useContext(FingerprintsContext);
  useEffect(() => {
    let live = true;
    savedVisits(tools.db, storeKey, list).then(
      (next) => {
        if (live) setVisits(next);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [tools, storeKey, list, history]);
  if (visits === null) return null;
  const shown = all ? visits : visits.slice(0, VISITS_SHOWN);
  return (
    <>
      <h4 className="profile__subheading">{H.visitsHeading}</h4>
      {visits.length === 0 ? (
        <p className="panel__muted">{H.noVisits}</p>
      ) : (
        <ul className="panel__list">
          {shown.map((visit, i) => (
            <VisitItem key={visit.id} visit={visit} before={visits[i + 1]} />
          ))}
        </ul>
      )}
      {shown.length < visits.length ? (
        <button type="button" onClick={() => setAll(true)}>
          {H.allVisits(visits.length)}
        </button>
      ) : null}
      {visits.length === 0 ? null : <p className="panel__muted">{H.visitsNote}</p>}
      {visits.some(({ changes }) => changes.some(({ kind }) => kind === 'app')) ? (
        <p className="panel__muted">{H.changed.note}</p>
      ) : null}
    </>
  );
}

function LoadLine({
  tools,
  load,
  frees,
  deletion,
}: {
  tools: HistoryTools;
  load: LoadRow;
  frees: number | undefined;
  deletion: Deletion;
}) {
  const name = nameOf(load);
  const when = dateTimeOf(load.finishedAt);
  const which = `${name}, ${when}`;
  const pinned = load.pinned === 1;
  return (
    <li>
      <p>
        {which} — {detailsOf(load)}
        {pinned ? `, ${H.pinned}` : ''}
        {load.deleteAfter === undefined ? '' : `, ${H.keptUntil(dateTimeOf(load.deleteAfter))}`}
      </p>
      <div className="browse__selection">
        {/* Only product lists are ever offered for deletion, so only they need a pin. */}
        {load.kind === 'catalog' && load.deleteAfter === undefined ? (
          <button
            type="button"
            aria-label={pinned ? H.unpinOne(which) : H.pinOne(which)}
            disabled={deletion.busy}
            onClick={() =>
              void setPinned(tools.db, load.id, !pinned).then(
                () => tools.engine.changed(),
                () => undefined,
              )
            }
          >
            {pinned ? H.unpin : H.pin}
          </button>
        ) : null}
        <ConfirmDelete
          label={H.confirmDelete}
          name={H.deleteOne(which)}
          question={
            <>
              <p>{H.confirmOne(which)}</p>
              {frees === undefined ? null : <p className="panel__muted">{H.frees(frees)}</p>}
            </>
          }
          disabled={deletion.busy}
          onAsk={deletion.clear}
          onConfirm={() =>
            deletion.run(
              (onProgress) => deleteLoads(tools.db, [load], Date.now, onProgress),
              H.loadDeleted(1),
            )
          }
        />
      </div>
    </li>
  );
}

function StoreItem({
  tools,
  entry: { store, also },
  history,
  sizes,
  deletion,
}: {
  tools: HistoryTools;
  entry: StoreEntry<SavedStore>;
  history: SavedHistory;
  sizes: SavedSizes | null;
  deletion: Deletion;
}) {
  const [open, setOpen] = useState(false);
  const { storeKey, name, listed } = store;
  const loads = history.loads.get(storeKey) ?? [];
  const size = sizes?.stores.get(storeKey);
  return (
    <li>
      <details
        className="saved-store"
        onToggle={(event) => {
          // The event of a <details> inside this one comes here too.
          if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
        }}
      >
        <summary>
          {name ?? storeKey}
          <span className="saved-store__about">
            {[
              ...(name === undefined ? [] : [storeKey]),
              ...(size === undefined ? [] : [H.size(size)]),
            ].join(' · ')}
          </span>
        </summary>
        {open ? (
          <>
            <p className="panel__muted">{H.lastUsed(dateTimeOf(store.lastUsedAt))}</p>
            {also.length === 0 ? null : <p>{H.sameStore(also)}</p>}
            {listed ? null : <p>{H.notListed}</p>}
            {listed ? <Visits tools={tools} storeKey={storeKey} history={history} /> : null}
            <h4 className="profile__subheading">{H.loadsHeading}</h4>
            {loads.length === 0 ? (
              <p className="panel__muted">{H.noLoads}</p>
            ) : (
              <ul className="saved-store__loads">
                {loads.map((load) => (
                  <LoadLine
                    key={load.id}
                    tools={tools}
                    load={load}
                    frees={sizes?.frees.get(load.id)}
                    deletion={deletion}
                  />
                ))}
              </ul>
            )}
            <CompareBlock db={tools.db} loads={loads} />
            <OlderLoads tools={tools} loads={loads} />
            <ConfirmDelete
              label={H.deleteStore}
              name={H.deleteStoreOne(storeKey)}
              question={<p>{H.confirmStore(storeKey)}</p>}
              disabled={deletion.busy}
              onAsk={deletion.clear}
              onConfirm={() =>
                deletion.run(
                  (onProgress) => deleteStoreHistory(tools.db, storeKey, Date.now, onProgress),
                  H.storeDeleted(storeKey),
                )
              }
            />
          </>
        ) : null}
      </details>
    </li>
  );
}

export function SavedStores({
  tools,
  history,
  sizes,
  deletion,
}: {
  tools: HistoryTools;
  history: SavedHistory;
  sizes: SavedSizes | null;
  deletion: Deletion;
}) {
  const entries = useMemo(() => storeEntries(history.stores), [history]);
  if (entries.length === 0) return null;
  return (
    <section aria-label={H.storesHeading}>
      <h3 className="profile__subheading">{H.storesHeading}</h3>
      <ul className="saved-stores">
        {entries.map((entry) => (
          <StoreItem
            key={entry.store.storeKey}
            tools={tools}
            entry={entry}
            history={history}
            sizes={sizes}
            deletion={deletion}
          />
        ))}
      </ul>
    </section>
  );
}
