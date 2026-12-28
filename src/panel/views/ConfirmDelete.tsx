// A delete that asks first (SRS F13): the question takes the button's place, with the keyboard on
// Cancel, so Enter pressed twice deletes nothing.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { STRINGS } from '../../shared/strings';

export function ConfirmDelete({
  label,
  name = label,
  confirm = STRINGS.history.confirmDelete,
  question,
  disabled = false,
  onAsk,
  onConfirm,
}: {
  label: string;
  /** Says which one, where several buttons read the same. */
  name?: string;
  /** What the button says that does it. */
  confirm?: string;
  question: ReactNode;
  disabled?: boolean;
  onAsk?: () => void;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const ask = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) cancel.current?.focus();
    else if (asked.current) ask.current?.focus();
    asked.current = asking;
  }, [asking]);

  if (!asking) {
    return (
      <button
        type="button"
        ref={ask}
        aria-label={name}
        disabled={disabled}
        onClick={() => {
          onAsk?.();
          setAsking(true);
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <div role="group" aria-label={name}>
      {question}
      <button
        type="button"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirm}
      </button>{' '}
      <button type="button" ref={cancel} onClick={() => setAsking(false)}>
        {STRINGS.history.cancel}
      </button>
    </div>
  );
}
