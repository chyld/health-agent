import { DatabaseSync } from 'node:sqlite'

export type DB = DatabaseSync

// Append only: each entry runs once, tracked by PRAGMA user_version. The first is the whole schema.
// To change it once there's data to keep, add an entry instead of editing one.
export const migrations = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    timezone TEXT, -- NULL until they first open the app
    timezone_automatic INTEGER NOT NULL DEFAULT 1 -- 1 while it follows the browser, 0 once they pick one
  ) STRICT;

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX sessions_user ON sessions(user_id);

  -- AI agents, each with its own token. It's kept so the profile page can always show it.
  CREATE TABLE agents (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    token TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    UNIQUE (user_id, name)
  ) STRICT;

  CREATE TABLE exercises (
    id INTEGER PRIMARY KEY,
    public_id TEXT NOT NULL UNIQUE, -- used in page addresses
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK (kind IN ('weight_reps', 'reps', 'duration', 'distance_duration')),
    tag TEXT CHECK (tag IN ('Strength', 'Cardio', 'Stretching & Mobility', 'Balance & Core', 'Power & Agility')),
    hidden_at TEXT,
    UNIQUE (user_id, name)
  ) STRICT;

  CREATE TABLE media (
    id INTEGER PRIMARY KEY,
    exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    file TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX media_exercise ON media(exercise_id);

  CREATE TABLE sets (
    id INTEGER PRIMARY KEY,
    exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    performed_at TEXT NOT NULL, -- a UTC time, or just a date like 2026-01-31 if logged for another day
    created_at TEXT NOT NULL, -- when it was saved
    reps INTEGER,
    weight_lb REAL,
    duration_seconds INTEGER,
    distance_miles REAL,
    logged_by TEXT -- the agent's name, kept after the agent is removed. NULL means the user
  ) STRICT;
  CREATE INDEX sets_exercise ON sets(exercise_id);

  -- In days and notes, logged_by is everyone who added to it: a JSON array of agents' names, with null for the user.
  CREATE TABLE days (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    weight_lb REAL,
    calories_in INTEGER,
    calories_out INTEGER,
    logged_by TEXT NOT NULL,
    UNIQUE (user_id, date),
    CHECK (coalesce(weight_lb, calories_in, calories_out) IS NOT NULL)
  ) STRICT;

  CREATE TABLE notes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    text TEXT NOT NULL,
    logged_by TEXT NOT NULL,
    PRIMARY KEY (user_id, date)
  ) STRICT;

  -- Every version of the daily plan, from the date it started, so the calendar can judge a day by the plan it had.
  CREATE TABLE plans (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_date TEXT NOT NULL,
    exercise_ids TEXT NOT NULL, -- a JSON array, in order
    PRIMARY KEY (user_id, from_date)
  ) STRICT;
  `,
  // Each exercise in a plan now has its days: [{"exercise_id": 1, "days": ["mon", "fri"]}, ...]. Until now it was every day.
  `
  ALTER TABLE plans ADD COLUMN exercises TEXT NOT NULL DEFAULT '[]';
  UPDATE plans SET exercises = (
    SELECT json_group_array(json_object('exercise_id', value, 'days', json('["sun","mon","tue","wed","thu","fri","sat"]')) ORDER BY key)
    FROM json_each(plans.exercise_ids)
  );
  ALTER TABLE plans DROP COLUMN exercise_ids;
  `,
  // How the user has arranged their current plan, which is worked out from it. See src/groups.ts.
  `
  CREATE TABLE plan_groups (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    groups TEXT NOT NULL, -- [{"name": "Legs", "exercise_ids": [1, 2], "days": ["mon", "fri"]}, ...], in order
    ungrouped TEXT NOT NULL -- a JSON array of the exercises chosen but not in a group yet
  ) STRICT;
  `,
  // An optional note on a set.
  `
  ALTER TABLE sets ADD COLUMN note TEXT;
  `,
  // Activities: temporary things to do that can be in the plan without being exercises. See src/activities.ts.
  `
  CREATE TABLE activities (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    archived_at TEXT,
    UNIQUE (user_id, name)
  ) STRICT;

  -- The days each one was done on.
  CREATE TABLE activity_log (
    activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    created_at TEXT NOT NULL, -- when it was marked done
    logged_by TEXT, -- as in sets
    PRIMARY KEY (activity_id, date)
  ) STRICT;

  ALTER TABLE plans ADD COLUMN activities TEXT NOT NULL DEFAULT '[]'; -- [{"activity_id": 1, "days": ["mon", "fri"]}, ...]
  `,
  `
  ALTER TABLE activities ADD COLUMN links TEXT NOT NULL DEFAULT '[]'; -- web addresses, such as videos of how to do it
  `,
]

export function openDb(path: string): DB {
  const db = new DatabaseSync(path)
  // The CLI and the server open the same file, so wait for locks rather than fail.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  try {
    transaction(db, () => {
      const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
      if (user_version > migrations.length) {
        throw new Error('This database was made by a different version of the app, so it was left alone. ' +
          'Use that version, or see "Starting over" in the README to delete the data and start fresh.')
      }
      for (const migration of migrations.slice(user_version)) db.exec(migration)
      db.exec(`PRAGMA user_version = ${migrations.length}`)
    })
  } catch (err) {
    db.close()
    throw err
  }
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
