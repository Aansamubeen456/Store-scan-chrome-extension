// A visit and what it found changed, in words (SRS F13).
import type { VisitChange } from '../../core/history/visits';
import type { ProbeTheme } from '../../core/page/probe-result';
import { COUNT_CAP } from '../../core/shopify/profile';
import type { SavedVisitLine } from '../../db/saved';
import { STRINGS } from '../../shared/strings';
import { dateTimeOf } from './ProfileCard';

const C = STRINGS.history.changed;

export function themeOf(theme: ProbeTheme): string | null {
  const name = theme.schemaName ?? theme.name;
  if (name === undefined) return null;
  return theme.schemaName !== undefined && theme.schemaVersion !== undefined
    ? `${name} ${theme.schemaVersion}`
    : name;
}

/** With the merchant's own name for it, where that isn't all there is. */
const fullThemeOf = (theme: ProbeTheme): string =>
  [themeOf(theme), theme.schemaName === undefined || !theme.name ? null : `“${theme.name}”`]
    .filter((part) => part !== null)
    .join(' ');

const valueText = (value: string | number): string =>
  typeof value === 'string'
    ? value
    : value === COUNT_CAP
      ? STRINGS.profile.countOver
      : value.toLocaleString('en-US');

function changeText(change: VisitChange): string {
  switch (change.kind) {
    case 'theme': {
      const [before, after] = [fullThemeOf(change.before), fullThemeOf(change.after)];
      return before === after ? C.themeCopy(after) : C.theme(before, after);
    }
    case 'app':
      return change.seen ? C.appSeen(change.name) : C.appGone(change.name);
    case 'fact':
      return C.fact(C.facts[change.fact], valueText(change.before), valueText(change.after));
  }
}

/** `before`: the visit before it; a change held against an older one says so. */
export const visitChangeTexts = (
  { changes }: SavedVisitLine,
  before: SavedVisitLine | undefined,
): string[] =>
  changes.map((change) =>
    before !== undefined && change.since < before.firstAt
      ? C.since(changeText(change), dateTimeOf(change.since))
      : changeText(change),
  );
