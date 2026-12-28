// Temporary things to do, such as something a doctor asked for. They go on days in the plan but aren't exercises:
// they're only ever done or not, and are archived once they're over. Marking them done is in log.ts.
import { transaction, type DB } from './db.ts'
import { LogError } from './log.ts'
import { getPlan, savePlan, type Weekday } from './plan.ts'

/** days are the ones it's planned for now, and done_count is how many days it was done on. */
export type Activity = { id: number; name: string; description: string; links: string[]; archived_at: string | null; done_count: number; days: Weekday[] }

export function listActivities(db: DB, userId: number): Activity[] {
  const planned = new Map(getPlan(db, userId).activities.map((item) => [item.activity_id, item.days]))
  return (db.prepare(`
    SELECT id, name, description, links, archived_at, (SELECT count(*) FROM activity_log WHERE activity_id = activities.id) AS done_count
    FROM activities WHERE user_id = ? ORDER BY name
  `).all(userId) as (Omit<Activity, 'days' | 'links'> & { links: string })[])
    .map((activity) => ({ ...activity, links: JSON.parse(activity.links), days: planned.get(activity.id) ?? [] }))
}

export const findActivity = (db: DB, userId: number, id: number) => listActivities(db, userId).find((activity) => activity.id === id)

/**
 * Tidies web addresses, leaving out blank ones. They can be typed without the https://. Pages make these into links,
 * so anything else that a link can do, such as run code, is refused.
 */
function tidyLinks(links: string[]): string[] {
  return [...new Set(links.map((link) => link.trim()).filter(Boolean).map((link) => {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(link)
    const url = URL.parse(hasScheme ? link : `https://${link}`)
    if (!url || !['http:', 'https:'].includes(url.protocol) || (!hasScheme && !url.hostname.includes('.'))) {
      throw new LogError(400, `"${link}" isn't a web address`)
    }
    return url.href
  }))]
}

export function addActivity(db: DB, userId: number, name: string, description: string, links: string[]): Activity {
  const { lastInsertRowid } = db.prepare('INSERT INTO activities (user_id, name, description, links) VALUES (?, ?, ?, ?)')
    .run(userId, name, description, JSON.stringify(tidyLinks(links)))
  return findActivity(db, userId, Number(lastInsertRowid))!
}

type Changes = { name?: string; description?: string; links?: string[]; archived?: boolean; date?: string }

/**
 * Archiving takes it off the plan from the date on, which is today where the user is. What was done is kept, and
 * earlier days keep the plan they had. Once restored, it can be put on days again.
 */
export function changeActivity(db: DB, userId: number, id: number, { name, description, links, archived, date }: Changes): Activity {
  return transaction(db, () => {
    const activity = findActivity(db, userId, id)
    if (!activity) throw new LogError(404, 'Activity not found')
    if (archived && activity.days.length) {
      if (date === undefined) throw new LogError(400, 'Send the date to archive it from')
      const plan = getPlan(db, userId)
      savePlan(db, userId, date, { ...plan, activities: plan.activities.filter((item) => item.activity_id !== id) })
    }
    const archivedAt = archived === undefined ? activity.archived_at : archived ? activity.archived_at ?? new Date().toISOString() : null
    db.prepare('UPDATE activities SET name = ?, description = ?, links = ?, archived_at = ? WHERE id = ?')
      .run(name ?? activity.name, description ?? activity.description, JSON.stringify(links ? tidyLinks(links) : activity.links), archivedAt, id)
    return findActivity(db, userId, id)!
  })
}
