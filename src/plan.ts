// The exercises a user plans to do every day, in order. The log page shows which are done today.
import { transaction, type DB } from './db.ts'
import { LogError } from './log.ts'

/** Ids of the planned exercises. Includes hidden ones, which come back if they're shown again. */
export const getPlan = (db: DB, userId: number) => db.prepare(`
  SELECT exercise_id FROM plan_exercises JOIN exercises ON exercises.id = exercise_id WHERE user_id = ? ORDER BY position
`).all(userId).map((row) => row.exercise_id as number)

/** Replaces the whole plan. */
export function savePlan(db: DB, userId: number, exerciseIds: number[]): number[] {
  transaction(db, () => {
    db.prepare('DELETE FROM plan_exercises WHERE exercise_id IN (SELECT id FROM exercises WHERE user_id = ?)').run(userId)
    const insert = db.prepare('INSERT INTO plan_exercises (exercise_id, position) SELECT id, ? FROM exercises WHERE id = ? AND user_id = ?')
    for (const [position, id] of exerciseIds.entries()) {
      if (!insert.run(position, id, userId).changes) throw new LogError(400, 'One of those exercises no longer exists')
    }
  })
  return exerciseIds
}
