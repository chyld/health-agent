import { DatabaseSync } from 'node:sqlite'

export type DB = DatabaseSync

// Append only: each entry runs once, tracked by PRAGMA user_version.
const migrations = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE exercises (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    kind TEXT NOT NULL CHECK (kind IN ('weight_reps', 'reps', 'duration', 'distance_duration')),
    archived_at TEXT,
    UNIQUE (user_id, name)
  ) STRICT;

  CREATE TABLE sets (
    id INTEGER PRIMARY KEY,
    exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    performed_at TEXT NOT NULL,
    reps INTEGER,
    weight_lb REAL,
    duration_seconds INTEGER,
    distance_miles REAL
  ) STRICT;
  CREATE INDEX sets_exercise ON sets(exercise_id);
  `,
  `
  ALTER TABLE exercises ADD COLUMN description TEXT NOT NULL DEFAULT '';

  CREATE TABLE media (
    id INTEGER PRIMARY KEY,
    exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    file TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX media_exercise ON media(exercise_id);
  `,
  `
  CREATE TABLE days (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    weight_lb REAL,
    calories_in INTEGER,
    calories_out INTEGER,
    UNIQUE (user_id, date),
    CHECK (coalesce(weight_lb, calories_in, calories_out) IS NOT NULL)
  ) STRICT;
  `,
]

export function openDb(path: string): DB {
  const db = new DatabaseSync(path)
  // The CLI and the server open the same file, so wait for locks rather than fail.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  db.exec('BEGIN IMMEDIATE')
  try {
    const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
    for (const sql of migrations.slice(user_version)) db.exec(sql)
    db.exec(`PRAGMA user_version = ${migrations.length}`)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return db
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && err.message.includes('UNIQUE constraint failed')
}
