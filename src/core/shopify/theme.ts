// F3: what the panel may say about a store's theme. Every label rests on `Shopify.theme` as the
// store served it, or on an entry in our theme list matched by Theme Store id — never more than
// "reports itself as" (F3 acceptance). Labels are worked out when shown, from the profile's raw
// theme and the list in use, so a list update never looks like a store change (F15).
import { THEME_ENTRY_FRESH_MS } from '../../shared/limits';
import {
  findTheme,
  listsSchemaName,
  type FingerprintList,
  type ThemeEntry,
} from '../fingerprints/list';
import { compareVersions } from '../fingerprints/version';
import type { ProbeTheme } from '../page/probe-result';

export type ThemeLabel =
  /** S4: there is no Online Store theme to describe. */
  | { kind: 'headless' }
  | { kind: 'reports'; schemaName: string; schemaVersion?: string }
  /** Only the merchant's own name: the theme publishes no `schema_name`. */
  | { kind: 'named'; name: string }
  | { kind: 'theme-store'; entry: ThemeEntry }
  /** A Theme Store id our list doesn't hold yet: shown with no name and no link. */
  | { kind: 'unlisted'; themeStoreId: number }
  /** `theme_store_id` is null: neutral on purpose, never a hint at licensing. */
  | { kind: 'outside' }
  /** `theme_store_id` is null and there is no `schema_name`. */
  | { kind: 'custom' }
  /**
   * The merchant's name differs from a `schema_name` our list holds. Any other `schema_name` may
   * be a theme built for the store itself, so a different name there doesn't show a copy (R245).
   */
  | { kind: 'renamed'; name: string }
  | { kind: 'update'; from: string; to: string; entry: ThemeEntry }
  /** `role` is named only when it is one of `ROLES_SHOWN`. */
  | { kind: 'not-live'; role?: string };

/** Roles named in the label; any other role says only "not the live theme" (F3, R218). */
const ROLES_SHOWN = ['unpublished', 'development', 'demo'];

/**
 * Our entry was checked within the last 60 days (F3 "Update available"), counted from the start of
 * `checkedAt` (UTC): a day early rather than a day late.
 */
function fresh(entry: ThemeEntry, now: number): boolean {
  return now - Date.parse(`${entry.checkedAt}T00:00:00Z`) <= THEME_ENTRY_FRESH_MS;
}

export interface ThemeInput {
  theme: ProbeTheme | undefined;
  headless: boolean;
}

/** The labels in the order the panel shows them; empty when there is nothing to say. */
export function themeLabels(
  { theme, headless }: ThemeInput,
  list: FingerprintList,
  now: number,
): ThemeLabel[] {
  if (headless) return [{ kind: 'headless' }];
  if (theme === undefined) return [];
  const labels: ThemeLabel[] = [];
  const { name, schemaName, schemaVersion, themeStoreId, role } = theme;

  if (schemaName !== undefined) {
    labels.push(
      schemaVersion === undefined
        ? { kind: 'reports', schemaName }
        : { kind: 'reports', schemaName, schemaVersion },
    );
  } else if (name !== undefined) {
    labels.push({ kind: 'named', name });
  }

  const entry = typeof themeStoreId === 'number' ? findTheme(list, themeStoreId) : undefined;
  if (entry !== undefined) labels.push({ kind: 'theme-store', entry });
  else if (typeof themeStoreId === 'number') labels.push({ kind: 'unlisted', themeStoreId });
  else if (themeStoreId === null) {
    labels.push(schemaName === undefined ? { kind: 'custom' } : { kind: 'outside' });
  }

  if (
    name !== undefined &&
    schemaName !== undefined &&
    name !== schemaName &&
    listsSchemaName(list, schemaName)
  ) {
    labels.push({ kind: 'renamed', name });
  }

  if (entry !== undefined && schemaVersion !== undefined && fresh(entry, now)) {
    if (compareVersions(schemaVersion, entry.latestVersion) === -1) {
      labels.push({ kind: 'update', from: schemaVersion, to: entry.latestVersion, entry });
    }
  }

  if (role !== undefined && role !== 'main') {
    labels.push(ROLES_SHOWN.includes(role) ? { kind: 'not-live', role } : { kind: 'not-live' });
  }
  return labels;
}
