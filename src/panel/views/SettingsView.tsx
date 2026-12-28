// The Settings screen (SRS F14; docs/DESIGN.md §12.1): F14's table, group by group, each setting made
// from the schema, with what belongs to a group beside it, and after them the shortcut, the settings'
// own file, the way back to the defaults, and About. It takes the page view's place in the panel.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SETTING_GROUPS, type SettingGroup, type Settings } from '../../core/settings/schema';
import { currentShortcut, openShortcutPage } from '../../platform/own-pages';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { useSettings } from '../settings';
import { AboutView } from './AboutView';
import { AppListView, useAppList } from './AppListView';
import { DiagnosticsLog } from './DiagnosticsLog';
import { KeepHistory } from './HistoryView';
import { PlaceOptions, useChosenFolder } from './ImagesTarget';
import { SettingField } from './SettingField';
import { ResetSettings, SettingsFile } from './SettingsFile';
import { SavedRules, UsedSelectors } from './SettingsLists';
import { SiteAccessView } from './SiteAccessView';

const S = STRINGS.settings;

/** Its contents are made when it is first opened, and stay. */
function Group({ heading, children }: { heading: string; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className="settings__group card fold"
      onToggle={(event) => {
        if (event.target === event.currentTarget && event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>{heading}</summary>
      {opened ? children : null}
    </details>
  );
}

function Shortcut() {
  const [keys, setKeys] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = (): void =>
      void currentShortcut().then(
        (now) => {
          if (live) setKeys(now);
        },
        () => undefined,
      );
    read();
    // Back from Chrome's page, it may be another.
    window.addEventListener('focus', read);
    return () => {
      live = false;
      window.removeEventListener('focus', read);
    };
  }, []);
  return (
    <>
      {keys === undefined ? null : <p>{keys === null ? S.shortcut.none : S.shortcut.now(keys)}</p>}
      <p className="panel__muted">{S.shortcut.hint}</p>
      <button type="button" onClick={() => void openShortcutPage().catch(() => undefined)}>
        {S.shortcut.change}
      </button>
    </>
  );
}

/** Where files go: the folder itself is chosen in Chrome (F11). */
function Place({ tools, settings }: { tools: CatalogTools; settings: Settings }) {
  const folder = useChosenFolder(tools.db);
  return <PlaceOptions location={settings.saveLocation} folder={folder} />;
}

export function SettingsView({
  tools,
  inUse,
  onHistory,
}: {
  tools: CatalogTools;
  /** The app list this panel started with (F15). */
  inUse: number;
  onHistory(): void;
}) {
  const settings = useSettings();
  const list = useAppList(tools.db);
  // It takes the page's place: the keyboard goes along.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  /** What a group shows for some of its settings instead of the control their kind gives them. */
  const own = (key: string, now: Settings): ReactNode => {
    switch (key) {
      case 'saveLocation':
        return <Place key={key} tools={tools} settings={now} />;
      case 'keepHistory':
        return <KeepHistory key={key} />;
      case 'appListUpdates':
        return <AppListView key={key} list={list} inUse={inUse} />;
      default:
        return null;
    }
  };
  /** What belongs to a group and isn't a setting. */
  const extra: Partial<Record<SettingGroup, ReactNode>> = {
    images: (
      <>
        <SavedRules />
        <UsedSelectors />
      </>
    ),
    siteAccess: <SiteAccessView sites={tools.sites} />,
    history: (
      <>
        <p className="panel__muted">{S.historyHint}</p>
        <button type="button" onClick={onHistory}>
          {S.openHistory}
        </button>
      </>
    ),
    diagnostics: <DiagnosticsLog db={tools.db} />,
  };

  return (
    <section className="settings stack" aria-labelledby="settings-heading">
      <div className="settings__top">
        <h2 id="settings-heading" ref={heading} tabIndex={-1} className="panel__heading">
          {S.heading}
        </h2>
        <p className="panel__muted">{S.intro}</p>
      </div>
      {settings === null ? null : (
        <>
          {(Object.keys(SETTING_GROUPS) as SettingGroup[]).map((group) => (
            <Group key={group} heading={S.groups[group]}>
              {SETTING_GROUPS[group].map(
                (key) =>
                  own(key, settings) ?? <SettingField key={key} name={key} settings={settings} />,
              )}
              {extra[group] ?? null}
            </Group>
          ))}
          <Group heading={S.shortcut.heading}>
            <Shortcut />
          </Group>
          <Group heading={S.file.heading}>
            <SettingsFile />
          </Group>
          <Group heading={S.reset.heading}>
            <ResetSettings settings={settings} />
          </Group>
          <Group heading={S.about.heading}>
            <AboutView list={list} inUse={inUse} />
          </Group>
        </>
      )}
    </section>
  );
}
