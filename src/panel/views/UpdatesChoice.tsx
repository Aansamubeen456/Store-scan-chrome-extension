// "Allow app-list updates" (SRS F15), the same choice on the welcome page (F0) and in the panel. It
// names the host and what that host sees; it is off until the user ticks it.
import { useEffect, useState } from 'react';
import { followSettings, readSettings, writeSetting } from '../../app/settings';
import { STRINGS } from '../../shared/strings';

export function UpdatesChoice({ host }: { host: string }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void readSettings().then((settings) => {
      if (live) setOn(settings.appListUpdates);
    });
    const stop = followSettings((settings) => setOn(settings.appListUpdates));
    return () => {
      live = false;
      stop();
    };
  }, []);

  return (
    <div className="updates">
      <label>
        <input
          type="checkbox"
          checked={on ?? false}
          disabled={on === null}
          aria-describedby="updates-what"
          onChange={(event) => {
            // Shown at once; put back if the setting couldn't be stored.
            const next = event.currentTarget.checked;
            setFailed(false);
            setOn(next);
            writeSetting('appListUpdates', next).catch(() => {
              setOn(!next);
              setFailed(true);
            });
          }}
        />{' '}
        {STRINGS.appList.allow}
      </label>
      <p id="updates-what">{STRINGS.appList.what(host)}</p>
      {failed ? <p role="status">{STRINGS.appList.failed}</p> : null}
    </div>
  );
}
