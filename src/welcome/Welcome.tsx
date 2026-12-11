// The first-run page (SRS F0): the usage notice (B1) and a 3-step how-to. Local only — it loads
// nothing from outside the extension, so a fresh install makes zero network requests.
//
// F0's opt-in question for app-list updates names the host the file comes from, which is decided
// in M3 (SRS F15). Until then there are no updates to opt in to, and the setting stays off.
import { STRINGS } from '../shared/strings';

export function Welcome() {
  return (
    <main className="welcome">
      <h1>{STRINGS.welcomeTitle}</h1>
      <section aria-labelledby="notice">
        <h2 id="notice">{STRINGS.welcomeNoticeTitle}</h2>
        <p>{STRINGS.welcomeNotice}</p>
        <p>{STRINGS.welcomePrivacy}</p>
      </section>
      <section aria-labelledby="how">
        <h2 id="how">{STRINGS.welcomeHowTitle}</h2>
        <ol>
          {STRINGS.welcomeSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>
      <p className="panel__muted">{STRINGS.welcomeClose}</p>
    </main>
  );
}
