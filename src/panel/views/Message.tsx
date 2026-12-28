// A status line and its optional explanation, the panel's basic message; and a line that comes and goes
// under a button, read out when it does.
export function Message({ text, detail }: { text: string; detail?: string | undefined }) {
  return (
    <>
      <p>{text}</p>
      {detail ? <p className="panel__muted">{detail}</p> : null}
    </>
  );
}

export function Note({ text }: { text: string | null }) {
  return (
    <div aria-live="polite">{text === null ? null : <p className="panel__muted">{text}</p>}</div>
  );
}
