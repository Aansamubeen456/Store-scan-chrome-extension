// URL rules at work (SRS F10; docs/DESIGN.md §4.5, §11.4; D34): the real worker, and the clock that ends
// a pattern which doesn't. Chrome's storage is a stand-in.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeList,
  followUsedSelectors,
  forgetSelectors,
  noteSelector,
  readUsedSelectors,
} from '../../src/app/lists';
import {
  changeUrlRules,
  followUrlRules,
  readUrlRules,
  switchOffSlow,
  tryRules,
} from '../../src/app/url-rules';
import type { UrlRule } from '../../src/core/images/url-rules';
import { REGEX_BATCH } from '../../src/shared/limits';

const rule = (id: string, find: string, replace = ''): UrlRule => ({
  id,
  name: id,
  find,
  replace,
  on: true,
  where: { by: 'sites', sites: ['page.test'] },
});
/** Tries every way of splitting a row of letters before it gives up: longer than anybody lives. */
const ENDLESS = '(a+)+$';
const LONG = `https://page.test/${'a'.repeat(60)}.png`;
const at = (name: string): string => `https://page.test/${name}`;
const { signal } = new AbortController();

/** The app's own worker, counted. */
function counted() {
  const started: Worker[] = [];
  const ended = vi.fn();
  const start = (): Worker => {
    const worker = new Worker(new URL('../../src/workers/regex.worker.ts', import.meta.url), {
      type: 'module',
    });
    const terminate = worker.terminate.bind(worker);
    worker.terminate = () => {
      ended();
      terminate();
    };
    started.push(worker);
    return worker;
  };
  return { started, ended, start };
}

describe('trying rules on addresses', () => {
  it('[F10] the first rule that changes an address is the one for it', async () => {
    const { start, started, ended } = counted();
    const tried = await tryRules(
      [at('a-1x1.png'), at('b-1x1.png'), at('c.png'), at('a-1x1.png')],
      [rule('first', '/a-1x1', '/A'), rule('second', '-1x1'), rule('bad', '^https:', 'ftp:')],
      signal,
      start,
    );
    expect(Object.fromEntries(tried?.made ?? [])).toEqual({
      [at('a-1x1.png')]: { url: at('A.png'), id: 'first', name: 'first' },
      [at('b-1x1.png')]: { url: at('b.png'), id: 'second', name: 'second' },
    });
    expect([...(tried?.refused ?? [])]).toEqual([['bad', 1]]);
    expect(tried?.tooSlow).toEqual([]);
    expect(started).toHaveLength(1);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('[F10] [D34] a pattern that never ends is stopped, and the next rule still gets its turn', async () => {
    const { start, started, ended } = counted();
    const began = performance.now();
    const tried = await tryRules(
      [LONG, at('b-1x1.png')],
      [rule('endless', ENDLESS), rule('fine', '-1x1')],
      signal,
      start,
    );
    expect(performance.now() - began).toBeLessThan(5_000);
    expect(tried?.tooSlow).toEqual(['endless']);
    expect([...(tried?.made.values() ?? [])]).toEqual([
      { url: at('b.png'), id: 'fine', name: 'fine' },
    ]);
    expect(started).toHaveLength(2);
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it('[F10] nothing a rule made counts once it was too slow, however much of it was done', async () => {
    const many = Array.from({ length: REGEX_BATCH }, (_, n) => at(`${n}-1x1.png`));
    const tried = await tryRules([...many, LONG], [rule('late', `-1x1|${ENDLESS}`)], signal);
    expect(tried?.tooSlow).toEqual(['late']);
    expect(tried?.made.size).toBe(0);
    // A single address has less time, and thousands of simple ones are no trouble.
    const one = await tryRules([LONG], [rule('endless', ENDLESS)], signal);
    expect(one?.tooSlow).toEqual(['endless']);
    const all = Array.from({ length: 5_000 }, (_, n) => at(`${n}-1x1.png`));
    expect((await tryRules(all, [rule('fine', '-1x1')], signal))?.made.size).toBe(5_000);
  });

  it('[F10] called off at once, also while another is at it; without rules nothing is started', async () => {
    const { start, started, ended } = counted();
    const stop = new AbortController();
    const first = tryRules([LONG], [rule('endless', ENDLESS)], stop.signal, start);
    const waiting = new AbortController();
    const second = tryRules([LONG], [rule('fine', 'png')], waiting.signal, start);
    await vi.waitFor(() => expect(started).toHaveLength(1));
    waiting.abort();
    expect(await second).toBeNull();
    stop.abort();
    expect(await first).toBeNull();
    expect(started).toHaveLength(1);
    expect(ended).toHaveBeenCalledTimes(1);
    expect((await tryRules([], [rule('fine', 'png')], signal, start))?.made.size).toBe(0);
    expect((await tryRules([LONG], [], signal, start))?.made.size).toBe(0);
    expect(started).toHaveLength(1);
  });

  it('[F10] a worker that dies counts as too slow: the rule is off, not the panel', async () => {
    const broken = (): Worker =>
      new Worker(URL.createObjectURL(new Blob(['throw new Error("no")'])), { type: 'module' });
    const tried = await tryRules([LONG], [rule('any', 'png')], signal, broken);
    expect(tried?.tooSlow).toEqual(['any']);
  });
});

describe('the lists kept beside the settings', () => {
  const stored = new Map<string, unknown>();
  type Changes = Record<string, { newValue?: unknown }>;
  const listeners = new Set<(changes: Changes, area: string) => void>();
  beforeEach(() => {
    stored.clear();
    listeners.clear();
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: (key: string) => Promise.resolve(stored.has(key) ? { [key]: stored.get(key) } : {}),
          set: (items: Record<string, unknown>) => {
            const changes: Changes = {};
            for (const [key, value] of Object.entries(items)) {
              stored.set(key, structuredClone(value));
              changes[key] = { newValue: value };
            }
            for (const listener of listeners) listener(changes, 'local');
            return Promise.resolve();
          },
        },
        onChanged: {
          addListener: (listener: (changes: Changes, area: string) => void) =>
            void listeners.add(listener),
          removeListener: (listener: (changes: Changes, area: string) => void) =>
            void listeners.delete(listener),
        },
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('[F10] [F14] two windows that change the rules at once undo nothing of each other’s', async () => {
    const heard: string[][] = [];
    const stop = followUrlRules((rules) => heard.push(rules.map(({ id }) => id)));
    expect(await readUrlRules()).toEqual([]);
    await Promise.all(
      ['a', 'b', 'c'].map((id) => changeUrlRules((rules) => [...rules, rule(id, 'x')])),
    );
    expect(await readUrlRules()).toEqual([rule('a', 'x'), rule('b', 'x'), rule('c', 'x')]);
    expect(heard.at(-1)).toEqual(['a', 'b', 'c']);
    // One of what was stored is broken: the others are still there, and it goes with the next change.
    await changeList('urlRules', () => [rule('a', '('), rule('b', 'x')]);
    expect((await readUrlRules()).map(({ id }) => id)).toEqual(['b']);
    stop();
    expect(listeners.size).toBe(0);
  });

  it('[F10] a rule that was too slow is switched off for good, and says so', async () => {
    await changeUrlRules(() => [rule('a', 'x'), rule('b', 'x')]);
    await switchOffSlow(['a']);
    expect(await readUrlRules()).toEqual([
      { ...rule('a', 'x'), on: false, tooSlow: true },
      rule('b', 'x'),
    ]);
  });

  it('[F10] [F14] selectors are remembered, and forgotten when the user says so', async () => {
    const heard = vi.fn();
    followUsedSelectors(heard);
    await noteSelector('.a');
    await noteSelector('.b');
    await noteSelector('.a');
    expect(await readUsedSelectors()).toEqual(['.a', '.b']);
    expect(heard).toHaveBeenLastCalledWith(['.a', '.b']);
    await forgetSelectors();
    expect(await readUsedSelectors()).toEqual([]);
  });
});
