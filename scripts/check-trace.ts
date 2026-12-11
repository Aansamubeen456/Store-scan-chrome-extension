// `npm run check:trace` (docs/DESIGN.md §13.11, D58): fails when an agreed decision or SRS
// acceptance item of a milestone already reached has no tag in tests/ or docs/qa/.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  acceptanceFlows,
  agreedDecisions,
  checkTrace,
  exemptions,
  tagsIn,
  type TraceMilestones,
} from './trace.ts';

const read = (path: string): string => readFileSync(path, 'utf8');

function filesUnder(dir: string, pattern: RegExp): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

const tags = new Set<string>();
for (const file of filesUnder('tests', /\.(ts|tsx|mjs|js)$/)) {
  for (const tag of tagsIn(read(file), 'test')) tags.add(tag);
}
for (const file of filesUnder(join('docs', 'qa'), /\.md$/)) {
  for (const tag of tagsIn(read(file), 'qa')) tags.add(tag);
}

const milestones = JSON.parse(read(join('docs', 'trace-milestones.json'))) as TraceMilestones;
const report = checkTrace({
  decisions: agreedDecisions(read(join('docs', 'DESIGN.md'))),
  flows: acceptanceFlows(read(join('docs', 'SRS.md'))),
  exempt: exemptions(read(join('docs', 'trace-exempt.md'))),
  milestones,
  tags,
});

const say = (line: string): void => void process.stdout.write(`${line}\n`);
say(`check:trace — milestone reached: ${milestones.reached}`);
for (const milestone of milestones.order) {
  const entry = report.progress[milestone];
  if (entry) say(`  ${milestone}: ${entry.tagged} of ${entry.total} tagged`);
}
if (report.untaggedLater > 0) {
  say(`  ${report.untaggedLater} items of later milestones: not built yet`);
}
if (report.errors.length > 0) {
  for (const error of report.errors) console.error(`  ✗ ${error}`);
  process.exitCode = 1;
}
