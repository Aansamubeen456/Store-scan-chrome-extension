// Every rule has a test (docs/DESIGN.md §13.11, D58): which decisions and SRS acceptance items need
// a tag, which carry one, and which milestone builds each. Pure functions; check-trace.ts reads
// the files and prints the result.

export interface TraceMilestones {
  /** The last milestone finished: items of milestones after it aren't built yet. */
  reached: string;
  /** Milestones in order, from M0.5. */
  order: string[];
  /** Flow (whose acceptance items it covers) → milestone. */
  flows: Record<string, string>;
  /** Decision → milestone, for every agreed decision that isn't exempt. */
  decisions: Record<string, string>;
}

export interface TraceItem {
  /** The tag a test or QA script carries: `D52` or `F9-acceptance`. */
  tag: string;
  milestone: string | null;
}

export interface TraceReport {
  errors: string[];
  /** Per milestone: items, and how many carry a tag. */
  progress: Record<string, { total: number; tagged: number }>;
  untaggedLater: number;
}

/** Agreed decisions in DESIGN §15: `| D12 | … | Agreed … |`. Replaced or proposed ones are not. */
export function agreedDecisions(design: string): string[] {
  const ids: string[] = [];
  for (const line of design.split('\n')) {
    const match = /^\| (D\d+) \|/.exec(line);
    if (!match) continue;
    const cells = line.split('|').map((cell) => cell.trim());
    const status = cells[cells.length - 2] ?? '';
    if (status.startsWith('Agreed')) ids.push(match[1] as string);
  }
  return ids;
}

/** Flows with an **Acceptance** item in the SRS, in order: `F0`, `F1`… */
export function acceptanceFlows(srs: string): string[] {
  const flows: string[] = [];
  let flow: string | null = null;
  for (const line of srs.split('\n')) {
    const heading = /^### (F\d+) /.exec(line);
    if (heading) flow = heading[1] as string;
    else if (/^#{1,3} /.test(line)) flow = null;
    if (flow !== null && line.startsWith('- **Acceptance:**') && !flows.includes(flow)) {
      flows.push(flow);
    }
  }
  return flows;
}

/** Exemptions in docs/trace-exempt.md: `- **D3** — reason`. */
export function exemptions(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^- \*\*(D\d+)\*\* — (.*)$/.exec(line);
    if (match) result.set(match[1] as string, (match[2] as string).trim());
  }
  return result;
}

const TAG = /\[(D\d+|F\d+-acceptance)\]/g;

/**
 * Tags found in test files: only in the bracketed labels that open a string literal (a test's
 * title), such as `'[F1] [D69] …'`, so a tag in a comment or later in a title doesn't count. In QA
 * scripts: on a `Covers:` line.
 */
export function tagsIn(text: string, kind: 'test' | 'qa'): Set<string> {
  const found = new Set<string>();
  const sources =
    kind === 'test'
      ? [...text.matchAll(/['"`]((?:\[[^\]\n'"`]{1,40}\] ?)+)/g)].map((m) => m[1] as string)
      : text.split('\n').filter((line) => /^\s*Covers:/.test(line));
  for (const source of sources) for (const m of source.matchAll(TAG)) found.add(m[1] as string);
  return found;
}

export function checkTrace(input: {
  decisions: string[];
  flows: string[];
  exempt: Map<string, string>;
  milestones: TraceMilestones;
  tags: Set<string>;
}): TraceReport {
  const { decisions, flows, exempt, milestones, tags } = input;
  const errors: string[] = [];
  const rank = (milestone: string): number => milestones.order.indexOf(milestone);
  const reachedRank = rank(milestones.reached);
  if (reachedRank < 0) errors.push(`"reached" is ${milestones.reached}, which isn't in "order"`);

  const items: TraceItem[] = [];
  for (const id of decisions) {
    const reason = exempt.get(id);
    const milestone = milestones.decisions[id];
    if (reason !== undefined) {
      if (reason.length < 10) errors.push(`${id}: an exemption needs a reason`);
      if (milestone !== undefined) errors.push(`${id}: both exempt and given a milestone`);
      continue;
    }
    if (milestone === undefined) errors.push(`${id}: no milestone and no exemption`);
    items.push({ tag: id, milestone: milestone ?? null });
  }
  for (const flow of flows) {
    const milestone = milestones.flows[flow];
    if (milestone === undefined) errors.push(`${flow}: its acceptance item has no milestone`);
    items.push({ tag: `${flow}-acceptance`, milestone: milestone ?? null });
  }
  for (const id of exempt.keys()) {
    if (!decisions.includes(id)) errors.push(`${id}: exempt, but not an agreed decision`);
  }
  for (const id of Object.keys(milestones.decisions)) {
    if (!decisions.includes(id)) errors.push(`${id}: has a milestone, but not an agreed decision`);
  }
  for (const flow of Object.keys(milestones.flows)) {
    if (!flows.includes(flow)) errors.push(`${flow}: has a milestone, but no acceptance item`);
  }

  const progress: TraceReport['progress'] = {};
  let untaggedLater = 0;
  for (const item of items) {
    if (item.milestone === null) continue;
    const itemRank = rank(item.milestone);
    if (itemRank < 0) {
      errors.push(`${item.tag}: milestone ${item.milestone} isn't in "order"`);
      continue;
    }
    const entry = (progress[item.milestone] ??= { total: 0, tagged: 0 });
    entry.total += 1;
    const tagged = tags.has(item.tag);
    if (tagged) entry.tagged += 1;
    else if (itemRank <= reachedRank) errors.push(`${item.tag}: no test or QA script carries it`);
    else untaggedLater += 1;
  }
  return { errors, progress, untaggedLater };
}
