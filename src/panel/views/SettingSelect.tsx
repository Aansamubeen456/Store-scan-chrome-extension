// A setting shown where it is used, saved as soon as it changes (SRS F14): the export dialogs' own.
import { useId, useState } from 'react';
import { writeSetting } from '../../app/settings';
import { SETTINGS } from '../../core/settings/schema';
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

/** An on/off setting: it follows the click at once, and other windows' changes when they come. */
export function SettingCheck({
  label,
  value,
  onPick,
}: {
  label: string;
  value: boolean;
  onPick: (value: boolean) => Promise<unknown>;
}) {
  const [saved, setSaved] = useState(value);
  const [shown, setShown] = useState(value);
  if (saved !== value) {
    setSaved(value);
    setShown(value);
  }
  return (
    <label>
      <input
        type="checkbox"
        checked={shown}
        onChange={(event) => {
          setShown(event.target.checked);
          void onPick(event.target.checked);
        }}
      />{' '}
      {label}
    </label>
  );
}

/**
 * A whole number, saved as it is typed and held to its setting's range; leaving the field shows the
 * number in use. `empty`: the number an empty field means, and the words that stand in it if that one
 * is shown as an empty field.
 */
export function SettingNumber({
  label,
  value,
  min,
  max,
  empty,
  hint,
  onPick,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  empty: { value: number; text?: string };
  hint?: string;
  onPick: (value: number) => Promise<unknown>;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const hintId = useId();
  const shown = empty.text !== undefined && value === empty.value ? '' : String(value);
  return (
    <>
      <label className="browse__field">
        {label}
        <input
          type="number"
          min={min}
          max={max}
          step={1}
          value={typed ?? shown}
          placeholder={empty.text}
          aria-describedby={hint === undefined ? undefined : hintId}
          onChange={(event) => {
            const next = event.target.value;
            setTyped(next);
            const number = Number(next);
            void onPick(next === '' ? empty.value : Math.min(max, Math.max(min, number)));
          }}
          onBlur={() => setTyped(null)}
        />
      </label>
      {hint === undefined ? null : (
        <p id={hintId} className="panel__muted">
          {hint}
        </p>
      )}
    </>
  );
}

/** A colour, as `#rrggbb`. */
export function SettingColour({
  label,
  value,
  hint,
  onPick,
}: {
  label: string;
  value: string;
  hint: string;
  onPick: (value: string) => Promise<unknown>;
}) {
  const hintId = useId();
  return (
    <>
      <label className="browse__field">
        {label}
        <input
          type="color"
          value={value}
          aria-describedby={hintId}
          onChange={(event) => void onPick(event.target.value)}
        />
      </label>
      <p id={hintId} className="panel__muted">
        {hint}
      </p>
    </>
  );
}

/** The target store's currency: none until it is three letters (F8, F14). */
export function TargetCurrency({ value }: { value: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label className="browse__field">
      {STRINGS.export.shopify.target}
      <input
        type="text"
        value={typed ?? value}
        maxLength={3}
        placeholder={STRINGS.export.shopify.targetHint}
        onChange={(event) => {
          const next = event.target.value.toUpperCase().replace(/[^A-Z]/g, '');
          setTyped(next);
          void writeSetting('targetCurrency', next.length === 3 ? next : '');
        }}
        onBlur={() => setTyped(null)}
      />
    </label>
  );
}

/** Saved as it is typed; an empty one is the default, which the empty field shows (F11). */
export function TemplateField({
  setting,
  label,
  value,
  help,
}: {
  setting: 'nameTemplate' | 'pageNameTemplate';
  label: string;
  value: string;
  help: string;
}) {
  const fallback = SETTINGS[setting].default;
  const [typed, setTyped] = useState<string | null>(null);
  const hint = useId();
  return (
    <>
      <label className="browse__field">
        {label}
        <input
          type="text"
          value={typed ?? value}
          maxLength={200}
          placeholder={fallback}
          aria-describedby={hint}
          onChange={(event) => {
            const next = event.target.value;
            setTyped(next);
            void writeSetting(setting, next.trim() === '' ? fallback : next);
          }}
          onBlur={() => setTyped(null)}
        />
      </label>
      <p id={hint} className="panel__muted">
        {help}
      </p>
    </>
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
