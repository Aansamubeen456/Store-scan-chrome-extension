// A status line and its optional explanation, the panel's basic message.
export function Message({ text, detail }: { text: string; detail?: string | undefined }) {
  return (
    <>
      <p>{text}</p>
      {detail ? <p className="panel__muted">{detail}</p> : null}
    </>
  );
}
