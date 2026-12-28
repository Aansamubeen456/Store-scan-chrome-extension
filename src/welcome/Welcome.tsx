// The first-run page (SRS F0): the usage notice (B1) and a 3-step how-to. Local only — it loads
// nothing from outside the extension, so a fresh install makes zero network requests.
//
// F0's opt-in question for app-list updates (F15) names the host the file comes from, so it is asked
// only once this package has one. No answer = off, and ticking it sends nothing yet: the first check
// is when a panel opens.
import { UPDATE_SOURCE } from '../app/updates';
import { UpdatesChoice } from '../panel/views/UpdatesChoice';
import { STRINGS } from '../shared/strings';

export function Welcome() {
  return (
    <main className="welcome stack">
      <div className="welcome__top">
        <img src="/icons/48.png" alt="" crossOrigin="anonymous" referrerPolicy="no-referrer" />
        <h1>{STRINGS.welcomeTitle}</h1>
      </div>
      <section className="card" aria-labelledby="notice">
        <h2 id="notice">{STRINGS.welcomeNoticeTitle}</h2>
        <p>{STRINGS.welcomeNotice}</p>
        <p>{STRINGS.welcomePrivacy}</p>
      </section>
      <section className="card" aria-labelledby="how">
        <h2 id="how">{STRINGS.welcomeHowTitle}</h2>
        <ol className="welcome__steps">
          {STRINGS.welcomeSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>
      {UPDATE_SOURCE === null ? null : (
        <section className="card" aria-labelledby="updates">
          <h2 id="updates">{STRINGS.appList.question}</h2>
          <UpdatesChoice host={UPDATE_SOURCE.host} />
          <p className="panel__muted">{STRINGS.appList.later}</p>
        </section>
      )}
      <p className="panel__muted">{STRINGS.welcomeClose}</p>
    </main>
  );
}
