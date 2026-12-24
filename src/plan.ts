// The exercises a user plans to do every day, in order. The log page shows which are done today,
// and the calendar marks the days when all of them were.
import { transaction, type DB } from './db.ts'
import { checkDate, LogError } from './log.ts'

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
