/**
 * Findings are what every check produces. Severity decides what happens to the
 * product: an `error` blocks it, a `warning` is shown, `info` is context.
 * An auto-fix is not a severity: any finding may carry a `fix` that the user can
 * accept (one by one, per rule, or all).
 */
export type Severity = 'error' | 'warning' | 'info';

export interface FindingTarget {
  /** Product handle (normalized, lower-case) when the finding belongs to a product. */
  handle?: string;
  /** CSV file line (header = line 1). */
  line?: number;
  /** Header as it appears in the file. */
  column?: string;
}

/** One proposed change: a cell rewrite, or a whole-file text rewrite. */
export type FixPatch =
  | { kind: 'cell'; line: number; column: string; from: string; to: string }
  | { kind: 'header'; from: string; to: string }
  | { kind: 'text'; description: string }
  | { kind: 'attach-row'; line: number; handle: string };

export interface Fix {
  /** Stable id of this fix within the run (rule + target). */
  id: string;
  label: string;
  patches: FixPatch[];
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  message: string;
  target: FindingTarget;
  fix?: Fix;
}

export function finding(
  ruleId: string,
  severity: Severity,
  message: string,
  target: FindingTarget = {},
  fix?: Fix,
): Finding {
  return fix ? { ruleId, severity, message, target, fix } : { ruleId, severity, message, target };
}

export function hasErrors(findings: readonly Finding[]): boolean {
  return findings.some((f) => f.severity === 'error');
}

export function sortFindings(findings: Finding[]): Finding[] {
  const rank: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  return findings.sort(
    (a, b) =>
      (a.target.line ?? 0) - (b.target.line ?? 0) ||
      rank[a.severity] - rank[b.severity] ||
      a.ruleId.localeCompare(b.ruleId),
  );
}
