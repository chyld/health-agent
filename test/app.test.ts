import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { hashPassword } from '../src/auth.ts'
import { openDb } from '../src/db.ts'
import { tags } from '../src/tags.ts'

const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true })))

async function setup() {
  const mediaDir = mkdtempSync(join(tmpdir(), 'exercise-'))
  dirs.push(mediaDir)
  const db = openDb(':memory:')
  const app = await buildApp(db, { mediaDir })
  const hash = await hashPassword('correct horse')
  for (const name of ['ann', 'bob']) {
    db.prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)').run(name, hash, '2026-01-01')
  }
  async function as(username: string) {
    const res = await app.inject({ method: 'POST', url: '/api/login', payload: { username, password: 'correct horse' } })
    assert.equal(res.statusCode, 204)
    const cookies = { exercise_session: res.cookies[0].value }
    return async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) => {
      const r = await app.inject({ method, url: `/api${url}`, cookies, payload })
      return { status: r.statusCode, body: r.body ? r.json() : null }
    }
  }
  return { app, db, as, mediaDir }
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
  for (const [method, url] of [['GET', '/api/exercises'], ['POST', '/api/exercises'], ['GET', '/api/exercises/1'], ['PATCH', '/api/exercises/1'],
    ['GET', '/api/sets'], ['POST', '/api/sets'], ['GET', '/api/calendar'], ['GET', '/api/plan'], ['GET', '/api/plans'], ['GET', '/api/groups'], ['PUT', '/api/groups'], ['GET', '/api/notes'], ['PUT', '/api/notes/2026-01-01'],
    ['GET', '/api/activities'], ['POST', '/api/activities'], ['PATCH', '/api/activities/1'], ['GET', '/api/activity-log'],
    ['PUT', '/api/activities/1/done/2026-01-01'],
    ['POST', '/api/exercises/1/media'],
    ['GET', '/api/days'], ['PATCH', '/api/days/2026-01-01'],
    ['PUT', '/api/timezone'], ['GET', '/api/agents'], ['POST', '/api/agents'], ['DELETE', '/api/agents/1'],
    ['GET', '/api/media/1']] as const) {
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

test('behind a proxy: secure cookies, and a login limit per visitor', async () => {
  const { db, mediaDir } = await setup()
  const app = await buildApp(db, { mediaDir, behindProxy: true })
  const login = (password: string, forwarded: string) => app.inject({
    method: 'POST', url: '/api/login', payload: { username: 'ann', password }, headers: { 'x-forwarded-for': forwarded },
  })
  const ok = await login('correct horse', '203.0.113.1')
  assert.equal(ok.cookies[0].secure, true)
  assert.match(ok.headers['strict-transport-security'] as string, /max-age/)
  // Only the address the proxy added, the last one, counts. A visitor can make up the others.
  for (let i = 0; i < 9; i++) await login('wrong', `198.51.100.${i}, 203.0.113.1`)
  assert.equal((await login('wrong', '198.51.100.99, 203.0.113.1')).statusCode, 429)
  assert.equal((await login('correct horse', '203.0.113.2')).statusCode, 204)
})

test('cross-site writes are blocked', async () => {
  const { app } = await setup()
  const res = await app.inject({ method: 'POST', url: '/api/logout', headers: { 'sec-fetch-site': 'same-site' } })
  assert.equal(res.statusCode, 403)
})

test('exercises: unique names, rename, hide, type locked once used', async () => {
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

  await ann('PATCH', url, { hidden: true })
  assert.equal((await ann('POST', '/sets', { exercise_id: bench.id, weight_lb: 1, reps: 1 })).status, 409)
  assert.equal((await ann('GET', '/sets')).body.sets.length, 1)
  await ann('PATCH', url, { hidden: false })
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
  await ann('POST', '/sets', { exercise_id: exercise.id, weight_lb: 225, reps: 5 })

  assert.deepEqual((await bob('GET', '/exercises')).body, [])
  assert.deepEqual((await bob('GET', '/sets')).body.sets, [])
  assert.equal((await bob('PATCH', `/exercises/${exercise.id}`, { name: 'Mine' })).status, 404)
  assert.equal((await bob('POST', '/sets', { exercise_id: exercise.id, weight_lb: 1, reps: 1 })).status, 404)
  assert.equal((await bob('POST', '/exercises', { name: 'Squat', kind: 'weight_reps' })).status, 201)
})

test('logged sets cannot be deleted', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const exercise = (await ann('POST', '/exercises', { name: 'Squat', kind: 'weight_reps' })).body
  const set = (await ann('POST', '/sets', { exercise_id: exercise.id, weight_lb: 225, reps: 5 })).body
  assert.equal((await ann('DELETE', `/sets/${set.id}`)).status, 404)
  assert.deepEqual((await ann('GET', '/sets')).body.sets.map((s: any) => s.id), [set.id])
})

test('sets can be logged for another day', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const { id } = (await ann('POST', '/exercises', { name: 'Squat', kind: 'reps' })).body
  const post = (reps: number, date?: string) => ann('POST', '/sets', { exercise_id: id, reps, date })
  assert.match((await post(1)).body.performed_at, /T/)
  assert.equal((await post(2, '2026-01-05')).body.performed_at, '2026-01-05')
  await post(3, '2026-01-02')
  await post(4, '2026-01-05')
  const { sets } = (await ann('GET', '/sets')).body
  assert.deepEqual(sets.map((s: any) => s.reps), [1, 4, 2, 3])
  // Pages follow the day, not the order they were logged in.
  assert.deepEqual((await ann('GET', `/sets?before=${sets[1].id}`)).body.sets.map((s: any) => s.reps), [2, 3])
  for (const date of ['2999-01-01', '2026-02-30', 'yesterday', '']) assert.equal((await post(1, date)).status, 400, date)
})

test('sets can have a note', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const { id } = (await ann('POST', '/exercises', { name: 'Plank', kind: 'duration' })).body
  const post = (note?: unknown) => ann('POST', '/sets', { exercise_id: id, duration_seconds: 60, note })
  assert.equal((await post(' Shaky.\nHips dropped. ')).body.note, 'Shaky.\nHips dropped.')
  assert.equal((await post()).body.note, null)
  assert.equal((await post('  ')).body.note, null)
  for (const note of ['x'.repeat(501), null, 5]) assert.equal((await post(note)).status, 400)
  assert.deepEqual((await ann('GET', '/sets')).body.sets.map((s: any) => s.note), [null, null, 'Shaky.\nHips dropped.'])
})

test('history is paged, newest first', async () => {
  const { db, as } = await setup()
  const ann = await as('ann')
  const { id } = (await ann('POST', '/exercises', { name: 'Squat', kind: 'reps' })).body
  const insert = db.prepare("INSERT INTO sets (exercise_id, performed_at, created_at, reps, weight_lb) VALUES (?, '2026-01-01', '2026-01-01', ?, 0)")
  for (let i = 1; i <= 201; i++) insert.run(id, i)
  const first = (await ann('GET', '/sets')).body
  assert.equal(first.sets.length, 200)
  assert.equal(first.sets[0].reps, 201)
  assert.equal(first.more, true)
  const second = (await ann('GET', `/sets?before=${first.sets.at(-1).id}`)).body
  assert.deepEqual([second.sets.length, second.more], [1, false])
})

test('calendar: every set in a range, with its tag', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const run = (await ann('POST', '/exercises', { name: 'Run', kind: 'reps', tag: 'Cardio' })).body
  for (const date of ['2025-12-31', '2026-01-31', '2026-01-01', '2026-02-01']) {
    await ann('POST', '/sets', { exercise_id: run.id, reps: 1, date })
  }
  const url = '/calendar?from=2026-01-01&before=2026-02-01'
  const found = (await ann('GET', url)).body
  // When it was saved, which decides whether it counts toward that day's plan.
  for (const set of found) assert.ok(Math.abs(Date.now() - Date.parse(set.created_at)) < 60_000)
  assert.deepEqual(found.map(({ created_at, ...set }: any) => set), ['2026-01-01', '2026-01-31'].map((performed_at) => ({ performed_at, exercise_id: run.id, exercise: 'Run', tag: 'Cardio' })))
  assert.deepEqual((await bob('GET', url)).body, [])
  assert.equal((await ann('GET', '/calendar?from=2026-01-01')).status, 400)
})

test('notes: one per day, editable, and private', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  assert.deepEqual((await ann('PUT', '/notes/2026-01-01', { text: ' Slept badly.\nLeft early. ' })).body, { date: '2026-01-01', text: 'Slept badly.\nLeft early.', logged_by: [null] })
  await ann('PUT', '/notes/2026-01-02', { text: 'Better' })
  await ann('PUT', '/notes/2026-01-01', { text: 'Tired' })
  await bob('PUT', '/notes/2026-01-01', { text: "Bob's" })
  assert.deepEqual((await ann('GET', '/notes')).body, [{ date: '2026-01-02', text: 'Better', logged_by: [null] }, { date: '2026-01-01', text: 'Tired', logged_by: [null] }])
  await ann('PUT', '/notes/2026-01-02', { text: ' ' })
  assert.deepEqual((await ann('GET', '/notes')).body, [{ date: '2026-01-01', text: 'Tired', logged_by: [null] }])
  assert.deepEqual((await bob('GET', '/notes')).body, [{ date: '2026-01-01', text: "Bob's", logged_by: [null] }])
  assert.equal((await ann('PUT', '/notes/2026-02-30', { text: 'x' })).status, 400)
  assert.equal((await ann('PUT', '/notes/2999-01-01', { text: 'x' })).status, 400)
  assert.equal((await ann('PUT', '/notes/2026-01-01', { text: 'x'.repeat(5001) })).status, 400)
})

test('plan: ordered, replaced as a whole, and private', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const make = async (who: typeof ann, name: string) => (await who('POST', '/exercises', { name, kind: 'reps' })).body.id
  const [a, b, c] = [await make(ann, 'A'), await make(ann, 'B'), await make(ann, 'C')]
  const bobs = await make(bob, 'A')
  const week = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  const daily = (...ids: number[]) => ids.map((exercise_id) => ({ exercise_id, days: week }))
  /** Saves one group with these exercises, for every day. */
  const put = async (who: typeof ann, date: string, ...exercise_ids: number[]) =>
    (await who('PUT', '/groups', { date, groups: [{ name: 'All', exercise_ids, days: week }], ungrouped: [] })).status
  assert.deepEqual((await ann('GET', '/plan')).body, [])
  await put(bob, '2026-01-05', bobs)
  assert.equal(await put(ann, '2026-01-05', c, a), 204)
  assert.equal(await put(ann, '2026-01-05', b, c, a), 204)
  assert.equal(await put(ann, '2026-01-05', a, bobs), 400)
  assert.equal(await put(ann, '2026-01-05', a, a), 400)
  assert.deepEqual((await ann('GET', '/plan')).body, daily(b, c, a), 'a refused change leaves the plan alone')
  assert.equal(await put(ann, '2026-01-05'), 204)
  assert.deepEqual((await ann('GET', '/plan')).body, [])
  assert.deepEqual((await bob('GET', '/plan')).body, daily(bobs))

  // A change applies from its date, and earlier days keep the plan they had.
  await put(ann, '2026-01-07', a, b)
  await put(ann, '2026-01-08', a)
  await put(ann, '2026-01-07', c)
  assert.deepEqual((await ann('GET', '/plans')).body, [{ from_date: '2026-01-07', exercises: daily(c), activities: [] }])
  // Many changes in a day make one entry, and changing it back makes none.
  for (const ids of [[a], [a, b], [b]]) await put(ann, '2026-01-09', ...ids)
  assert.deepEqual((await ann('GET', '/plans')).body.map((p: any) => p.exercises), [daily(b), daily(c)])
  for (const ids of [[a], [b]]) await put(ann, '2026-01-10', ...ids)
  assert.deepEqual((await ann('GET', '/plans')).body.map((p: any) => p.from_date), ['2026-01-09', '2026-01-07'])
  await put(ann, '2026-01-09', c)
  assert.deepEqual((await ann('GET', '/plan')).body, daily(c))
  assert.equal(await put(ann, '2999-01-01'), 400)
})

test('groups: put on days to make the plan', async () => {
  const { db, as } = await setup()
  const ann = await as('ann')
  const ids: number[] = []
  for (const name of ['A', 'B', 'C', 'D', 'E']) ids.push((await ann('POST', '/exercises', { name, kind: 'reps' })).body.id)
  const [a, b, c, d, e] = ids
  assert.deepEqual((await ann('GET', '/groups')).body, { groups: [], ungrouped: [], activities: [] })

  const groups = [
    { name: ' Push ', exercise_ids: [b, a], days: ['fri', 'mon'] },
    { name: 'Core', exercise_ids: [c, a], days: ['tue', 'mon'] }, // a is in both
    { name: 'Later', exercise_ids: [d], days: [] },
  ]
  assert.equal((await ann('PUT', '/groups', { date: '2026-01-05', groups, ungrouped: [e] })).status, 204)
  assert.deepEqual((await ann('GET', '/groups')).body, { ungrouped: [e], activities: [], groups: [
    { name: 'Push', exercise_ids: [b, a], days: ['mon', 'fri'] }, { name: 'Core', exercise_ids: [c, a], days: ['mon', 'tue'] }, groups[2]] })
  const plan = [{ exercise_id: b, days: ['mon', 'fri'] }, { exercise_id: a, days: ['mon', 'tue', 'fri'] }, { exercise_id: c, days: ['mon', 'tue'] }]
  assert.deepEqual((await ann('GET', '/plan')).body, plan)

  // Choosing exercises or renaming a group on a later day doesn't make a new plan.
  await ann('PUT', '/groups', { date: '2026-01-06', groups: [{ ...groups[0], name: 'Chest' }, ...groups.slice(1)], ungrouped: [] })
  assert.deepEqual((await ann('GET', '/plans')).body, [{ from_date: '2026-01-05', exercises: plan, activities: [] }])

  for (const wrong of [{ name: ' ' }, { days: ['mon', 'mon'] }, { days: ['monday'] }, { days: undefined }, { exercise_ids: [999] }]) {
    assert.equal((await ann('PUT', '/groups', { date: '2026-01-07', groups: [{ ...groups[0], ...wrong }], ungrouped: [] })).status, 400)
  }

  // A plan from before there were groups gets one for each set of days.
  db.exec('DELETE FROM plan_groups')
  db.prepare('UPDATE plans SET exercises = ?').run(JSON.stringify([
    { exercise_id: a, days: ['mon', 'thu'] }, { exercise_id: b, days: ['sun'] }, { exercise_id: c, days: ['mon', 'thu'] }]))
  assert.deepEqual((await ann('GET', '/groups')).body, { ungrouped: [], activities: [],
    groups: [{ name: 'Group 1', exercise_ids: [a, c], days: ['mon', 'thu'] }, { name: 'Group 2', exercise_ids: [b], days: ['sun'] }] })
})

test('activities: named, planned by day, and archived', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const ice = (await ann('POST', '/activities', { name: ' Ice  knee ', description: ' 15 minutes ' })).body
  assert.deepEqual(ice, { id: ice.id, name: 'Ice knee', description: '15 minutes', links: [], archived_at: null, done_count: 0, days: [] })
  const walk = (await ann('POST', '/activities', { name: 'Walk' })).body
  const bobs = (await bob('POST', '/activities', { name: 'Ice knee' })).body
  assert.equal((await ann('POST', '/activities', { name: 'ICE KNEE' })).status, 409)
  assert.equal((await ann('PATCH', `/activities/${walk.id}`, { name: 'ice knee' })).status, 409)
  assert.equal((await ann('POST', '/activities', { name: ' ' })).status, 400)
  assert.equal((await ann('PATCH', `/activities/${bobs.id}`, { name: 'x' })).status, 404)
  assert.equal((await ann('PATCH', `/activities/${walk.id}`, { name: 'Long walk' })).body.name, 'Long walk')
  assert.deepEqual((await bob('GET', '/activities')).body.map((a: any) => a.id), [bobs.id])

  const put = async (date: string, activities?: object[]) => (await ann('PUT', '/groups', { date, groups: [], ungrouped: [], activities })).status
  const planned = async () => (await ann('GET', '/plans')).body.map((p: any) => [p.from_date, p.activities])
  const iceDays = { activity_id: ice.id, days: ['mon', 'fri'] }
  assert.equal(await put('2026-01-05', [{ ...iceDays, days: ['fri', 'mon'] }, { activity_id: walk.id, days: [] }]), 204)
  assert.deepEqual(await planned(), [['2026-01-05', [iceDays]]])
  assert.deepEqual((await ann('GET', '/groups')).body.activities, [iceDays])
  assert.equal(await put('2026-01-06'), 204)
  assert.deepEqual(await planned(), [['2026-01-05', [iceDays]]], 'leaving them out changes nothing')
  for (const wrong of [[{ ...iceDays, activity_id: bobs.id }], [iceDays, iceDays], [{ ...iceDays, days: ['monday'] }]]) {
    assert.equal(await put('2026-01-06', wrong), 400)
  }

  // Archiving takes it off the plan from that day on. Earlier days keep it.
  assert.equal((await ann('PATCH', `/activities/${ice.id}`, { archived: true })).status, 400)
  assert.equal((await ann('GET', '/activities')).body[0].archived_at, null)
  const archived = (await ann('PATCH', `/activities/${ice.id}`, { archived: true, date: '2026-01-19' })).body
  assert.ok(archived.archived_at)
  assert.deepEqual(archived.days, [])
  assert.deepEqual(await planned(), [['2026-01-19', []], ['2026-01-05', [iceDays]]])
  assert.equal(await put('2026-01-20', [iceDays]), 400)
  assert.equal((await ann('PATCH', `/activities/${ice.id}`, { archived: false })).body.archived_at, null)
  assert.equal(await put('2026-01-20', [iceDays]), 204)
})

test('activities: links', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const video = 'https://www.youtube.com/watch?v=mPMvVMayCFo'
  const { id, links } = (await ann('POST', '/activities', { name: 'Stretch', links: [` ${video} `, '', 'example.com/a', 'http://localhost:3000/', video] })).body
  assert.deepEqual(links, [video, 'https://example.com/a', 'http://localhost:3000/'])
  const change = (changes: object) => ann('PATCH', `/activities/${id}`, changes)
  assert.deepEqual((await change({ name: 'Foot stretch' })).body.links, links)
  // Only web pages, since the others could run code when pressed.
  for (const wrong of ['javascript:alert(1)', 'javascript://example.com/%0aalert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'two words', 'hello']) {
    const { status, body } = await change({ links: [video, wrong] })
    assert.deepEqual([status, body.message], [400, `"${wrong}" isn't a web address`])
    assert.equal((await ann('POST', '/activities', { name: 'Other', links: [wrong] })).status, 400)
  }
  assert.equal((await change({ links: Array(21).fill(video) })).status, 400)
  assert.deepEqual((await ann('GET', '/activities')).body.map((a: any) => a.links), [links])
  assert.deepEqual((await change({ links: [] })).body.links, [])
})

test('activities: done once a day, for good, and private', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const { id } = (await ann('POST', '/activities', { name: 'Ice knee' })).body
  const url = (date: string) => `/activities/${id}/done/${date}`
  const first = (await ann('PUT', url('2026-01-01'))).body
  assert.ok(Math.abs(Date.now() - Date.parse(first.created_at)) < 60_000)
  assert.deepEqual({ ...first, created_at: '' }, { activity_id: id, activity: 'Ice knee', date: '2026-01-01', created_at: '', logged_by: null })
  assert.deepEqual((await ann('PUT', url('2026-01-01'))).body, first, 'again changes nothing')
  await ann('PUT', url('2026-01-02'))
  assert.deepEqual((await ann('GET', '/activity-log')).body.map((d: any) => d.date), ['2026-01-02', '2026-01-01'])
  assert.deepEqual((await ann('GET', '/activity-log?from=2026-01-02')).body.map((d: any) => d.date), ['2026-01-02'])
  assert.equal((await ann('GET', '/activities')).body[0].done_count, 2)
  for (const date of ['2026-02-30', '2999-01-01']) assert.equal((await ann('PUT', url(date))).status, 400)

  assert.equal((await bob('PUT', url('2026-01-03'))).status, 404)
  assert.deepEqual((await bob('GET', '/activity-log')).body, [])

  assert.equal((await ann('DELETE', url('2026-01-02'))).status, 404, "there's no undo")

  // Archiving keeps what was done, but no more can be added.
  await ann('PATCH', `/activities/${id}`, { archived: true })
  assert.equal((await ann('PUT', url('2026-01-03'))).status, 409)
  assert.equal((await ann('GET', '/activity-log')).body.length, 2)
})

test('time zone: saved for each user', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  assert.equal((await ann('GET', '/session')).body.timezone, null)
  assert.equal((await ann('PUT', '/timezone', { timezone: 'America/Los_Angeles', automatic: true })).status, 204)
  assert.equal((await ann('PUT', '/timezone', { timezone: 'Mars/Base', automatic: false })).status, 400)
  assert.equal((await ann('GET', '/session')).body.timezone, 'America/Los_Angeles')
  assert.equal((await ann('PUT', '/timezone', { timezone: 'Asia/Tokyo', automatic: false })).status, 204)
  const { timezone, timezone_automatic } = (await ann('GET', '/session')).body
  assert.deepEqual([timezone, timezone_automatic], ['Asia/Tokyo', false])
  const bobs = (await bob('GET', '/session')).body
  assert.deepEqual([bobs.timezone, bobs.timezone_automatic], [null, true])
})

test('exercises have a description', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const made = (await ann('POST', '/exercises', { name: 'Squat', kind: 'reps', description: ' Feet apart.\nSit back. ' })).body
  assert.equal(made.description, 'Feet apart.\nSit back.')
  assert.equal((await ann('PATCH', `/exercises/${made.id}`, { name: 'Back Squat' })).body.description, made.description)
  assert.equal((await ann('PATCH', `/exercises/${made.id}`, { description: '' })).body.description, '')
})

test('media: upload, stream, list, and keep private', async () => {
  const { app, as, mediaDir } = await setup()
  const cookie = async (username: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/login', payload: { username, password: 'correct horse' } })
    return { exercise_session: res.cookies[0].value }
  }
  const ann = await as('ann')
  const [annCookie, bobCookie] = [await cookie('ann'), await cookie('bob')]
  const { id } = (await ann('POST', '/exercises', { name: 'Squat', kind: 'reps' })).body
  const upload = (cookies: Record<string, string>, type: string, payload: Buffer) =>
    app.inject({ method: 'POST', url: `/api/exercises/${id}/media`, cookies, payload, headers: { 'content-type': type } })

  const image = (await upload(annCookie, 'image/png', Buffer.from('png bytes'))).json()
  const video = (await upload(annCookie, 'video/mp4', Buffer.from('0123456789'))).json()
  assert.deepEqual((await ann('GET', '/exercises')).body[0].media,
    [{ id: image.id, type: 'image/png' }, { id: video.id, type: 'video/mp4' }])

  const url = `/api/media/${video.id}`
  const full = await app.inject({ url, cookies: annCookie })
  assert.deepEqual([full.statusCode, full.body, full.headers['content-type']], [200, '0123456789', 'video/mp4'])
  const part = await app.inject({ url, cookies: annCookie, headers: { range: 'bytes=2-4' } })
  assert.deepEqual([part.statusCode, part.body], [206, '234'])

  assert.equal((await upload(annCookie, 'image/svg+xml', Buffer.from('<svg/>'))).statusCode, 415)
  assert.equal((await upload(annCookie, 'image/png', Buffer.alloc(0))).statusCode, 400)
  assert.equal((await upload(bobCookie, 'image/png', Buffer.from('x'))).statusCode, 404)
  assert.equal((await app.inject({ url, cookies: bobCookie })).statusCode, 404)
  assert.equal(readdirSync(mediaDir).length, 2)
  // Files stay once uploaded.
  assert.equal((await app.inject({ method: 'DELETE', url, cookies: annCookie })).statusCode, 404)
  assert.equal(readdirSync(mediaDir).length, 2)
})

test('pages are served', async () => {
  const { app } = await setup()
  for (const url of ['/', '/daily', '/profile', '/tags', '/calendar', '/history', '/analytics', '/notes', '/plans', '/activities', '/exercises', '/exercises/new', '/exercises/squat-k7m2x9qf4t']) {
    const res = await app.inject(url)
    assert.equal(res.statusCode, 200, url)
    assert.match(res.headers['content-type'] as string, /text\/html/)
    if (url === '/exercises/new') assert.match(res.body, /id="exercise-form"/)
  }
})

test('days: blanks can be filled in, saved values are locked, and users are separate', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const url = '/days/2026-12-23'
  assert.deepEqual((await ann('PATCH', url, { weight_lb: 180.4 })).body,
    { date: '2026-12-23', weight_lb: 180.4, calories_in: null, calories_out: null, logged_by: [null] })
  await ann('PATCH', url, { calories_in: 2200, calories_out: 0 })
  // One locked value refuses the whole request, and 0 counts as saved.
  await ann('PATCH', '/days/2026-12-22', { weight_lb: 181 })
  assert.equal((await ann('PATCH', '/days/2026-12-22', { weight_lb: 170, calories_in: 2000 })).status, 409)
  assert.equal((await ann('PATCH', url, { calories_out: 5 })).status, 409)
  assert.deepEqual((await ann('GET', '/days')).body, [
    { date: '2026-12-23', weight_lb: 180.4, calories_in: 2200, calories_out: 0, logged_by: [null] },
    { date: '2026-12-22', weight_lb: 181, calories_in: null, calories_out: null, logged_by: [null] },
  ])
  await ann('PATCH', '/days/2024-02-29', { calories_in: 1 })
  assert.deepEqual((await ann('GET', '/days')).body.map((d: any) => d.date), ['2026-12-23', '2026-12-22', '2024-02-29'])

  assert.deepEqual((await bob('GET', '/days')).body, [])
  await bob('PATCH', url, { weight_lb: 150 })
  assert.equal((await ann('GET', '/days')).body[0].weight_lb, 180.4)

  for (const [path, payload] of [
    ['/days/2026-02-30', { weight_lb: 1 }], ['/days/today', { weight_lb: 1 }], ['/days/2026-01-01', {}],
    [url, { weight_lb: null }], [url, { weight_lb: 0 }], [url, { weight_lb: '180' }],
    [url, { calories_in: 1.5 }], [url, { calories_out: -1 }], [url, { steps: 1 }],
  ] as const) {
    assert.equal((await ann('PATCH', path, payload)).status, 400, `${path} ${JSON.stringify(payload)}`)
  }
  // Days can't be deleted.
  assert.equal((await ann('DELETE', url)).status, 404)
  assert.equal((await ann('GET', '/days')).body.length, 3)
})

test('tags: one per exercise, from a fixed list', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const squat = (await ann('POST', '/exercises', { name: 'Squat', kind: 'reps', tag: 'Strength' })).body
  assert.equal(squat.tag, 'Strength')
  assert.equal((await ann('POST', '/exercises', { name: 'Walk', kind: 'reps' })).body.tag, null)
  for (const tag of ['Yoga', 'strength', '', ['Strength', 'Cardio']]) {
    assert.equal((await ann('POST', '/exercises', { name: 'Other', kind: 'reps', tag })).status, 400)
  }
  const url = `/exercises/${squat.id}`
  assert.equal((await ann('PATCH', url, { name: 'Back Squat' })).body.tag, 'Strength')
  for (const tag of [...tags, null]) assert.equal((await ann('PATCH', url, { tag })).body.tag, tag)
  assert.equal((await ann('POST', '/tags', { name: 'New' })).status, 404)
})

test('agents: create a token, list, remove, and keep private', async () => {
  const { app, as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const { status, body } = await ann('POST', '/agents', { name: ' grok ' })
  assert.equal(status, 201)
  assert.equal(body.name, 'grok')
  const works = async () => (await app.inject({ method: 'POST', url: '/mcp', payload: {}, headers: { authorization: `Bearer ${body.token}` } })).statusCode !== 401
  assert.ok(await works())

  assert.equal((await ann('POST', '/agents', { name: 'Grok' })).status, 409)
  assert.equal((await ann('POST', '/agents', { name: 'two words' })).status, 400)
  assert.deepEqual((await ann('GET', '/agents')).body.map((a: any) => [a.name, a.token]), [['grok', body.token]])

  assert.deepEqual((await bob('GET', '/agents')).body, [])
  assert.equal((await bob('DELETE', `/agents/${body.id}`)).status, 404)
  assert.ok(await works())
  assert.equal((await ann('DELETE', `/agents/${body.id}`)).status, 204)
  assert.equal(await works(), false)
})

test('one exercise and its sets', async () => {
  const { as } = await setup()
  const ann = await as('ann')
  const bob = await as('bob')
  const squat = (await ann('POST', '/exercises', { name: 'Squat', kind: 'reps' })).body
  const plank = (await ann('POST', '/exercises', { name: 'Plank', kind: 'duration' })).body
  await ann('POST', '/sets', { exercise_id: squat.id, reps: 5 })
  await ann('POST', '/sets', { exercise_id: plank.id, duration_seconds: 60 })

  assert.match(squat.public_id, /^[2-9a-z]{10}$/)
  assert.notEqual(squat.public_id, plank.public_id)
  for (const ref of [squat.public_id, `squat-${squat.public_id}`, `an-old-name-${squat.public_id}`]) {
    assert.equal((await ann('GET', `/exercises/${ref}`)).body.set_count, 1, ref)
  }
  for (const ref of [String(squat.id), 'squat', `${squat.public_id}-x`]) {
    assert.equal((await ann('GET', `/exercises/${ref}`)).status, 404, ref)
  }
  assert.equal((await bob('GET', `/exercises/${squat.public_id}`)).status, 404)
  assert.equal((await ann('GET', '/sets')).body.sets[1].exercise_public_id, squat.public_id)
  const names = async (who: typeof ann, id: number) =>
    (await who('GET', `/sets?exercise_id=${id}`)).body.sets.map((s: any) => [s.exercise, s.kind])
  assert.deepEqual(await names(ann, squat.id), [['Squat', 'reps']])
  assert.deepEqual(await names(bob, squat.id), [])
})
