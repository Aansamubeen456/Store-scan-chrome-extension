import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ClickAccess } from '../app/access';
import { CatalogJobs } from '../app/catalog';
import { ExportJobs } from '../app/export';
import { FullWidthResults } from '../app/full-width-panel';
import { PageImages } from '../app/page-images';
import { ImageJobs } from '../app/product-images';
import { JobEngine } from '../app/jobs';
import { watchPage, type PageState, type PageWatch } from '../app/page';
import { SiteAccess } from '../app/site-access';
import { Screenshots } from '../app/shots';
import { followStartup, type StartupState } from '../app/startup';
import { EMPTY_LIST } from '../core/fingerprints/list';
import type { StoreScanDb } from '../db/open';
import { extensionVersion } from '../platform/storage';
import { followClosedTabs } from '../platform/tabs';
import { STRINGS } from '../shared/strings';
import { CatalogContext, type CatalogTools } from './catalog';
import { copyPicture } from './dom/clipboard';
import { inlineScripts } from './dom/scripts';
import { cleanSvg, drawingSize, drawSvg } from './dom/svg';
import { htmlToText } from './dom/text';
import { readSitemapXml } from './dom/xml';
import { FingerprintsContext } from './fingerprints';
import { HistoryView } from './views/HistoryView';
import { Icon } from './views/Icon';
import { Message } from './views/Message';
import { PageView } from './views/PageView';
import { SettingsView } from './views/SettingsView';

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
  engine: JobEngine,
): { state: PageState; scanAnyway(): void; recheck(): void } {
  const [state, setState] = useState<PageState>({ kind: 'starting' });
  const watch = useRef<PageWatch | null>(null);

  useEffect(() => {
    const next = watchPage(setState, {
      db,
      inlineScripts,
      fingerprintVersion,
      access,
      // What follows the jobs follows what is saved: an open History lists the visit.
      onSaved: () => engine.changed(),
    });
    watch.current = next;
    return () => next.stop();
  }, [db, fingerprintVersion, access, engine]);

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

type Started = Extract<StartupState, { kind: 'ready' }>;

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
function jobToolsFor({ db, stopped }: Started): JobTools {
  let made = jobTools.get(db);
  if (made === undefined) {
    const version = extensionVersion();
    const access = new ClickAccess();
    const engine = new JobEngine({ db, extensionVersion: version, stopped });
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
    // Access a job asked for goes once no job needs it, whichever window or panel ended the last one.
    const sites = new SiteAccess(db);
    sites.follow(({ added, removed }) => {
      for (const origin of added) access.given(origin);
      for (const origin of removed) void access.takenAway(origin);
    });
    const sweep = (): void => void sites.sweep().catch(() => undefined);
    engine.follow(sweep);
    sweep();
    const pages = new PageImages({ access, sites, drawingSize });
    const shots = new Screenshots({ copyPicture });
    const fullWidth = new FullWidthResults(shots);
    followClosedTabs((tabId) => {
      pages.forget(tabId);
      shots.forget(tabId);
      fullWidth.closed(tabId);
    });
    // Drawings are read and drawn here for the same reason.
    const images = new ImageJobs(engine, {
      db,
      access,
      sites,
      extensionVersion: version,
      drawings: { clean: cleanSvg, draw: drawSvg },
      readBlob: pages.readBlob,
    });
    const work = { engine, catalog, exports, images, pages, shots, fullWidth };
    made = { access, tools: { db, ...work, sites, access } };
    jobTools.set(db, made);
  }
  return made;
}

function ConnectView({ started }: { started: Started }) {
  const { db, fingerprints } = started;
  const { access, tools } = useMemo(() => jobToolsFor(started), [started]);
  const { state, scanAnyway, recheck } = usePage(db, fingerprints.version, access, tools.engine);
  return (
    <CatalogContext value={tools}>
      <PageView state={state} onScanAnyway={scanAnyway} onRecheck={recheck} />
    </CatalogContext>
  );
}

export function App() {
  const startup = useStartup();
  const list = startup.kind === 'ready' ? startup.fingerprints : EMPTY_LIST;
  const [inSettings, setInSettings] = useState(false);
  const history = useRef<HTMLDetailsElement>(null);

  // Settings' way to the saved stores: it opens them and puts the keyboard there.
  const openHistory = (): void => {
    flushSync(() => setInSettings(false));
    if (history.current === null) return;
    history.current.open = true;
    history.current.querySelector('summary')?.focus();
  };

  return (
    <FingerprintsContext value={list}>
      <main className="panel">
        <div className="panel__top">
          <img
            className="panel__logo"
            src="/icons/48.png"
            alt=""
            crossOrigin="anonymous"
            referrerPolicy="no-referrer"
          />
          <h1 className="panel__title">{STRINGS.appName}</h1>
          {startup.kind === 'ready' ? (
            <button type="button" className="quiet" onClick={() => setInSettings((on) => !on)}>
              <Icon name={inSettings ? 'back' : 'settings'} />
              {inSettings ? STRINGS.settings.close : STRINGS.settings.open}
            </button>
          ) : null}
        </div>
        {startup.kind === 'ready' && inSettings ? (
          <SettingsView
            tools={jobToolsFor(startup).tools}
            inUse={startup.fingerprints.version}
            onHistory={openHistory}
          />
        ) : null}
        {/* Hidden, not gone: its jobs, and what is open or typed in it, go on meanwhile. */}
        <div hidden={inSettings}>
          <section className="panel__state stack" aria-live="polite">
            {startup.kind === 'ready' ? (
              <ConnectView started={startup} />
            ) : (
              <div className="card empty">
                <StartupMessage state={startup} />
              </div>
            )}
          </section>
          {startup.kind === 'ready' ? (
            <HistoryView ref={history} tools={jobToolsFor(startup).tools} />
          ) : null}
        </div>
      </main>
    </FingerprintsContext>
  );
}
