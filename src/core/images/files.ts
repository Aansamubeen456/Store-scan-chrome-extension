// The names of an image job's own files (SRS F11 "One folder per job"; docs/DESIGN.md §9.3, §9.4,
// §9.6). They follow the job's start, so every part of a resumed job lands in the same folder; a
// retry has its first job's folder, and names that say it is one.
import { SAVED_PATH_MAX } from '../../shared/limits';
import { exportNames } from '../export/names';

export interface JobFiles {
  /** Under Chrome's Downloads folder, or the one the user chose. */
  folder: string;
  /** Letters left for a single file's path inside it: the whole path stays under 150 (F11). */
  pathMax: number;
  /**
   * `last`: no part comes after it. A job of one part has no number in its name (F8's rule). In a
   * chosen folder a ZIP has its name before anyone knows: there only the second and later ones have
   * a number.
   */
  zip(part: number, last: boolean): string;
  /** Inside a part's ZIP. */
  manifest(part: number, last: boolean): string;
  /** Beside the files: for single files, and images that failed after the last ZIP. */
  looseManifest: string;
  report: string;
}

export interface JobNaming {
  host: string;
  scope: string;
  at: number;
  /** The how-manieth retry; none for a first job. */
  retry?: number;
  chosenFolder?: boolean;
}

/** Leaves at least 45 letters for a single file's path. */
const PARTS_MAX = { host: 40, scope: 32 };
/** A second job of the same minute in a chosen folder: `-2`, up to `-999`. */
const FOLDER_SUFFIX = 4;

export function jobFiles(
  { host, scope, at, retry, chosenFolder = false }: JobNaming,
  offset?: number,
): JobFiles {
  const names = exportNames(
    { host, scope: `images-${scope}`, at, extension: 'zip', max: PARTS_MAX },
    offset,
  );
  const again = retry === undefined ? '' : `_retry${retry === 1 ? '' : String(retry)}`;
  const base = `${names.data.slice(0, -'.zip'.length)}${again}`;
  const partOf = (part: number, last: boolean): string =>
    part === 1 && (last || chosenFolder) ? '' : `_part${part}`;
  return {
    folder: names.folder,
    pathMax: SAVED_PATH_MAX - names.folder.length - 1 - (chosenFolder ? FOLDER_SUFFIX : 0),
    zip: (part, last) => `${base}${partOf(part, last)}.zip`,
    manifest: (part, last) => `manifest${partOf(part, last)}.csv`,
    looseManifest: `${base}_manifest.csv`,
    report: `${base}_report.txt`,
  };
}
