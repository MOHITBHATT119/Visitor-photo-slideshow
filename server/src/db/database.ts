import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type SqliteDatabase = Database.Database;

export function createDatabase(dbPath: string): SqliteDatabase {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS visitors (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      pin_salt TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_visitors_normalized_name
      ON visitors(normalized_name);

    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY,
      visitor_id TEXT NOT NULL REFERENCES visitors(id) ON DELETE CASCADE,
      filename TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL CHECK (mime_type = 'image/webp'),
      byte_size INTEGER NOT NULL CHECK (byte_size > 0),
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      revocation_token_hash TEXT NOT NULL,
      consented_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_photos_visitor_created
      ON photos(visitor_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_photos_created
      ON photos(created_at DESC);
  `);
  return db;
}
