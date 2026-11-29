/**
 * App-wide appearance and feature settings.
 *
 * Zustand owns the state; SQLite is only storage. Components read through the
 * hooks below so no provider wrapper is needed anywhere.
 */
import { create } from 'zustand';
import * as SQLite from 'expo-sqlite';
import { Appearance, Platform } from 'react-native';
import { Uniwind } from 'uniwind';

export type AppMode = 'light' | 'dark' | 'system';

interface SettingsState {
  mode: AppMode;
  disableAi: boolean;
  loaded: boolean;
  /** Reads persisted values once, then applies the theme. */
  load: () => void;
  setMode: (mode: AppMode) => void;
  setDisableAi: (disabled: boolean) => void;
}

const defaults = {
  mode: 'system' as AppMode,
  disableAi: false,
};
let database: SQLite.SQLiteDatabase | undefined;

function db() {
  if (!database) {
    database = SQLite.openDatabaseSync('antimony-settings.db');
    database.execSync(
      'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)',
    );
  }
  return database;
}

function readStored(): Partial<typeof defaults> | { error: unknown } {
  try {
    const rows = db().getAllSync<{ key: string; value: string }>('SELECT key, value FROM settings');
    const values = new Map(rows.map((row) => [row.key, row.value]));
    const mode = values.get('mode');
    return {
      mode: mode === 'light' || mode === 'dark' || mode === 'system' ? mode : defaults.mode,
      disableAi: values.get('disableAi') === 'true',
    };
  } catch (error) {
    return { error };
  }
}

function write(key: string, value: string): boolean {
  try {
    db().runSync(
      'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
      key,
      value,
    );
    return true;
  } catch (error) {
    console.warn('Could not save a setting', error);
    return false;
  }
}

/** System mode needs the previous explicit override cleared first. */
function applyTheme(mode: AppMode) {
  if (mode === 'system' && Platform.OS !== 'web') Appearance.setColorScheme('auto');
  Uniwind.setTheme(mode);
}

export const useSettings = create<SettingsState>((set, get) => ({
  ...defaults,
  loaded: false,

  load() {
    if (get().loaded) return;
    const stored = readStored();
    const error = 'error' in stored ? stored.error : undefined;
    const next = error ? defaults : { ...defaults, ...stored };
    set({ ...next, loaded: true });
    applyTheme(next.mode);
    if (error) console.warn('Could not read settings', error);
  },

  setMode(mode) {
    if (!write('mode', mode)) return;
    set({ mode });
    applyTheme(mode);
  },

  setDisableAi(disableAi) {
    if (!write('disableAi', String(disableAi))) return;
    set({ disableAi });
  },
}));

/** Read the settings store. Call `load()` once at app start first. */
export function useAppSettings() {
  return useSettings();
}
