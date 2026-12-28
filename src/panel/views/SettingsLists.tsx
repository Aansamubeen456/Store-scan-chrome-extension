// The lists kept beside the settings (SRS F10, F14): the user's URL rules, to switch or delete — adding
// one needs a page's images to try it on — and the CSS selectors used before.
import { useRef } from 'react';
import { forgetSelectors } from '../../app/lists';
import { changeUrlRules } from '../../app/url-rules';
import type { UrlRule } from '../../core/images/url-rules';
import { STRINGS } from '../../shared/strings';
import { useUrlRules, useUsedSelectors } from '../lists';

const { settings: S, urlRules: U } = STRINGS;

export const whereOf = ({ where }: UrlRule): string =>
  where.by === 'sites'
    ? S.rules.where(where.sites.join(', '))
    : S.rules.whereSelector(where.selector);

export function SavedRules() {
  const rules = useUrlRules();
  const all = useRef<HTMLDivElement>(null);
  if (rules === null) return null;
  return (
    <div ref={all} role="group" aria-label={U.list} tabIndex={-1}>
      <h4 className="browse__subheading">{U.list}</h4>
      {rules.length === 0 ? (
        <p>{U.none}</p>
      ) : (
        <ul className="rules">
          {rules.map((rule, at) => {
            const name = rule.name === '' ? U.unnamed(at + 1) : rule.name;
            return (
              <li key={rule.id} className="rules__row">
                <label>
                  <input
                    type="checkbox"
                    aria-label={U.turnOn(name)}
                    checked={rule.on}
                    disabled={rule.tooSlow === true}
                    onChange={(event) => {
                      const on = event.target.checked;
                      void changeUrlRules((now) =>
                        now.map((one) => (one.id === rule.id ? { ...one, on } : one)),
                      );
                    }}
                  />{' '}
                  {name}
                </label>
                <span className="panel__muted">
                  {rule.tooSlow === true ? U.tooSlow : whereOf(rule)}
                </span>
                <span>
                  <button
                    type="button"
                    aria-label={U.remove(name)}
                    onClick={() => {
                      // The button goes with its rule: the keyboard's place stays in this list.
                      all.current?.focus();
                      void changeUrlRules((now) => now.filter(({ id }) => id !== rule.id));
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
      <p className="panel__muted">{S.rules.add}</p>
    </div>
  );
}

export function UsedSelectors() {
  const used = useUsedSelectors();
  if (used === null) return null;
  return (
    <>
      <p role="status">{S.selectors.count(used.length)}</p>
      {/* Never disabled: that would take the keyboard's place away. */}
      <button
        type="button"
        aria-disabled={used.length === 0}
        onClick={() => void forgetSelectors()}
      >
        {STRINGS.pageImages.forgetSelectors}
      </button>
    </>
  );
}
