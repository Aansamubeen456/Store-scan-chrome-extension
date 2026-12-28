// The lists kept beside the settings (SRS F14; docs/DESIGN.md §12.1): one key each, read again just
// before a change is written, so two windows never undo each other's.
import { SETTINGS_SCHEMA_VERSION } from '../core/settings/schema';
import { readSelectors, withSelector } from '../core/settings/lists';
import {
  followStoredList,
  readStoredList,
  writeStoredList,
  writeStoredTogether,
} from '../platform/settings';

export type ListName = 'urlRules' | 'selectors';

export const readList = (name: ListName): Promise<unknown> => readStoredList(name);

export async function changeList(
  name: ListName,
  change: (value: unknown) => readonly unknown[],
): Promise<void> {
  await navigator.locks.request('settings', async () => {
    const next = change(await readStoredList(name));
    await writeStoredList(name, next, SETTINGS_SCHEMA_VERSION);
  });
}

/** As `changeList`, with settings of the same file: all of it is saved, or nothing (F14). */
export async function changeListAnd(
  settings: Readonly<Record<string, unknown>>,
  name: ListName,
  change: (value: unknown) => readonly unknown[],
): Promise<void> {
  await navigator.locks.request('settings', async () => {
    const next = change(await readStoredList(name));
    await writeStoredTogether(settings, { [name]: next }, SETTINGS_SCHEMA_VERSION);
  });
}

export const followList = (name: ListName, onChange: (value: unknown) => void): (() => void) =>
  followStoredList(name, onChange);

/** The CSS selectors used before, the newest first (F10 "with history"). */
export const readUsedSelectors = async (): Promise<string[]> =>
  readSelectors(await readList('selectors'));

export const noteSelector = (used: string): Promise<void> =>
  changeList('selectors', (value) => withSelector(readSelectors(value), used));

export const forgetSelectors = (): Promise<void> => changeList('selectors', () => []);

export const followUsedSelectors = (onChange: (selectors: string[]) => void): (() => void) =>
  followList('selectors', (value) => onChange(readSelectors(value)));
