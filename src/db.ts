import { DatabaseSync } from 'node:sqlite'
import { newPublicId } from './public-id.ts'

export type DB = DatabaseSync

// Append only: each entry runs once, tracked by PRAGMA user_version.
export const migrations: (string | ((db: DB) => void))[] = [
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
  // Also gives existing users some starter tags. Replaced by a fixed list below.
  `
  CREATE TABLE tags (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    UNIQUE (user_id, name)
  ) STRICT;

  CREATE TABLE exercise_tags (
    exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (exercise_id, tag_id)
  ) STRICT;
  CREATE INDEX exercise_tags_tag ON exercise_tags(tag_id);

  WITH starter (name, color) AS (VALUES
    ('strength', 'red'), ('upper', 'orange'), ('lower', 'blue'), ('core', 'purple'),
    ('cardio', 'green'), ('yoga', 'teal'), ('stretch', 'pink'))
  INSERT INTO tags (user_id, name, color) SELECT users.id, starter.name, starter.color FROM users, starter;
  `,
  // The ID used in page addresses. Everything internal still uses the integer id.
  (db) => {
    db.exec("ALTER TABLE exercises ADD COLUMN public_id TEXT NOT NULL DEFAULT ''")
    const update = db.prepare('UPDATE exercises SET public_id = ? WHERE id = ?')
    for (const { id } of db.prepare('SELECT id FROM exercises').all()) update.run(newPublicId(), id)
    db.exec('CREATE UNIQUE INDEX exercises_public_id ON exercises(public_id)')
  },
  'ALTER TABLE exercises RENAME COLUMN archived_at TO hidden_at',
  // sets.logged_by is the agent's name, kept after the agent is removed. NULL means the user.
  `
  CREATE TABLE agents (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    UNIQUE (user_id, name)
  ) STRICT;
  ALTER TABLE sets ADD COLUMN logged_by TEXT;
  `,
  // Kept so the profile page can always show it. NULL for agents created before this.
  'ALTER TABLE agents ADD COLUMN token TEXT',
  // performed_at can now be just a date, like 2026-01-31, for sets logged for another day.
  // created_at is always when the set was saved.
  `
  ALTER TABLE sets ADD COLUMN created_at TEXT;
  UPDATE sets SET created_at = performed_at;
  `,
  // Each exercise now has one tag at most, from the fixed list in tags.ts. Exercises with several
  // old tags get the most specific one. Tags people made up themselves have no match and are dropped.
  `
  ALTER TABLE exercises ADD COLUMN tag TEXT
    CHECK (tag IN ('Strength', 'Cardio', 'Stretching & Mobility', 'Balance & Core', 'Power & Agility'));

  WITH replacements (rank, old, new) AS (VALUES
    (1, 'core', 'Balance & Core'), (2, 'cardio', 'Cardio'),
    (3, 'yoga', 'Stretching & Mobility'), (4, 'stretch', 'Stretching & Mobility'),
    (5, 'strength', 'Strength'), (6, 'upper', 'Strength'), (7, 'lower', 'Strength'))
  UPDATE exercises SET tag = (
    SELECT new FROM exercise_tags JOIN tags ON tags.id = tag_id JOIN replacements ON old = tags.name
    WHERE exercise_id = exercises.id ORDER BY rank LIMIT 1
  );

  DROP TABLE exercise_tags;
  DROP TABLE tags;
  `,
  `
  CREATE TABLE notes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (user_id, date)
  ) STRICT;
  `,
  // The exercises each user plans to do every day.
  `
  CREATE TABLE plan_exercises (
    exercise_id INTEGER PRIMARY KEY REFERENCES exercises(id) ON DELETE CASCADE,
    position INTEGER NOT NULL
  ) STRICT;
  `,
  // Keeps each version of a plan with the date it started, so the calendar can judge a day by the
  // plan it had. exercise_ids is a JSON array, in order. An existing plan starts today: the 12 hours
  // are because it may still be the day before UTC's where the user is.
  `
  CREATE TABLE plans (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_date TEXT NOT NULL,
    exercise_ids TEXT NOT NULL,
    PRIMARY KEY (user_id, from_date)
  ) STRICT;
  INSERT INTO plans (user_id, from_date, exercise_ids)
    SELECT user_id, date('now', '-12 hours'), json_group_array(exercise_id ORDER BY position)
    FROM plan_exercises JOIN exercises ON exercises.id = exercise_id GROUP BY user_id;
  DROP TABLE plan_exercises;
  `,
  // NULL until they next open the app.
  'ALTER TABLE users ADD COLUMN timezone TEXT',
  // 1 while it follows the browser, 0 once they pick one on the profile page.
  'ALTER TABLE users ADD COLUMN timezone_automatic INTEGER NOT NULL DEFAULT 1',
  // Everyone who added to a day or note, as a JSON array of agent names, with null for the user.
  // Not recorded before this, so older entries count as the user's.
  `
  ALTER TABLE days ADD COLUMN logged_by TEXT NOT NULL DEFAULT '[null]';
  ALTER TABLE notes ADD COLUMN logged_by TEXT NOT NULL DEFAULT '[null]';
  `,
]

export function openDb(path: string): DB {
  const db = new DatabaseSync(path)
  // The CLI and the server open the same file, so wait for locks rather than fail.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  transaction(db, () => {
    const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
    for (const migration of migrations.slice(user_version)) {
      if (typeof migration === 'string') db.exec(migration)
      else migration(db)
    }
    db.exec(`PRAGMA user_version = ${migrations.length}`)
  })
  return db
}

/** Runs fn in a transaction. It must not be async, or other requests could join in. */
export function transaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && err.message.includes('UNIQUE constraint failed')
}
