// The panel's own colours (docs/DESIGN.md §12.5): every pair it uses can be told apart, in light and in
// dark (WCAG 2.1 AA: 4.5 to 1 for text, 3 to 1 for the edges of controls and for signs). axe checks the
// text the panel shows in the end-to-end tests; it can't see an edge, nor a colour no test shows.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/panel/panel.css', 'utf8');
const TOKENS = new Map(
  [...css.matchAll(/^ {2}--([a-z-]+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\);/gm)].map(
    ([, name = '', light = '', dark = '']) => [name, { light, dark }],
  ),
);

function brightness(colour: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((at) => Number.parseInt(colour.slice(at, at + 2), 16) / 255)
    .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: string, other: string, scheme: 'light' | 'dark'): number {
  const [low = 0, high = 0] = [one, other]
    .map((name) => {
      const token = TOKENS.get(name);
      if (token === undefined) throw new Error(`panel.css has no --${name}`);
      return brightness(token[scheme]);
    })
    .sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

const TEXT = [
  ...['page', 'bg', 'sunk', 'tint'].flatMap((ground) => [
    ['text', ground],
    ['text-muted', ground],
    ['accent', ground],
  ]),
  ['on-fill', 'fill'],
  ['on-fill', 'fill-over'],
  ['good', 'good-tint'],
  ['good', 'bg'],
  ['good', 'sunk'],
  ['warn', 'warn-tint'],
  ['warn', 'bg'],
] as const;
const EDGES = [
  ['edge', 'bg'],
  ['edge', 'page'],
  ['fill', 'bg'],
  ['accent', 'page'],
  ['focus', 'bg'],
  ['focus', 'page'],
] as const;

describe('[D90] [D60] the panel’s colours', () => {
  it.each(['light', 'dark'] as const)('can be told apart in %s', (scheme) => {
    const weak = [
      ...TEXT.map((pair) => ({ pair, least: 4.5 })),
      ...EDGES.map((pair) => ({ pair, least: 3 })),
    ]
      .map(({ pair: [one = '', other = ''], least }) => ({
        pair: `${one} on ${other}`,
        is: Math.round(contrast(one, other, scheme) * 100) / 100,
        least,
      }))
      .filter(({ is, least }) => is < least);
    expect(weak).toEqual([]);
  });
});
