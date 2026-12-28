// What every setting and each of its choices is called (SRS F14; docs/DESIGN.md §12.1): the words the
// dialogs use for them, or the Settings screen's own. A setting without words doesn't compile.
import {
  SETTINGS,
  type ChoiceKey,
  type SettingChange,
  type SettingKey,
  type Settings,
} from '../core/settings/schema';
import { STRINGS } from '../shared/strings';

const { settings: S, export: E, images: I, screenshots: P, history: H } = STRINGS;

export const LABELS: Readonly<Record<SettingKey, string>> = {
  ...S.labels,
  targetCurrency: E.shopify.target,
  duplicateImages: I.duplicates,
  imageManifest: I.addManifest,
  jpegBackground: I.background,
  screenshotLengthCap: P.lengthCap,
  oneXSize: P.oneX,
  captionStrip: P.caption,
  hideFixedEveryFrame: P.hideFixed,
  keepHistory: H.keep,
  snapshotsPerStore: H.keepLoads,
};

export const OPTION_NAMES: { readonly [K in ChoiceKey]: Readonly<Record<Settings[K], string>> } = {
  ...S.options,
  csvHeaders: E.shopify.headerSets,
  csvStatus: E.shopify.statuses,
  collectionColumn: E.shopify.collectionRules,
  analysisSeparator: E.separators,
  delivery: I.deliveries,
  saveLocation: I.locations,
  imageFolders: I.folderNames,
  duplicateImages: I.duplicateRules,
  fileNames: I.nameRules,
  imageFormat: I.formats,
  screenshotFormat: P.formats,
};

const most = (key: 'storeConcurrency' | 'cdnConcurrency' | 'otherSiteConcurrency'): string =>
  S.hints.storeConcurrency(SETTINGS[key].max);

export const HINTS: Readonly<Partial<Record<SettingKey, string>>> = {
  storeConcurrency: most('storeConcurrency'),
  cdnConcurrency: most('cdnConcurrency'),
  otherSiteConcurrency: most('otherSiteConcurrency'),
  askBeforeRequests: `${S.hints.zero} ${S.hints.askBeforeRequests}`,
  askBeforeEnrichment: S.hints.zero,
  askBeforeImages: S.hints.zero,
  askBeforeFileMb: S.hints.askBeforeFileMb,
  targetCurrency: E.shopify.targetHint,
  imageMaxSide: I.maxSideHint,
  imageQuality: S.hints.quality,
  jpegBackground: I.backgroundHint,
  hideFixedEveryFrame: P.hideFixedHint,
  snapshotsPerStore: H.keepLoadsHint,
};

const RISKS: Readonly<Partial<Record<SettingKey, string>>> = S.risks;

/** Why a setting's value is less careful than another. */
export const riskOf = (key: SettingKey): string => RISKS[key] ?? '';

/** A value in words. */
function valueText(key: SettingKey, value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? S.on : S.off;
  if (typeof value === 'number') {
    if (key === 'imageMaxSide' && value === 0) return I.fullSize;
    return value.toLocaleString();
  }
  const names = (OPTION_NAMES as Readonly<Partial<Record<SettingKey, Record<string, string>>>>)[
    key
  ];
  return names?.[value] ?? (value === '' ? S.empty : value);
}

export const changeText = ({ key, from, to, riskier }: SettingChange): string =>
  S.change(
    LABELS[key],
    valueText(key, to),
    valueText(key, from),
    riskier ? riskOf(key) || null : null,
  );
