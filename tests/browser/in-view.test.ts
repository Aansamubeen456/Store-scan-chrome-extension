// What the panel brings into view while the page around it is still loading (docs/DESIGN.md §10.5).
import { afterEach, describe, expect, it } from 'vitest';
import { bringIntoView } from '../../src/panel/in-view';

const block = (height: number): HTMLElement => {
  const element = document.createElement('div');
  element.style.height = `${height}px`;
  document.body.append(element);
  return element;
};
/** Two frames: the change of height is seen in the first. */
const drawn = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const isInView = (element: HTMLElement): boolean => {
  const { top, bottom } = element.getBoundingClientRect();
  return top >= 0 && bottom <= innerHeight;
};

afterEach(() => {
  window.dispatchEvent(new Event('pointerdown'));
  document.body.replaceChildren();
  scrollTo(0, 0);
});

describe('bringing something into view', () => {
  it('[F12] follows a page that is still loading, above it and below it', async () => {
    const above = block(100);
    const result = block(40);
    bringIntoView(result);
    await drawn();
    expect(isInView(result)).toBe(true);
    above.style.height = `${innerHeight * 3}px`;
    await drawn();
    expect(isInView(result)).toBe(true);
    // Now there is room to put it in the middle.
    block(innerHeight * 2);
    await drawn();
    const { top, bottom } = result.getBoundingClientRect();
    expect(Math.abs((top + bottom) / 2 - innerHeight / 2)).toBeLessThan(2);
  });

  it('[F12] leaves the page alone once the user has done something', async () => {
    const above = block(innerHeight * 2);
    const result = block(40);
    block(innerHeight * 2);
    bringIntoView(result);
    await drawn();
    window.dispatchEvent(new WheelEvent('wheel'));
    scrollTo(0, 0);
    above.style.height = `${innerHeight * 3}px`;
    await drawn();
    expect(scrollY).toBe(0);
  });
});
