// The MCP server, at /mcp. It gives AI agents tools for logging, and explains how to use them.
import { toNodeHandler } from '@modelcontextprotocol/node'
import { createMcpHandler, fromJsonSchema, McpServer } from '@modelcontextprotocol/server'
import type { FastifyInstance } from 'fastify'
import { listActivities } from './activities.ts'
import { findAgent, type Agent } from './agents.ts'
import type { DB } from './db.ts'
import { addToNote, checkDate, daySchema, fieldsFor, listDays, listDone, listNotes, listSets, LogError, logDay, logSets, markDone, MAX_NOTE, setNoteSchema, setSchema, type DayFields, type Done, type Kind, type LoggedSet, type NewSet, type SetFields } from './log.ts'
import { calendarMonth, listPlans, weekdays, type Weekday } from './plan.ts'
import { tags, type Tag } from './tags.ts'
import { todayIn } from './timezone.ts'

const REPEAT_WINDOW_MS = 5 * 60_000

const instructions = (username: string) => `
This is Thrive, ${username}'s personal exercise log. Use it when they tell you about a workout, their body weight,
their calories, an activity they did or a note for a day, or ask about past ones, their plan or their calendar.

Saved sets, daily values and activities marked done are permanent. Nobody can edit or delete them, so:
- Never guess. If a number, a unit, the exercise or the day is missing or unclear, ask before saving.
- If what they said is complete and clear, save it without asking again.
- Afterwards, tell them exactly what was saved, using the tool's result.

To log a workout: call list_exercises, match what they said to one of those exercises, then call log_sets
with its exact name. "Three sets of 8 at 135" is three separate sets. You can't create exercises. If nothing
matches, say so and ask them to add it in the app.

Activities are temporary things to do, such as something a doctor asked for. They aren't exercises and have no
numbers: they're only done or not, once a day. Call list_activities to match what they said to one, then log_activity.
You can't create or archive them.

Everything is recorded for today, where they are, unless you send a date. Only send one if they mean another day.
The calendar tool tells you today's date there, which can differ from yours.

Their plan is the exercises and activities they want to do on each day of the week. A day's plan is completed by logging
at least one set of each exercise planned for that weekday, and doing each activity, on the day itself: what's added later
doesn't count. They can only change the plan, tags, exercises and activities in the app.

A set can have its own note, for what they say about that set. It's saved with the set, so it can't be added later.
Each day also has one note, for the day as a whole. You can add to it, but not change or remove what's there. They can do that in the app.

Units are pounds, miles and seconds. Convert from others, such as kilograms, and mention that you did.
`.trim()

const object = (properties: object, required: string[] = []) =>
  ({ type: 'object', additionalProperties: false, properties, required })
const exerciseName = { type: 'string', description: 'Exact name from list_exercises' }
const limit = (fallback: number) => ({ type: 'integer', minimum: 1, maximum: 200, description: `How many to return. Default ${fallback}.` })

const withoutNames = <T extends { logged_by: unknown }>({ logged_by, ...entry }: T) => entry

const describeSet = (s: LoggedSet) => ({
  exercise: s.exercise, performed_at: s.performed_at,
  ...Object.fromEntries((Object.keys(setSchema) as (keyof SetFields)[]).filter((f) => s[f] !== null).map((f) => [f, s[f]])),
  ...(s.note !== null && { note: s.note }),
})

const describeDays = (days: Weekday[]) => (days.length === weekdays.length ? 'every day' : days)
const describeDone = ({ activity, date }: Done) => ({ activity, date })

function buildServer(db: DB, agent: Agent, log: FastifyInstance['log']): McpServer {
  const server = new McpServer({ name: 'thrive', version: '1.0.0' }, { instructions: instructions(agent.username) })
  const userId = agent.user_id

  function tool<Args>(name: string, description: string, inputSchema: object, readOnly: boolean, run: (args: Args) => unknown) {
    server.registerTool(name, {
      description,
      inputSchema: fromJsonSchema<Args>(inputSchema as Parameters<typeof fromJsonSchema>[0]),
      annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: false },
    }, async (args: Args) => {
      try {
        return { content: [{ type: 'text' as const, text: JSON.stringify(run(args)) }] }
      } catch (err) {
        if (!(err instanceof LogError)) log.error(err)
        const text = err instanceof LogError ? err.message : 'Something went wrong. Check what was saved before trying again.'
        return { isError: true, content: [{ type: 'text' as const, text }] }
      }
    })
  }

  const exercises = () => db.prepare(`
    SELECT id, name, description, kind, tag FROM exercises WHERE user_id = ? AND hidden_at IS NULL ORDER BY name
  `).all(userId) as { id: number; name: string; description: string; kind: Kind; tag: Tag | null }[]

  function findExercise(name: string) {
    const all = exercises()
    const found = all.find((e) => e.name.toLowerCase() === name.trim().toLowerCase())
    if (!found) throw new LogError(404, `No exercise named "${name}". Available: ${all.map((e) => e.name).join(', ') || 'none yet'}`)
    return found
  }

  const activities = () => listActivities(db, userId).filter((a) => !a.archived_at)

  function timeZone(): string {
    if (agent.timezone) return agent.timezone
    throw new LogError(409, `${agent.username}'s time zone isn't known yet, so nothing was saved or read. Ask them to open the app once, which sets it, then try again.`)
  }

  /** The date sent, or today where the user is. Refuses dates that haven't started there. */
  function dayFor(date?: string): string {
    const today = todayIn(timeZone())
    if (date === undefined) return today
    checkDate(date)
    if (date > today) throw new LogError(400, `That date is in the future. For ${agent.username}, today is ${today}`)
    return date
  }
  const dateSchema = { type: 'string', description: 'YYYY-MM-DD. Only for another day: leave it out for today.' }

  /** Whether this agent just logged these same sets, as when a call is retried after a timeout. Notes don't make them different. */
  function isRepeat(exerciseId: number, sets: SetFields[], date?: string) {
    const last = (db.prepare('SELECT * FROM sets WHERE exercise_id = ? ORDER BY id DESC LIMIT ?')
      .all(exerciseId, sets.length) as LoggedSet[]).reverse()
    const since = new Date(Date.now() - REPEAT_WINDOW_MS).toISOString()
    return last.length === sets.length && last.every((s, i) => s.logged_by === agent.name && s.created_at >= since &&
      s.performed_at === (date ?? s.created_at) &&
      (Object.keys(setSchema) as (keyof SetFields)[]).every((f) => (s[f] || 0) === (sets[i][f] ?? 0)))
  }

  tool('list_exercises', 'Lists the exercises that can be logged, with the fields each one needs. Call this before log_sets.',
    object({}), true, () => exercises().map(({ name, description, kind, tag }) => ({
      name, description, tag, required_fields: fieldsFor[kind].required, optional_fields: fieldsFor[kind].optional,
    })))

  tool<{ exercise: string; sets: NewSet[]; date?: string; repeat?: boolean }>('log_sets',
    'Permanently saves one or more sets of one exercise, recorded as done now unless you send a date. Saves all of them or none.',
    object({
      exercise: exerciseName,
      sets: {
        type: 'array', minItems: 1, maxItems: 50, description: 'One item per set, in order',
        items: object({
          ...setSchema,
          weight_lb: { ...setSchema.weight_lb, description: 'Pounds. For bodyweight exercises, only the added weight.' },
          note: { ...setNoteSchema, description: "Only if they said something about this set, in the user's own words" },
        }),
      },
      date: dateSchema,
      repeat: { type: 'boolean', description: 'Only set to true to log the same sets again after being told they were just saved' },
    }, ['exercise', 'sets']), false, ({ exercise, sets, date: sent, repeat }) => {
      const { id } = findExercise(exercise)
      // Sets done today are saved with the time instead.
      const date = sent === undefined || dayFor(sent) === todayIn(timeZone()) ? undefined : sent
      if (!repeat && isRepeat(id, sets, date)) {
        throw new LogError(409, 'You saved these same sets in the last 5 minutes, so nothing was saved now. ' +
          'If the user really did them again, call this again with repeat: true.')
      }
      return { saved: logSets(db, userId, id, sets, { date, loggedBy: agent.name }).map(describeSet) }
    })

  tool<{ date?: string } & DayFields>('log_day',
    "Permanently saves body weight, calories eaten or calories burned for a day. Send only the values you were given: the rest can be added later, but saved ones can't be changed.",
    object({
      date: dateSchema,
      weight_lb: { ...daySchema.weight_lb, description: 'Body weight in pounds' },
      calories_in: { ...daySchema.calories_in, description: 'Calories eaten' },
      calories_out: { ...daySchema.calories_out, description: 'Calories burned' },
    }), false, ({ date, ...values }) => ({ saved: withoutNames(logDay(db, userId, dayFor(date), values, agent.name)) }))

  tool<{ date?: string; text: string }>('log_note',
    "Adds to the note for a day, on a new line if it already has one. The result is the day's whole note.",
    object({
      date: dateSchema,
      text: { type: 'string', maxLength: MAX_NOTE, description: "The note, in the user's own words" },
    }, ['text']), false, ({ date, text }) => ({ saved: withoutNames(addToNote(db, userId, dayFor(date), text, agent.name)) }))

  tool('list_activities', "Lists the user's current activities, with the weekdays each is planned for. Call this before log_activity.",
    object({}), true, () => activities().map(({ name, description, links, days }) => ({ name, description, links, days: describeDays(days) })))

  tool<{ activity: string; date?: string }>('log_activity', "Permanently marks an activity as done for a day. If it already was, nothing changes.",
    object({ activity: { type: 'string', description: 'Exact name from list_activities' }, date: dateSchema }, ['activity']), false,
    ({ activity: name, date }) => {
      const all = activities()
      const found = all.find((a) => a.name.toLowerCase() === name.trim().toLowerCase())
      if (!found) throw new LogError(404, `No activity named "${name}". Available: ${all.map((a) => a.name).join(', ') || 'none'}`)
      const { done, isNew } = markDone(db, userId, found.id, dayFor(date), agent.name)
      return { [isNew ? 'saved' : 'already_done']: describeDone(done) }
    })

  tool<{ exercise?: string; limit?: number }>('recent_sets', 'Lists logged sets, newest first. Times are in UTC. Sets logged for another day have only a date.',
    object({ exercise: { ...exerciseName, description: 'Only this exercise. Exact name from list_exercises.' }, limit: limit(30) }), true,
    ({ exercise, limit = 30 }) =>
      listSets(db, userId, { exerciseId: exercise === undefined ? null : findExercise(exercise).id, limit }).map(describeSet))

  tool<{ limit?: number }>('recent_days', 'Lists daily body weight and calories, newest first.',
    object({ limit: limit(14) }), true, ({ limit = 14 }) => listDays(db, userId, limit).map(withoutNames))

  tool<{ limit?: number }>('recent_notes', 'Lists the notes for each day, newest first.',
    object({ limit: limit(14) }), true, ({ limit = 14 }) => listNotes(db, userId, limit).map(withoutNames))

  tool<{ limit?: number }>('recent_activities', 'Lists the activities that were done, and on which day, newest first.',
    object({ limit: limit(30) }), true, ({ limit = 30 }) => listDone(db, userId, { limit }).map(describeDone))

  tool('list_plans', 'Lists the plans, newest first, with the weekdays for each exercise, and for each activity if there are any. The first is the current one. Each applied from its date until the next one.',
    object({}), true, () => {
      const names = new Map(db.prepare('SELECT id, name, hidden_at FROM exercises WHERE user_id = ?').all(userId)
        .map((e) => [e.id, e.hidden_at ? `${e.name} (hidden)` : e.name]))
      const activityNames = new Map(listActivities(db, userId).map((a) => [a.id, a.archived_at ? `${a.name} (archived)` : a.name]))
      return listPlans(db, userId).map(({ from_date, exercises, activities }, i) => ({
        from_date, current: i === 0,
        exercises: exercises.map(({ exercise_id, days }) => ({ exercise: names.get(exercise_id), days: describeDays(days) })),
        ...(activities.length && { activities: activities.map(({ activity_id, days }) => ({ activity: activityNames.get(activity_id), days: describeDays(days) })) }),
      }))
    })

  tool('list_tags', 'Lists the tags and the exercises with each one. An exercise has one tag at most.', object({}), true, () => {
    const all = exercises()
    return [...tags, null].map((tag) => ({ tag, exercises: all.filter((e) => e.tag === tag).map((e) => e.name) }))
  })

  tool<{ month?: string }>('calendar',
    "Shows a month by day: how many sets of each exercise, any activities done, whether that day's plan was completed, and its note. rest_day means nothing was planned. If the plan wasn't completed, plan_not_logged lists what's missing (for today, what's left), and plan_logged_too_late lists what was only added on a later day, which doesn't count. Days with no sets, activities or note are left out, except today.",
    object({
      month: { type: 'string', description: 'YYYY-MM. Leave it out for this month.' },
    }), true, ({ month }) => calendarMonth(db, userId, timeZone(), month))

  return server
}

export function registerMcp(app: FastifyInstance, db: DB): void {
  // A new server per request, so nothing is shared between agents. The token was checked before this runs.
  const handler = createMcpHandler(({ authInfo }) => buildServer(db, authInfo!.extra!.agent as Agent, app.log),
    { onerror: (err) => app.log.warn(err) })
  const handle = toNodeHandler(handler, { onerror: (err) => app.log.error(err) })
  app.addHook('onClose', () => handler.close())

  app.all('/mcp', async (req, reply) => {
    const agent = findAgent(db, req.headers.authorization)
    if (!agent) {
      return reply.code(401).header('WWW-Authenticate', 'Bearer').send({ message: 'Send a valid agent token as "Authorization: Bearer <token>"' })
    }
    reply.hijack()
    await handle(Object.assign(req.raw, { auth: { token: '', clientId: agent.name, scopes: [], extra: { agent } } }), reply.raw, req.body)
  })
}
