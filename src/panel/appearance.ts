// Light or dark (SRS F14 "Appearance"; docs/DESIGN.md §12.1): as Chrome and the computer say, unless the
// user chose. The styles follow one attribute on the page; other windows' changes arrive like any
// setting's.
import { followSettings, readSettings } from '../app/settings';
import type { Settings } from '../core/settings/schema';
import { useSetting } from './settings';

const show = ({ appearance }: Pick<Settings, 'appearance'>): void => {
  const { dataset } = document.documentElement;
  if (appearance === 'system') delete dataset.appearance;
  else dataset.appearance = appearance;
};

/** What the user chose, from the first moment on: the page itself shows it already. */
export function useAppearance(): Settings['appearance'] {
  const chosen = useSetting('appearance');
  const { appearance: shown } = document.documentElement.dataset;
  return chosen ?? (shown === 'light' || shown === 'dark' ? shown : 'system');
}

/** Resolves once the page looks as the user chose, so its first words never flash in the other one. */
export async function followAppearance(): Promise<void> {
  followSettings(show);
  // Not readable: the page looks as the computer says.
  await readSettings().then(show, () => undefined);
}
