import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { openDb } from '../src/db.ts'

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
