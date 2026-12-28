// The names of screenshot files (SRS F12 "Output", F11): `<site>_<page title>_<date-time>.png`, all of
// a site's in one folder. Their names say when each was taken, so they need no folder of their own.
import { SAVED_PATH_MAX } from '../../shared/limits';
import { localIso, namePart, offsetAt } from '../export/names';
import { safeName } from '../images/naming';

export interface ShotNaming {
  /** The page's; empty for a file from the disk. */
  host: string;
  title: string;
  at: number;
  extension: 'png' | 'jpg';
  /** From 1, where there is more than one file. */
  part?: number;
  /** Something ended it before the page did. */
  incomplete?: boolean;
}

export interface ShotNames {
  /** Under Chrome's Downloads folder, or the one the user chose. */
  folder: string;
  file: string;
}

const HOST_MAX = 30;
const TITLE_MAX = 60;
/** `_part12_incomplete`, for the captures that are longer than one file. */
const PART_ROOM = 18;

export function shotNames(
  { host, title, at, extension, part, incomplete = false }: ShotNaming,
  offset: number = offsetAt(at),
): ShotNames {
  const site = host === '' ? 'file' : namePart(host, HOST_MAX);
  const folder = `StoreScan/${site}/screenshots`;
  const time = localIso(at, offset);
  const when = `${time.slice(0, 10)}-${time.slice(11, 19).replaceAll(':', '')}`;
  const rest = `${folder}/${site}__${when}.${extension}`.length + PART_ROOM;
  const words = title.trim().replace(/\s+/g, ' ');
  const page = safeName(words, Math.min(TITLE_MAX, SAVED_PATH_MAX - rest), 'page');
  const more = `${part === undefined ? '' : `_part${part}`}${incomplete ? '_incomplete' : ''}`;
  return { folder, file: `${site}_${page}_${when}${more}.${extension}` };
}
