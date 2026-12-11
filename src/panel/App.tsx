import { useEffect, useState } from 'react';
import { followStartup, type StartupState } from '../app/startup';
import { followConnectHandoff } from '../platform/connect';
import { newerHandoff, type ConnectHandoff } from '../shared/connect';
import { STRINGS } from '../shared/strings';

/** The start-up tasks' state, run once per panel (docs/DESIGN.md §4.6). */
function useStartup(): StartupState {
  const [state, setState] = useState<StartupState>({ kind: 'starting' });
  useEffect(() => followStartup(setState), []);
  return state;
}

/** The latest click hand-off for this panel's window (docs/DESIGN.md §4.2). */
function useConnectHandoff(): ConnectHandoff | null {
  const [handoff, setHandoff] = useState<ConnectHandoff | null>(null);

  useEffect(
    // The stored value and a message can arrive in either order: keep the newer one.
    () => followConnectHandoff((next) => setHandoff((current) => newerHandoff(current, next))),
    [],
  );

  return handoff;
}

function Message({ text, detail }: { text: string; detail?: string }) {
  return (
    <>
      <p>{text}</p>
      {detail ? <p className="panel__muted">{detail}</p> : null}
    </>
  );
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

function ConnectView() {
  const handoff = useConnectHandoff();
  return handoff ? (
    <Message text={STRINGS.connected} detail={STRINGS.connectedDetail(handoff.tabId)} />
  ) : (
    <Message text={STRINGS.notConnected} />
  );
}

export function App() {
  const startup = useStartup();

  return (
    <main className="panel">
      <h1 className="panel__title">{STRINGS.appName}</h1>
      <section className="panel__state" aria-live="polite">
        {startup.kind === 'ready' ? <ConnectView /> : <StartupMessage state={startup} />}
      </section>
    </main>
  );
}
