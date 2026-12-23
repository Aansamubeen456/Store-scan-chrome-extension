import { useEffect, useMemo, useRef, useState } from 'react';
import { ClickAccess } from '../app/access';
import { CatalogJobs } from '../app/catalog';
import { ExportJobs } from '../app/export';
import { JobEngine } from '../app/jobs';
import { watchPage, type PageState, type PageWatch } from '../app/page';
import { followStartup, type StartupState } from '../app/startup';
import type { FingerprintList } from '../core/fingerprints/list';
import type { StoreScanDb } from '../db/open';
import { extensionVersion } from '../platform/storage';
import { STRINGS } from '../shared/strings';
import { CatalogContext, type CatalogTools } from './catalog';
import { inlineScripts } from './dom/scripts';
import { htmlToText } from './dom/text';
import { readSitemapXml } from './dom/xml';
import { FingerprintsContext } from './fingerprints';
import { AppListView } from './views/AppListView';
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
  access: ClickAccess,
): { state: PageState; scanAnyway(): void; recheck(): void } {
  const [state, setState] = useState<PageState>({ kind: 'starting' });
  const watch = useRef<PageWatch | null>(null);

  useEffect(() => {
    const next = watchPage(setState, { db, inlineScripts, fingerprintVersion, access });
    watch.current = next;
    return () => next.stop();
  }, [db, fingerprintVersion, access]);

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

interface JobTools {
  access: ClickAccess;
  tools: CatalogTools;
}

const jobTools = new WeakMap<StoreScanDb, JobTools>();

/**
 * The panel's job engine, the record of the click's store access and the catalog jobs: one set
 * per open database, living as long as the panel page — Chrome frees their locks when it goes
 * (§5.2, §12.3).
 */
function jobToolsFor(db: StoreScanDb): JobTools {
  let made = jobTools.get(db);
  if (made === undefined) {
    const version = extensionVersion();
    const access = new ClickAccess();
    const engine = new JobEngine({ db, extensionVersion: version });
    // Sitemaps are XML, and collections' descriptions HTML, parsed here: only the panel has a DOM
    // (§6.5).
    const catalog = new CatalogJobs(engine, {
      db,
      access,
      extensionVersion: version,
      parseSitemap: readSitemapXml,
    });
    const exports = new ExportJobs(engine, {
      db,
      extensionVersion: version,
      plainText: htmlToText,
    });
    made = { access, tools: { db, engine, catalog, exports, access } };
    jobTools.set(db, made);
  }
  return made;
}

function ConnectView({ db, fingerprints }: { db: StoreScanDb; fingerprints: FingerprintList }) {
  const { access, tools } = useMemo(() => jobToolsFor(db), [db]);
  const { state, scanAnyway, recheck } = usePage(db, fingerprints.version, access);
  return (
    <FingerprintsContext value={fingerprints}>
      <CatalogContext value={tools}>
        <PageView state={state} onScanAnyway={scanAnyway} onRecheck={recheck} />
      </CatalogContext>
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
      {startup.kind === 'ready' ? (
        <>
          <HistoryView db={startup.db} />
          <AppListView db={startup.db} inUse={startup.fingerprints.version} />
        </>
      ) : null}
    </main>
  );
}
