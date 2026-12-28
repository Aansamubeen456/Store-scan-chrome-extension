// Moving the settings to another computer and going back to the defaults (SRS F14; docs/DESIGN.md
// §12.1). Both say first what would change, the riskier changes on top, with the keyboard on Cancel.
import { useEffect, useId, useRef, useState } from 'react';
import { resetSettings } from '../../app/settings';
import { applySettings, openSettings, saveSettings } from '../../app/settings-file';
import { changesNothing, type ImportPlan } from '../../core/settings/file';
import {
  defaultsOf,
  SETTING_GROUPS,
  SETTING_KEYS,
  settingChanges,
  type SettingChange,
  type SettingGroup,
  type SettingKey,
  type Settings,
} from '../../core/settings/schema';
import { URL_RULES_KEPT } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { changeText } from '../setting-words';
import { whereOf } from './SettingsLists';

const S = STRINGS.settings;
const F = S.file;
const R = S.reset;

function PlanLines({ plan }: { plan: ImportPlan }) {
  const { settings, rules, unusable, over } = plan;
  return (
    <>
      {changesNothing(plan) ? (
        <p>{F.nothing}</p>
      ) : (
        <>
          <p>{F.question}</p>
          <ul className="panel__list">
            {[
              ...settings.filter(({ riskier }) => riskier).map(changeText),
              ...rules.map(({ rule, replaces }) =>
                F.rule(rule.name || rule.find, whereOf(rule), rule.on, replaces),
              ),
              ...settings.filter(({ riskier }) => !riskier).map(changeText),
            ].map((line, at) => (
              <li key={at}>{line}</li>
            ))}
          </ul>
        </>
      )}
      {unusable === 0 ? null : <p className="panel__muted">{F.unusable(unusable)}</p>}
      {over === 0 ? null : <p className="panel__muted">{F.over(over, URL_RULES_KEPT)}</p>}
    </>
  );
}

export function SettingsFile() {
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [note, setNote] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (plan !== null) cancel.current?.focus();
    else if (asked.current) open.current?.focus();
    asked.current = plan !== null;
  }, [plan]);

  const save = (): void => {
    setNote('');
    void saveSettings().then(
      (end) =>
        setNote(
          end.kind === 'saved'
            ? F.saved(end.name)
            : end.kind === 'cancelled'
              ? F.cancelled
              : F.saveFailed,
        ),
      () => setNote(F.saveFailed),
    );
  };
  const read = (chosen: File): void => {
    setNote('');
    void openSettings(chosen).then(
      (opened) => {
        if (opened.kind === 'plan') setPlan(opened.plan);
        else setNote(opened.kind === 'newer' ? F.newer : F.notSettings);
      },
      () => setNote(F.notSettings),
    );
  };
  const apply = (agreed: ImportPlan): void => {
    setPlan(null);
    void applySettings(agreed).then(
      () => setNote(F.applied),
      () => setNote(S.failed),
    );
  };

  return (
    <>
      <p className="panel__muted">{F.about}</p>
      {plan === null ? (
        <div className="browse__selection">
          <button type="button" onClick={save}>
            {F.save}
          </button>
          <button type="button" ref={open} onClick={() => file.current?.click()}>
            {F.open}
          </button>
        </div>
      ) : (
        <div role="group" aria-label={F.open}>
          <PlanLines plan={plan} />
          {changesNothing(plan) ? null : (
            <button type="button" onClick={() => apply(plan)}>
              {F.apply}
            </button>
          )}{' '}
          <button type="button" ref={cancel} onClick={() => setPlan(null)}>
            {F.cancel}
          </button>
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          const [chosen] = event.currentTarget.files ?? [];
          // The same file can be chosen again.
          event.currentTarget.value = '';
          if (chosen !== undefined) read(chosen);
        }}
      />
      <p role="status">{note}</p>
    </>
  );
}

type Scope = 'all' | SettingGroup;
const GROUPS = Object.keys(SETTING_GROUPS) as SettingGroup[];
const keysOf = (scope: Scope): readonly SettingKey[] =>
  scope === 'all' ? SETTING_KEYS : SETTING_GROUPS[scope];

export function ResetSettings({ settings }: { settings: Settings }) {
  const [scope, setScope] = useState<Scope>('all');
  /** What the user was shown: what is reset is that, whatever another window does meanwhile. */
  const [asked, setAsked] = useState<SettingChange[] | null>(null);
  const [note, setNote] = useState('');
  const about = useId();
  const ask = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const wasAsked = useRef(false);
  useEffect(() => {
    if (asked !== null) cancel.current?.focus();
    else if (wasAsked.current) ask.current?.focus();
    wasAsked.current = asked !== null;
  }, [asked]);

  const start = (): void => {
    const changes = settingChanges(settings, defaultsOf(keysOf(scope)));
    setNote(changes.length === 0 ? R.nothing : '');
    if (changes.length > 0) setAsked(changes);
  };
  const reset = (): void => {
    setAsked(null);
    void resetSettings(keysOf(scope)).then(
      () => setNote(R.done),
      () => setNote(S.failed),
    );
  };

  return (
    <>
      <label className="browse__field">
        {R.what}
        <select
          value={scope}
          disabled={asked !== null}
          onChange={(event) => {
            setNote('');
            setScope(GROUPS.find((one) => one === event.target.value) ?? 'all');
          }}
        >
          <option value="all">{R.all}</option>
          {GROUPS.map((one) => (
            <option key={one} value={one}>
              {S.groups[one]}
            </option>
          ))}
        </select>
      </label>
      <p id={about} className="panel__muted">
        {R.about}
      </p>
      {asked === null ? (
        <button type="button" ref={ask} aria-describedby={about} onClick={start}>
          {R.button}
        </button>
      ) : (
        <div role="group" aria-label={R.button}>
          <p>{R.question}</p>
          <ul className="panel__list">
            {asked.map((change) => (
              <li key={change.key}>{changeText(change)}</li>
            ))}
          </ul>
          <button type="button" onClick={reset}>
            {R.confirm}
          </button>{' '}
          <button type="button" ref={cancel} onClick={() => setAsked(null)}>
            {F.cancel}
          </button>
        </div>
      )}
      <p role="status">{note}</p>
    </>
  );
}
