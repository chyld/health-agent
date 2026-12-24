import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { findAgent } from '../src/agents.ts'
import { login, sessionUser } from '../src/auth.ts'
import { openDb } from '../src/db.ts'
import { mediaDirFor } from '../src/media.ts'

const dir = mkdtempSync(join(tmpdir(), 'exercise-'))
const DB_PATH = join(dir, 'test.db')
const db = openDb(DB_PATH)
after(() => {
  db.close()
  rmSync(dir, { recursive: true })
})

function user(args: string[], input = '') {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args],
    { input, env: { ...process.env, DB_PATH }, encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr }
}

test('manages users', async () => {
  assert.match(user(['list']).out, /No users yet/)
  assert.equal(user(['add', 'ann'], 'password1\npassword1\n').code, 0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM tags').get()!.n, 7)
  assert.match(user(['add', 'ANN'], 'password1\npassword1\n').out, /already taken/)
  assert.match(user(['add', 'bob'], 'short\nshort\n').out, /at least 8/)
  assert.match(user(['add', 'bob'], 'password1\npassword2\n').out, /don't match/)
  assert.match(user(['add', 'bob'], 'password1\n').out, /Cancelled/)
  assert.match(user(['add', 'no spaces']).out, /Usernames can use/)
  assert.match(user(['list']).out, /ann +\d{4}-\d\d-\d\d +0/)

  const token = await login(db, 'ann', 'password1')
  assert.ok(token && sessionUser(db, token))
  assert.equal(user(['passwd', 'ann'], 'password2\npassword2\n').code, 0)
  assert.equal(sessionUser(db, token), null)
  assert.equal(await login(db, 'ann', 'password1'), null)
  assert.ok(await login(db, 'ann', 'password2'))

  assert.equal(user(['rename', 'ann', 'anna']).code, 0)
  assert.ok(await login(db, 'anna', 'password2'))

  db.exec("INSERT INTO exercises (user_id, name, kind) SELECT id, 'Squat', 'reps' FROM users")
  db.exec("INSERT INTO media (exercise_id, type, file, size_bytes, created_at) SELECT id, 'image/png', 'a.png', 1, '' FROM exercises")
  const file = join(mediaDirFor(DB_PATH), 'a.png')
  writeFileSync(file, 'x')

  assert.match(user(['agent-list']).out, /No agents yet/)
  const added = user(['agent-add', 'anna', 'grok']).out.match(/ext_[\w-]{43}/)![0]
  assert.equal(findAgent(db, `Bearer ${added}`)?.username, 'anna')
  assert.match(user(['agent-add', 'anna', 'Grok']).out, /already taken/)
  assert.match(user(['agent-list']).out, /anna +grok +\d{4}-\d\d-\d\d +\d{4}/)
  assert.equal(user(['agent-remove', 'anna', 'grok']).code, 0)
  assert.equal(findAgent(db, `Bearer ${added}`), null)
  assert.match(user(['agent-remove', 'anna', 'grok']).out, /no agent named/)

  assert.match(user(['delete', 'anna'], 'nope\n').out, /Not deleted/)
  assert.equal(user(['delete', 'anna'], 'anna\n').code, 0)
  assert.equal(db.prepare('SELECT 1 FROM exercises').get(), undefined)
  assert.equal(existsSync(file), false)
})

test('bad usage exits with an error', () => {
  for (const args of [[], ['nope'], ['add'], ['toString']]) {
    const { code, out } = user(args)
    assert.equal(code, 1)
    assert.match(out, /Usage/)
  }
})
