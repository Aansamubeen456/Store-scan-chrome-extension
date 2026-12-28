// Asking for a page's images (SRS F10 "Modes", "Auto-scroll"): the whole page, a part pointed at, an
// area drawn, or what a CSS selector matches; and what is going on while the user chooses on the page
// or it is scrolled. Until the page is read again, the list made before stays.
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type RefObject,
} from 'react';
import { forgetSelectors, noteSelector } from '../../app/lists';
import type { PageImages, PageScan, PageStep } from '../../app/page-images';
import type { Screenshots } from '../../app/shots';
import { READ_BY } from '../../core/images/found';
import { SELECTOR_MAX } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { isSelector } from '../dom/selector';
import { useUsedSelectors } from '../lists';
import { usePageImagesView } from '../pageImagesView';
import { ChoosingOnPage } from './ChoosingOnPage';
import { Icon } from './Icon';

const P = STRINGS.pageImages;

type GoingStep = Exclude<PageStep, { kind: 'failed' }>;

function Going({ pages, tabId, step }: { pages: PageImages; tabId: number; step: GoingStep }) {
  const status =
    step.kind === 'choosing'
      ? step.ready
        ? P.choosing[step.by]
        : P.opening
      : step.waiting
        ? P.scrollWaiting
        : P.scrolling(0);
  return (
    <>
      <ChoosingOnPage
        status={status}
        outwards={step.kind === 'choosing'}
        press={(key) => pages.press(tabId, key)}
        stop={() => pages.stop(tabId)}
      >
        {step.kind === 'scrolling' ? (
          <button type="button" onClick={() => pages.enough(tabId)}>
            {P.enough}
          </button>
        ) : null}
      </ChoosingOnPage>
      {/* Not read out: it changes several times a second. */}
      {step.kind === 'scrolling' && step.screens > 0 && !step.waiting ? (
        <p className="panel__muted">{P.scrolling(step.screens)}</p>
      ) : null}
    </>
  );
}

function SelectorField({
  value,
  problem,
  field,
  onChange,
}: {
  value: string;
  problem: string | null;
  field: RefObject<HTMLInputElement | null>;
  onChange(value: string): void;
}) {
  const used = useUsedSelectors() ?? [];
  const id = useId();
  return (
    <>
      <label className="browse__field">
        {P.selector}
        <input
          ref={field}
          type="text"
          value={value}
          maxLength={SELECTOR_MAX}
          spellCheck={false}
          autoComplete="off"
          list={`${id}-used`}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-hint${problem === null ? '' : ` ${id}-problem`}`}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <datalist id={`${id}-used`}>
        {used.map((one) => (
          <option key={one} value={one} />
        ))}
      </datalist>
      {problem === null ? null : (
        <p id={`${id}-problem`} className="browse__invalid" role="alert">
          {problem}
        </p>
      )}
      <p id={`${id}-hint`} className="panel__muted">
        {P.selectorHint}
      </p>
      {used.length === 0 ? null : (
        <p>
          <button type="button" onClick={() => void forgetSelectors()}>
            {P.forgetSelectors}
          </button>
        </p>
      )}
    </>
  );
}

const ICONS = { page: 'images', element: 'pointer', area: 'area', selector: 'images' } as const;

export function PageFind({
  pages,
  shots,
  tabId,
  scan,
}: {
  pages: PageImages;
  shots: Screenshots;
  tabId: number;
  scan: PageScan | null;
}) {
  const step = useSyncExternalStore(pages.follow, () => pages.stepOf(tabId));
  // Both scroll the page, or have the user choose on it.
  const shooting = useSyncExternalStore(shots.follow, () =>
    ['scrolling', 'choosing'].includes(shots.of(tabId)?.kind ?? ''),
  );
  const [{ by, selector, scroll }, setView] = usePageImagesView(tabId);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const going = step !== null && step.kind !== 'failed';
  const was = useRef(false);
  useEffect(() => {
    // The button that had the keyboard is gone: it goes back to where the user started.
    if (was.current && !going && document.activeElement === document.body) button.current?.focus();
    was.current = going;
  }, [going]);
  if (going) return <Going pages={pages} tabId={tabId} step={step} />;

  const onPage = by === 'element' || by === 'area';
  const start = (event: FormEvent): void => {
    event.preventDefault();
    const text = selector.trim();
    if (by === 'selector') {
      const wrong =
        text === '' ? P.emptySelector : isSelector(text) ? null : P.failures['bad-selector'];
      setProblem(wrong);
      if (wrong !== null) {
        field.current?.focus();
        return;
      }
      void noteSelector(text);
    }
    void pages.scan(tabId, { by, selector: text, scroll: scroll && !onPage });
  };
  return (
    <form onSubmit={start} noValidate>
      {step?.kind === 'failed' ? <p role="status">{P.failures[step.why]}</p> : null}
      <label className="browse__field">
        {P.lookIn}
        <select
          value={by}
          onChange={(event) => {
            setProblem(null);
            setView({ by: READ_BY.find((one) => one === event.target.value) ?? 'page' });
          }}
        >
          {READ_BY.map((one) => (
            <option key={one} value={one}>
              {P.ways[one]}
            </option>
          ))}
        </select>
      </label>
      {by === 'selector' ? (
        <SelectorField
          value={selector}
          problem={problem}
          field={field}
          onChange={(next) => {
            setProblem(null);
            setView({ selector: next });
          }}
        />
      ) : null}
      {onPage ? (
        <p className="panel__muted">{P.chooseHint[by]}</p>
      ) : (
        <label className="browse__check">
          <input
            type="checkbox"
            checked={scroll}
            onChange={(event) => setView({ scroll: event.target.checked })}
          />{' '}
          {P.scroll}
        </label>
      )}
      {scroll && !onPage ? <p className="panel__muted">{P.scrollHint}</p> : null}
      {shooting ? <p className="panel__muted">{STRINGS.screenshots.busyPage}</p> : null}
      <button
        type="submit"
        className={scan === null ? 'primary wide' : 'wide'}
        ref={button}
        disabled={shooting || scan?.state === 'scanning'}
      >
        <Icon name={ICONS[by]} />
        {onPage ? P.choose[by] : scan === null ? P.scan : P.rescan}
      </button>
    </form>
  );
}
