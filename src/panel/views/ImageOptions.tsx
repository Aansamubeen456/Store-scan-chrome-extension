// The parts every "Save images" dialog shares (SRS F9–F11; docs/DESIGN.md §9.1, §9.4, §9.5): how
// images are converted and named, where they go, the user's OK for many of them, and the button.
import { useState, type ReactNode } from 'react';
import type { ImageTarget } from '../../app/product-images';
import { readSettings, writeSetting } from '../../app/settings';
import { converts, convertRules } from '../../core/images/convert';
import {
  asSingleFiles,
  estimateImages,
  noSum,
  sumOf,
  type ImageCount,
  type ImageSum,
} from '../../core/images/plan';
import { SETTINGS, type Settings } from '../../core/settings/schema';
import { connectionMbps } from '../../platform/online';
import { STRINGS } from '../../shared/strings';
import type { CatalogTools } from '../catalog';
import { useSetting } from '../settings';
import { OtherSites, TargetOptions, useChosenFolder, useLackedSites } from './ImagesTarget';
import { Note } from './Message';
import { SettingColour, SettingNumber, SettingSelect, TemplateField } from './SettingSelect';

const I = STRINGS.images;
const NAMES = ['original', 'template'] as const;
const FORMATS = SETTINGS.imageFormat.options;

export type FileSettings = Pick<
  Settings,
  | 'imageFormat'
  | 'imageMaxSide'
  | 'imageQuality'
  | 'jpegBackground'
  | 'imageFolders'
  | 'fileNames'
  | 'nameTemplate'
  | 'pageNameTemplate'
  | 'duplicateImages'
  | 'imageManifest'
  | 'delivery'
  | 'saveLocation'
>;

export function useFileSettings(): FileSettings | null {
  const imageFormat = useSetting('imageFormat');
  const imageMaxSide = useSetting('imageMaxSide');
  const imageQuality = useSetting('imageQuality');
  const jpegBackground = useSetting('jpegBackground');
  const imageFolders = useSetting('imageFolders');
  const fileNames = useSetting('fileNames');
  const nameTemplate = useSetting('nameTemplate');
  const pageNameTemplate = useSetting('pageNameTemplate');
  const duplicateImages = useSetting('duplicateImages');
  const imageManifest = useSetting('imageManifest');
  const delivery = useSetting('delivery');
  const saveLocation = useSetting('saveLocation');
  return imageFormat !== null &&
    imageMaxSide !== null &&
    imageQuality !== null &&
    jpegBackground !== null &&
    imageFolders !== null &&
    fileNames !== null &&
    nameTemplate !== null &&
    pageNameTemplate !== null &&
    duplicateImages !== null &&
    imageManifest !== null &&
    delivery !== null &&
    saveLocation !== null
    ? {
        imageFormat,
        imageMaxSide,
        imageQuality,
        jpegBackground,
        imageFolders,
        fileNames,
        nameTemplate,
        pageNameTemplate,
        duplicateImages,
        imageManifest,
        delivery,
        saveLocation,
      }
    : null;
}

export function NameOptions({
  settings,
  template,
  names,
  help,
}: {
  settings: FileSettings;
  template: 'nameTemplate' | 'pageNameTemplate';
  names: Readonly<Record<(typeof NAMES)[number], string>>;
  help: string;
}) {
  return (
    <>
      <SettingSelect
        label={I.names}
        value={settings.fileNames}
        options={NAMES}
        names={names}
        onPick={(next) => writeSetting('fileNames', next)}
      />
      {settings.fileNames === 'template' ? (
        <TemplateField
          setting={template}
          label={I.template}
          value={settings[template]}
          help={help}
        />
      ) : null}
    </>
  );
}

/** Type, size and quality, and what converting costs an image (F11 "Conversion rules"). */
export function ConvertOptions({
  settings,
  asIs = I.formats.original,
}: {
  settings: FileSettings;
  /** What "no conversion" is called here. */
  asIs?: string;
}) {
  const rules = convertRules(settings);
  const { format } = rules;
  const { imageQuality, imageMaxSide } = SETTINGS;
  return (
    <>
      <SettingSelect
        label={I.saveAs}
        value={format}
        options={FORMATS}
        names={{ ...I.formats, original: asIs }}
        onPick={(next) => writeSetting('imageFormat', next)}
      />
      <SettingNumber
        label={I.maxSide}
        value={rules.maxSide}
        min={1}
        max={imageMaxSide.max}
        empty={{ value: 0, text: I.fullSize }}
        hint={I.maxSideHint}
        onPick={(next) => writeSetting('imageMaxSide', next)}
      />
      {converts(rules) && format !== 'png' ? (
        <SettingNumber
          label={I.quality}
          value={rules.quality}
          min={imageQuality.min}
          max={imageQuality.max}
          empty={{ value: imageQuality.default }}
          onPick={(next) => writeSetting('imageQuality', next)}
        />
      ) : null}
      {format === 'jpeg' ? (
        <SettingColour
          label={I.background}
          value={rules.background}
          hint={I.backgroundHint}
          onPick={(next) => writeSetting('jpegBackground', next)}
        />
      ) : null}
      {converts(rules) ? (
        <ul className="panel__list">
          <li>{I.detailsLost}</li>
          <li>{I.keptAnimated}</li>
          {format === 'png' ? <li>{I.pngLarge}</li> : null}
        </ul>
      ) : null}
    </>
  );
}

/** How many images, and roughly how much and how long (F9 "Before the job starts"). */
export function SumLines({ sum, settings }: { sum: ImageSum; settings: FileSettings | null }) {
  const rules = settings === null ? undefined : convertRules(settings);
  const { bytes, ms } = estimateImages(sum, connectionMbps(), rules);
  return (
    <>
      <p role="status">{sum.images === 0 ? I.none : I.count(sum.images)}</p>
      {sum.images === 0 ? null : <p className="panel__muted">{I.estimate(bytes, ms)}</p>}
    </>
  );
}

const NO_SITES: readonly string[] = [];

export function SaveForm({
  tools,
  settings,
  count,
  busy,
  notes,
  summary,
  children,
  onStart,
}: {
  tools: Pick<CatalogTools, 'db' | 'sites'>;
  settings: FileSettings | null;
  /**
   * The images behind the choice; null while they are being counted. `moved`: those of the page's own
   * site that a URL rule leads elsewhere for.
   */
  count: (Pick<ImageCount, 'own' | 'others' | 'sites'> & { moved?: number }) | null;
  /** Why saving has to wait, in words. */
  busy: string | null;
  notes: readonly string[];
  /** What is shown first, for what would be saved now. */
  summary: (sum: ImageSum) => ReactNode;
  /** How files are converted and named. */
  children: ReactNode;
  onStart(target: ImageTarget, sum: ImageSum, settings: Settings): Promise<{ kind: string }>;
}) {
  /** The number of images the user agreed to: another number asks again. */
  const [agreedTo, setAgreedTo] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const askAbove = useSetting('askBeforeImages');
  const removeAccess = useSetting('removeAccessAfterJob');
  const folder = useChosenFolder(tools.db);
  const [withOthers, setWithOthers] = useState(true);
  /** Null until the user says so: then the setting decides (F14). */
  const [remember, setRemember] = useState<boolean | null>(null);

  const sites = count?.sites ?? NO_SITES;
  const lacked = useLackedSites(tools, sites);
  const sum = count === null ? noSum() : sumOf(count, withOthers);
  const { images, repeats } = sum;
  const single = images === 1 && repeats === 0;
  const loose = settings !== null && asSingleFiles(settings.delivery, sum);
  const many = askAbove !== null && images > askAbove;
  const agreed = agreedTo === images;
  const toFolder = settings?.saveLocation === 'folder';
  const waitsForFolder = toFolder && !folder.ready;

  const start = (): void => {
    // First, before anything else and any `await`: Chrome asks only inside the click (F11, §12.2).
    const ask = withOthers && sites.length > 0 ? tools.sites.ask(sites) : null;
    const target: ImageTarget = {
      agreed,
      ...(toFolder && folder.handle !== null ? { folder: folder.handle } : {}),
      ...(ask === null ? {} : { sites: { ask, remember: remember ?? removeAccess === false } }),
    };
    setStarting(true);
    setNote(null);
    void readSettings()
      .then((now) => onStart(target, sum, now))
      .then(
        ({ kind }) => setNote(kind === 'queued' ? I.queued : null),
        () => setNote(I.startFailed),
      )
      .finally(() => setStarting(false));
  };

  return (
    <>
      {summary(sum)}
      {count === null || sites.length === 0 ? null : (
        <OtherSites
          images={count.others.images + (count.moved ?? 0)}
          sites={sites}
          lacked={lacked}
          include={withOthers}
          remember={remember ?? removeAccess === false}
          onInclude={setWithOthers}
          onRemember={setRemember}
        />
      )}
      {settings === null ? null : (
        <TargetOptions
          settings={settings}
          folder={folder}
          single={single}
          files={loose ? images + (settings.duplicateImages === 'everyFolder' ? repeats : 0) : 0}
        />
      )}
      {children}
      <ul className="panel__list">
        {notes.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {many ? (
        <>
          <label>
            <input
              type="checkbox"
              checked={agreed}
              onChange={(event) => setAgreedTo(event.target.checked ? images : null)}
            />{' '}
            {I.many(images)}
          </label>
          <p className="panel__muted">{I.manyHint(askAbove)}</p>
        </>
      ) : null}
      <button
        type="button"
        className="primary wide"
        disabled={
          busy !== null ||
          starting ||
          askAbove === null ||
          images === 0 ||
          waitsForFolder ||
          (many && !agreed)
        }
        onClick={start}
      >
        {starting ? I.starting : loose ? I.startSingles : I.start}
      </button>
      {busy === null ? null : <p className="panel__muted">{busy}</p>}
      <Note text={note} />
    </>
  );
}
