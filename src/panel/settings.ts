// One setting, as it is now and as it changes in any window (SRS F14; docs/DESIGN.md §12.1).
import { useEffect, useState } from 'react';
import { followSettings, readSettings } from '../app/settings';
import type { SettingKey, Settings } from '../core/settings/schema';

/** All of them at once, for the Settings screen; null until the first read. */
export function useSettings(): Settings | null {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    let live = true;
    void readSettings().then((now) => {
      if (live) setSettings(now);
    });
    const stop = followSettings(setSettings);
    return () => {
      live = false;
      stop();
    };
  }, []);
  return settings;
}

/** Null until the first read. */
export function useSetting<K extends SettingKey>(key: K): Settings[K] | null {
  const [value, setValue] = useState<Settings[K] | null>(null);
  useEffect(() => {
    let live = true;
    void readSettings().then((settings) => {
      if (live) setValue(settings[key]);
    });
    const stop = followSettings((settings) => setValue(settings[key]));
    return () => {
      live = false;
      stop();
    };
  }, [key]);
  return value;
}
