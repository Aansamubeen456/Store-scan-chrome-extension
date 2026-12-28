// How a delete is going, and how it ended (SRS F13).
import { useEffect, useRef } from 'react';

export function DeletionNote({ note }: { note: string | null }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // What held the keyboard went with what was deleted: here it goes on from the answer.
    if (note !== null && document.activeElement === document.body) line.current?.focus();
  }, [note]);
  if (note === null) return null;
  return (
    <p role="status" ref={line} tabIndex={-1}>
      {note}
    </p>
  );
}
