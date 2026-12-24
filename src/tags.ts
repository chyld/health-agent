import type { DB } from './db.ts'

// Each color needs a matching .tag-<color> rule in public/style.css.
export const tagColors = ['red', 'orange', 'yellow', 'green', 'teal', 'cyan', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray'] as const
export type TagColor = typeof tagColors[number]

const starterTags: Record<string, TagColor> = {
  strength: 'red', upper: 'orange', lower: 'blue', core: 'purple', cardio: 'green', yoga: 'teal', stretch: 'pink',
}

export function addStarterTags(db: DB, userId: number | bigint): void {
  const insert = db.prepare('INSERT INTO tags (user_id, name, color) VALUES (?, ?, ?)')
  for (const [name, color] of Object.entries(starterTags)) insert.run(userId, name, color)
}

/** The color this user has used least, so new tags are easy to tell apart. */
export function nextColor(db: DB, userId: number): TagColor {
  const used = db.prepare('SELECT color FROM tags WHERE user_id = ?').all(userId).map((t) => t.color)
  const count = (color: TagColor) => used.filter((c) => c === color).length
  return tagColors.reduce((best, color) => (count(color) < count(best) ? color : best))
}
