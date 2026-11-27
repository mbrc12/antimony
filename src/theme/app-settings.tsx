import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import * as SQLite from 'expo-sqlite';
import { Appearance, Platform } from 'react-native';
import { Uniwind } from 'uniwind';
import { errorDetail, useErrorDialog } from '@/components/error-dialog';

export type AppMode = 'light' | 'dark' | 'system';
export interface AppSettings {
  mode: AppMode;
  disableAi: boolean;
}

const defaults: AppSettings = { mode: 'system', disableAi: false };
let db: SQLite.SQLiteDatabase | undefined;

function database() {
  if (!db) {
    db = SQLite.openDatabaseSync('antimony-settings.db');
    db.execSync('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)');
  }
  return db;
}

function loadSettings(): { settings: AppSettings; error?: unknown } {
  try {
    const rows = database().getAllSync<{ key: string; value: string }>('SELECT key, value FROM settings');
    const values = new Map(rows.map((row) => [row.key, row.value]));
    const mode = values.get('mode');
    return { settings: {
      mode: mode === 'light' || mode === 'dark' || mode === 'system' ? mode : defaults.mode,
      disableAi: values.get('disableAi') === 'true',
    } };
  } catch (error) {
    return { settings: defaults, error };
  }
}

type SettingsContext = AppSettings & {
  setMode: (mode: AppMode) => void;
  setDisableAi: (disabled: boolean) => void;
};
const Context = createContext<SettingsContext | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const showError = useErrorDialog();
  const [initial] = useState(loadSettings);
  const [settings, setSettings] = useState(initial.settings);
  useEffect(() => {
    if (initial.error) showError({ title: 'Could not load settings', message: `Default settings are in use.\n\n${errorDetail(initial.error)}` });
  }, [initial, showError]);
  useEffect(() => {
    // Clear a previous explicit override before Uniwind reads the system scheme.
    if (settings.mode === 'system' && Platform.OS !== 'web') Appearance.setColorScheme('auto');
    Uniwind.setTheme(settings.mode);
  }, [settings.mode]);

  const save = (key: keyof AppSettings, value: string): boolean => {
    try {
      database().runSync('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', key, value);
      return true;
    } catch (error) {
      showError({ title: 'Could not save setting', message: `Try changing it again.\n\n${errorDetail(error)}` });
      return false;
    }
  };

  return <Context.Provider value={{
    ...settings,
    setMode: (mode) => { if (save('mode', mode)) setSettings((previous) => ({ ...previous, mode })); },
    setDisableAi: (disableAi) => { if (save('disableAi', String(disableAi))) setSettings((previous) => ({ ...previous, disableAi })); },
  }}>{children}</Context.Provider>;
}

export function useAppSettings(): SettingsContext {
  const value = useContext(Context);
  if (!value) throw new Error('AppSettingsProvider is missing');
  return value;
}
