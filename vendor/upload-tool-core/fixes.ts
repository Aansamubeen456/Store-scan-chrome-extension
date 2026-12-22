/** Which auto-fixes the user accepted: all, none, or a set of rule ids. */
export type FixSelection = 'all' | 'none' | ReadonlySet<string>;

export function acceptsFix(selection: FixSelection | undefined, ruleId: string): boolean {
  if (!selection || selection === 'none') return false;
  if (selection === 'all') return true;
  return selection.has(ruleId);
}

/** A fix that was actually applied, for the patch log. */
export interface AppliedFix {
  ruleId: string;
  description: string;
  line?: number;
  column?: string;
  from?: string;
  to?: string;
}
