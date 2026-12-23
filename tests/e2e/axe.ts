// axe-core's check of a page against WCAG 2.1 A and AA (SRS B8; docs/DESIGN.md §13.9, D60).
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

const WCAG_21_A_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** axe's findings on the page as it is now, short enough to read in a failed test's output. */
export async function violations(page: Page) {
  const { violations: found } = await new AxeBuilder({ page }).withTags(WCAG_21_A_AA).analyze();
  return found.map(({ id, impact, help, nodes }) => ({
    id,
    impact,
    help,
    targets: nodes.map((node) => node.target.join(' ')),
  }));
}
