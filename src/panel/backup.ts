// A backup being saved or imported, as History shows it (SRS F13; docs/DESIGN.md §7.5). It goes on
// while History is closed or another tab is open, and ends with the panel.
import { useCallback, useEffect, useRef, useState } from 'react';
import { importBackup, saveBackup, type ImportBackupEnd, type SaveBackupEnd } from '../app/backup';
import type { BackupProgress } from '../core/history/backup-protocol';
import { extensionVersion } from '../platform/storage';
import type { HistoryTools } from './history';

export type BackupState =
  | { kind: 'idle' }
  | { kind: 'running'; what: 'save' | 'import'; progress: BackupProgress | null; stopping: boolean }
  | { kind: 'ended'; what: 'save'; end: SaveBackupEnd }
  | { kind: 'ended'; what: 'import'; end: ImportBackupEnd };

export interface Backup {
  state: BackupState;
  importing: boolean;
  save(): void;
  import(file: File): void;
  cancel(): void;
}

export function useBackup({ db, engine }: HistoryTools): Backup {
  const [state, setState] = useState<BackupState>({ kind: 'idle' });
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort('panel-closed'), []);

  /** One at a time; `work` gives the state it ends in. */
  const run = useCallback(
    (
      what: 'save' | 'import',
      work: (
        signal: AbortSignal,
        onProgress: (progress: BackupProgress) => void,
      ) => Promise<BackupState>,
    ): void => {
      if (running.current !== null) return;
      const current = new AbortController();
      running.current = current;
      setState({ kind: 'running', what, progress: null, stopping: false });
      void work(current.signal, (progress) => {
        if (!current.signal.aborted) setState({ kind: 'running', what, progress, stopping: false });
      }).then((ended) => {
        running.current = null;
        setState(ended);
      });
    },
    [],
  );
  const save = useCallback(
    () =>
      run('save', async (signal, onProgress) => ({
        kind: 'ended',
        what: 'save',
        end: await saveBackup({ db, version: extensionVersion() }, signal, onProgress),
      })),
    [db, run],
  );
  const load = useCallback(
    (file: File) =>
      run('import', async (signal, onProgress) => {
        const end = await importBackup({ db }, file, signal, onProgress);
        // Every view of what is saved reads it again.
        if (end.kind === 'imported') engine.changed();
        return { kind: 'ended', what: 'import', end };
      }),
    [db, engine, run],
  );
  const cancel = useCallback(() => {
    running.current?.abort();
    setState((now) => (now.kind === 'running' ? { ...now, stopping: true } : now));
  }, []);
  const importing = state.kind === 'running' && state.what === 'import';
  return { state, importing, save, import: load, cancel };
}
