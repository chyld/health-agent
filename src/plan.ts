// The exercises a user plans to do every day, in order. The log page shows which are done today,
// and the calendar marks the days when all of them were.
import { transaction, type DB } from './db.ts'
import { checkDate, listCalendar, listNotes, LogError } from './log.ts'
import type { Tag } from './tags.ts'

/** exercise_ids includes hidden exercises, which come back if they're shown again. */
export type Plan = { from_date: string; exercise_ids: number[] }

/** Every version of the plan, newest first. Each applies from its date until the next one's. */
export const listPlans = (db: DB, userId: number): Plan[] => db.prepare(`
  SELECT from_date, exercise_ids FROM plans WHERE user_id = ? ORDER BY from_date DESC
`).all(userId).map((row) => ({ from_date: row.from_date as string, exercise_ids: JSON.parse(row.exercise_ids as string) }))

export const getPlan = (db: DB, userId: number): number[] => listPlans(db, userId)[0]?.exercise_ids ?? []

/**
 * Replaces the plan from this date on, which is today where the user is. Earlier days keep
 * the plan they had. Saving again on the same day replaces that day's, so there's at most one a day.
 */
export function savePlan(db: DB, userId: number, date: string, exerciseIds: number[]): number[] {
  checkDate(date)
  const find = db.prepare('SELECT 1 FROM exercises WHERE id = ? AND user_id = ?')
  if (!exerciseIds.every((id) => find.get(id, userId))) throw new LogError(400, 'One of those exercises no longer exists')
  transaction(db, () => {
    // There can be a later one if the user has just flown west. It would hide this one.
    db.prepare('DELETE FROM plans WHERE user_id = ? AND from_date >= ?').run(userId, date)
    // Changing it back on the same day is no change at all.
    if (getPlan(db, userId).join() === exerciseIds.join()) return
    db.prepare('INSERT INTO plans (user_id, from_date, exercise_ids) VALUES (?, ?, ?)').run(userId, date, JSON.stringify(exerciseIds))
  })
  return exerciseIds
}

/**
 * A month, like 2026-01, as the calendar page shows it: each day with sets or a note, by the user's own days.
 * A plan is completed when all its exercises were logged on the day itself, the same rule as in public/calendar.js.
 */
export function calendarMonth(db: DB, userId: number, month: string, timeZone: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new LogError(400, 'Use a month like 2026-01')
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }) // like 2026-01-31
  } catch {
    throw new LogError(400, `Unknown timezone "${timeZone}". Use a name like America/New_York`)
  }
  const localDate = (time: string) => (time.includes('T') ? format.format(new Date(time)) : time)

  // Times are in UTC, so look a little past both ends of the month.
  const [year, number] = month.split('-').map(Number)
  const edge = (day: number, months = 0) => new Date(Date.UTC(year, number - 1 + months, day)).toISOString().slice(0, 10)
  const sets = listCalendar(db, userId, edge(0), edge(3, 1)).map((set) => ({ ...set, date: localDate(set.performed_at) }))
  const notes = listNotes(db, userId)
  const plans = listPlans(db, userId)
  const hidden = new Map(db.prepare('SELECT id, hidden_at FROM exercises WHERE user_id = ? AND hidden_at IS NOT NULL').all(userId)
    .map((e) => [e.id as number, localDate(e.hidden_at as string)]))

  const dates = [...new Set([...sets, ...notes].map((entry) => entry.date))].filter((date) => date.startsWith(month)).sort()
  return dates.map((date) => {
    const daySets = sets.filter((set) => set.date === date)
    const counts = new Map<string, { exercise: string; tag: Tag | null; sets: number }>()
    for (const { exercise, tag } of daySets) counts.set(exercise, { exercise, tag, sets: (counts.get(exercise)?.sets ?? 0) + 1 })
    const needed = (plans.find((plan) => plan.from_date <= date)?.exercise_ids ?? [])
      .filter((id) => !(hidden.has(id) && hidden.get(id)! <= date))
    const onTheDay = new Set(daySets.filter((set) => localDate(set.created_at) === date).map((set) => set.exercise_id))
    return {
      date, exercises: [...counts.values()], plan_completed: needed.length > 0 && needed.every((id) => onTheDay.has(id)),
      note: notes.find((note) => note.date === date)?.text ?? null,
    }
  })
}
