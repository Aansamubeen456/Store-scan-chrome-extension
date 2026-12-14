import { describe, expect, it } from 'vitest';
import {
  acceptanceFlows,
  agreedDecisions,
  checkTrace,
  exemptions,
  tagsIn,
  type TraceMilestones,
} from '../../scripts/trace';

const design = [
  '| # | Decision | Why | Instead of | Status |',
  '|---|---|---|---|---|',
  '| D1 | Chrome 142 | why | other | Agreed 2026-12-10 (SRS R170) |',
  '| D2 | Vite | why | other | Agreed 2026-12-10 |',
  '| D3 | Old | why | other | Replaced by D4 |',
  '| D4 | New | why | other | Agreed 2026-12-11 |',
  '| D5 | Idea | why | other | Proposed |',
].join('\n');

const srs = [
  '### F0 — Install',
  '- **Acceptance:** zero requests.',
  '### F1 — Connect',
  '- **Trigger:** click.',
  '### F2 — Profile',
  '- **Acceptance:** sources shown.',
  '## B7. Edge cases',
  '- **Acceptance:** not a flow.',
].join('\n');

const milestones: TraceMilestones = {
  reached: 'M1',
  order: ['M0.5', 'M1', 'M2'],
  flows: { F0: 'M1', F2: 'M2' },
  decisions: { D1: 'M1', D4: 'M2' },
};

describe('check:trace (DESIGN §13.11)', () => {
  it('[D58] reads agreed decisions and acceptance items only', () => {
    expect(agreedDecisions(design)).toEqual(['D1', 'D2', 'D4']);
    expect(acceptanceFlows(srs)).toEqual(['F0', 'F2']);
  });

  it('[D58] finds tags in test titles and QA "Covers:" lines, not in comments', () => {
    const test = [
      "it('[D1][F0-acceptance] loads', () => {});",
      '// [D4] mentioned in a comment',
      'test(`[D2] title`, () => {});',
      // Tags may follow a flow or section label at the start of a title, not the title's words.
      "it('[F1] [§6.4] [D69] [F1-acceptance] a password page', () => {});",
      "it('a title that names [D7] later', () => {});",
    ].join('\n');
    expect([...tagsIn(test, 'test')].sort()).toEqual([
      'D1',
      'D2',
      'D69',
      'F0-acceptance',
      'F1-acceptance',
    ]);
    expect([...tagsIn('Steps: [D4]\nCovers: [D4] [F2-acceptance]', 'qa')].sort()).toEqual([
      'D4',
      'F2-acceptance',
    ]);
  });

  it('[D58] fails an untagged item of a milestone reached, and lists later ones as not built yet', () => {
    const report = checkTrace({
      decisions: ['D1', 'D2', 'D4'],
      flows: ['F0', 'F2'],
      exempt: exemptions('- **D2** — a choice of build tool; the build is the check.'),
      milestones,
      tags: new Set(['D1']),
    });
    expect(report.errors).toEqual(['F0-acceptance: no test or QA script carries it']);
    expect(report.untaggedLater).toBe(2);
    expect(report.progress).toEqual({ M1: { total: 2, tagged: 1 }, M2: { total: 2, tagged: 0 } });
  });

  it('[D58] fails a decision with neither a milestone nor an exemption, and an exemption without a reason', () => {
    const report = checkTrace({
      decisions: ['D1', 'D2', 'D4'],
      flows: [],
      exempt: exemptions('- **D4** — n/a'),
      milestones: { ...milestones, flows: {} },
      tags: new Set(['D1']),
    });
    expect(report.errors).toContain('D2: no milestone and no exemption');
    expect(report.errors).toContain('D4: an exemption needs a reason');
    expect(report.errors).toContain('D4: both exempt and given a milestone');
  });

  it('[D58] fails a milestone or exemption naming something that isn’t agreed', () => {
    const report = checkTrace({
      decisions: ['D1'],
      flows: ['F0'],
      exempt: exemptions('- **D9** — a decision that was replaced long ago.'),
      milestones: {
        ...milestones,
        decisions: { D1: 'M1', D7: 'M2' },
        flows: { F0: 'M1', F5: 'M2' },
      },
      tags: new Set(['D1', 'F0-acceptance']),
    });
    expect(report.errors).toEqual([
      'D9: exempt, but not an agreed decision',
      'D7: has a milestone, but not an agreed decision',
      'F5: has a milestone, but no acceptance item',
    ]);
  });
});
