// What changed in the store the user is on since an earlier visit (SRS F13): the latest visit's own
// changes, under the profile. Nothing is shown where nothing changed, or while history is off.
import { use, useContext, useEffect, useState } from 'react';
import type { VisitRecord } from '../../app/app-history';
import { savedVisits, type SavedVisitLine } from '../../db/saved';
import { STRINGS } from '../../shared/strings';
import { CatalogContext } from '../catalog';
import { FingerprintsContext } from '../fingerprints';
import { dateTimeOf } from './ProfileCard';
import { visitChangeTexts } from './visit-words';

const C = STRINGS.history.changed;

/** The visit under way and the one before it, once it is saved, and again when more of it is. */
function useLatestVisits(storeKey: string, visit: VisitRecord): SavedVisitLine[] {
  const db = use(CatalogContext)?.db;
  const list = useContext(FingerprintsContext);
  const [visits, setVisits] = useState<SavedVisitLine[]>([]);
  useEffect(() => {
    if (db === undefined) return;
    let live = true;
    const read = async (): Promise<void> => {
      if ((await visit.saved) === null) return;
      const [latest, before] = await savedVisits(db, storeKey, list);
      if (live) setVisits([latest, before].filter((one) => one !== undefined));
    };
    const refresh = (): void => void read().catch(() => undefined);
    refresh();
    visit.onSaved.add(refresh);
    return () => {
      live = false;
      visit.onSaved.delete(refresh);
    };
  }, [db, list, storeKey, visit]);
  return visits;
}

export function VisitChanges({ storeKey, visit }: { storeKey: string; visit: VisitRecord }) {
  const [latest, before] = useLatestVisits(storeKey, visit);
  if (latest === undefined || before === undefined || latest.changes.length === 0) return null;
  return (
    <section className="card" aria-label={C.heading}>
      <h3 className="profile__subheading">{C.heading}</h3>
      <p>{C.between(dateTimeOf(before.lastAt), dateTimeOf(latest.firstAt))}</p>
      <ul className="panel__list">
        {visitChangeTexts(latest, before).map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </section>
  );
}
