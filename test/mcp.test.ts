import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { after, test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { addAgent } from '../src/agents.ts'
import { buildApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'
import { listDays, listNotes, logDay, saveNote } from '../src/log.ts'
import { todayIn } from '../src/timezone.ts'

const db = openDb(':memory:')
const app = await buildApp(db, { mediaDir: tmpdir() })
const url = `${await app.listen({ port: 0, host: '127.0.0.1' })}/mcp`
after(() => app.close())

db.exec(`
  INSERT INTO users (id, username, password_hash, created_at) VALUES (1, 'ann', '', ''), (2, 'bob', '', '');
  INSERT INTO exercises (id, public_id, user_id, name, kind, hidden_at) VALUES
    (1, 'a', 1, 'Goblet Squat', 'weight_reps', NULL), (2, 'b', 1, 'Push-up', 'reps', NULL),
    (3, 'c', 1, 'Old Lift', 'reps', '2026-01-01'), (4, 'd', 2, 'Bob Curl', 'reps', NULL);
`)

// For the calendar: plans, sets logged at a time, and one added later.
db.exec(`
  INSERT INTO users (id, username, password_hash, created_at) VALUES (3, 'cat', '', '');
  INSERT INTO exercises (id, public_id, user_id, name, kind, tag, hidden_at) VALUES (10, 'x', 3, 'Run', 'reps', 'Cardio', NULL),
    (11, 'y', 3, 'Row', 'reps', 'Cardio', NULL), (12, 'z', 3, 'Gone', 'reps', NULL, '2026-11-01T12:00:00.000Z');
  INSERT INTO notes VALUES (3, '2026-11-05', 'Rest', '[null]');
  INSERT INTO sets (exercise_id, reps, performed_at, created_at) VALUES
    (10, 1, '2026-11-01T15:00:00.000Z', '2026-11-01T15:00:00.000Z'), (11, 1, '2026-11-02T15:00:00.000Z', '2026-11-02T15:00:00.000Z'),
    (10, 1, '2026-11-02T16:00:00.000Z', '2026-11-02T16:00:00.000Z'), (10, 1, '2026-11-03T03:00:00.000Z', '2026-11-03T03:00:00.000Z'),
    (11, 1, '2026-11-03T15:00:00.000Z', '2026-11-03T15:00:00.000Z'), (10, 1, '2026-11-03', '2026-11-06T15:00:00.000Z');
`)

db.exec("UPDATE users SET timezone = 'America/Los_Angeles' WHERE id = 1; UPDATE users SET timezone = 'America/New_York' WHERE id = 3")

const plan = (userId: number, date: string, days: Record<number, string>) =>
  db.prepare('INSERT INTO plans (user_id, from_date, exercises) VALUES (?, ?, ?)')
    .run(userId, date, JSON.stringify(Object.entries(days).map(([id, list]) => ({ exercise_id: Number(id), days: list.split(' ') }))))
const daily = 'sun mon tue wed thu fri sat'
plan(3, '2026-11-02', { 10: daily, 11: daily, 12: daily })
plan(3, '2026-11-04', { 10: daily })

async function connect(token: string, mode: 'auto' | 'legacy' = 'auto') {
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  after(() => client.close())
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }
    const { text } = result.content[0]
    return result.isError ? { error: text } : { ok: JSON.parse(text) }
  }
  return { client, call }
}

const grok = addAgent(db, 1, 'grok')
const count = () => db.prepare('SELECT count(*) AS n FROM sets WHERE exercise_id < 10').get()!.n

test('needs a valid token', async () => {
  for (const headers of [{}, { authorization: 'Bearer nope' }, { authorization: grok }] as Record<string, string>[]) {
    const res = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' })
    assert.equal(res.status, 401)
    assert.equal(res.headers.get('www-authenticate'), 'Bearer')
  }
  // An agent's token is not a login.
  assert.equal((await fetch(url.replace('/mcp', '/api/sets'), { headers: { authorization: `Bearer ${grok}` } })).status, 401)
})

for (const mode of ['auto', 'legacy'] as const) {
  test(`explains itself to ${mode === 'auto' ? 'current' : 'older'} clients`, async () => {
    const { client } = await connect(grok, mode)
    assert.match(client.getInstructions()!, /ann's personal exercise log/)
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map((t) => [t.name, t.annotations?.readOnlyHint]), [['list_exercises', true], ['log_sets', false],
      ['log_day', false], ['log_note', false], ['list_activities', true], ['log_activity', false], ['recent_sets', true],
      ['recent_days', true], ['recent_notes', true], ['recent_activities', true],
      ['list_plans', true], ['list_tags', true], ['calendar', true]])
  })
}

test('logs sets for its own user only', async () => {
  const { call } = await connect(grok)
  assert.deepEqual((await call('list_exercises')).ok.map((e: any) => [e.name, e.required_fields]),
    [['Goblet Squat', ['weight_lb', 'reps']], ['Push-up', ['reps']]])

  const sets = [{ weight_lb: 135, reps: 8 }, { weight_lb: 135, reps: 7 }]
  const { ok } = await call('log_sets', { exercise: 'goblet squat', sets })
  assert.deepEqual(ok.saved.map(({ performed_at, ...s }: any) => s), sets.map((s) => ({ exercise: 'Goblet Squat', ...s })))
  assert.deepEqual(db.prepare('SELECT DISTINCT logged_by FROM sets WHERE exercise_id < 10').all().map((r) => r.logged_by), ['grok'])
  assert.deepEqual((await call('recent_sets', { limit: 1 })).ok.map((s: any) => s.reps), [7])

  for (const [args, message] of [
    [{ exercise: 'Bob Curl', sets: [{ reps: 1 }] }, /No exercise named "Bob Curl"\. Available: Goblet Squat, Push-up/],
    [{ exercise: 'Old Lift', sets: [{ reps: 1 }] }, /No exercise named/],
    [{ exercise: 'Goblet Squat', sets: [{ weight_lb: 100, reps: 5 }, { reps: 5 }] }, /Missing weight_lb/],
    [{ exercise: 'Push-up', sets: [{ reps: 0 }] }, /reps/],
    [{ exercise: 'Push-up', sets: [] }, /sets/],
  ] as const) {
    assert.match((await call('log_sets', args)).error!, message)
  }
  assert.equal(count(), 2, 'a refused call saves nothing')
})

test('a retried call is not saved twice', async () => {
  const { call } = await connect(grok)
  const before = Number(count())
  const args = { exercise: 'Push-up', sets: [{ reps: 12 }, { reps: 10 }] }
  assert.ok((await call('log_sets', args)).ok)
  assert.match((await call('log_sets', args)).error!, /nothing was saved/)
  assert.equal(count(), before + 2)
  assert.ok((await call('log_sets', { ...args, repeat: true })).ok)
  assert.ok((await call('log_sets', { ...args, sets: [{ reps: 9 }] })).ok)
  assert.equal(count(), before + 5)

  const earlier = { ...args, date: '2026-12-01' }
  assert.deepEqual((await call('log_sets', earlier)).ok.saved.map((s: any) => s.performed_at), ['2026-12-01', '2026-12-01'])
  assert.match((await call('log_sets', earlier)).error!, /nothing was saved/)
  assert.ok((await call('log_sets', { ...args, date: '2026-12-02' })).ok, 'the same sets on another day are not a repeat')
  assert.equal(count(), before + 9)
})

test('logs a note with a set', async () => {
  const { call } = await connect(grok)
  const sets = [{ reps: 21, note: ' Knee sore ' }, { reps: 20 }]
  const { saved } = (await call('log_sets', { exercise: 'Push-up', sets })).ok
  assert.deepEqual(saved.map((s: any) => s.note), ['Knee sore', undefined])
  assert.deepEqual((await call('recent_sets', { limit: 2 })).ok.map((s: any) => s.note), [undefined, 'Knee sore'])
  // Sending them again to change a note would log the sets twice.
  assert.match((await call('log_sets', { exercise: 'Push-up', sets: [{ reps: 21 }, { reps: 20 }] })).error!, /nothing was saved/)
})

test('logs a day once', async () => {
  const { call } = await connect(grok)
  assert.deepEqual((await call('log_day', { date: '2026-12-01', weight_lb: 180.5 })).ok.saved,
    { date: '2026-12-01', weight_lb: 180.5, calories_in: null, calories_out: null })
  assert.match((await call('log_day', { date: '2026-12-01', weight_lb: 170, calories_in: 2000 })).error!, /Weight is already 180.5 .*Nothing was saved/)
  assert.ok((await call('log_day', { date: '2026-12-01', calories_in: 2000 })).ok)
  assert.match((await call('log_day', { date: '2999-01-01', weight_lb: 1 })).error!, /future/)
  assert.deepEqual((await call('recent_days')).ok, [{ date: '2026-12-01', weight_lb: 180.5, calories_in: 2000, calories_out: null }])
})

test('remembers who added to a day', async () => {
  const { call } = await connect(grok)
  logDay(db, 1, '2026-12-03', { weight_lb: 180 })
  await call('log_day', { date: '2026-12-03', calories_in: 2000 })
  await call('log_day', { date: '2026-12-03', calories_out: 2500 })
  assert.deepEqual(listDays(db, 1).find((d) => d.date === '2026-12-03')!.logged_by, [null, 'grok'])
})

test('adds to notes without replacing them', async () => {
  const { call } = await connect(grok)
  db.exec("INSERT INTO notes VALUES (1, '2026-12-01', 'Slept badly', '[null]'), (2, '2026-12-01', 'Private', '[null]')")
  const both = { date: '2026-12-01', text: 'Slept badly\nKnee sore' }
  assert.deepEqual((await call('log_note', { date: '2026-12-01', text: ' Knee sore ' })).ok.saved, both)
  assert.deepEqual((await call('log_note', { date: '2026-12-01', text: 'Knee sore' })).ok.saved, both, 'a retry adds nothing')
  assert.match((await call('log_note', { date: '2026-12-01', text: 'x'.repeat(4990) })).error!, /5000 characters/)
  for (const text of ['', '  ']) assert.match((await call('log_note', { date: '2026-12-01', text })).error!, /Nothing was added.*unchanged/)
  assert.match((await call('log_note', { date: '2999-01-01', text: 'x' })).error!, /future/)
  assert.deepEqual((await call('recent_notes')).ok, [both])
  // Who wrote it: the user first, then the agent. Then the user edits one the agent made.
  assert.deepEqual(listNotes(db, 1)[0].logged_by, [null, 'grok'])
  await call('log_note', { date: '2026-12-02', text: 'From grok' })
  assert.deepEqual(listNotes(db, 1)[0].logged_by, ['grok'])
  saveNote(db, 1, '2026-12-02', 'From grok')
  assert.deepEqual(listNotes(db, 1)[0].logged_by, ['grok'], 'saving without a change adds nobody')
  saveNote(db, 1, '2026-12-02', 'Edited')
  assert.deepEqual(listNotes(db, 1)[0].logged_by, ['grok', null])
})

test('shows plans, tags and the calendar', async () => {
  const token = addAgent(db, 3, 'grok')
  const { call } = await connect(token)
  const every = (exercise: string) => ({ exercise, days: 'every day' })
  assert.deepEqual((await call('list_plans')).ok, [{ from_date: '2026-11-04', current: true, exercises: [every('Run')] },
    { from_date: '2026-11-02', current: false, exercises: [every('Run'), every('Row'), every('Gone (hidden)')] }])
  const byTag = Object.fromEntries((await call('list_tags')).ok.map((t: any) => [t.tag, t.exercises]))
  assert.deepEqual([byTag.Cardio, byTag.Strength, byTag.null], [['Row', 'Run'], [], []])

  const run = (sets: number) => ({ exercise: 'Run', tag: 'Cardio', sets })
  const row = { exercise: 'Row', tag: 'Cardio', sets: 1 }
  const { days, ...where } = (await call('calendar', { month: '2026-11' })).ok
  assert.deepEqual(where, { today: todayIn('America/New_York'), timezone: 'America/New_York' })
  assert.deepEqual(days, [
    { date: '2026-11-01', exercises: [run(1)], plan_completed: false, note: null }, // before the first plan
    { date: '2026-11-02', exercises: [row, run(2)], plan_completed: true, note: null }, // 03:00 UTC is still the day before
    { date: '2026-11-03', exercises: [run(1), row], plan_completed: false, plan_logged_too_late: ['Run'], note: null }, // Run was added later
    { date: '2026-11-05', exercises: [], plan_completed: false, plan_not_logged: ['Run'], note: 'Rest' },
  ])
  assert.match((await call('calendar', { month: '2026-13' })).error!, /month/)
  // Today is always there, so what's left can be seen before anything is logged.
  assert.deepEqual((await call('calendar')).ok.days.find((d: any) => d.date === todayIn('America/New_York')).plan_not_logged, ['Run'])
})

test("goes by the user's own today", async () => {
  // Whatever the time is, one of these is a day ahead of the other.
  const [east, west] = ['Pacific/Kiritimati', 'Pacific/Pago_Pago']
  const [tomorrow, today] = [todayIn(east), todayIn(west)]
  assert.ok(tomorrow > today)
  db.prepare("INSERT INTO users (id, username, password_hash, created_at, timezone) VALUES (4, 'dan', '', '', ?)").run(west)
  db.exec("INSERT INTO exercises (id, public_id, user_id, name, kind) VALUES (20, 'w', 4, 'Dip', 'reps')")
  const { call } = await connect(addAgent(db, 4, 'grok'))
  for (const [name, args] of [['log_sets', { exercise: 'Dip', sets: [{ reps: 5 }] }], ['log_day', { weight_lb: 180 }], ['log_note', { text: 'Hi' }]] as const) {
    assert.match((await call(name, { ...args, date: tomorrow })).error!, new RegExp(`future.*today is ${today}`), name)
    assert.ok((await call(name, args)).ok, name)
  }
  assert.equal((await call('recent_days')).ok[0].date, today)
  assert.equal((await call('recent_notes')).ok[0].date, today)
  // Sending today's date is the same as leaving it out.
  assert.match((await call('log_sets', { exercise: 'Dip', sets: [{ reps: 6 }], date: today })).ok.saved[0].performed_at, /T/)

  db.exec('UPDATE users SET timezone = NULL WHERE id = 4')
  assert.match((await call('log_note', { text: 'x' })).error!, /open the app once/)
  assert.match((await call('calendar')).error!, /open the app once/)
  assert.ok((await call('log_sets', { exercise: 'Dip', sets: [{ reps: 7 }] })).ok, "sets done now don't need it")
})

test('judges each day by what was planned for that weekday', async () => {
  db.exec(`
    INSERT INTO users (id, username, password_hash, created_at, timezone) VALUES (5, 'eve', '', '', 'UTC');
    INSERT INTO exercises (id, public_id, user_id, name, kind) VALUES (30, 'u', 5, 'Push-up', 'reps'), (31, 'v', 5, 'Hike', 'reps');
    INSERT INTO sets (exercise_id, reps, performed_at, created_at) VALUES (30, 1, '2026-11-02T12:00:00.000Z', '2026-11-02T12:00:00.000Z'),
      (30, 1, '2026-11-03T12:00:00.000Z', '2026-11-03T12:00:00.000Z'), (30, 1, '2026-11-04T12:00:00.000Z', '2026-11-04T12:00:00.000Z');
  `)
  plan(5, '2026-11-02', { 30: 'mon tue', 31: 'tue' }) // a Monday
  const { call } = await connect(addAgent(db, 5, 'grok'))
  assert.deepEqual((await call('list_plans')).ok[0].exercises, [{ exercise: 'Push-up', days: ['mon', 'tue'] }, { exercise: 'Hike', days: ['tue'] }])
  const days = (await call('calendar', { month: '2026-11' })).ok.days.map(({ exercises, note, ...day }: any) => day)
  assert.deepEqual(days, [
    { date: '2026-11-02', plan_completed: true },
    { date: '2026-11-03', plan_completed: false, plan_not_logged: ['Hike'] },
    { date: '2026-11-04', plan_completed: false, rest_day: true },
  ])
})

test('logs activities, which count toward the plan', async () => {
  db.exec(`
    INSERT INTO users (id, username, password_hash, created_at, timezone) VALUES (6, 'fay', '', '', 'UTC');
    INSERT INTO exercises (id, public_id, user_id, name, kind) VALUES (40, 't', 6, 'Push-up', 'reps');
    INSERT INTO sets (exercise_id, reps, performed_at, created_at) VALUES (40, 1, '2026-11-02T12:00:00.000Z', '2026-11-02T12:00:00.000Z'),
      (40, 1, '2026-11-09T12:00:00.000Z', '2026-11-09T12:00:00.000Z');
    INSERT INTO activities (id, user_id, name, description, archived_at, links) VALUES (1, 6, 'Ice knee', '15 minutes', NULL, '["https://example.com/"]'),
      (2, 6, 'Old one', '', '2026-01-01T00:00:00.000Z', '[]'), (3, 1, 'Private', '', NULL, '[]');
    INSERT INTO activity_log VALUES (1, '2026-11-02', '2026-11-02T13:00:00.000Z', NULL), (1, '2026-11-04', '2026-11-05T13:00:00.000Z', NULL),
      (1, '2026-11-06', '2026-11-06T13:00:00.000Z', NULL);
  `)
  db.prepare("INSERT INTO plans (user_id, from_date, exercises, activities) VALUES (6, '2026-11-02', ?, ?)").run(
    JSON.stringify([{ exercise_id: 40, days: ['mon'] }]), JSON.stringify([{ activity_id: 1, days: ['mon', 'wed', 'fri'] }]))
  const { call } = await connect(addAgent(db, 6, 'grok'))
  const days = ['mon', 'wed', 'fri']
  assert.deepEqual((await call('list_activities')).ok, [{ name: 'Ice knee', description: '15 minutes', links: ['https://example.com/'], days }])
  assert.deepEqual((await call('list_plans')).ok[0].activities, [{ activity: 'Ice knee', days }])
  const activities_done = ['Ice knee']
  assert.deepEqual((await call('calendar', { month: '2026-11' })).ok.days.map(({ exercises, note, ...day }: any) => day), [
    { date: '2026-11-02', activities_done, plan_completed: true },
    { date: '2026-11-04', activities_done, plan_completed: false, plan_logged_too_late: ['Ice knee'] },
    { date: '2026-11-06', activities_done, plan_completed: true }, // only an activity was planned
    { date: '2026-11-09', plan_completed: false, plan_not_logged: ['Ice knee'] },
  ])

  const saved = { activity: 'Ice knee', date: todayIn('UTC') }
  assert.deepEqual((await call('log_activity', { activity: 'ice knee' })).ok, { saved })
  assert.deepEqual((await call('log_activity', { activity: 'Ice knee' })).ok, { already_done: saved })
  assert.deepEqual((await call('recent_activities', { limit: 1 })).ok, [saved])
  assert.equal(db.prepare('SELECT logged_by FROM activity_log WHERE date = ?').get(saved.date)!.logged_by, 'grok')
  for (const activity of ['Old one', 'Private']) assert.match((await call('log_activity', { activity })).error!, /No activity named.*Available: Ice knee$/)
  assert.match((await call('log_activity', { activity: 'Ice knee', date: '2999-01-01' })).error!, /future/)
})

test('removing an agent stops it', async () => {
  const token = addAgent(db, 2, 'grok')
  const { call } = await connect(token)
  assert.deepEqual((await call('recent_sets')).ok, [])
  db.exec('DELETE FROM agents WHERE user_id = 2')
  await assert.rejects(call('recent_sets'))
})
