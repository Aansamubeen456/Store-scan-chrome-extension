// "About" (SRS F14): the version, what Store Scan sends and to whom, the app list in use (F15), the
// first-run notice again (F0), and the licences of what is inside it (docs/DESIGN.md §2, D31).
import { useState } from 'react';
import { UPDATE_SOURCE } from '../../app/updates';
import { openWelcomePage, readLicences } from '../../platform/own-pages';
import { extensionVersion } from '../../platform/storage';
import { STRINGS } from '../../shared/strings';
import { lastCheckText, StoredList, type AppList } from './AppListView';

const A = STRINGS.settings.about;

function Licences() {
  const [text, setText] = useState<string | null>(null);
  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open || text !== null) return;
        readLicences().then(setText, () => setText(A.licencesFailed));
      }}
    >
      <summary>{A.licences}</summary>
      {text === null ? null : (
        <pre className="settings__licences" tabIndex={0} role="region" aria-label={A.licences}>
          {text}
        </pre>
      )}
    </details>
  );
}

export function AboutView({ list, inUse }: { list: AppList; inUse: number }) {
  return (
    <>
      <p>{A.version(extensionVersion())}</p>
      <p>{A.privacy}</p>
      <p>
        {A.requests}
        {UPDATE_SOURCE === null ? null : ` ${A.updates(UPDATE_SOURCE.host)}`}
      </p>
      <StoredList list={list} inUse={inUse} />
      {UPDATE_SOURCE === null ? null : <p>{lastCheckText(list)}</p>}
      <button type="button" onClick={() => void openWelcomePage().catch(() => undefined)}>
        {A.notice}
      </button>
      <Licences />
    </>
  );
}
