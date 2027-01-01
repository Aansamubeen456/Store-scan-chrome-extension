// What History shows, read again whenever something saved changes in any window (SRS F13; docs/
// DESIGN.md §5.7, §7.4), and deletes with their progress in words.
import { useCallback, useEffect, useState } from 'react';
import type { DeleteProgress } from '../app/history';
import { savedSizes } from '../app/saved-sizes';
import type { DiskSpace } from '../core/history/kept';
import type { SavedSizes } from '../core/history/protocol';
import { savedHistory, type SavedHistory } from '../db/saved';
import { diskSpace } from '../platform/storage';
import { STRINGS } from '../shared/strings';
import type { CatalogTools } from './catalog';

export type HistoryTools = Pick<CatalogTools, 'db' | 'engine'>;

/** Changes when what is saved does, not at every page of a load under way. */
const keyOf = ({ stores, loads }: SavedHistory): string =>
  JSON.stringify([
    stores.map(({ storeKey }) => storeKey),
    [...loads.values()]
      .flat()
      .map((load) => [
        load.id,
        load.status === 'in-progress' ? 0 : load.finishedAt,
        load.kind === 'catalog' ? [load.enrichment?.at, load.report.check?.at] : 0,
      ]),
  ]);

export interface ShownHistory {
  /** Null until it is read. */
  history: SavedHistory | null;
  /** `counting` until the first count ends; null if it couldn't be counted. */
  sizes: SavedSizes | 'counting' | null;
  space: DiskSpace | null;
}

/** Nothing is read before History is opened. */
export function useSavedHistory({ db, engine }: HistoryTools, open: boolean): ShownHistory {
  const [history, setHistory] = useState<SavedHistory | null>(null);
  const [sizes, setSizes] = useState<ShownHistory['sizes']>('counting');
  const [space, setSpace] = useState<DiskSpace | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    let reading = false;
    let again = false;
    const read = async (): Promise<void> => {
      again = reading;
      if (reading) return;
      reading = true;
      try {
        const [saved, disk] = await Promise.all([savedHistory(db), diskSpace()]);
        if (live) {
          setHistory(saved);
          setSpace(disk);
        }
      } catch {
        // The database closed (§7.3): what is shown stays.
      }
      reading = false;
      if (live && again) await read();
    };
    void read();
    const stop = engine.follow(() => void read());
    return () => {
      live = false;
      stop();
    };
  }, [db, engine, open]);

  const saved = history === null ? null : keyOf(history);
  useEffect(() => {
    if (!open || saved === null) return;
    const counting = new AbortController();
    void savedSizes(counting.signal).then((next) => {
      if (!counting.signal.aborted) setSizes(next);
    });
    return () => counting.abort();
  }, [open, saved]);

  return { history, sizes, space };
}

export interface Deletion {
  /** What it is doing, or how it ended. */
  note: string | null;
  busy: boolean;
  run(work: (onProgress: (step: DeleteProgress) => void) => Promise<void>, done: string): void;
  clear(): void;
}

/** One delete at a time, said in words; then every panel reads what is saved again. */
export function useDeletion({ engine }: HistoryTools): Deletion {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback<Deletion['run']>(
    (work, done) => {
      setBusy(true);
      setNote(STRINGS.history.deleting);
      void work(({ waiting }) =>
        setNote(waiting ? STRINGS.history.waiting : STRINGS.history.deleting),
      )
        .then(
          () => setNote(done),
          () => setNote(STRINGS.history.failed),
        )
        .finally(() => {
          setBusy(false);
          // Also after a failure: part of it may be gone.
          engine.changed();
        });
    },
    [engine],
  );
  const clear = useCallback(() => setNote(null), []);
  return { note, busy, run, clear };
}
