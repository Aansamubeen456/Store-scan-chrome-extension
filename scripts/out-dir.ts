import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** Whether `path` is `folder` or somewhere below it. */
function isWithin(folder: string, path: string): boolean {
  const way = relative(folder, path);
  return way === '' || !(way.startsWith('..') || isAbsolute(way));
}

/**
 * The folder a build writes to: `dist/`, unless `named` is another one. A build empties its folder
 * first, so a blank name counts as none, and a folder that holds the project, or a part of the
 * project other than `dist/` and `test-results/`, is refused.
 */
export function outDir(named: string | undefined, project: string = PROJECT): string {
  const folder = resolve(project, named === undefined || named.trim() === '' ? 'dist' : named);
  const buildFolder = /^(dist|test-results[\\/].+)$/.test(relative(project, folder));
  if (isWithin(folder, project) || (isWithin(project, folder) && !buildFolder)) {
    throw new Error(`A build would empty ${folder}. Set STORESCAN_DIST to another folder.`);
  }
  return folder;
}

/**
 * Where the build goes, and where the browser tests load the extension from. STORESCAN_DIST names
 * another folder than `dist/`: a build breaks a panel that is open from its folder, so tests can
 * run beside a copy in use in Chrome (docs/DESIGN.md §14.2).
 */
export const OUT_DIR = outDir(process.env['STORESCAN_DIST']);
