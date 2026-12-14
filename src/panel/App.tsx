import { useEffect, useRef, useState } from 'react';
import { watchPage, type PageState, type PageWatch } from '../app/page';
import { followStartup, type StartupState } from '../app/startup';
import type { FingerprintList } from '../core/fingerprints/list';
import type { StoreScanDb } from '../db/open';
import { STRINGS } from '../shared/strings';
import { inlineScripts } from './dom/scripts';
import { FingerprintsContext } from './fingerprints';
import { HistoryView } from './views/HistoryView';
import { Message } from './views/Message';
import { PageView } from './views/PageView';

/** The start-up tasks' state, run once per panel (docs/DESIGN.md §4.6). */
function useStartup(): StartupState {
  const [state, setState] = useState<StartupState>({ kind: 'starting' });
  useEffect(() => followStartup(setState), []);
  return state;
}

/** What the panel's page is, followed through tab switches, loads and clicks (SRS F1). */
function usePage(
  db: StoreScanDb,
  fingerprintVersion: number,
): { state: PageState; scanAnyway(): void; recheck(): void } {
  const [state, setState] = useState<PageState>({ kind: 'starting' });
  const watch = useRef<PageWatch | null>(null);

  useEffect(() => {
    const next = watchPage(setState, { db, inlineScripts, fingerprintVersion });
    watch.current = next;
    return () => next.stop();
  }, [db, fingerprintVersion]);

  return {
    state,
    scanAnyway: () => watch.current?.scanAnyway(),
    recheck: () => watch.current?.recheck(),
  };
}

function StartupMessage({ state }: { state: Exclude<StartupState, { kind: 'ready' }> }) {
  switch (state.kind) {
    case 'starting':
      return <Message text={STRINGS.starting} />;
    case 'blocked':
      return <Message text={STRINGS.dbBlocked} />;
    case 'reload-needed':
      return <Message text={STRINGS.dbReloadNeeded} />;
    case 'failed':
      return <Message text={STRINGS.startFailed} />;
    case 'newer-data':
      return <Message text={STRINGS.newerData(state.madeBy)} detail={STRINGS.newerDataDetail} />;
    case 'upgrade-failed':
      return state.firstRun ? (
        <Message text={STRINGS.createFailed} detail={STRINGS.createFailedDetail} />
      ) : (
        <Message text={STRINGS.upgradeFailed} detail={STRINGS.upgradeFailedDetail} />
      );
  }
}

function ConnectView({ db, fingerprints }: { db: StoreScanDb; fingerprints: FingerprintList }) {
  const { state, scanAnyway, recheck } = usePage(db, fingerprints.version);
  return (
    <FingerprintsContext value={fingerprints}>
      <PageView state={state} onScanAnyway={scanAnyway} onRecheck={recheck} />
    </FingerprintsContext>
  );
}

export function App() {
  const startup = useStartup();

  return (
    <main className="panel">
      <h1 className="panel__title">{STRINGS.appName}</h1>
      <section className="panel__state" aria-live="polite">
        {startup.kind === 'ready' ? (
          <ConnectView db={startup.db} fingerprints={startup.fingerprints} />
        ) : (
          <StartupMessage state={startup} />
        )}
      </section>
      {startup.kind === 'ready' ? <HistoryView db={startup.db} /> : null}
    </main>
  );
}
