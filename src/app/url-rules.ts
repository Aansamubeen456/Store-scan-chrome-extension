// The user's URL rules at work (SRS F10; docs/DESIGN.md §4.5, §11.4, §12.1): saved and followed like the
// settings, and tried on addresses in a worker of their own. A rule that doesn't finish in time takes
// its worker with it and is switched off: JavaScript has no other way to stop a pattern.
import { Budget } from '../core/images/budget';
import {
  readRules,
  type RegexAnswer,
  type RegexRequest,
  type Rewrite,
  type Rewritten,
  type UrlRule,
} from '../core/images/url-rules';
import { REGEX_BATCH, REGEX_BATCH_MS, REGEX_ONE_MS } from '../shared/limits';
import { changeList, changeListAnd, followList, readList } from './lists';

const LIST = 'urlRules';

export const readUrlRules = async (): Promise<UrlRule[]> => readRules(await readList(LIST));

export const changeUrlRules = (change: (rules: UrlRule[]) => UrlRule[]): Promise<void> =>
  changeList(LIST, (value) => readRules(change(readRules(value))));

/** The rules with the settings of the same file (F14). */
export const changeUrlRulesAnd = (
  settings: Readonly<Record<string, unknown>>,
  change: (rules: UrlRule[]) => UrlRule[],
): Promise<void> => changeListAnd(settings, LIST, (value) => readRules(change(readRules(value))));

export const followUrlRules = (onChange: (rules: UrlRule[]) => void): (() => void) =>
  followList(LIST, (value) => onChange(readRules(value)));

/** Says why a rule is off the next time the user looks at it (F10). */
export const switchOffSlow = (ids: readonly string[]): Promise<void> =>
  changeUrlRules((rules) =>
    rules.map((rule) => (ids.includes(rule.id) ? { ...rule, on: false, tooSlow: true } : rule)),
  );

export interface RulesTried {
  /** By the page's own address. */
  made: Map<string, Rewrite>;
  /** By the rule's id: results that weren't web addresses. */
  refused: Map<string, number>;
  /** Rules that didn't finish in time: nothing they made counts. */
  tooSlow: string[];
}

const startRegexWorker = (): Worker =>
  new Worker(new URL('../workers/regex.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-regex',
  });

/** One worker at a time in the panel (D34). */
const turns = new Budget(1);
/** A panel that is busy itself may be late to hear an answer that came in time. */
const GRACE_MS = 50;

/** `too-slow`: out of time, or the worker died of it. Null when `signal` ended it. */
function ask(
  worker: Worker,
  request: RegexRequest,
  signal: AbortSignal,
): Promise<Rewritten | 'too-slow' | null> {
  return new Promise((resolve) => {
    const ended = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (answer: Rewritten | 'too-slow' | null): void => {
      clearTimeout(timer);
      ended.abort();
      resolve(answer);
    };
    const until = { signal: ended.signal };
    const limit = request.urls.length === 1 ? REGEX_ONE_MS : REGEX_BATCH_MS;
    worker.addEventListener(
      'message',
      ({ data }) => {
        const answer = data as RegexAnswer;
        if (answer.kind === 'done') return end(answer);
        timer = setTimeout(() => {
          timer = setTimeout(() => end('too-slow'), GRACE_MS);
        }, limit);
      },
      until,
    );
    worker.addEventListener('error', () => end('too-slow'), until);
    worker.addEventListener('messageerror', () => end('too-slow'), until);
    signal.addEventListener('abort', () => end(null), until);
    if (signal.aborted) return end(null);
    worker.postMessage(request);
  });
}

/**
 * Tries the rules on the addresses, in their order: the first that changes an address is the one for
 * it. Nothing is requested. Null when `signal` ended it.
 */
export async function tryRules(
  urls: readonly string[],
  rules: readonly Pick<UrlRule, 'id' | 'name' | 'find' | 'replace'>[],
  signal: AbortSignal,
  startWorker: () => Worker = startRegexWorker,
): Promise<RulesTried | null> {
  const tried: RulesTried = { made: new Map(), refused: new Map(), tooSlow: [] };
  if (urls.length === 0 || rules.length === 0) return tried;
  const turn = await turns.take(1, signal);
  if (turn === null) return null;
  let worker: Worker | null = null;
  try {
    for (const { id, name, find, replace } of rules) {
      const left = [...new Set(urls)].filter((url) => !tried.made.has(url));
      const made = new Map<string, Rewrite>();
      let refused = 0;
      let slow = false;
      for (let at = 0; at < left.length && !slow; at += REGEX_BATCH) {
        const some = left.slice(at, at + REGEX_BATCH);
        worker ??= startWorker();
        const answer = await ask(worker, { find, replace, urls: some }, signal);
        if (answer === null) return null;
        if (answer === 'too-slow') {
          slow = true;
          worker.terminate();
          worker = null;
          continue;
        }
        refused += answer.refused;
        for (const [n, url] of some.entries()) {
          const next = answer.made[n];
          if (typeof next === 'string') made.set(url, { url: next, id, name });
        }
      }
      if (slow) {
        tried.tooSlow.push(id);
        continue;
      }
      if (refused > 0) tried.refused.set(id, refused);
      for (const [url, rewrite] of made) tried.made.set(url, rewrite);
    }
    return tried;
  } finally {
    worker?.terminate();
    turn.release();
  }
}
