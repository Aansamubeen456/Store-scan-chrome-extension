// One view per page state (SRS B5, F1, F2 special cases): what kind of page it is at the top, then what
// can be done with it, for a store one tab for each part (docs/DESIGN.md §12.5). Page-supplied and
// store-supplied text is shown as plain text only — React escapes it — never as HTML (F2).
import { useState, type ReactNode } from 'react';
import type { PageState, SavedProfile, StoreStatus } from '../../app/page';
import { SHOPIFY_SIGNALS, type PageReading } from '../../core/page/classify';
import type { StoreProfile } from '../../core/shopify/profile';
import type { StoreCheck } from '../../core/shopify/store-check';
import { viewingRoot } from '../../core/shopify/prefix';
import { STRINGS } from '../../shared/strings';
import { useKeptData, type KeptSection } from '../kept-data';
import { useOldestProduct } from '../oldest-product';
import { SECTIONS, type SectionId } from '../sections';
import { AppsSection } from './AppsSection';
import { CatalogSection } from './CatalogSection';
import { Icon, type IconName } from './Icon';
import { Message } from './Message';
import { PageImagesSection } from './PageImagesSection';
import { ProfileCard, ThemeSection } from './ProfileCard';
import { ScreenshotSection } from './ScreenshotSection';
import { SectionPanel, Sections } from './Sections';
import { VisitChanges } from './VisitChanges';

type StoreState = Extract<PageState, { kind: 'store' }>;

/** How a page state looks at a glance; its words say the same. */
type Tone = 'good' | 'plain' | 'warn';

const hostOf = (origin: string): string | null =>
  /^https?:/.test(origin) ? new URL(origin).host : null;

function SignalList({ signals }: { signals: readonly (keyof typeof STRINGS.signal)[] }) {
  return (
    <ul className="panel__list">
      {signals.map((signal) => (
        <li key={signal}>{STRINGS.signal[signal]}</li>
      ))}
    </ul>
  );
}

/** What kind of page this is: its name and address, then the state in words. */
function PageHead({
  icon,
  host,
  name,
  children,
}: {
  icon: IconName;
  host: string | null;
  name?: StoreProfile['name'];
  children: ReactNode;
}) {
  return (
    <div className="card head">
      <span className="tile tile--large">
        <Icon name={icon} />
      </span>
      <div className="head__text">
        {name === undefined ? null : (
          <p className="head__name" title={STRINGS.profile.sourceTitle[name.source]}>
            {name.value}
          </p>
        )}
        {host === null ? null : (
          <p className={name === undefined ? 'head__name' : 'head__host'}>{host}</p>
        )}
        {children}
      </div>
    </div>
  );
}

function StateHeading({ tone, children }: { tone: Tone; children: string }) {
  return (
    <h2 className="panel__heading state" data-tone={tone}>
      {children}
    </h2>
  );
}

/** A page Store Scan can do nothing with, or not yet: one thing to read, one thing to do. */
function Empty({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="card empty">
      <span className="tile tile--large">
        <Icon name={icon} />
      </span>
      {children}
    </div>
  );
}

function ReadingView({
  reading,
  origin,
}: {
  reading: Extract<PageState, { kind: 'read' }>['reading'];
  origin: string;
}) {
  const host = hostOf(origin);
  switch (reading.kind) {
    case 'pdf':
      return (
        <Empty icon="closed">
          <Message text={STRINGS.restricted} detail={STRINGS.restrictedPdf} />
        </Empty>
      );
    case 'shopify-admin':
      return (
        <Empty icon="overview">
          <Message text={STRINGS.shopifyAdmin} />
        </Empty>
      );
    case 'theme-editor':
      return (
        <Empty icon="overview">
          <Message text={STRINGS.themeEditor} />
        </Empty>
      );
    case 'buy-button':
      return (
        <PageHead icon="website" host={host}>
          <StateHeading tone="plain">{STRINGS.buyButton}</StateHeading>
          <p className="panel__muted">{STRINGS.buyButtonDetail}</p>
          {reading.linkedShop ? <p>{STRINGS.buyButtonShop(reading.linkedShop)}</p> : null}
        </PageHead>
      );
    case 'not-shopify':
      return (
        <PageHead icon="website" host={host}>
          <StateHeading tone="plain">{STRINGS.notShopify}</StateHeading>
          <p className="panel__muted">{STRINGS.notShopifyDetail}</p>
          {reading.truncated ? <p className="panel__muted">{STRINGS.partialReading}</p> : null}
          <details className="more">
            <summary>{STRINGS.signalsChecked}</summary>
            <SignalList signals={SHOPIFY_SIGNALS} />
            <p className="panel__muted">{STRINGS.topFrameOnly}</p>
          </details>
        </PageHead>
      );
  }
}

/** What the page showed: the store's address and the signals found (the evidence, P1). */
function Evidence({ reading }: { reading: Extract<PageReading, { kind: 'shopify' }> }) {
  return (
    <>
      {reading.truncated ? <p className="panel__muted">{STRINGS.partialReading}</p> : null}
      <details className="card fold">
        <summary>{STRINGS.signalsFound}</summary>
        {reading.shop ? <p>{STRINGS.shopifyShop(reading.shop)}</p> : null}
        <SignalList signals={reading.signals} />
      </details>
    </>
  );
}

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function TryAgain({ onRecheck }: { onRecheck(): void }) {
  return (
    <button type="button" className="primary" onClick={onRecheck}>
      <Icon name="refresh" />
      {STRINGS.storeTryAgain}
    </button>
  );
}

/** This visit's profile, or else the saved one labelled "as of" (F2 step 4). */
function Profile({
  storeKey,
  profile,
  saved,
  headless = false,
}: {
  storeKey: string;
  profile: StoreProfile | null;
  saved: SavedProfile | null;
  /** This check found a headless store (S4): the view says so in place of a theme (F3). */
  headless?: boolean;
}) {
  const oldest = useOldestProduct(storeKey);
  if (profile !== null) {
    return <ProfileCard profile={profile} oldest={oldest} headless={headless} />;
  }
  if (saved === null) return null;
  return (
    <ProfileCard
      profile={saved.profile}
      asOf={saved.lastSeenAt}
      oldest={oldest}
      headless={headless}
    />
  );
}

/** What the store's answer came to, in the page's head. */
function CheckView({ check, onRecheck }: { check: StoreCheck; onRecheck(): void }) {
  switch (check.state) {
    case 'online':
      return (
        <>
          <StateHeading tone="good">{STRINGS.storeOnline}</StateHeading>
          {check.problem ? (
            <Message
              text={STRINGS.storeDetailsMissing[check.problem]}
              detail={STRINGS.storeDetailsFromPage}
            />
          ) : null}
        </>
      );
    case 'headless':
      return (
        <>
          <StateHeading tone="plain">
            {STRINGS.storeHeadless[check.confirmed ? 'confirmed' : 'possible']}
          </StateHeading>
          <p className="panel__muted">{STRINGS.storeHeadlessDetail}</p>
        </>
      );
    case 'password':
      return <StateHeading tone="warn">{STRINGS.storePassword}</StateHeading>;
    case 'limited':
      return (
        <>
          <StateHeading tone="warn">{STRINGS.storeLimited}</StateHeading>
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

/**
 * The tabs a store's view has: all of them while it is asked, then those it can fill. What was loaded
 * from the store before stays in reach whatever it answers now (S5, S6, offline).
 */
function sectionsFor(
  status: StoreStatus,
  saved: SavedProfile | null,
  kept: ReadonlySet<KeptSection>,
): readonly SectionId[] {
  if (status.kind === 'checking' || status.check.state === 'online') return SECTIONS;
  const headless = status.check.state === 'headless';
  if (saved === null && kept.size === 0 && !headless) return [];
  const filled: Record<SectionId, boolean> = {
    // S5, S6 and checks that couldn't finish: the saved profile still says what we knew.
    overview: headless || saved !== null,
    // A headless store's products come through the Storefront API or its sitemap (F5-FB).
    products: headless || kept.has('products'),
    collections: kept.has('collections'),
    apps: headless,
    images: true,
    screenshots: true,
  };
  return SECTIONS.filter((id) => filled[id]);
}

function StoreView({
  state,
  chosen,
  onChoose,
  onRecheck,
}: {
  state: StoreState;
  chosen: SectionId;
  onChoose(id: SectionId): void;
  onRecheck(): void;
}) {
  const { status, saved, probe, tabId } = state;
  const storeKey = new URL(probe.origin).host;
  const checking = status.kind === 'checking';
  const profile = checking ? null : status.profile;
  const online = !checking && status.check.state === 'online' ? status.check : null;
  const headless = !checking && status.check.state === 'headless';
  const kept = useKeptData(storeKey, !checking && online === null);
  const ids = sectionsFor(status, saved, kept);
  return (
    <>
      <PageHead icon="overview" host={storeKey} name={(profile ?? saved?.profile)?.name}>
        {checking ? (
          <Message
            text={STRINGS.checking}
            detail={status.wait === null ? undefined : STRINGS.checkingWait[status.wait.reason]}
          />
        ) : (
          <>
            <CheckView check={status.check} onRecheck={onRecheck} />
            {status.saveFailed ? (
              <p className="panel__muted">{STRINGS.profile.saveFailed}</p>
            ) : null}
          </>
        )}
      </PageHead>
      <Sections ids={ids} storeKey={storeKey} chosen={chosen} onChoose={onChoose}>
        {ids.includes('overview') ? (
          <SectionPanel id="overview">
            <Profile storeKey={storeKey} profile={profile} saved={saved} headless={headless} />
            {headless ? (
              <div className="card">
                <ThemeSection theme={undefined} headless />
              </div>
            ) : null}
            {checking || (online === null && !headless) ? null : (
              <>
                <VisitChanges storeKey={storeKey} visit={status.visit} />
                <Evidence reading={state.reading} />
              </>
            )}
            {checking && saved === null ? <NotYet /> : null}
          </SectionPanel>
        ) : null}
        {online === null && !headless && kept.size === 0 ? null : (
          <CatalogSection
            storeKey={storeKey}
            origin={probe.origin}
            canAsk={online !== null || headless}
            headless={headless}
            viewingPrefix={viewingRoot(probe.path, probe.shopify?.routesRoot)}
            reported={online?.meta?.publishedProductsCount ?? null}
            collectionsReported={online?.meta?.publishedCollectionsCount ?? null}
            viewingCurrency={profile?.viewingCurrency?.value ?? null}
            visitCountry={profile?.marketCountry?.value ?? null}
            visitLocale={profile?.locale?.value ?? null}
          />
        )}
        {checking
          ? (['products', 'collections', 'apps'] as const).map((id) => (
              <SectionPanel key={id} id={id}>
                <NotYet />
              </SectionPanel>
            ))
          : null}
        {checking || (online === null && !headless) ? null : (
          <SectionPanel id="apps">
            <AppsSection
              tabId={tabId}
              page={probe}
              storeName={(profile ?? saved?.profile)?.name?.value ?? null}
              visit={status.visit}
              headless={headless}
            />
          </SectionPanel>
        )}
        <PageTools tabId={tabId} origin={probe.origin} />
      </Sections>
    </>
  );
}

const NotYet = () => <p className="card panel__muted">{STRINGS.sections.notYet}</p>;

/** What works on any page Chrome lets us into, a store or not (F10, F12). */
function PageTools({ tabId, origin }: { tabId: number; origin: string }) {
  return (
    <>
      <SectionPanel id="images">
        <PageImagesSection key={`images-${tabId}`} tabId={tabId} origin={origin} />
      </SectionPanel>
      <SectionPanel id="screenshots">
        <ScreenshotSection key={`shots-${tabId}`} tabId={tabId} />
      </SectionPanel>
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
  // Kept from page to page: whoever looks at a store's products goes on doing so on its next page.
  const [chosen, setChosen] = useState<SectionId>('overview');
  switch (state.kind) {
    case 'starting':
    case 'reading':
      return (
        <Empty icon="history">
          <Message text={STRINGS.reading} />
        </Empty>
      );
    case 'waiting':
      return (
        <Empty icon="history">
          {state.canScanAnyway ? (
            <>
              <Message text={STRINGS.waiting} detail={STRINGS.waitingLong} />
              <button type="button" className="primary" onClick={onScanAnyway}>
                {STRINGS.scanAnyway}
              </button>
            </>
          ) : (
            <Message text={STRINGS.waiting} />
          )}
        </Empty>
      );
    case 'restricted':
      return (
        <Empty icon="closed">
          <Message
            text={STRINGS.restricted}
            detail={state.pdf ? STRINGS.restrictedPdf : undefined}
          />
        </Empty>
      );
    case 'not-connected':
      return (
        <Empty icon="pointer">
          <Message text={STRINGS.notConnected} />
        </Empty>
      );
    case 'no-answer':
      return (
        <Empty icon="refresh">
          <Message text={STRINGS.noAnswer} detail={STRINGS.tryAgain} />
        </Empty>
      );
    case 'unreadable':
      return (
        <Empty icon="refresh">
          <Message text={STRINGS.unreadable} detail={STRINGS.tryAgain} />
        </Empty>
      );
    case 'read':
      return (
        <>
          <ReadingView reading={state.reading} origin={state.origin} />
          <PageTools tabId={state.tabId} origin={state.origin} />
        </>
      );
    case 'store':
      return <StoreView state={state} chosen={chosen} onChoose={setChosen} onRecheck={onRecheck} />;
  }
}
