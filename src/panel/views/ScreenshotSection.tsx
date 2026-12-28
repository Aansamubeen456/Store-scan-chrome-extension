// "Screenshots" (SRS F12; docs/DESIGN.md §10): what the page shows, to a file or the clipboard, or all of
// the page or one part of it to files, with how wide it is laid out beside the panel said before and after.
import { use, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { writeSetting } from '../../app/settings';
import type { LongResult } from '../../app/long-shot';
import {
  isOver,
  type ChooseBy,
  type ShotDone,
  type ShotOrder,
  type ShotState,
} from '../../app/shots';
import { SETTINGS, type Settings } from '../../core/settings/schema';
import { pictureRules } from '../../core/shots/picture';
import { currentWindowId, followPageWidths, pageWidth } from '../../platform/tabs';
import { DESKTOP_WIDTH } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { CatalogContext, type CatalogTools } from '../catalog';
import { bringIntoView } from '../in-view';
import { SectionsContext } from '../sections';
import { useSetting } from '../settings';
import { ChoosingOnPage } from './ChoosingOnPage';
import { Icon } from './Icon';
import { PlaceOptions, useChosenFolder, type ChosenFolder } from './ImagesTarget';
import { SettingCheck, SettingNumber, SettingSelect } from './SettingSelect';

const S = STRINGS.screenshots;
const WRITE_REASONS: Partial<Record<string, string>> = {
  ...STRINGS.images.writeReasons,
  ...S.saveReasons,
};
const BY: readonly ChooseBy[] = ['element', 'area'];
const ICON = { element: 'pointer', area: 'area' } as const;
/** The page is laid out anew a moment after the panel or the window got another size. */
const SETTLE_MS = 250;

/** How wide the tab's page is laid out now, as the panel and the window change; null at first. */
function usePageWidth(tabId: number): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (): void => {
      void pageWidth(tabId).then((now) => {
        if (live) setWidth(now);
      });
    };
    const later = (): void => {
      clearTimeout(timer);
      timer = setTimeout(read, SETTLE_MS);
    };
    read();
    const stop = followPageWidths(later);
    window.addEventListener('resize', later);
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
      window.removeEventListener('resize', later);
    };
  }, [tabId]);
  return width;
}

type ShotSettings = Pick<
  Settings,
  | 'screenshotFormat'
  | 'oneXSize'
  | 'captionStrip'
  | 'hideFixedEveryFrame'
  | 'screenshotLengthCap'
  | 'saveLocation'
>;

function useShotSettings(): ShotSettings | null {
  const screenshotFormat = useSetting('screenshotFormat');
  const oneXSize = useSetting('oneXSize');
  const captionStrip = useSetting('captionStrip');
  const hideFixedEveryFrame = useSetting('hideFixedEveryFrame');
  const screenshotLengthCap = useSetting('screenshotLengthCap');
  const saveLocation = useSetting('saveLocation');
  return screenshotFormat !== null &&
    oneXSize !== null &&
    captionStrip !== null &&
    hideFixedEveryFrame !== null &&
    screenshotLengthCap !== null &&
    saveLocation !== null
    ? {
        screenshotFormat,
        oneXSize,
        captionStrip,
        hideFixedEveryFrame,
        screenshotLengthCap,
        saveLocation,
      }
    : null;
}

function Options({ settings, folder }: { settings: ShotSettings; folder: ChosenFolder }) {
  const { screenshotFormat, oneXSize, captionStrip, saveLocation } = settings;
  const { hideFixedEveryFrame, screenshotLengthCap } = settings;
  const { min, max, default: usual } = SETTINGS.screenshotLengthCap;
  return (
    <div className="export">
      <SettingSelect
        label={S.format}
        value={screenshotFormat}
        options={SETTINGS.screenshotFormat.options}
        names={S.formats}
        onPick={(next) => writeSetting('screenshotFormat', next)}
      />
      <p className="panel__muted">{S.copyHint}</p>
      <SettingCheck
        label={S.oneX}
        value={oneXSize}
        onPick={(next) => writeSetting('oneXSize', next)}
      />
      <SettingCheck
        label={S.caption}
        value={captionStrip}
        onPick={(next) => writeSetting('captionStrip', next)}
      />
      <SettingCheck
        label={S.hideFixed}
        value={hideFixedEveryFrame}
        onPick={(next) => writeSetting('hideFixedEveryFrame', next)}
      />
      <p className="panel__muted">{S.hideFixedHint}</p>
      <SettingNumber
        label={S.lengthCap}
        value={screenshotLengthCap}
        min={min}
        max={max}
        empty={{ value: usual }}
        onPick={(next) => writeSetting('screenshotLengthCap', next)}
      />
      <PlaceOptions location={saveLocation} folder={folder} />
    </div>
  );
}

const because = (text: string, code = ''): string => {
  const reason = WRITE_REASONS[code];
  return `${text}${reason === undefined ? '' : `: ${reason}`}.`;
};

/** What a picture of the whole page lacks: said, never left for the user to find out. */
function lacks({ ended, code, screens, seams, unloaded, grew }: LongResult): string[] {
  return [
    ...(ended === 'whole' || ended === 'not-copied'
      ? []
      : ended === 'length' && grew
        ? [S.grew(screens)]
        : ended === 'not-saved'
          ? [because(S.ends[ended], code)]
          : [S.ends[ended]]),
    ...(seams ? [S.seams] : []),
    ...(unloaded > 0 ? [S.unloaded(unloaded)] : []),
  ];
}

const savedAs = ({ names, folder }: NonNullable<ShotDone['saved']>): string => {
  const [first = ''] = names;
  return names.length > 1 ? S.savedParts(names.length, first, folder) : S.saved(first, folder);
};

function Done({ shot }: { shot: ShotDone }) {
  const { saved, pageWidth: width, scale, oneX, long, part, fullWidth } = shot;
  return (
    <>
      <p className="shots__file">{saved === null ? S.copied : savedAs(saved)}</p>
      <ul className="panel__list">
        {part === null ? null : (
          <li className="shots__file">
            {part.by === 'area' ? S.of.area : S.of.element(part.name)}
          </li>
        )}
        {part?.cut === true ? <li>{S.cut[part.by]}</li> : null}
        {long === null ? null : lacks(long).map((line) => <li key={line}>{line}</li>)}
        <li>
          {S.size(shot.width, shot.height, shot.bytes)}
          {long === null ? null : `, ${S.screens(long.screens)}`}
        </li>
        <li>{width < DESKTOP_WIDTH && !fullWidth ? S.laidOutNarrow(width) : S.laidOut(width)}</li>
        <li>{oneX && scale > 1 ? S.scaledDown(scale) : S.scale(scale)}</li>
        {shot.large ? <li>{S.large}</li> : null}
      </ul>
    </>
  );
}

function Outcome({ state }: { state: ShotState }) {
  switch (state.kind) {
    case 'taking':
      return <p>{S.taking}</p>;
    case 'scrolling': {
      const taking = state.part ? S.takingPart : S.takingPage;
      return <p>{state.waiting ? S.waiting : state.again ? S.takingAgain : taking}</p>;
    }
    // Said beside its own button.
    case 'choosing':
      return null;
    case 'saving':
      return <p>{S.saving}</p>;
    case 'done':
      return <Done shot={state} />;
    case 'failed': {
      const { why, code } = state;
      return <p>{why === 'not-saved' ? because(S.failures[why], code) : S.failures[why]}</p>;
    }
  }
}

/** Whether closing the panel would pause a job. */
function useHasRuns({ engine }: CatalogTools): boolean {
  const follow = useCallback((onChange: () => void) => engine.follow(onChange), [engine]);
  return useSyncExternalStore(follow, () => engine.hasRuns);
}

/** The option to take it with the panel closed, and what that means, said before it is (F12). */
function FullWidth({
  tools,
  on,
  onPick,
}: {
  tools: CatalogTools;
  on: boolean;
  onPick(on: boolean): void;
}) {
  const pauses = useHasRuns(tools);
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={on}
          aria-describedby={on ? 'full-width-hint' : undefined}
          onChange={(event) => onPick(event.target.checked)}
        />{' '}
        {S.fullWidth}
      </label>
      {on ? (
        <div id="full-width-hint">
          <p>
            {S.fullWidthHint}
            {pauses ? ` ${S.fullWidthPauses}` : null}
          </p>
          <p className="panel__muted">{S.fullWidthMore}</p>
        </div>
      ) : null}
    </>
  );
}

function Section({ tools, tabId }: { tools: CatalogTools; tabId: number }) {
  const { shots, fullWidth, pages, db } = tools;
  const state = useSyncExternalStore(shots.follow, () => shots.of(tabId));
  const step = useSyncExternalStore(pages.follow, () => pages.stepOf(tabId));
  const settings = useShotSettings();
  const folder = useChosenFolder(db);
  const width = usePageWidth(tabId);
  const [open, setOpen] = useState(false);
  const [atFullWidth, setAtFullWidth] = useState(false);
  const { show } = use(SectionsContext);
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Taken while the panel was closed: it is what the user opened it for.
    if (state !== null && fullWidth.shown(tabId) && outcome.current) {
      show('screenshots');
      bringIntoView(outcome.current);
    }
  }, [state, fullWidth, tabId, show]);
  const started = useRef<HTMLButtonElement>(null);
  const choosing = state?.kind === 'choosing';
  const was = useRef(false);
  useEffect(() => {
    // The button that had the keyboard is gone: it goes back to where the user started.
    if (was.current && !choosing && document.activeElement === document.body) {
      started.current?.focus();
    }
    was.current = choosing;
  }, [choosing]);
  const busy = state !== null && !isOver(state);
  const scrolling = step?.kind === 'scrolling';
  const toFolder = settings?.saveLocation === 'folder';
  const lacksFolder = toFolder && (folder.handle === null || !folder.ready);
  const order: ShotOrder | null =
    settings === null
      ? null
      : {
          rules: pictureRules(settings),
          caption: settings.captionStrip,
          hideFixed: settings.hideFixedEveryFrame,
        };
  const place = toFolder ? folder.handle : null;
  /** With the panel closed there is no folder but Downloads. */
  const cantSave = order === null || scrolling || (lacksFolder && !atFullWidth);
  const save = async (whole: boolean): Promise<void> => {
    if (order === null || settings === null) return;
    const screens = settings.screenshotLengthCap;
    if (!atFullWidth) {
      return whole ? shots.savePage(tabId, order, place, screens) : shots.save(tabId, order, place);
    }
    const windowId = await currentWindowId();
    if (windowId === null) return;
    const { rules, ...rest } = order;
    await fullWidth.order({ tabId, windowId, whole, screens, ...rules, ...rest });
  };
  return (
    <section className="shots card" aria-label={S.heading}>
      <h2 className="panel__heading">{S.heading}</h2>
      <p className="panel__muted">{S.intro}</p>
      {width === null ? null : (
        <p>
          {S.width(width)} {width < DESKTOP_WIDTH ? S.narrow(DESKTOP_WIDTH) : null}
        </p>
      )}
      <FullWidth tools={tools} on={atFullWidth} onPick={setAtFullWidth} />
      <div className="shots__ways">
        {/* Not switched off while busy: the keyboard would lose its place. A second click does nothing. */}
        <button
          type="button"
          className="primary"
          disabled={cantSave}
          aria-disabled={busy}
          onClick={() => void save(false)}
        >
          <Icon name="screenshots" />
          {S.save}
        </button>
        <button
          type="button"
          disabled={cantSave}
          aria-disabled={busy}
          onClick={() => void save(true)}
        >
          <Icon name="page" />
          {S.savePage}
        </button>
        {BY.map((by) => (
          <button
            key={by}
            type="button"
            disabled={cantSave || atFullWidth}
            aria-disabled={busy}
            onClick={(event) => {
              if (order === null || settings === null || busy) return;
              started.current = event.currentTarget;
              void shots.savePart(tabId, order, place, settings.screenshotLengthCap, by);
            }}
          >
            <Icon name={ICON[by]} />
            {S.savePart[by]}
          </button>
        ))}
        <button
          type="button"
          disabled={order === null || scrolling || atFullWidth}
          aria-disabled={busy}
          onClick={() => {
            if (order !== null) void shots.copy(tabId, order);
          }}
        >
          <Icon name="copy" />
          {S.copy}
        </button>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="settings" />
          {S.options}
        </button>
      </div>
      {open && settings !== null ? <Options settings={settings} folder={folder} /> : null}
      <p className="panel__muted">{S.pageHint}</p>
      <details className="more">
        <summary>{S.about}</summary>
        <p className="panel__muted">{S.aboutFile}</p>
        <p className="panel__muted">
          {S.aboutPage} {S.movingHint}
        </p>
      </details>
      {scrolling ? <p className="panel__muted">{S.scrolling}</p> : null}
      {lacksFolder && !open && !atFullWidth ? (
        <p className="panel__muted">{STRINGS.images.noFolder}</p>
      ) : null}
      {choosing ? (
        <ChoosingOnPage
          status={state.ready ? S.choosing[state.by] : STRINGS.pageImages.opening}
          outwards={state.by === 'element'}
          press={(key) => shots.press(tabId, key)}
          stop={() => shots.stop(tabId)}
        />
      ) : null}
      <div role="status" ref={outcome}>
        {state === null ? null : <Outcome state={state} />}
      </div>
      {state?.kind === 'scrolling' ? (
        <>
          {/* Not read out: it changes every second. */}
          {state.of === 0 || state.waiting ? null : (
            <p className="panel__muted">{S.progress(state.done, state.of, state.leftMs)}</p>
          )}
          <button
            type="button"
            onClick={() => {
              shots.stop(tabId);
              fullWidth.stop(tabId);
            }}
          >
            {S.stop}
          </button>
        </>
      ) : null}
    </section>
  );
}

/** For any page Chrome lets us into, store or not. */
export function ScreenshotSection({ tabId }: { tabId: number }) {
  const tools = use(CatalogContext);
  return tools === null ? null : <Section tools={tools} tabId={tabId} />;
}
