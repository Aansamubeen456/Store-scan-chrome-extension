// How and where images are saved (SRS F11 "Delivery", "Where files go"; docs/DESIGN.md §9.4, §12.2):
// a ZIP or single files, Chrome's Downloads or a folder the user chooses, and what to do about images
// on other sites. Parts of the "Save images" dialog.
import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import { writeSetting } from '../../app/settings';
import { SETTINGS, type Settings } from '../../core/settings/schema';
import { readFolder, saveFolder } from '../../db/handles';
import type { StoreScanDb } from '../../db/open';
import { askToWrite, mayWrite, pickFolder } from '../../platform/folder';
import { LOOSE_FILES_MANY } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { SettingSelect } from './SettingSelect';

const I = STRINGS.images;
/** Sites named in the dialog; Chrome's own question names them all. */
const SITES_SHOWN = 5;

export interface FolderChoice {
  /** Null before one was ever chosen. */
  handle: FileSystemDirectoryHandle | null;
  /** Chrome lets us write there without asking. */
  ready: boolean;
  failed: boolean;
}

export interface ChosenFolder extends FolderChoice {
  choose(): void;
  /** Asks for Chrome's OK again. */
  allow(): void;
}

/** The dialogs and Settings can show the same folder at once: one's choice is the others' too. */
const choices = new Set<(handle: FileSystemDirectoryHandle) => void>();

/** The folder of the last job, kept for the next one (F11). */
export function useChosenFolder(db: StoreScanDb): ChosenFolder {
  const [choice, setChoice] = useState<FolderChoice>({ handle: null, ready: false, failed: false });
  useEffect(() => {
    let live = true;
    void readFolder(db)
      .then(async (handle) => {
        const ready = handle !== null && (await mayWrite(handle));
        // A folder chosen meanwhile stays.
        if (live) setChoice((now) => (now.handle === null ? { ...now, handle, ready } : now));
      })
      .catch(() => undefined);
    const chosen = (handle: FileSystemDirectoryHandle): void =>
      setChoice({ handle, ready: true, failed: false });
    choices.add(chosen);
    return () => {
      live = false;
      choices.delete(chosen);
    };
  }, [db]);
  const choose = useCallback((): void => {
    void pickFolder().then(
      (handle) => {
        if (handle === null) return;
        for (const chosen of choices) chosen(handle);
        // Not kept for next time, if it can't be: this job has it all the same.
        void saveFolder(db, handle).catch(() => undefined);
      },
      () => setChoice((now) => ({ ...now, failed: true })),
    );
  }, [db]);
  const { handle } = choice;
  const allow = useCallback((): void => {
    if (handle === null) return;
    void askToWrite(handle).then(
      (ready) => setChoice((now) => (now.handle === handle ? { ...now, ready } : now)),
      () => undefined,
    );
  }, [handle]);
  return { ...choice, choose, allow };
}

export type TargetSettings = Pick<Settings, 'delivery' | 'saveLocation'>;

function FolderField({ folder }: { folder: ChosenFolder }) {
  const { handle, ready, failed } = folder;
  return (
    <>
      <p role="status">{handle === null ? I.noFolder : I.chosen(handle.name)}</p>
      <div className="jobs__actions">
        {handle !== null && !ready ? (
          <button type="button" onClick={folder.allow}>
            {I.allowFolder(handle.name)}
          </button>
        ) : null}
        <button type="button" onClick={folder.choose}>
          {handle === null ? I.chooseFolder : I.otherFolder}
        </button>
      </div>
      {handle !== null && !ready ? <p className="panel__muted">{I.allowHint}</p> : null}
      {failed ? <p role="status">{I.folderFailed}</p> : null}
      <p className="panel__muted">{I.folderSpace}</p>
    </>
  );
}

/** Chrome's Downloads, or a folder of the user's. */
export function PlaceOptions({
  location,
  folder,
}: {
  location: Settings['saveLocation'];
  folder: ChosenFolder;
}) {
  return (
    <>
      <SettingSelect
        label={I.location}
        value={location}
        options={SETTINGS.saveLocation.options}
        names={I.locations}
        onPick={(next) => writeSetting('saveLocation', next)}
      />
      {location === 'folder' ? <FolderField folder={folder} /> : null}
    </>
  );
}

export function TargetOptions({
  settings,
  folder,
  single,
  files,
}: {
  settings: TargetSettings;
  folder: ChosenFolder;
  /** One image, used once: there is nothing to put in a ZIP. */
  single: boolean;
  /** Files Chrome would be asked to save one by one; 0 for a ZIP. */
  files: number;
}) {
  const { delivery, saveLocation } = settings;
  return (
    <>
      {single ? (
        <p className="panel__muted">{I.single}</p>
      ) : (
        <SettingSelect
          label={I.delivery}
          value={delivery}
          options={SETTINGS.delivery.options}
          names={I.deliveries}
          onPick={(next) => writeSetting('delivery', next)}
        />
      )}
      <PlaceOptions location={saveLocation} folder={folder} />
      {saveLocation === 'downloads' && files >= LOOSE_FILES_MANY ? (
        <p className="panel__muted">{I.manyFiles(files)}</p>
      ) : null}
    </>
  );
}

/** Those of these sites there is no access to yet, as it changes. */
export function useLackedSites(
  { sites: access }: Pick<CatalogTools, 'sites'>,
  sites: readonly string[],
): string[] {
  const known = useSyncExternalStore(access.follow, access.list);
  return sites.filter((site) => !known.includes(site));
}

export function OtherSites({
  images,
  sites,
  lacked,
  include,
  remember,
  onInclude,
  onRemember,
}: {
  images: number;
  sites: readonly string[];
  lacked: readonly string[];
  include: boolean;
  remember: boolean;
  onInclude(include: boolean): void;
  onRemember(remember: boolean): void;
}) {
  const O = I.otherSites;
  const group = useId();
  const more = sites.length - SITES_SHOWN;
  return (
    <fieldset>
      <legend>{O.heading(images)}</legend>
      <ul className="panel__list">
        {sites.slice(0, SITES_SHOWN).map((site) => (
          <li key={site}>{new URL(site).host}</li>
        ))}
        {more > 0 ? <li>{O.more(more)}</li> : null}
      </ul>
      <label>
        <input type="radio" name={group} checked={include} onChange={() => onInclude(true)} />{' '}
        {O.include}
      </label>
      {include && lacked.length > 0 ? (
        <>
          <p className="panel__muted">{O.asks}</p>
          <p className="panel__muted">{O.cookies}</p>
          <label>
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => onRemember(event.target.checked)}
            />{' '}
            {O.remember}
          </label>
          <p className="panel__muted">{O.rememberHint}</p>
        </>
      ) : null}
      <label>
        <input type="radio" name={group} checked={!include} onChange={() => onInclude(false)} />{' '}
        {O.leaveOut}
      </label>
    </fieldset>
  );
}
