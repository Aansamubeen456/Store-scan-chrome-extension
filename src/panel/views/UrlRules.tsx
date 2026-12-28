// The user's URL rules, in the save dialog of a page's images (SRS F10 "URL rules (originals)"; docs/
// DESIGN.md §11.4): the list with what each one changes here, and a form that shows what a rule makes of
// the chosen images before it is saved. Only "Try it on one image" asks for anything.
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type { PageImages, PageScan, TriedImage } from '../../app/page-images';
import { changeUrlRules, type RulesTried } from '../../app/url-rules';
import { TYPE_NAMES } from '../../core/images/type';
import {
  isPattern,
  nameOfRule,
  siteIn,
  type PageRules,
  type RulePlace,
  type UrlRule,
} from '../../core/images/url-rules';
import {
  SELECTOR_MAX,
  URL_RULE_CHARS_MAX,
  URL_RULES_ACTIVE,
  URL_RULES_KEPT,
} from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { isSelector } from '../dom/selector';
import { useTriedRules } from '../lists';
import { usePageImagesView, type RuleDraft } from '../pageImagesView';

const U = STRINGS.urlRules;
const PLACES: readonly RuleDraft['place'][] = ['here', 'sites', 'selector'];
const EXAMPLES = 3;

const siteOf = (scan: PageScan): string => siteIn(scan.origin) ?? '';

const newDraft = (name: string): RuleDraft => ({
  id: crypto.randomUUID(),
  name,
  find: '',
  replace: '',
  place: 'here',
  sites: '',
  selector: '',
});

function draftOf(rule: UrlRule, site: string): RuleDraft {
  const { id, find, replace, where } = rule;
  const about = { id, name: rule.name, find, replace };
  if (where.by === 'selector') {
    return { ...about, place: 'selector', sites: '', selector: where.selector };
  }
  const here = where.sites.length === 1 && where.sites[0] === site;
  const sites = where.sites.join('\n');
  return { ...about, place: here ? 'here' : 'sites', sites, selector: '' };
}

/** Where a draft is for, or what is wrong with that. */
function placeOf({ place, sites, selector }: RuleDraft, site: string): RulePlace | string {
  if (place === 'here') return { by: 'sites', sites: [site] };
  if (place === 'selector') {
    const text = selector.trim();
    return isSelector(text) ? { by: 'selector', selector: text } : U.badSelector;
  }
  const typed = sites.split(/[\s,]+/).filter((one) => one !== '');
  const known = typed.flatMap((one) => siteIn(one) ?? []);
  return known.length === 0 ? U.noSites : { by: 'sites', sites: [...new Set(known)] };
}

const sizeOf = (size: { width: number; height: number } | null): string =>
  size === null ? '' : STRINGS.pageImages.size(size.width, size.height);

/** One request, to see whether the new address has an image at all. */
function TryOne({
  pages,
  scan,
  from,
  to,
}: {
  pages: PageImages;
  scan: PageScan;
  from: string;
  to: string;
}) {
  const [found, setFound] = useState<TriedImage | 'fails' | 'trying' | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  if (!pages.canRead({ url: to }, scan.origin)) return <p className="panel__muted">{U.noAccess}</p>;
  const known = scan.images.find(({ url }) => url === from);
  const was =
    known?.width === undefined || known.height === undefined
      ? null
      : { width: known.width, height: known.height };
  const tryIt = (): void => {
    const now = new AbortController();
    stop.current = now;
    setFound('trying');
    void pages.tryAddress(to, scan.origin, now.signal).then(
      (image) => {
        if (!now.signal.aborted) setFound(image ?? 'fails');
      },
      () => {
        if (!now.signal.aborted) setFound('fails');
      },
    );
  };
  return (
    <>
      <p>
        <button type="button" disabled={found === 'trying'} onClick={tryIt}>
          {U.tryIt}
        </button>
      </p>
      <p role="status">
        {found === null
          ? ''
          : found === 'trying'
            ? U.trying
            : found === 'fails'
              ? U.fails
              : `${U.works(TYPE_NAMES[found.type], sizeOf(found.size), found.bytes)}${
                  was === null ? '' : ` ${U.was(sizeOf(was))}`
                }`}
      </p>
    </>
  );
}

function RuleForm({
  pages,
  scan,
  addresses,
  rule,
  name,
  draft,
  onDraft,
}: {
  pages: PageImages;
  scan: PageScan;
  addresses: readonly string[];
  /** Null for a new one, which is called `name` until the user says otherwise. */
  rule: UrlRule | null;
  name: string;
  draft: RuleDraft;
  /** Null when the form is done with. */
  onDraft(draft: RuleDraft | null): void;
}) {
  const site = siteOf(scan);
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState(false);
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const { find, replace } = draft;
  const valid = isPattern(find);
  const trying = useMemo(
    (): UrlRule[] | null =>
      valid
        ? [
            {
              id: draft.id,
              name: '',
              find,
              replace,
              on: true,
              where: { by: 'sites', sites: [site] },
            },
          ]
        : null,
    [draft.id, find, replace, valid, site],
  );
  const tried = useTriedRules(addresses, trying, true);
  const slow = tried !== null && tried.tooSlow.length > 0;
  const changed = [...(tried?.made ?? [])];
  const refused = tried?.refused.get(draft.id) ?? 0;
  const place = placeOf(draft, site);
  const wrongPlace = asked && typeof place === 'string' ? place : null;
  const wrongFind = !valid && (asked || find !== '');
  const [example] = changed;
  const set = (change: Partial<RuleDraft>): void => onDraft({ ...draft, ...change });

  const save = (event: FormEvent): void => {
    event.preventDefault();
    setAsked(true);
    if (!valid || slow || tried === null || typeof place === 'string') return;
    const next: UrlRule = {
      id: draft.id,
      name: nameOfRule(draft.name) || name,
      find,
      replace,
      // One switched off by itself is used again once it was made better.
      on: rule === null || rule.tooSlow === true ? true : rule.on,
      where: place,
    };
    setFailed(false);
    void changeUrlRules((rules) =>
      rules.some((one) => one.id === next.id)
        ? rules.map((one) => (one.id === next.id ? next : one))
        : [...rules, next],
    ).then(
      () => onDraft(null),
      () => setFailed(true),
    );
  };

  return (
    <form
      className="rules__form"
      aria-label={rule === null ? U.newRule : U.changeRule}
      onSubmit={save}
      noValidate
    >
      <h4 className="browse__subheading">{rule === null ? U.newRule : U.changeRule}</h4>
      <label className="browse__field">
        {U.name}
        <input
          type="text"
          value={draft.name}
          maxLength={60}
          onChange={(event) => set({ name: event.target.value })}
        />
      </label>
      <label className="browse__field">
        {U.find}
        <input
          ref={first}
          type="text"
          value={find}
          maxLength={URL_RULE_CHARS_MAX}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={wrongFind || slow}
          aria-describedby={`${id}-hint${wrongFind || slow ? ` ${id}-wrong` : ''}`}
          onChange={(event) => set({ find: event.target.value })}
        />
      </label>
      {wrongFind || slow ? (
        <p id={`${id}-wrong`} className="browse__invalid" role="alert">
          {slow ? U.slow : U.badPattern}
        </p>
      ) : null}
      <label className="browse__field">
        {U.replace}
        <input
          type="text"
          value={replace}
          maxLength={URL_RULE_CHARS_MAX}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => set({ replace: event.target.value })}
        />
      </label>
      <p id={`${id}-hint`} className="panel__muted">
        {U.patternHint}
      </p>
      <label className="browse__field">
        {U.where}
        <select
          value={draft.place}
          onChange={(event) =>
            set({ place: PLACES.find((one) => one === event.target.value) ?? 'here' })
          }
        >
          {PLACES.map((one) => (
            <option key={one} value={one}>
              {one === 'here' ? U.places.here(site) : U.places[one]}
            </option>
          ))}
        </select>
      </label>
      {draft.place === 'sites' ? (
        <>
          <label className="browse__field">
            {U.sites}
            <textarea
              rows={3}
              value={draft.sites}
              spellCheck={false}
              aria-invalid={wrongPlace !== null}
              aria-describedby={`${id}-sites${wrongPlace === null ? '' : ` ${id}-place`}`}
              onChange={(event) => set({ sites: event.target.value })}
            />
          </label>
          <p id={`${id}-sites`} className="panel__muted">
            {U.sitesHint}
          </p>
        </>
      ) : null}
      {draft.place === 'selector' ? (
        <label className="browse__field">
          {U.selector}
          <input
            type="text"
            value={draft.selector}
            maxLength={SELECTOR_MAX}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={wrongPlace !== null}
            aria-describedby={wrongPlace === null ? undefined : `${id}-place`}
            onChange={(event) => set({ selector: event.target.value })}
          />
        </label>
      ) : null}
      {wrongPlace === null ? null : (
        <p id={`${id}-place`} className="browse__invalid" role="alert">
          {wrongPlace}
        </p>
      )}
      <h5 className="browse__subheading">{U.preview}</h5>
      <p role="status">
        {!valid || slow
          ? ''
          : tried === null
            ? U.checking
            : changed.length === 0
              ? U.previewNone
              : U.changes(changed.length, addresses.length)}
      </p>
      {refused === 0 || slow ? null : <p>{U.refusedSome(refused)}</p>}
      {changed.length === 0 || slow ? null : (
        <ul className="panel__list">
          {changed.slice(0, EXAMPLES).map(([from, { url }]) => (
            <li key={from} className="found__page">
              {U.before}: {from}
              <br />
              {U.after}: {url}
            </li>
          ))}
        </ul>
      )}
      {example === undefined || slow ? null : (
        <TryOne
          key={example[1].url}
          pages={pages}
          scan={scan}
          from={example[0]}
          to={example[1].url}
        />
      )}
      <div className="browse__selection">
        <button type="submit" disabled={!valid || slow || tried === null}>
          {U.save}
        </button>
        <button type="button" onClick={() => onDraft(null)}>
          {U.cancel}
        </button>
      </div>
      {failed ? <p role="alert">{U.saveFailed}</p> : null}
    </form>
  );
}

/** What a rule does here, or why it does nothing. */
function factsOf(
  { id, on, tooSlow }: UrlRule,
  pageRules: PageRules | null,
  tried: RulesTried | null,
  of: number,
): string {
  if (tooSlow === true) return U.tooSlow;
  if (pageRules === null) return U.checking;
  if (!pageRules.here.has(id)) return U.notHere;
  if (!on) return U.off;
  if (pageRules.over.some((rule) => rule.id === id)) return U.over(URL_RULES_ACTIVE);
  if (tried === null) return U.checking;
  const n = [...tried.made.values()].filter((rewrite) => rewrite.id === id).length;
  const refused = tried.refused.get(id) ?? 0;
  return [U.changes(n, of), ...(refused === 0 ? [] : [U.refusedSome(refused)])].join(' · ');
}

export function UrlRules({
  pages,
  scan,
  addresses,
  rules,
  pageRules,
  tried,
}: {
  pages: PageImages;
  scan: PageScan;
  /** Of the images chosen, those a rule may change. */
  addresses: readonly string[];
  rules: UrlRule[] | null;
  pageRules: PageRules | null;
  tried: RulesTried | null;
}) {
  const [{ rulesOpen, draft }, setView] = usePageImagesView(scan.tabId);
  const editing = draft !== null;
  const add = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) add.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  if (rules === null) return null;
  const full = rules.length >= URL_RULES_KEPT;
  const edited = rules.find(({ id }) => id === draft?.id) ?? null;
  const next = U.unnamed(rules.length + 1);
  const nameOf = (rule: UrlRule, at: number): string =>
    rule.name === '' ? U.unnamed(at + 1) : rule.name;
  return (
    <details
      className="browse__filters"
      open={rulesOpen}
      onToggle={(event) => setView({ rulesOpen: event.currentTarget.open })}
    >
      <summary>{U.summary(pageRules?.used.length ?? 0)}</summary>
      <p className="panel__muted">{U.intro}</p>
      {rules.length === 0 ? (
        <p>{U.none}</p>
      ) : (
        <ul className="rules" aria-label={U.list}>
          {rules.map((rule, at) => {
            const { id, on } = rule;
            const name = nameOf(rule, at);
            return (
              <li key={id} className="rules__row">
                <label>
                  <input
                    type="checkbox"
                    aria-label={U.turnOn(name)}
                    checked={on}
                    disabled={rule.tooSlow === true}
                    onChange={(event) => {
                      const next = event.target.checked;
                      void changeUrlRules((now) =>
                        now.map((one) => (one.id === id ? { ...one, on: next } : one)),
                      );
                    }}
                  />{' '}
                  {name}
                </label>
                <span className="panel__muted">
                  {factsOf(rule, pageRules, tried, addresses.length)}
                </span>
                <span className="browse__selection">
                  <button
                    type="button"
                    aria-label={U.edit(name)}
                    onClick={() => setView({ draft: draftOf(rule, siteOf(scan)) })}
                  >
                    {U.editShort}
                  </button>
                  <button
                    type="button"
                    aria-label={U.remove(name)}
                    onClick={() => {
                      if (draft?.id === id) setView({ draft: null });
                      void changeUrlRules((now) => now.filter((one) => one.id !== id));
                      add.current?.focus();
                    }}
                  >
                    {U.removeShort}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p>
        <button
          type="button"
          ref={add}
          disabled={full || editing}
          onClick={() => setView({ draft: newDraft(next) })}
        >
          {U.add}
        </button>
      </p>
      {full ? <p className="panel__muted">{U.full(URL_RULES_KEPT)}</p> : null}
      {draft === null ? null : (
        <RuleForm
          key={draft.id}
          pages={pages}
          scan={scan}
          addresses={addresses}
          rule={edited}
          name={edited === null ? next : edited.name}
          draft={draft}
          onDraft={(changed) => setView({ draft: changed })}
        />
      )}
    </details>
  );
}
