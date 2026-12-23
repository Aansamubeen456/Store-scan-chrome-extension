// A setting shown where it is used, saved as soon as it changes (SRS F14): the export dialogs' own.
import { writeSetting } from '../../app/settings';
import { STRINGS } from '../../shared/strings';
import { useSetting } from '../settings';

const SEPARATORS = ['comma', 'semicolon'] as const;

/** One of a setting's choices, saved as soon as it is made. */
export function SettingSelect<T extends string>({
  label,
  value,
  options,
  names,
  onPick,
}: {
  label: string;
  value: T;
  options: readonly T[];
  names: Readonly<Record<T, string>>;
  onPick: (value: T) => Promise<unknown>;
}) {
  return (
    <label className="browse__field">
      {label}
      <select
        value={value}
        onChange={(event) => {
          const next = options.find((one) => one === event.target.value);
          if (next !== undefined) void onPick(next);
        }}
      >
        {options.map((one) => (
          <option key={one} value={one}>
            {names[one]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** What goes between a spreadsheet CSV's columns (F8, F14). */
export function SeparatorSelect() {
  const separator = useSetting('analysisSeparator');
  if (separator === null) return null;
  return (
    <SettingSelect
      label={STRINGS.export.separator}
      value={separator}
      options={SEPARATORS}
      names={STRINGS.export.separators}
      onPick={(next) => writeSetting('analysisSeparator', next)}
    />
  );
}
