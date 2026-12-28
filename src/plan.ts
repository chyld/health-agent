// The exercises and activities a user plans to do on each day of the week, in order. The log page shows which are left today,
// and the calendar marks the days when all of that day's were.
import type { DB } from './db.ts'
import { checkDate, listCalendar, listDone, listNotes, LogError } from './log.ts'
import type { Tag } from './tags.ts'
import { localDates, todayIn } from './timezone.ts'

export const weekdays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
export type Weekday = typeof weekdays[number]
export type PlanItem = { exercise_id: number; days: Weekday[] }
export type PlannedActivity = { activity_id: number; days: Weekday[] }
/** Includes hidden exercises, which come back if they're shown again. Archived activities are taken off instead. */
export type PlanContent = { exercises: PlanItem[]; activities: PlannedActivity[] }
export type Plan = PlanContent & { from_date: string }

const weekdayOf = (date: string) => weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()]

/** Every version of the plan, newest first. Each applies from its date until the next one's. */
export const listPlans = (db: DB, userId: number): Plan[] => db.prepare(`
  SELECT from_date, exercises, activities FROM plans WHERE user_id = ? ORDER BY from_date DESC
`).all(userId).map((row) => ({
  from_date: row.from_date as string, exercises: JSON.parse(row.exercises as string), activities: JSON.parse(row.activities as string),
}))

export function getPlan(db: DB, userId: number): PlanContent {
  const { exercises = [], activities = [] } = listPlans(db, userId)[0] ?? {}
  return { exercises, activities }
}

/**
 * Replaces the plan from this date on, which is today where the user is. Earlier days keep
 * the plan they had. Saving again on the same day replaces that day's, so there's at most one a day.
 * Run it in a transaction, with exercises and activities that are the user's.
 */
export function savePlan(db: DB, userId: number, date: string, { exercises, activities }: PlanContent) {
  checkDate(date)
  // There can be a later one if the user has just flown west. It would hide this one.
  db.prepare('DELETE FROM plans WHERE user_id = ? AND from_date >= ?').run(userId, date)
  // Changing it back on the same day is no change at all.
  if (JSON.stringify(getPlan(db, userId)) === JSON.stringify({ exercises, activities })) return
  db.prepare('INSERT INTO plans (user_id, from_date, exercises, activities) VALUES (?, ?, ?, ?)')
    .run(userId, date, JSON.stringify(exercises), JSON.stringify(activities))
}

/**
 * A month, like 2026-01, as the calendar page shows it: today, and each day with sets, activities done or a note, by the user's own days.
 * A plan is completed when all its exercises and activities for that weekday were logged on the day itself, the same rule as in public/calendar.js.
 */
export function calendarMonth(db: DB, userId: number, timeZone: string, month = todayIn(timeZone).slice(0, 7)) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new LogError(400, 'Use a month like 2026-01')
  const localDate = localDates(timeZone)
  const today = todayIn(timeZone)

  // Times are in UTC, so look a little past both ends of the month.
  const [year, number] = month.split('-').map(Number)
  const edge = (day: number, months = 0) => new Date(Date.UTC(year, number - 1 + months, day)).toISOString().slice(0, 10)
  const sets = listCalendar(db, userId, edge(0), edge(3, 1)).map((set) => ({ ...set, date: localDate(set.performed_at) }))
  const notes = listNotes(db, userId)
  const done = listDone(db, userId, { from: `${month}-01` })
  const plans = listPlans(db, userId)
  const exercises = new Map((db.prepare('SELECT id, name, hidden_at FROM exercises WHERE user_id = ?').all(userId) as
    { id: number; name: string; hidden_at: string | null }[]).map((e) => [e.id, { name: e.name, hidden: e.hidden_at && localDate(e.hidden_at) }]))

  const activityNames = new Map(db.prepare('SELECT id, name FROM activities WHERE user_id = ?').all(userId).map((a) => [a.id as number, a.name as string]))

  const dates = [...new Set([today, ...[...sets, ...notes, ...done].map((entry) => entry.date)])].filter((date) => date.startsWith(month)).sort()
  const days = dates.map((date) => {
    const daySets = sets.filter((set) => set.date === date)
    const counts = new Map<string, { exercise: string; tag: Tag | null; sets: number }>()
    for (const { exercise, tag } of daySets) counts.set(exercise, { exercise, tag, sets: (counts.get(exercise)?.sets ?? 0) + 1 })

    // Hidden exercises can't be logged, so they don't count from the day they were hidden.
    const dayPlan = plans.find((plan) => plan.from_date <= date)
    const plan = (dayPlan?.exercises ?? [])
      .filter(({ exercise_id: id }) => !(exercises.get(id)!.hidden && exercises.get(id)!.hidden! <= date))
    const isPlanned = (item: { days: Weekday[] }) => item.days.includes(weekdayOf(date))
    const planned = plan.filter(isPlanned).map((item) => item.exercise_id)
    const logged = new Set(daySets.map((set) => set.exercise_id))
    const onTheDay = new Set(daySets.filter((set) => localDate(set.created_at) === date).map((set) => set.exercise_id))
    const names = (ids: number[]) => ids.map((id) => exercises.get(id)!.name)

    const plannedActivities = (dayPlan?.activities ?? []).filter(isPlanned).map((item) => item.activity_id)
    const dayDone = done.filter((entry) => entry.date === date)
    const doneOn = new Map(dayDone.map((entry) => [entry.activity_id, localDate(entry.created_at)]))
    const activities = (ids: number[]) => ids.map((id) => activityNames.get(id)!)

    const missing = [...names(planned.filter((id) => !logged.has(id))), ...activities(plannedActivities.filter((id) => !doneOn.has(id)))]
    const late = [...names(planned.filter((id) => logged.has(id) && !onTheDay.has(id))),
      ...activities(plannedActivities.filter((id) => doneOn.has(id) && doneOn.get(id) !== date))]
    const count = planned.length + plannedActivities.length
    return {
      date, exercises: [...counts.values()], ...(dayDone.length && { activities_done: dayDone.map((entry) => entry.activity).sort() }),
      plan_completed: count > 0 && !missing.length && !late.length,
      ...((plan.length || dayPlan?.activities.length) && !count && { rest_day: true }),
      ...(missing.length && { plan_not_logged: missing }), ...(late.length && { plan_logged_too_late: late }),
      note: notes.find((note) => note.date === date)?.text ?? null,
    }
  })
  return { today, timezone: timeZone, days }
}
