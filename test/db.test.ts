import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { migrations, openDb } from '../src/db.ts'

const dir = mkdtempSync(join(tmpdir(), 'exercise-'))
after(() => rmSync(dir, { recursive: true }))

test('opens the same database again', () => {
  const path = join(dir, 'same.db')
  const db = openDb(path)
  db.exec("INSERT INTO users (username, password_hash, created_at) VALUES ('ann', '', '')")
  db.close()
  const again = openDb(path)
  assert.equal(again.prepare('SELECT count(*) AS n FROM users').get()!.n, 1)
  again.close()
})

test('leaves a database from another version alone', () => {
  const path = join(dir, 'other.db')
  const other = new DatabaseSync(path)
  other.exec('CREATE TABLE something (id INTEGER); PRAGMA user_version = 16')
  other.close()
  assert.throws(() => openDb(path), /different version/)
  const after = new DatabaseSync(path)
  assert.equal(after.prepare('PRAGMA user_version').get()!.user_version, 16)
  assert.deepEqual(after.prepare('SELECT name FROM sqlite_master').all().map((t) => t.name), ['something'])
  after.close()
})

test('plans from before they had days are for every day', () => {
  const path = join(dir, 'plans.db')
  const old = new DatabaseSync(path)
  old.exec(migrations[0])
  old.exec(`
    PRAGMA user_version = 1;
    INSERT INTO users (id, username, password_hash, created_at) VALUES (1, 'ann', '', '');
    INSERT INTO plans VALUES (1, '2026-01-01', '[7,3]'), (1, '2026-01-02', '[]');
  `)
  old.close()
  const db = openDb(path)
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  assert.deepEqual(db.prepare('SELECT activities FROM plans').all().map((p) => p.activities), ['[]', '[]'])
  assert.deepEqual(db.prepare('SELECT exercises FROM plans ORDER BY from_date').all().map((p) => JSON.parse(p.exercises as string)),
    [[{ exercise_id: 7, days }, { exercise_id: 3, days }], []])
  db.close()
})
