/**
 * Per-book chat persistence. One conversation per book, clearable.
 */
import * as SQLite from 'expo-sqlite';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** the reading context JSON attached to a user message, if any */
  contextJson: string | null;
}

let database: SQLite.SQLiteDatabase | null = null;

function db(): SQLite.SQLiteDatabase {
  if (!database) {
    database = SQLite.openDatabaseSync('antimony');
    database.execSync(`
      CREATE TABLE IF NOT EXISTS ai_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        context_json TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ai_messages_book ON ai_messages (book_id, id);
      CREATE TABLE IF NOT EXISTS ai_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }
  return database;
}

export function loadChat(bookId: string): ChatMessage[] {
  const rows = db().getAllSync<{ role: string; content: string; context_json: string | null }>(
    'SELECT role, content, context_json FROM ai_messages WHERE book_id = ? ORDER BY id',
    [bookId],
  );
  return rows.map((row) => ({
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: row.content,
    contextJson: row.context_json,
  }));
}

export function appendMessage(bookId: string, message: ChatMessage): void {
  db().runSync(
    'INSERT INTO ai_messages (book_id, role, content, context_json, created_at) VALUES (?, ?, ?, ?, ?)',
    [bookId, message.role, message.content, message.contextJson, Date.now()],
  );
}

export function clearChat(bookId: string): void {
  db().runSync('DELETE FROM ai_messages WHERE book_id = ?', [bookId]);
}

export function getAiSetting(key: string): string | null {
  const row = db().getAllSync<{ value: string }>('SELECT value FROM ai_settings WHERE key = ?', [key]);
  return row[0]?.value ?? null;
}

export function setAiSetting(key: string, value: string): void {
  db().runSync('INSERT OR REPLACE INTO ai_settings (key, value) VALUES (?, ?)', [key, value]);
}
