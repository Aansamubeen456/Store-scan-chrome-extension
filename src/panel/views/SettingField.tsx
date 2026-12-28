// One setting on the Settings screen, made from F14's table (docs/DESIGN.md §12.1): its kind says which
// control it gets, and a value that is less careful than the default says so beside it.
import { useState, type ReactNode } from 'react';
import { writeSetting } from '../../app/settings';
import {
  defaultsOf,
  SETTINGS,
  settingChanges,
  type SettingKey,
  type Settings,
} from '../../core/settings/schema';
import { STRINGS } from '../../shared/strings';
import { HINTS, LABELS, OPTION_NAMES, riskOf } from '../setting-words';
import {
  SettingCheck,
  SettingColour,
  SettingNumber,
  SettingSelect,
  TargetCurrency,
  TemplateField,
} from './SettingSelect';

const { settings: S, images: I, pageImages: P } = STRINGS;

/** Whether the value is a safety choice changed from its default (F14). */
const isRisky = (key: SettingKey, settings: Settings): boolean =>
  settingChanges({ ...settings, ...defaultsOf([key]) }, { [key]: settings[key] }).some(
    ({ riskier }) => riskier,
  );

export function SettingField({ name, settings }: { name: SettingKey; settings: Settings }) {
  const [failed, setFailed] = useState(false);
  const setting = SETTINGS[name];
  const value = settings[name];
  const label = LABELS[name];
  const hint = HINTS[name];
  const save = (next: Settings[SettingKey]): Promise<void> => {
    setFailed(false);
    return writeSetting(name, next).catch(() => setFailed(true));
  };

  let field: ReactNode;
  /** Those that show their hint themselves. */
  let hinted = false;
  if (name === 'targetCurrency') {
    field = <TargetCurrency value={settings.targetCurrency} />;
    hinted = true;
  } else if (name === 'nameTemplate' || name === 'pageNameTemplate') {
    const help = name === 'nameTemplate' ? I.templateHint : P.templateHint;
    field = (
      <TemplateField
        setting={name}
        label={label}
        value={settings[name]}
        help={`${S.hints.template} ${help}`}
      />
    );
  } else if (name === 'jpegBackground') {
    field = (
      <SettingColour
        label={label}
        value={settings.jpegBackground}
        hint={I.backgroundHint}
        onPick={save}
      />
    );
    hinted = true;
  } else if (setting.kind === 'int') {
    field = (
      <SettingNumber
        label={label}
        value={value as number}
        min={name === 'imageMaxSide' ? 1 : setting.min}
        max={setting.max}
        empty={{
          value: setting.default,
          ...(name === 'imageMaxSide' ? { text: I.fullSize } : {}),
        }}
        hint={hint}
        onPick={save}
      />
    );
    hinted = true;
  } else if (setting.kind === 'choice') {
    field = (
      <SettingSelect
        label={label}
        value={value as string}
        options={setting.options as readonly string[]}
        names={
          (OPTION_NAMES as Readonly<Record<string, Readonly<Record<string, string>>>>)[name] ?? {}
        }
        onPick={(next) => save(next as Settings[SettingKey])}
      />
    );
  } else {
    field = (
      <div className="settings__check">
        <SettingCheck label={label} value={value as boolean} onPick={save} />
      </div>
    );
  }
  return (
    <>
      {field}
      {hint === undefined || hinted ? null : <p className="panel__muted">{hint}</p>}
      {isRisky(name, settings) ? (
        <p className="notice settings__risk">{S.riskNow(riskOf(name))}</p>
      ) : null}
      {failed ? <p role="status">{S.failed}</p> : null}
    </>
  );
}
