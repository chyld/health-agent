// Groups of exercises, which the user puts on days of the week. The plan is worked out from them.
import { transaction, type DB } from './db.ts'
import { LogError } from './log.ts'
import { getPlan, savePlan, weekdays, type PlanItem, type Weekday } from './plan.ts'

export type Group = { name: string; exercise_ids: number[]; days: Weekday[] }
/** ungrouped has the exercises that were chosen but aren't in a group yet. */
export type Groups = { groups: Group[]; ungrouped: number[] }

const inOrder = (days: Weekday[]) => weekdays.filter((day) => days.includes(day))

/** An exercise can be in several groups, and is planned for the days of all of them. */
function planFrom(groups: Group[]): PlanItem[] {
  const days = new Map<number, Weekday[]>()
  for (const group of groups) {
    for (const id of group.days.length ? group.exercise_ids : []) days.set(id, [...days.get(id) ?? [], ...group.days])
  }
  return [...days].map(([exercise_id, days]) => ({ exercise_id, days: inOrder(days) }))
}

/** A plan from before there were groups gets one for each set of days in it. */
function groupsFrom(plan: PlanItem[]): Group[] {
  return [...Map.groupBy(plan, (item) => item.days.join()).values()]
    .map((items, i) => ({ name: `Group ${i + 1}`, exercise_ids: items.map((item) => item.exercise_id), days: items[0].days }))
}

export function getGroups(db: DB, userId: number): Groups {
  const row = db.prepare('SELECT groups, ungrouped FROM plan_groups WHERE user_id = ?').get(userId) as { groups: string; ungrouped: string } | undefined
  return row ? { groups: JSON.parse(row.groups), ungrouped: JSON.parse(row.ungrouped) } : { groups: groupsFrom(getPlan(db, userId)), ungrouped: [] }
}

/** Replaces all the groups, and the plan from this date on. */
export function saveGroups(db: DB, userId: number, date: string, { groups, ungrouped }: Groups) {
  const find = db.prepare('SELECT 1 FROM exercises WHERE id = ? AND user_id = ?')
  if (![...ungrouped, ...groups.flatMap((group) => group.exercise_ids)].every((id) => find.get(id, userId))) {
    throw new LogError(400, 'One of those exercises no longer exists')
  }
  const tidy = groups.map(({ name, exercise_ids, days }) => ({ name: name.trim(), exercise_ids, days: inOrder(days) }))
  transaction(db, () => {
    savePlan(db, userId, date, planFrom(tidy))
    db.prepare(`
      INSERT INTO plan_groups (user_id, groups, ungrouped) VALUES (?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET groups = excluded.groups, ungrouped = excluded.ungrouped
    `).run(userId, JSON.stringify(tidy), JSON.stringify(ungrouped))
  })
}
