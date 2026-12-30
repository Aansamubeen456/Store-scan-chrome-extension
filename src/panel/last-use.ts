// Data loaded while history is off is kept for a day after its last use (SRS F13, D44, §7.4). Having it
// on the screen is a use: noted when its section opens, and now and then for as long as it stays open.
import { use, useEffect } from 'react';
import { noteUse } from '../db/history';
import type { StoreScanDb } from '../db/open';
import type { SnapshotRow } from '../db/schema';
import { USE_NOTED_EVERY_MS } from '../shared/limits';
import { SectionsContext, type SectionId } from './sections';

/** `loads`: those the section shows. Only loads made while history was off have an end to move. */
export function useLastUse(
  db: StoreScanDb,
  section: SectionId,
  loads: readonly Pick<SnapshotRow, 'id' | 'deleteAfter'>[],
): void {
  const { shown } = use(SectionsContext);
  const onScreen = shown === null || shown === section;
  // By their ids: a list made anew at every drawing must not count as another one.
  const ids = loads
    .filter(({ deleteAfter }) => deleteAfter !== undefined)
    .map(({ id }) => id)
    .join(' ');
  useEffect(() => {
    if (!onScreen || ids === '') return;
    const note = (): void => {
      if (document.visibilityState !== 'visible') return;
      // A full disk or a closed database: the end stays where it was.
      void noteUse(db, ids.split(' '), Date.now()).catch(() => undefined);
    };
    note();
    const timer = setInterval(note, USE_NOTED_EVERY_MS);
    return () => clearInterval(timer);
  }, [db, onScreen, ids]);
}
