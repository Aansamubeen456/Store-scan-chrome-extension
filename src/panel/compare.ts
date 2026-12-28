// Two saved loads compared, as the panel follows it (SRS F13; docs/DESIGN.md §7.6): the last comparison
// and how it was being looked at are kept while the panel page is open, since going to another tab and
// back rebuilds the store's view (F1). Nothing here is written to disk but the file the user asks for.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  compareLoads,
  saveChanges,
  type CompareEnd,
  type ComparePair,
  type SaveChangesEnd,
  type SaveChoice,
} from '../app/compare';
import { readSettings } from '../app/settings';
import type { ChangesFormat } from '../core/export/changes';
import { extensionVersion } from '../platform/storage';
import type { ChangeGroup, Comparison } from '../core/history/changes';
import type { StoreScanDb } from '../db/open';

/** How a comparison's list is being viewed. */
export interface ChangesView {
  /** The kind of change shown, or null for all. */
  group: ChangeGroup | null;
  /** The product or collection whose changes are shown, or null for the list. */
  open: string | null;
}

const START: ChangesView = { group: null, open: null };

/** How the changes are to be saved. */
export interface SaveView {
  open: boolean;
  /** Every change, although the list shows one kind. */
  all: boolean;
  format: ChangesFormat;
}

const SAVE_START: SaveView = { open: false, all: false, format: 'analysis-csv' };

/** One at a time: a large one takes megabytes. */
let kept: {
  key: string;
  comparison: Comparison;
  view: ChangesView;
  scroll: number;
  save: SaveView;
} | null = null;

const keptFor = (key: string | null) => (key !== null && kept?.key === key ? kept : null);

export type CompareState =
  | { kind: 'idle' }
  /** Entries of both loads looked at so far. */
  | { kind: 'running'; done: number }
  | { kind: 'compared'; comparison: Comparison }
  | { kind: Exclude<CompareEnd['kind'], 'compared' | 'stopped'> };

export interface Comparing {
  state: CompareState;
  run(pair: ComparePair): void;
  cancel(): void;
}

/** `key` names the two loads and what they hold; the view using this is made afresh for each. */
export function useComparing(db: StoreScanDb, key: string): Comparing {
  const [state, setState] = useState<CompareState>(() => {
    const known = keptFor(key);
    return known === null ? { kind: 'idle' } : { kind: 'compared', comparison: known.comparison };
  });
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const run = useCallback(
    (pair: ComparePair) => {
      if (running.current !== null) return;
      const current = new AbortController();
      running.current = current;
      setState({ kind: 'running', done: 0 });
      void compareLoads(db, pair, current.signal, (done) => {
        if (!current.signal.aborted) setState({ kind: 'running', done });
      }).then((end) => {
        running.current = null;
        if (end.kind === 'compared') {
          kept = { key, comparison: end.comparison, view: START, scroll: 0, save: SAVE_START };
          setState(end);
        } else setState(end.kind === 'stopped' ? { kind: 'idle' } : { kind: end.kind });
      });
    },
    [db, key],
  );
  const cancel = useCallback(() => running.current?.abort(), []);
  return { state, run, cancel };
}

export function useChangesView(key: string): [ChangesView, (change: Partial<ChangesView>) => void] {
  const [view, setView] = useState<ChangesView>(() => keptFor(key)?.view ?? START);
  useEffect(() => {
    const known = keptFor(key);
    if (known !== null) known.view = view;
  }, [key, view]);
  return [view, (change) => setView((before) => ({ ...before, ...change }))];
}

/** The list's scroll position: read when the list is drawn, written as it scrolls. */
export const changesScroll = (key: string): number => keptFor(key)?.scroll ?? 0;
export function rememberChangesScroll(key: string, top: number): void {
  const known = keptFor(key);
  if (known !== null) known.scroll = top;
}

export function useSaveView(key: string): [SaveView, (change: Partial<SaveView>) => void] {
  const [view, setView] = useState<SaveView>(() => keptFor(key)?.save ?? SAVE_START);
  useEffect(() => {
    const known = keptFor(key);
    if (known !== null) known.save = view;
  }, [key, view]);
  return [view, (change) => setView((before) => ({ ...before, ...change }))];
}

export type SavingState = { kind: 'idle' } | { kind: 'running' } | SaveChangesEnd;

export interface Saving {
  state: SavingState;
  save(pair: ComparePair, comparison: Comparison, choice: SaveChoice): void;
  cancel(): void;
}

/** Saves a file of changes; leaving the view stops it, unless Chrome is already saving the file. */
export function useSavingChanges(db: StoreScanDb): Saving {
  const [state, setState] = useState<SavingState>({ kind: 'idle' });
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort('panel-closed'), []);
  const save = useCallback<Saving['save']>(
    (pair, comparison, choice) => {
      if (running.current !== null) return;
      const current = new AbortController();
      running.current = current;
      setState({ kind: 'running' });
      void readSettings()
        .then(({ analysisSeparator: separator }) =>
          saveChanges(
            { db, separator, version: extensionVersion() },
            pair,
            comparison,
            choice,
            current.signal,
            () => undefined,
          ),
        )
        .catch((): SaveChangesEnd => ({ kind: 'failed' }))
        .then((end) => {
          running.current = null;
          setState(end);
        });
    },
    [db],
  );
  const cancel = useCallback(() => running.current?.abort(), []);
  return { state, save, cancel };
}
