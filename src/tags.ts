// The only tags there are. An exercise has one of them or none.
// Also listed, with their colors, in public/common.js. Changing them needs a migration in db.ts.
export const tags = ['Strength', 'Cardio', 'Stretching & Mobility', 'Balance & Core', 'Power & Agility'] as const
export type Tag = typeof tags[number]
