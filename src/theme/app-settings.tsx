import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import * as SQLite from 'expo-sqlite';
import { Appearance, Platform } from 'react-native';
import { Uniwind } from 'uniwind';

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

function loadSettings(): AppSettings {
  try {
    const rows = database().getAllSync<{ key: string; value: string }>('SELECT key, value FROM settings');
    const values = new Map(rows.map((row) => [row.key, row.value]));
    const mode = values.get('mode');
    return {
      mode: mode === 'light' || mode === 'dark' || mode === 'system' ? mode : defaults.mode,
      disableAi: values.get('disableAi') === 'true',
    };
  } catch (error) {
    console.warn('Unable to load app settings', error);
    return defaults;
  }
}

type SettingsContext = AppSettings & {
  setMode: (mode: AppMode) => void;
  setDisableAi: (disabled: boolean) => void;
};
const Context = createContext<SettingsContext | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(loadSettings);
  useEffect(() => {
    // Clear a previous explicit override before Uniwind reads the system scheme.
    if (settings.mode === 'system' && Platform.OS !== 'web') Appearance.setColorScheme('auto');
    Uniwind.setTheme(settings.mode);
  }, [settings.mode]);

  const save = (key: keyof AppSettings, value: string) => {
    try {
      database().runSync('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', key, value);
    } catch (error) {
      console.warn('Unable to save app settings', error);
    }
  };

  return <Context.Provider value={{
    ...settings,
    setMode: (mode) => { save('mode', mode); setSettings((previous) => ({ ...previous, mode })); },
    setDisableAi: (disableAi) => { save('disableAi', String(disableAi)); setSettings((previous) => ({ ...previous, disableAi })); },
  }}>{children}</Context.Provider>;
}

export function useAppSettings(): SettingsContext {
  const value = useContext(Context);
  if (!value) throw new Error('AppSettingsProvider is missing');
  return value;
}
