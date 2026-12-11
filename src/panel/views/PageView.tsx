// One view per page state (SRS B5, F1, F2 special cases). Page-supplied text is shown as plain text
// only — React escapes it — never as HTML (F2).
import type { PageState } from '../../app/page';
import { SHOPIFY_SIGNALS, type PageReading } from '../../core/page/classify';
import { STRINGS } from '../../shared/strings';
import { Message } from './Message';

function SignalList({ signals }: { signals: readonly (keyof typeof STRINGS.signal)[] }) {
  return (
    <ul className="panel__list">
      {signals.map((signal) => (
        <li key={signal}>{STRINGS.signal[signal]}</li>
      ))}
    </ul>
  );
}

function ReadingView({ reading }: { reading: PageReading }) {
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
    case 'shopify':
      return (
        <>
          <h2 className="panel__heading">{STRINGS.shopifyFound[reading.strength]}</h2>
          {reading.shop ? <p>{STRINGS.shopifyShop(reading.shop)}</p> : null}
          <p>{STRINGS.signalsFound}</p>
          <SignalList signals={reading.signals} />
          <p className="panel__muted">{STRINGS.shopifyNext}</p>
        </>
      );
  }
}

export function PageView({ state, onScanAnyway }: { state: PageState; onScanAnyway(): void }) {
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
  }
}
