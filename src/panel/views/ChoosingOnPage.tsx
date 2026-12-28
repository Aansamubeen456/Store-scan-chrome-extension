// While the user chooses something on the page itself (SRS F10, F12): the panel has the keyboard until
// they click there, so the layer's keys work in both.
import { useEffect, useRef, type ReactNode } from 'react';
import { STRINGS } from '../../shared/strings';

/** `outwards`: the arrow keys go to the page too, for more or less of what is pointed at. */
export function ChoosingOnPage({
  status,
  outwards,
  press,
  stop,
  children,
}: {
  status: string;
  outwards: boolean;
  press(key: string): void;
  stop(): void;
  children?: ReactNode;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const send = useRef(press);
  useEffect(() => {
    send.current = press;
  });
  useEffect(() => cancel.current?.focus(), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const { key } = event;
      const wider = outwards && (key === 'ArrowUp' || key === 'ArrowDown');
      if (key !== 'Escape' && !wider) return;
      event.preventDefault();
      send.current(key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [outwards]);
  return (
    <div>
      <p role="status">{status}</p>
      <div className="browse__selection">
        {children}
        <button type="button" ref={cancel} onClick={stop}>
          {STRINGS.pageImages.cancelChoosing}
        </button>
      </div>
    </div>
  );
}
