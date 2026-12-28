// The product lists beyond the number kept per store, offered for deletion (SRS F13 "Retention",
// B7): shown with the store's latest load and in History. Nothing goes without the user's OK.
import { deleteLoads } from '../../app/history';
import { loadsBeyond } from '../../core/history/kept';
import type { LoadRow } from '../../db/saved';
import { STRINGS } from '../../shared/strings';
import { useDeletion, type HistoryTools } from '../history';
import { useSetting } from '../settings';
import { ConfirmDelete } from './ConfirmDelete';
import { DeletionNote } from './DeletionNote';
import { countOf } from './load-words';
import { dateTimeOf } from './ProfileCard';

const H = STRINGS.history;

/** `loads`: one store's. */
export function OlderLoads({ tools, loads }: { tools: HistoryTools; loads: readonly LoadRow[] }) {
  const keep = useSetting('snapshotsPerStore');
  const deletion = useDeletion(tools);
  const older = keep === null ? [] : loadsBeyond(loads, keep);
  if (keep === null || (older.length === 0 && deletion.note === null)) return null;
  return (
    <div className="older-loads">
      {older.length === 0 ? null : (
        <>
          <p>{H.older(older.length, keep)}</p>
          <ul className="panel__list">
            {older.map((load) => (
              <li key={load.id}>{H.olderLine(dateTimeOf(load.finishedAt), countOf(load))}</li>
            ))}
          </ul>
          <ConfirmDelete
            label={H.deleteOlder(older.length)}
            question={<p>{H.confirmOlder(older.length)}</p>}
            disabled={deletion.busy}
            onAsk={deletion.clear}
            onConfirm={() =>
              deletion.run(
                (onProgress) => deleteLoads(tools.db, older, Date.now, onProgress),
                H.loadDeleted(older.length),
              )
            }
          />
        </>
      )}
      <DeletionNote note={deletion.note} />
    </div>
  );
}
