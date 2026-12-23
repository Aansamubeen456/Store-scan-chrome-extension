// One view per page state (SRS B5, F1, F2 special cases). Page-supplied and store-supplied text is
// shown as plain text only — React escapes it — never as HTML (F2).
import type { VisitRecord } from '../../app/app-history';
import type { PageState, SavedProfile, StoreStatus } from '../../app/page';
import { SHOPIFY_SIGNALS, type PageReading } from '../../core/page/classify';
import type { StoreProfile } from '../../core/shopify/profile';
import type { StoreCheck } from '../../core/shopify/store-check';
import { viewingRoot } from '../../core/shopify/prefix';
import { STRINGS } from '../../shared/strings';
import { AppsSection } from './AppsSection';
import { CatalogSection } from './CatalogSection';
import { Message } from './Message';
import { ProfileCard, ThemeSection } from './ProfileCard';

type StoreState = Extract<PageState, { kind: 'store' }>;

function SignalList({ signals }: { signals: readonly (keyof typeof STRINGS.signal)[] }) {
  return (
    <ul className="panel__list">
      {signals.map((signal) => (
        <li key={signal}>{STRINGS.signal[signal]}</li>
      ))}
    </ul>
  );
}

function ReadingView({ reading }: { reading: Extract<PageState, { kind: 'read' }>['reading'] }) {
  switch (reading.kind) {
    case 'pdf':
      return <Message text={STRINGS.restricted} detail={STRINGS.restrictedPdf} />;
    case 'shopify-admin':
      return <Message text={STRINGS.shopifyAdmin} />;
    case 'theme-editor':
      return <Message text={STRINGS.themeEditor} />;
    case 'buy-button':
      return (
        <>
          <h2 className="panel__heading">{STRINGS.buyButton}</h2>
          <p className="panel__muted">{STRINGS.buyButtonDetail}</p>
          {reading.linkedShop ? <p>{STRINGS.buyButtonShop(reading.linkedShop)}</p> : null}
        </>
      );
    case 'not-shopify':
      return (
        <>
          <h2 className="panel__heading">{STRINGS.notShopify}</h2>
          <p className="panel__muted">{STRINGS.notShopifyDetail}</p>
          <p>{STRINGS.signalsChecked}</p>
          <SignalList signals={SHOPIFY_SIGNALS} />
          {reading.truncated ? <p className="panel__muted">{STRINGS.partialReading}</p> : null}
          <p className="panel__muted">{STRINGS.topFrameOnly}</p>
        </>
      );
  }
}

/** What the page showed: the store's address and the signals found (the evidence, P1). */
function Evidence({ reading }: { reading: Extract<PageReading, { kind: 'shopify' }> }) {
  return (
    <>
      {reading.shop ? <p>{STRINGS.shopifyShop(reading.shop)}</p> : null}
      <p>{STRINGS.signalsFound}</p>
      <SignalList signals={reading.signals} />
      {reading.truncated ? <p className="panel__muted">{STRINGS.partialReading}</p> : null}
    </>
  );
}

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function TryAgain({ onRecheck }: { onRecheck(): void }) {
  return (
    <button type="button" onClick={onRecheck}>
      {STRINGS.storeTryAgain}
    </button>
  );
}

/** This visit's profile, or else the saved one labelled "as of" (F2 step 4). */
function Profile({
  profile,
  saved,
  headless = false,
}: {
  profile: StoreProfile | null;
  saved: SavedProfile | null;
  /** This check found a headless store (S4): the view says so in place of a theme (F3). */
  headless?: boolean;
}) {
  if (profile !== null) return <ProfileCard profile={profile} headless={headless} />;
  if (saved === null) return null;
  return <ProfileCard profile={saved.profile} asOf={saved.lastSeenAt} headless={headless} />;
}

function CheckView({
  check,
  profile,
  visit,
  state,
  onRecheck,
}: {
  check: StoreCheck;
  profile: StoreProfile | null;
  visit: VisitRecord;
  state: StoreState;
  onRecheck(): void;
}) {
  switch (check.state) {
    case 'online':
      return (
        <>
          <h2 className="panel__heading">{STRINGS.storeOnline}</h2>
          {check.problem ? (
            <Message
              text={STRINGS.storeDetailsMissing[check.problem]}
              detail={STRINGS.storeDetailsFromPage}
            />
          ) : null}
          <Profile profile={profile} saved={state.saved} />
          <CatalogSection
            storeKey={new URL(state.probe.origin).host}
            origin={state.probe.origin}
            viewingPrefix={viewingRoot(state.probe.path, state.probe.shopify?.routesRoot)}
            reported={check.meta?.publishedProductsCount ?? null}
            collectionsReported={check.meta?.publishedCollectionsCount ?? null}
            viewingCurrency={profile?.viewingCurrency?.value ?? null}
            visitCountry={profile?.marketCountry?.value ?? null}
            visitLocale={profile?.locale?.value ?? null}
          />
          <AppsSection tabId={state.tabId} page={state.probe} visit={visit} />
          <Evidence reading={state.reading} />
        </>
      );
    case 'headless':
      return (
        <>
          <h2 className="panel__heading">
            {STRINGS.storeHeadless[check.confirmed ? 'confirmed' : 'possible']}
          </h2>
          <p className="panel__muted">{STRINGS.storeHeadlessDetail}</p>
          <Profile profile={profile} saved={state.saved} headless />
          <ThemeSection theme={undefined} headless />
          <AppsSection tabId={state.tabId} page={state.probe} visit={visit} headless />
          <Evidence reading={state.reading} />
        </>
      );
    case 'password':
      return <h2 className="panel__heading">{STRINGS.storePassword}</h2>;
    case 'limited':
      return (
        <>
          <h2 className="panel__heading">{STRINGS.storeLimited}</h2>
          <Message
            text={STRINGS.storeLimitedReason[check.reason]}
            detail={
              check.until === null ? undefined : STRINGS.storeLimitedUntil(timeOf(check.until))
            }
          />
          <TryAgain onRecheck={onRecheck} />
        </>
      );
    case 'redirected':
      return <Message text={STRINGS.storeRedirected} />;
    case 'unchecked':
      return (
        <>
          <Message text={STRINGS.storeUnchecked[check.reason]} />
          {check.reason === 'offline' ? null : <TryAgain onRecheck={onRecheck} />}
        </>
      );
  }
}

function StoreView({ state, onRecheck }: { state: StoreState; onRecheck(): void }) {
  const status: StoreStatus = state.status;
  if (status.kind === 'checking') {
    return (
      <>
        <Message
          text={STRINGS.checking}
          detail={status.wait === null ? undefined : STRINGS.checkingWait[status.wait.reason]}
        />
        <Profile profile={null} saved={state.saved} />
      </>
    );
  }
  const { check, profile, visit } = status;
  const answered = check.state === 'online' || check.state === 'headless';
  return (
    <>
      <CheckView
        check={check}
        profile={profile}
        visit={visit}
        state={state}
        onRecheck={onRecheck}
      />
      {/* S5, S6 and checks that couldn't finish: the saved profile still says what we knew. */}
      {answered ? null : <Profile profile={null} saved={state.saved} />}
      {status.saveFailed ? <p className="panel__muted">{STRINGS.profile.saveFailed}</p> : null}
    </>
  );
}

export function PageView({
  state,
  onScanAnyway,
  onRecheck,
}: {
  state: PageState;
  onScanAnyway(): void;
  onRecheck(): void;
}) {
  switch (state.kind) {
    case 'starting':
    case 'reading':
      return <Message text={STRINGS.reading} />;
    case 'waiting':
      return state.canScanAnyway ? (
        <>
          <Message text={STRINGS.waiting} detail={STRINGS.waitingLong} />
          <button type="button" onClick={onScanAnyway}>
            {STRINGS.scanAnyway}
          </button>
        </>
      ) : (
        <Message text={STRINGS.waiting} />
      );
    case 'restricted':
      return (
        <Message text={STRINGS.restricted} detail={state.pdf ? STRINGS.restrictedPdf : undefined} />
      );
    case 'not-connected':
      return <Message text={STRINGS.notConnected} />;
    case 'no-answer':
      return <Message text={STRINGS.noAnswer} detail={STRINGS.tryAgain} />;
    case 'unreadable':
      return <Message text={STRINGS.unreadable} detail={STRINGS.tryAgain} />;
    case 'read':
      return <ReadingView reading={state.reading} />;
    case 'store':
      return <StoreView state={state} onRecheck={onRecheck} />;
  }
}
