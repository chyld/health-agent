import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { migrations, openDb } from '../src/db.ts'

const dir = mkdtempSync(join(tmpdir(), 'exercise-'))
after(() => rmSync(dir, { recursive: true }))

test('old tags become one of the fixed ones, and sets are kept', () => {
  const path = join(dir, 'old.db')
  const old = new DatabaseSync(path)
  for (const migration of migrations.slice(0, 9)) typeof migration === 'string' ? old.exec(migration) : migration(old)
  old.exec(`
    PRAGMA user_version = 9;
    INSERT INTO users VALUES (1, 'ann', '', '');
    INSERT INTO tags (id, user_id, name, color) VALUES (1, 1, 'strength', 'red'), (2, 1, 'core', 'red'), (3, 1, 'lower', 'red'),
      (4, 1, 'cardio', 'red'), (5, 1, 'yoga', 'red'), (6, 1, 'my own', 'red');
    INSERT INTO exercises (id, user_id, name, kind, public_id) VALUES (1, 1, 'Squat', 'reps', 'a'), (2, 1, 'Plank', 'reps', 'b'),
      (3, 1, 'Run', 'reps', 'c'), (4, 1, 'Cobra', 'reps', 'd'), (5, 1, 'Custom', 'reps', 'e'), (6, 1, 'None', 'reps', 'f');
    INSERT INTO exercise_tags VALUES (1, 1), (1, 3), (2, 1), (2, 2), (3, 3), (3, 4), (4, 5), (5, 6);
    INSERT INTO sets (exercise_id, performed_at, reps) VALUES (1, '2026-01-01', 5);
  `)
  old.close()

  const db = openDb(path)
  assert.deepEqual(db.prepare('SELECT tag FROM exercises ORDER BY id').all().map((e) => e.tag),
    ['Strength', 'Balance & Core', 'Cardio', 'Stretching & Mobility', null, null])
  assert.equal(db.prepare('SELECT count(*) AS n FROM sets').get()!.n, 1)
  db.close()
})

test('an existing plan keeps its order', () => {
  const path = join(dir, 'plan.db')
  const old = new DatabaseSync(path)
  for (const migration of migrations.slice(0, 12)) typeof migration === 'string' ? old.exec(migration) : migration(old)
  old.exec(`
    PRAGMA user_version = 12;
    INSERT INTO users VALUES (1, 'ann', '', '');
    INSERT INTO exercises (id, user_id, name, kind, public_id) VALUES (1, 1, 'A', 'reps', 'a'), (2, 1, 'B', 'reps', 'b');
    INSERT INTO plan_exercises VALUES (1, 1), (2, 0);
  `)
  old.close()
  const db = openDb(path)
  assert.deepEqual(db.prepare('SELECT user_id, exercise_ids FROM plans').all().map((p) => ({ ...p })), [{ user_id: 1, exercise_ids: '[2,1]' }])
  db.close()
})
