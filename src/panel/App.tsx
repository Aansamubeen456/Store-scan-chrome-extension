import { useEffect, useState } from 'react';
import { followConnectHandoff } from '../platform/connect';
import { newerHandoff, type ConnectHandoff } from '../shared/connect';
import { STRINGS } from '../shared/strings';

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

export function App() {
  const handoff = useConnectHandoff();

  return (
    <main className="panel">
      <h1 className="panel__title">{STRINGS.appName}</h1>
      <section className="panel__state" aria-live="polite">
        {handoff ? (
          <>
            <p>{STRINGS.connected}</p>
            <p className="panel__muted">{STRINGS.connectedDetail(handoff.tabId)}</p>
          </>
        ) : (
          <p>{STRINGS.notConnected}</p>
        )}
      </section>
    </main>
  );
}
