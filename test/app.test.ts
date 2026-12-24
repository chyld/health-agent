import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { hashPassword } from '../src/auth.ts'
import { openDb } from '../src/db.ts'

async function setup() {
  const db = openDb(':memory:')
  const app = await buildApp(db)
  const hash = await hashPassword('correct horse')
  for (const name of ['ann', 'bob']) {
    db.prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)').run(name, hash, '2026-01-01')
  }
  async function as(username: string) {
    const res = await app.inject({ method: 'POST', url: '/api/login', payload: { username, password: 'correct horse' } })
    assert.equal(res.statusCode, 204)
    const cookies = { exercise_session: res.cookies[0].value }
    return async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => {
      const r = await app.inject({ method, url: `/api${url}`, cookies, payload })
      return { status: r.statusCode, body: r.body ? r.json() : null }
    }
  }
  return { app, db, as }
}

test('login rejects bad credentials and logout ends the session', async () => {
  const { app, as } = await setup()
  for (const payload of [{ username: 'ann', password: 'wrong' }, { username: 'nobody', password: 'correct horse' }]) {
    assert.equal((await app.inject({ method: 'POST', url: '/api/login', payload })).statusCode, 401)
  }
  const ann = await as('ANN')
  assert.equal((await ann('GET', '/session')).body.username, 'ann')
  await ann('POST', '/logout')
  assert.equal((await ann('GET', '/sets')).status, 401)
})

test('data routes need a session, and expired sessions do not count', async () => {
  const { app, db, as } = await setup()
  for (const [method, url] of [['GET', '/api/exercises'], ['POST', '/api/exercises'], ['PATCH', '/api/exercises/1'],
    ['GET', '/api/sets'], ['POST', '/api/sets'], ['DELETE', '/api/sets/1'],
    ['GET', '/api/tables']] as const) {
    assert.equal((await app.inject({ method, url })).statusCode, 401, `${method} ${url}`)
  }
  const ann = await as('ann')
  db.exec("UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z'")
  assert.equal((await ann('GET', '/sets')).status, 401)
})

test('login is rate limited', async () => {
  const { app } = await setup()
  const statuses = []
  for (let i = 0; i < 11; i++) {
    statuses.push((await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'x', password: 'x' } })).statusCode)
  }
  assert.deepEqual([...new Set(statuses)], [401, 429])
})

test('cross-site writes are blocked', async () => {
  const { app } = await setup()
  const res = await app.inject({ method: 'POST', url: '/api/logout', headers: { 'sec-fetch-site': 'same-site' } })
  assert.equal(res.statusCode, 403)
})

test('exercises: unique names, rename, archive, type locked once used', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bench = (await ann('POST', '/exercises', { name: '  Bench   Press ', kind: 'weight_reps' })).body
  assert.equal(bench.name, 'Bench Press')
  assert.equal((await ann('POST', '/exercises', { name: 'bench press', kind: 'reps' })).status, 409)
  assert.equal((await ann('POST', '/exercises', { name: '   ', kind: 'reps' })).status, 400)
  assert.equal((await ann('POST', '/exercises', { name: 'x', kind: 'nope' })).status, 400)

  const url = `/exercises/${bench.id}`
  assert.equal((await ann('PATCH', url, { kind: 'reps' })).body.kind, 'reps')
  await ann('PATCH', url, { kind: 'weight_reps' })
  await ann('POST', '/sets', { exercise_id: bench.id, weight_lb: 137.5, reps: 8 })
  assert.equal((await ann('PATCH', url, { kind: 'reps' })).status, 409)

  await ann('PATCH', url, { name: 'Flat Bench' })
  const { sets } = (await ann('GET', '/sets')).body
  assert.equal(sets[0].exercise, 'Flat Bench')
  assert.equal(sets[0].weight_lb, 137.5)

  await ann('PATCH', url, { archived: true })
  assert.equal((await ann('POST', '/sets', { exercise_id: bench.id, weight_lb: 1, reps: 1 })).status, 409)
  assert.equal((await ann('GET', '/sets')).body.sets.length, 1)
  await ann('PATCH', url, { archived: false })
  assert.equal((await ann('POST', '/sets', { exercise_id: bench.id, weight_lb: 1, reps: 1 })).status, 201)
})

test('sets accept only the fields for their exercise type', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const ids: Record<string, number> = {}
  for (const kind of ['weight_reps', 'reps', 'duration', 'distance_duration']) {
    ids[kind] = (await ann('POST', '/exercises', { name: kind, kind })).body.id
  }
  const post = async (kind: string, fields: object) => ann('POST', '/sets', { exercise_id: ids[kind], ...fields })

  assert.equal((await post('weight_reps', { weight_lb: 135, reps: 8 })).status, 201)
  assert.equal((await post('reps', { reps: 6 })).body.weight_lb, 0)
  assert.equal((await post('reps', { reps: 5, weight_lb: 25 })).body.weight_lb, 25)
  assert.equal((await post('duration', { duration_seconds: 60 })).status, 201)
  assert.equal((await post('distance_duration', { distance_miles: 3.1, duration_seconds: 1500 })).status, 201)

  for (const [kind, fields] of [
    ['weight_reps', { reps: 8 }], ['weight_reps', { weight_lb: 135, reps: 0 }], ['weight_reps', { weight_lb: -5, reps: 8 }],
    ['weight_reps', { weight_lb: null, reps: 8 }], ['weight_reps', { weight_lb: '135', reps: 8 }],
    ['reps', { reps: 2.5 }], ['duration', { duration_seconds: 60, reps: 1 }], ['distance_duration', { distance_miles: 3 }],
  ] as const) {
    assert.equal((await post(kind, fields)).status, 400, `${kind} ${JSON.stringify(fields)}`)
  }
})

test("users can't see or change each other's data", async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const exercise = (await ann('POST', '/exercises', { name: 'Squat', kind: 'weight_reps' })).body
  const set = (await ann('POST', '/sets', { exercise_id: exercise.id, weight_lb: 225, reps: 5 })).body

  assert.deepEqual((await bob('GET', '/exercises')).body, [])
  assert.deepEqual((await bob('GET', '/sets')).body.sets, [])
  assert.equal((await bob('PATCH', `/exercises/${exercise.id}`, { name: 'Mine' })).status, 404)
  assert.equal((await bob('POST', '/sets', { exercise_id: exercise.id, weight_lb: 1, reps: 1 })).status, 404)
  assert.equal((await bob('DELETE', `/sets/${set.id}`)).status, 404)
  assert.equal((await bob('POST', '/exercises', { name: 'Squat', kind: 'weight_reps' })).status, 201)
  assert.equal((await ann('DELETE', `/sets/${set.id}`)).status, 204)
})

test('history is paged, newest first', async () => {
  const { db, as } = await setup()
  const ann = await as('ann')
  const { id } = (await ann('POST', '/exercises', { name: 'Squat', kind: 'reps' })).body
  const insert = db.prepare("INSERT INTO sets (exercise_id, performed_at, reps, weight_lb) VALUES (?, '2026-01-01', ?, 0)")
  for (let i = 1; i <= 201; i++) insert.run(id, i)
  const first = (await ann('GET', '/sets')).body
  assert.equal(first.sets.length, 200)
  assert.equal(first.sets[0].reps, 201)
  assert.equal(first.more, true)
  const second = (await ann('GET', `/sets?before=${first.sets.at(-1).id}`)).body
  assert.deepEqual([second.sets.length, second.more], [1, false])
})

test('tables shows raw rows for the logged-in user only', async () => {
  const { app, as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const { id } = (await ann('POST', '/exercises', { name: 'Squat', kind: 'weight_reps' })).body
  await ann('POST', '/sets', { exercise_id: id, weight_lb: 225, reps: 5 })

  const tables = (await ann('GET', '/tables')).body
  assert.deepEqual(tables.map((t: any) => [t.name, t.total, t.rows.length]), [['exercises', 1, 1], ['sets', 1, 1]])
  assert.equal(tables[1].rows[0].weight_lb, 225)
  assert.deepEqual(tables[0].columns[0], { name: 'id', type: 'INTEGER' })
  assert.deepEqual((await bob('GET', '/tables')).body.map((t: any) => t.total), [0, 0])
  assert.match((await app.inject('/tables')).headers['content-type'] as string, /text\/html/)
})
