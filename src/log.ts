// Logging rules shared by the web API and the MCP server.
import { transaction, type DB } from './db.ts'
import type { Tag } from './tags.ts'
import { localDates, todayIn } from './timezone.ts'

export type Kind = 'weight_reps' | 'reps' | 'duration' | 'distance_duration'
export type SetFields = { reps?: number; weight_lb?: number; duration_seconds?: number; distance_miles?: number }
/** A set to log. Any kind of exercise can have a note. */
export type NewSet = SetFields & { note?: string }
export type DayFields = { weight_lb?: number; calories_in?: number; calories_out?: number }
/** performed_at is a UTC time, or just a date if the set was logged for another day. */
export type LoggedSet = {
  id: number; exercise_id: number; exercise: string; exercise_public_id: string; kind: Kind; performed_at: string
  reps: number | null; weight_lb: number | null; duration_seconds: number | null; distance_miles: number | null
  note: string | null; logged_by: string | null; created_at: string
}
/** Everyone who added to an entry: agents' names, and null for the user. */
type LoggedBy = (string | null)[]
export type Day = { date: string; weight_lb: number | null; calories_in: number | null; calories_out: number | null; logged_by: LoggedBy }

export const fieldsFor: Record<Kind, { required: (keyof SetFields)[]; optional: (keyof SetFields)[] }> = {
  weight_reps: { required: ['weight_lb', 'reps'], optional: [] },
  reps: { required: ['reps'], optional: ['weight_lb'] },
  duration: { required: ['duration_seconds'], optional: [] },
  distance_duration: { required: ['distance_miles', 'duration_seconds'], optional: [] },
}

export const setSchema = {
  reps: { type: 'integer', minimum: 1, maximum: 10_000 },
  weight_lb: { type: 'number', minimum: 0, maximum: 10_000 },
  duration_seconds: { type: 'integer', minimum: 1, maximum: 604_800 },
  distance_miles: { type: 'number', exclusiveMinimum: 0, maximum: 10_000 },
}
export const setNoteSchema = { type: 'string', maxLength: 500 }
export const daySchema = {
  weight_lb: { type: 'number', exclusiveMinimum: 0, maximum: 2000 },
  calories_in: { type: 'integer', minimum: 0, maximum: 100_000 },
  calories_out: { type: 'integer', minimum: 0, maximum: 100_000 },
}

/** Something the user can act on. Fastify turns statusCode and message into the response. */
export class LogError extends Error {
  statusCode: number
  constructor(statusCode: number, message: string) {
    super(message)
    this.statusCode = statusCode
  }
}

const SET = `
  SELECT sets.id, exercise_id, exercises.name AS exercise, public_id AS exercise_public_id, kind, performed_at,
    reps, weight_lb, duration_seconds, distance_miles, note, logged_by, created_at
  FROM sets JOIN exercises ON exercises.id = exercise_id WHERE user_id = ?`
const DAY = 'SELECT date, weight_lb, calories_in, calories_out, logged_by FROM days WHERE user_id = ?'

const withNames = <T extends { logged_by: LoggedBy }>(row: object) =>
  ({ ...row, logged_by: JSON.parse((row as { logged_by: string }).logged_by) }) as T
const addName = (names: LoggedBy | undefined, name: string | null) => JSON.stringify([...new Set([...names ?? [], name])])

type SetQuery = { exerciseId?: number | null; before?: number; limit: number }

/** Newest first, by when they were done. before is the id of the set to continue after. */
export function listSets(db: DB, userId: number, { exerciseId = null, before, limit }: SetQuery) {
  const order = 'ORDER BY performed_at DESC, sets.id DESC LIMIT ?'
  if (before === undefined) {
    return db.prepare(`${SET} AND exercise_id = coalesce(?, exercise_id) ${order}`).all(userId, exerciseId, limit) as LoggedSet[]
  }
  return db.prepare(`
    ${SET} AND exercise_id = coalesce(?, exercise_id) AND (performed_at, sets.id) < (
      SELECT s.performed_at, s.id FROM sets s JOIN exercises e ON e.id = s.exercise_id WHERE s.id = ? AND e.user_id = ?
    ) ${order}`).all(userId, exerciseId, before, userId, limit) as LoggedSet[]
}

/** Dates compare correctly with both kinds of performed_at, since each starts with a date. */
export type CalendarSet = { performed_at: string; created_at: string; exercise_id: number; exercise: string; tag: Tag | null }
export const listCalendar = (db: DB, userId: number, from: string, before: string) => db.prepare(`
  SELECT performed_at, created_at, exercise_id, exercises.name AS exercise, tag FROM sets JOIN exercises ON exercises.id = exercise_id
  WHERE user_id = ? AND performed_at >= ? AND performed_at < ? ORDER BY performed_at, sets.id
`).all(userId, from, before) as CalendarSet[]

/**
 * Logs sets of one exercise, all or none. loggedBy is the agent's name, or null for the user.
 * Without a date, they were done now.
 */
export function logSets(db: DB, userId: number, exerciseId: number, sets: NewSet[],
  { date, loggedBy = null }: { date?: string; loggedBy?: string | null } = {}) {
  if (date !== undefined) checkDate(date)
  const exercise = db.prepare('SELECT kind, hidden_at FROM exercises WHERE id = ? AND user_id = ?').get(exerciseId, userId) as
    { kind: Kind; hidden_at: string | null } | undefined
  if (!exercise) throw new LogError(404, 'Exercise not found')
  if (exercise.hidden_at) throw new LogError(409, 'That exercise is hidden')

  const { required, optional } = fieldsFor[exercise.kind]
  for (const { note, ...set } of sets) {
    const missing = required.filter((f) => set[f] === undefined)
    const extra = (Object.keys(set) as (keyof SetFields)[]).filter((f) => ![...required, ...optional].includes(f))
    if (missing.length) throw new LogError(400, `Missing ${missing.join(', ')}`)
    if (extra.length) throw new LogError(400, `${extra.join(', ')} doesn't apply to this exercise`)
  }

  const insert = db.prepare(`
    INSERT INTO sets (exercise_id, performed_at, reps, weight_lb, duration_seconds, distance_miles, note, logged_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const now = new Date().toISOString()
  return transaction(db, () => sets.map((set) => {
    // For bodyweight exercises, no added weight is recorded as 0.
    const weight = set.weight_lb ?? (exercise.kind === 'reps' ? 0 : null)
    const { lastInsertRowid } = insert.run(exerciseId, date ?? now, set.reps ?? null, weight,
      set.duration_seconds ?? null, set.distance_miles ?? null, set.note?.trim() || null, loggedBy, now)
    return db.prepare(`${SET} AND sets.id = ?`).get(userId, lastInsertRowid) as LoggedSet
  }))
}

export const listDays = (db: DB, userId: number, limit = -1) =>
  db.prepare(`${DAY} ORDER BY date DESC LIMIT ?`).all(userId, limit).map(withNames<Day>)

const dayLabels: Record<keyof DayFields, string> = { weight_lb: 'Weight', calories_in: 'Calories in', calories_out: 'Calories out' }

const isDate = (s: string) => {
  const date = new Date(`${s}T00:00:00Z`)
  return /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(date.getTime()) && date.toISOString().startsWith(s)
}

export function checkDate(date: string) {
  if (!isDate(date)) throw new LogError(400, 'Use a real date, like 2026-01-31')
  // The furthest-ahead timezone is UTC+14.
  if (date > new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10)) throw new LogError(400, 'That date is in the future')
}

/**
 * Creates a day or fills in its blanks, so weight can be logged in the morning and calories
 * at night. A saved value can't be changed. loggedBy is the agent's name, or null for the user.
 */
export function logDay(db: DB, userId: number, date: string, values: DayFields, loggedBy: string | null = null): Day {
  checkDate(date)
  const fields = Object.keys(values) as (keyof DayFields)[]
  if (!fields.length) throw new LogError(400, 'Enter at least one value')
  const find = db.prepare(`${DAY} AND date = ?`)
  const row = find.get(userId, date)
  const current = row && withNames<Day>(row)
  const saved = fields.filter((f) => (current?.[f] ?? null) !== null)
  if (saved.length) {
    throw new LogError(409, `${saved.map((f) => `${dayLabels[f]} is already ${current![f]}`).join(', ')} for this day and can't be changed` +
      (saved.length < fields.length ? '. Nothing was saved, so send the rest on its own' : ''))
  }
  const { weight_lb = null, calories_in = null, calories_out = null } = { ...current, ...values }
  db.prepare(`
    INSERT INTO days (user_id, date, weight_lb, calories_in, calories_out, logged_by) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, date) DO UPDATE SET
      weight_lb = excluded.weight_lb, calories_in = excluded.calories_in, calories_out = excluded.calories_out,
      logged_by = excluded.logged_by
  `).run(userId, date, weight_lb, calories_in, calories_out, addName(current?.logged_by, loggedBy))
  return withNames<Day>(find.get(userId, date)!)
}

export type Note = { date: string; text: string; logged_by: LoggedBy }

export const MAX_NOTE = 5000

export const listNotes = (db: DB, userId: number, limit = -1) =>
  db.prepare('SELECT date, text, logged_by FROM notes WHERE user_id = ? ORDER BY date DESC LIMIT ?').all(userId, limit).map(withNames<Note>)

function findNote(db: DB, userId: number, date: string): Note | undefined {
  const row = db.prepare('SELECT date, text, logged_by FROM notes WHERE user_id = ? AND date = ?').get(userId, date)
  return row && withNames<Note>(row)
}

/** Saves the note for a day, replacing any it had. Blank text removes it. loggedBy is the agent's name, or null for the user. */
export function saveNote(db: DB, userId: number, date: string, text: string, loggedBy: string | null = null): Note {
  checkDate(date)
  const current = findNote(db, userId, date)
  const next = text.trim()
  if (!next) {
    db.prepare('DELETE FROM notes WHERE user_id = ? AND date = ?').run(userId, date)
    return { date, text: '', logged_by: [] }
  }
  if (current?.text === next) return current
  db.prepare(`
    INSERT INTO notes (user_id, date, text, logged_by) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, date) DO UPDATE SET text = excluded.text, logged_by = excluded.logged_by
  `).run(userId, date, next, addName(current?.logged_by, loggedBy))
  return findNote(db, userId, date)!
}

/** Adds to the note for a day, keeping what's there. Adding the same text again changes nothing, in case a call is retried. */
export function addToNote(db: DB, userId: number, date: string, text: string, loggedBy: string | null): Note {
  checkDate(date)
  const added = text.trim()
  if (!added) throw new LogError(400, 'Nothing was added, because the text was blank. Any note already there is unchanged, and can only be erased in the app.')
  const current = findNote(db, userId, date)
  if (current && `\n${current.text}\n`.includes(`\n${added}\n`)) return current
  const combined = current ? `${current.text}\n${added}` : added
  if (combined.length > MAX_NOTE) throw new LogError(400, `A day's note can have ${MAX_NOTE} characters at most, and this would make ${combined.length}`)
  return saveNote(db, userId, date, combined, loggedBy)
}

/** An activity done on a day. logged_by is the agent's name, or null for the user. */
export type Done = { activity_id: number; activity: string; date: string; created_at: string; logged_by: string | null }

const DONE = `
  SELECT activity_id, activities.name AS activity, date, created_at, logged_by
  FROM activity_log JOIN activities ON activities.id = activity_id WHERE user_id = ?`

/** Newest first, from a date on if there is one. */
export const listDone = (db: DB, userId: number, { from = '', limit = -1 }: { from?: string; limit?: number } = {}) =>
  db.prepare(`${DONE} AND date >= ? ORDER BY date DESC, created_at DESC, activity_id DESC LIMIT ?`).all(userId, from, limit) as Done[]

const findDone = (db: DB, userId: number, activityId: number, date: string) =>
  db.prepare(`${DONE} AND activity_id = ? AND date = ?`).get(userId, activityId, date) as Done | undefined

/** Marks an activity done for a day. Doing so again changes nothing, and isNew is false. */
export function markDone(db: DB, userId: number, activityId: number, date: string, loggedBy: string | null = null): { done: Done; isNew: boolean } {
  checkDate(date)
  const activity = db.prepare('SELECT archived_at FROM activities WHERE id = ? AND user_id = ?').get(activityId, userId)
  if (!activity) throw new LogError(404, 'Activity not found')
  if (activity.archived_at) throw new LogError(409, 'That activity is archived')
  const { changes } = db.prepare('INSERT INTO activity_log (activity_id, date, created_at, logged_by) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(activityId, date, new Date().toISOString(), loggedBy)
  return { done: findDone(db, userId, activityId, date)!, isNew: changes > 0 }
}

/** For one marked done by mistake. Only works until the end of the day it was marked on, by the user's time zone. */
export function undoDone(db: DB, userId: number, activityId: number, date: string, timeZone: string) {
  const done = findDone(db, userId, activityId, date)
  if (!done) throw new LogError(404, "That activity isn't marked done")
  if (localDates(timeZone)(done.created_at) !== todayIn(timeZone)) {
    throw new LogError(409, 'This can only be undone on the day it was marked done')
  }
  db.prepare('DELETE FROM activity_log WHERE activity_id = ? AND date = ?').run(activityId, date)
}
