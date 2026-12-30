// "Apps and services" (SRS F4): what the page shows of the store's apps, each with how sure that is
// and what it rests on, the code our list doesn't know, and which other pages of the store were read.
// The line saying which apps can be seen at all is always there. Everything from the page is shown as
// plain text.
import { use, useContext, useEffect, useRef, useState } from 'react';
import { saveVisitApps, type VisitRecord } from '../../app/app-history';
import { watchApps, type AppsState, type AppsWatch } from '../../app/apps';
import type { OtherPagesState } from '../../app/other-pages';
import { saveUnrecognised } from '../../app/unrecognised-export';
import type { AppMatch, Unrecognised } from '../../core/fingerprints/match';
import { pageKindOf, type OtherPageKind } from '../../core/fingerprints/other-pages';
import { canBeListed } from '../../core/fingerprints/unrecognised-file';
import type { ProbeResult } from '../../core/page/probe-result';
import { viewingRoot } from '../../core/shopify/prefix';
import { STRINGS } from '../../shared/strings';
import { CatalogContext } from '../catalog';
import { parsePage } from '../dom/page';
import { readSitemapXml } from '../dom/xml';
import { FingerprintsContext } from '../fingerprints';
import { SectionsContext } from '../sections';
import { Icon } from './Icon';

const WORDS = STRINGS.apps;

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Where evidence was seen; nothing for the page the user has open. */
const where = (on: OtherPageKind | undefined): string =>
  on === undefined ? '' : ` — ${WORDS.onOther(WORDS.otherPage[on])}`;

const TONES = { high: 'good', medium: 'busy', low: 'plain' } as const;

function AppLine({ match }: { match: AppMatch }) {
  const { app, confidence, leftover, evidence } = match;
  return (
    <li className="apps__app">
      <span className="tile">
        <Icon name={app.category} />
      </span>
      <div className="apps__about">
        <span className="apps__name">{app.name}</span>{' '}
        <span className="profile__source">
          {app.byShopify ? WORDS.byShopify : WORDS.by(app.maker)}
        </span>
        <div className="profile__source" title={WORDS.confidenceTitle[confidence]}>
          {WORDS.category[app.category]} ·{' '}
          <span className="state" data-tone={TONES[confidence]}>
            {WORDS.confidence[confidence]}
          </span>
          {leftover ? ` — ${WORDS.leftover}` : ''}
          {app.url === undefined ? null : (
            <>
              {' · '}
              <a
                href={app.url}
                target="_blank"
                rel="noreferrer"
                aria-label={WORDS.storeLinkFor(app.name)}
              >
                {WORDS.storeLink}
              </a>
            </>
          )}
        </div>
        <details className="more">
          <summary>
            {WORDS.why(evidence.length)}
            <span className="visually-hidden">{WORDS.whyFor(app.name)}</span>
          </summary>
          <ul className="apps__evidence">
            {evidence.map(({ kind, value, on }) => (
              <li key={`${kind} ${value}`}>
                {WORDS.evidence[kind]}: {value}
                {where(on)}
              </li>
            ))}
          </ul>
        </details>
      </div>
    </li>
  );
}

const EVIDENCE_OF: Record<Unrecognised['kind'], keyof typeof WORDS.evidence> = {
  extension: 'extension',
  'script-host': 'address',
  'app-pixel': 'pixel',
  'custom-pixel': 'pixel',
};

/** "Save this list to a file": what is in the file, the button, and what came of it. */
function UnrecognisedExport({
  items,
  page,
  storeName,
}: {
  items: readonly Unrecognised[];
  page: ProbeResult;
  storeName: string | null;
}) {
  const { version } = useContext(FingerprintsContext);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');

  const save = (): void => {
    if (saving) return;
    setSaving(true);
    setNote('');
    const { origin, path, shopify, shopDomains } = page;
    void saveUnrecognised({
      items,
      storeHosts: [
        new URL(origin).hostname,
        ...(shopify?.shop === undefined ? [] : [shopify.shop]),
        ...shopDomains,
      ],
      storeNames: storeName === null ? [] : [storeName],
      openPage: pageKindOf(path, viewingRoot(path, shopify?.routesRoot)) ?? 'other',
      listVersion: version,
    })
      .then((outcome) =>
        setNote(
          outcome.kind === 'saved'
            ? WORDS.exported(outcome.name)
            : outcome.kind === 'cancelled'
              ? WORDS.exportCancelled
              : WORDS.exportFailed,
        ),
      )
      .finally(() => setSaving(false));
  };

  return (
    <>
      <p className="profile__note">{WORDS.exportHint}</p>
      {/* Kept focusable while it saves, so a keyboard user's focus isn't lost with it. */}
      <button type="button" aria-disabled={saving} onClick={save}>
        {saving ? WORDS.exporting : WORDS.export}
      </button>
      <p role="status" className="profile__note">
        {note}
      </p>
    </>
  );
}

function UnrecognisedList({
  items,
  page,
  storeName,
}: {
  items: readonly Unrecognised[];
  page: ProbeResult;
  storeName: string | null;
}) {
  if (items.length === 0) return null;
  return (
    <details className="apps__unrecognised fold">
      <summary>{WORDS.unrecognised(items.length)}</summary>
      <p className="profile__note">{WORDS.unrecognisedDetail}</p>
      {items.some(({ kind }) => EVIDENCE_OF[kind] === 'pixel') ? (
        <p className="profile__note">{WORDS.pixelDetail}</p>
      ) : null}
      <ul className="apps__list">
        {items.map(({ kind, name, example, on }) => (
          <li className="apps__unknown" key={example}>
            {WORDS.unrecognisedKind[kind]} <span className="profile__value">{name}</span>
            <ul className="apps__evidence">
              <li>
                {WORDS.evidence[EVIDENCE_OF[kind]]}: {example}
                {where(on)}
              </li>
            </ul>
          </li>
        ))}
      </ul>
      {items.some(canBeListed) ? (
        <UnrecognisedExport items={items} page={page} storeName={storeName} />
      ) : null}
    </details>
  );
}

/** The store's other pages: which were read, which weren't and why (P2), and what asking does. */
function OtherPages({ others }: { others: OtherPagesState }) {
  const { pages, more, reading } = others;
  const missed = pages.some(({ kind }) => kind === 'missed');
  return (
    <>
      {pages.length === 0 ? null : (
        <ul className="apps__evidence">
          {pages.map((page) => (
            <li key={page.on}>
              {page.kind === 'read'
                ? WORDS.otherRead(WORDS.otherPage[page.on], page.path, timeOf(page.at))
                : WORDS.otherMissed(WORDS.otherPage[page.on], WORDS.missed[page.why])}
            </li>
          ))}
        </ul>
      )}
      {reading === null ? null : (
        <p className="profile__note">
          {reading.wait === null ? WORDS.readingOthers : STRINGS.checkingWait[reading.wait]}
        </p>
      )}
      {more && !missed && reading === null ? (
        <p className="profile__note">{WORDS.othersHint}</p>
      ) : null}
    </>
  );
}

function ReadOthers({
  others: { pages, more, reading },
  onRead,
}: {
  others: OtherPagesState;
  onRead(): void;
}) {
  const missed = pages.some(({ kind }) => kind === 'missed');
  return (
    // Kept focusable while it reads and after, so a keyboard user's focus isn't lost with it.
    <button type="button" aria-disabled={reading !== null || !more} onClick={onRead}>
      <Icon name="page" />
      {!more ? WORDS.othersDone : missed ? WORDS.readMissing : WORDS.readOthers}
    </button>
  );
}

const readCount = ({ pages }: OtherPagesState): number =>
  pages.filter(({ kind }) => kind === 'read').length;

function Found({
  state,
  page,
  storeName,
  listSize,
}: {
  state: Extract<AppsState, { kind: 'found' }>;
  page: ProbeResult;
  storeName: string | null;
  listSize: number;
}) {
  const { detection } = state;
  return (
    <>
      {detection.apps.length === 0 ? null : (
        <ul className="apps__list">
          {detection.apps.map((match) => (
            <AppLine key={match.app.id} match={match} />
          ))}
        </ul>
      )}
      <UnrecognisedList items={detection.unrecognised} page={page} storeName={storeName} />
      {detection.truncated ? <p className="profile__note">{WORDS.truncated}</p> : null}
      {state.saveFailed ? <p className="profile__note">{WORDS.saveFailed}</p> : null}
      <p className="profile__note">
        {state.lastFailed
          ? WORDS.lastFailed(timeOf(state.at))
          : WORDS.readAt(timeOf(state.at), readCount(state.others))}{' '}
        {WORDS.listSize(listSize)}
      </p>
      <OtherPages others={state.others} />
      <p className="profile__note">{WORDS.cookies}</p>
      {state.looking ? (
        <p className="profile__note">{WORDS.lookingAgain}</p>
      ) : state.second ? (
        <p className="profile__note">{WORDS.secondLook}</p>
      ) : null}
    </>
  );
}

export function AppsSection({
  tabId,
  page,
  storeName,
  visit,
  headless = false,
}: {
  tabId: number;
  /** The page's reading: a new one means a new page, and a new look. */
  page: ProbeResult;
  /** What the store calls itself: left out of a file made to be sent to us (D84). */
  storeName: string | null;
  /** The visit whose snapshot in history the findings go with (F13). */
  visit: VisitRecord;
  /** S4. */
  headless?: boolean;
}) {
  const list = useContext(FingerprintsContext);
  const tools = useContext(CatalogContext);
  const [state, setState] = useState<AppsState>({ kind: 'looking' });
  const watch = useRef<AppsWatch | null>(null);

  useEffect(() => {
    const { origin, path, shopify } = page;
    const next = watchApps(
      { tabId, origin, path, root: viewingRoot(path, shopify?.routesRoot), headless },
      list,
      {
        parsePage,
        parseSitemap: readSitemapXml,
        accessEnded: (store) => tools?.access.hasEnded(store) ?? false,
        save: (readings) =>
          tools === null
            ? Promise.resolve()
            : saveVisitApps(tools.db, visit, origin, list, readings),
      },
      setState,
    );
    watch.current = next;
    return () => next.stop();
  }, [tabId, page, visit, headless, list, tools]);

  // Its tab says how many, whichever one is open.
  const { count } = use(SectionsContext);
  const found = state.kind === 'found' ? state.detection.apps.length : null;
  useEffect(() => count('apps', found), [count, found]);

  const looking = state.kind === 'looking' || (state.kind === 'found' && state.looking);
  return (
    // The panel reads out what changes in it; here only the count is, not every address.
    <section className="apps card" aria-label={WORDS.heading} aria-live="off">
      <h2 className="panel__heading">{WORDS.heading}</h2>
      <p className="profile__note">{WORDS.onlyStorefront}</p>
      {headless ? (
        <p className="profile__note" title={WORDS.headlessDetail}>
          {WORDS.headless}. {WORDS.headlessDetail}
        </p>
      ) : null}
      <p role="status">
        {state.kind === 'looking'
          ? WORDS.looking
          : state.kind === 'failed'
            ? WORDS.failed
            : WORDS.count(state.detection.apps.length, readCount(state.others))}
      </p>
      {state.kind === 'found' ? (
        <Found state={state} page={page} storeName={storeName} listSize={list.apps.length} />
      ) : null}
      <div className="actions">
        {state.kind === 'found' ? (
          <ReadOthers others={state.others} onRead={() => watch.current?.readOthers()} />
        ) : null}
        {/* Kept focusable while a look runs, so a keyboard user's focus isn't lost with it. */}
        <button type="button" aria-disabled={looking} onClick={() => watch.current?.look()}>
          <Icon name="refresh" />
          {WORDS.scanAgain}
        </button>
      </div>
    </section>
  );
}
