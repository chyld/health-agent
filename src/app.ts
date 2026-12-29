import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { addActivity, changeActivity, listActivities } from './activities.ts'
import { addAgent, agentNamePattern, agentNameRule, listAgents } from './agents.ts'
import { login, logout, SESSION_DAYS, sessionUser, type User } from './auth.ts'
import { isUniqueViolation, type DB } from './db.ts'
import { getGroups, saveGroups, type Groups } from './groups.ts'
import { daySchema, fieldsFor, listCalendar, listDays, listDone, listNotes, listSets, logDay, logSets, markDone, MAX_NOTE, saveNote, setNoteSchema, setSchema, type DayFields, type Kind, type NewSet } from './log.ts'
import { registerMcp } from './mcp.ts'
import { MAX_MEDIA_BYTES, mediaTypes, removeMedia, saveMedia, TooLargeError } from './media.ts'
import { getPlan, listPlans, weekdays } from './plan.ts'
import { newPublicId, publicIdFrom } from './public-id.ts'
import { tags, type Tag } from './tags.ts'
import { isTimeZone } from './timezone.ts'

declare module 'fastify' {
  interface FastifyRequest { user: User }
}

type Media = { id: number; type: string }
type Exercise = {
  id: number; public_id: string; name: string; description: string; kind: Kind
  hidden_at: string | null; set_count: number; media: Media[]; tag: Tag | null
}

const COOKIE = 'exercise_session'
const PAGE_SIZE = 200

const name = { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }
const description = { type: 'string', maxLength: 5000 }
const links = { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 2000 } }
const tag = { enum: [...tags, null] }
const kind = { enum: Object.keys(fieldsFor) }
const body = (required: string[], properties: object) =>
  ({ schema: { body: { type: 'object', additionalProperties: false, required, properties } } })
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ')

const EXERCISE = `
  SELECT id, public_id, name, description, kind, tag, hidden_at,
    (SELECT count(*) FROM sets WHERE exercise_id = exercises.id) AS set_count,
    (SELECT json_group_array(json_object('id', media.id, 'type', type) ORDER BY media.id)
      FROM media WHERE exercise_id = exercises.id) AS media
  FROM exercises WHERE user_id = ?`

const toExercise = (row: object) => {
  const { media, ...rest } = row as Omit<Exercise, 'media'> & { media: string }
  return { ...rest, media: JSON.parse(media) } as Exercise
}

function exerciseError(err: unknown, reply: FastifyReply) {
  if (isUniqueViolation(err)) {
    return reply.code(409).send({ message: 'You already have an exercise with that name (it may be hidden)' })
  }
  throw err
}

/** behindProxy: only reachable through a reverse proxy, which serves it over HTTPS. */
export async function buildApp(db: DB, options: { mediaDir: string; logger?: boolean; behindProxy?: boolean }): Promise<FastifyInstance> {
  const { mediaDir, behindProxy = false } = options
  const app = Fastify({
    logger: options.logger ?? false,
    // Take the visitor's address from the proxy, which is on Docker's private network. Otherwise everyone would share one login rate limit.
    trustProxy: behindProxy && 'loopback, uniquelocal',
    // Reject wrong types instead of guessing: "" or null must not become 0 reps.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  })
  await app.register(cookie)
  await app.register(rateLimit, { global: false })
  await app.register(fastifyStatic, { root: join(import.meta.dirname, '../public') })

  app.addHook('onRequest', async (req, reply) => {
    // Inline <style> is allowed so browser extensions, like video speed controls, can style what they add.
    reply.header('Content-Security-Policy',
      "default-src 'self'; style-src-elem 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
    reply.header('X-Content-Type-Options', 'nosniff')
    if (behindProxy) reply.header('Strict-Transport-Security', 'max-age=31536000')
    // SameSite cookies ignore ports, so another app on localhost could still post here.
    const site = req.headers['sec-fetch-site']
    if (req.method !== 'GET' && site && site !== 'same-origin') {
      return reply.code(403).send({ message: 'Cross-site request blocked' })
    }
  })

  app.get('/daily', (_req, reply) => reply.sendFile('daily.html'))
  app.get('/analytics', (_req, reply) => reply.sendFile('analytics.html'))
  app.get('/calendar', (_req, reply) => reply.sendFile('calendar.html'))
  app.get('/activities', (_req, reply) => reply.sendFile('activities.html'))
  app.get('/exercises', (_req, reply) => reply.sendFile('exercises.html'))
  app.get('/exercises/new', (_req, reply) => reply.sendFile('new-exercise.html'))
  app.get('/history', (_req, reply) => reply.sendFile('history.html'))
  app.get('/notes', (_req, reply) => reply.sendFile('notes.html'))
  app.get('/plans', (_req, reply) => reply.sendFile('plans.html'))
  app.get('/profile', (_req, reply) => reply.sendFile('profile.html'))
  app.get('/tags', (_req, reply) => reply.sendFile('tags.html'))
  app.get('/exercises/:ref', (_req, reply) => reply.sendFile('exercise.html'))

  app.get('/api/session', async (req) => {
    const user = sessionUser(db, req.cookies[COOKIE])
    return {
      username: user?.username ?? null,
      timezone: user?.timezone ?? null,
      timezone_automatic: user?.timezone_automatic !== 0,
      has_users: db.prepare('SELECT 1 FROM users LIMIT 1').get() !== undefined,
    }
  })

  app.post<{ Body: { username: string; password: string } }>('/api/login', {
    ...body(['username', 'password'], {
      username: { type: 'string', maxLength: 100 },
      password: { type: 'string', maxLength: 1000 },
    }),
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const token = await login(db, req.body.username.trim(), req.body.password)
    if (!token) return reply.code(401).send({ message: 'Wrong username or password' })
    reply.setCookie(COOKIE, token, {
      path: '/', httpOnly: true, secure: behindProxy, sameSite: 'strict', maxAge: SESSION_DAYS * 86_400,
    })
    return reply.code(204).send()
  })

  app.post('/api/logout', async (req, reply) => {
    logout(db, req.cookies[COOKIE])
    return reply.clearCookie(COOKIE, { path: '/' }).code(204).send()
  })

  registerMcp(app, db)

  // Everything registered in here requires a session.
  await app.register(async (api) => {
    api.decorateRequest('user', null as unknown as User)
    api.addHook('onRequest', async (req, reply) => {
      const user = sessionUser(db, req.cookies[COOKIE])
      if (!user) return reply.code(401).send({ message: 'Please log in' })
      req.user = user
    })

    const findExercise = (userId: number, id: number) => {
      const row = db.prepare(`${EXERCISE} AND id = ?`).get(userId, id)
      return row && toExercise(row)
    }

    api.get('/exercises', async (req) =>
      db.prepare(`${EXERCISE} ORDER BY name`).all(req.user.id).map(toExercise))

    // Looked up by the end of its page address, such as goblet-squat-k7m2x9qf4t.
    api.get<{ Params: { ref: string } }>('/exercises/:ref', async (req, reply) => {
      const row = db.prepare(`${EXERCISE} AND public_id = ?`).get(req.user.id, publicIdFrom(req.params.ref))
      return row ? toExercise(row) : reply.code(404).send({ message: 'Exercise not found' })
    })

    api.post<{ Body: { name: string; description?: string; kind: Kind; tag?: Tag | null } }>('/exercises',
      body(['name', 'kind'], { name, description, kind, tag }),
      async (req, reply) => {
        try {
          const { lastInsertRowid } = db.prepare(`
            INSERT INTO exercises (public_id, user_id, name, description, kind, tag) VALUES (?, ?, ?, ?, ?, ?)
          `).run(newPublicId(), req.user.id, tidy(req.body.name), req.body.description?.trim() ?? '', req.body.kind, req.body.tag ?? null)
          return reply.code(201).send(findExercise(req.user.id, Number(lastInsertRowid)))
        } catch (err) {
          return exerciseError(err, reply)
        }
      })

    api.patch<{
      Params: { id: string }
      Body: { name?: string; description?: string; kind?: Kind; hidden?: boolean; tag?: Tag | null }
    }>(
      '/exercises/:id', body([], { name, description, kind, tag, hidden: { type: 'boolean' } }),
      async (req, reply) => {
        const exercise = findExercise(req.user.id, Number(req.params.id))
        if (!exercise) return reply.code(404).send({ message: 'Exercise not found' })
        const next = {
          name: req.body.name === undefined ? exercise.name : tidy(req.body.name),
          description: req.body.description?.trim() ?? exercise.description,
          kind: req.body.kind ?? exercise.kind,
          tag: req.body.tag === undefined ? exercise.tag : req.body.tag,
          hidden_at: req.body.hidden === undefined ? exercise.hidden_at
            : req.body.hidden ? exercise.hidden_at ?? new Date().toISOString() : null,
        }
        if (next.kind !== exercise.kind && exercise.set_count > 0) {
          return reply.code(409).send({ message: "Can't change the type once sets are logged" })
        }
        try {
          db.prepare('UPDATE exercises SET name = ?, description = ?, kind = ?, tag = ?, hidden_at = ? WHERE id = ?')
            .run(next.name, next.description, next.kind, next.tag, next.hidden_at, exercise.id)
        } catch (err) {
          return exerciseError(err, reply)
        }
        return findExercise(req.user.id, exercise.id)
      })

    // An upload is the raw file as the request body, streamed straight to disk.
    await api.register(async (uploads) => {
      uploads.removeAllContentTypeParsers()
      uploads.addContentTypeParser(Object.keys(mediaTypes), (_req, payload, done) => done(null, payload))
      uploads.post<{ Params: { id: string }; Body: Readable | undefined }>('/exercises/:id/media',
        { bodyLimit: MAX_MEDIA_BYTES }, async (req, reply) => {
          const exercise = findExercise(req.user.id, Number(req.params.id))
          if (!exercise) return reply.code(404).send({ message: 'Exercise not found' })
          if (!req.body) return reply.code(400).send({ message: 'No file sent' })
          const type = req.headers['content-type']!.split(';')[0].trim().toLowerCase()
          let saved
          try {
            saved = await saveMedia(mediaDir, type, req.body)
          } catch (err) {
            if (err instanceof TooLargeError) return reply.code(413).send({ message: 'That file is too large' })
            throw err
          }
          if (!saved.size) {
            await removeMedia(mediaDir, saved.file)
            return reply.code(400).send({ message: 'That file is empty' })
          }
          try {
            const { lastInsertRowid } = db.prepare(`
              INSERT INTO media (exercise_id, type, file, size_bytes, created_at) VALUES (?, ?, ?, ?, ?)
            `).run(exercise.id, type, saved.file, saved.size, new Date().toISOString())
            return reply.code(201).send({ id: Number(lastInsertRowid), type } satisfies Media)
          } catch (err) {
            await removeMedia(mediaDir, saved.file)
            throw err
          }
        })
    })

    const findMedia = (userId: number, id: number) => db.prepare(`
      SELECT media.id, file FROM media JOIN exercises ON exercises.id = exercise_id
      WHERE user_id = ? AND media.id = ?
    `).get(userId, id) as { id: number; file: string } | undefined

    api.get<{ Params: { id: string } }>('/media/:id', async (req, reply) => {
      const media = findMedia(req.user.id, Number(req.params.id))
      if (!media) return reply.code(404).send({ message: 'File not found' })
      // no-cache still allows a quick 304, but checks the login each time.
      return reply.header('Cache-Control', 'private, no-cache')
        .sendFile(media.file, mediaDir, { cacheControl: false })
    })

    api.put<{ Body: { timezone: string; automatic: boolean } }>('/timezone',
      body(['timezone', 'automatic'], { timezone: { type: 'string', maxLength: 100 }, automatic: { type: 'boolean' } }),
      async (req, reply) => {
        if (!isTimeZone(req.body.timezone)) return reply.code(400).send({ message: 'Unknown time zone' })
        db.prepare('UPDATE users SET timezone = ?, timezone_automatic = ? WHERE id = ?')
          .run(req.body.timezone, Number(req.body.automatic), req.user.id)
        return reply.code(204).send()
      })

    api.get('/agents', async (req) => listAgents(db, req.user.id))

    api.post<{ Body: { name: string } }>('/agents', body(['name'], { name }), async (req, reply) => {
      const agentName = req.body.name.trim()
      if (!agentNamePattern.test(agentName)) return reply.code(400).send({ message: agentNameRule })
      try {
        addAgent(db, req.user.id, agentName)
        return reply.code(201).send(listAgents(db, req.user.id).at(-1))
      } catch (err) {
        if (isUniqueViolation(err)) return reply.code(409).send({ message: 'You already have an agent with that name' })
        throw err
      }
    })

    api.delete<{ Params: { id: string } }>('/agents/:id', async (req, reply) => {
      const { changes } = db.prepare('DELETE FROM agents WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id)
      return changes ? reply.code(204).send() : reply.code(404).send({ message: 'Agent not found' })
    })

    api.get('/days', async (req) => listDays(db, req.user.id))

    api.patch<{ Params: { date: string }; Body: DayFields }>('/days/:date', body([], daySchema),
      async (req) => logDay(db, req.user.id, req.params.date, req.body))

    api.get('/plan', async (req) => getPlan(db, req.user.id).exercises)

    api.get('/plans', async (req) => listPlans(db, req.user.id))

    // How the plan is arranged. Saving this is the only way to change the plan.
    api.get('/groups', async (req) => getGroups(db, req.user.id))

    const exerciseIds = { type: 'array', items: { type: 'integer' }, maxItems: 200, uniqueItems: true }
    const days = { type: 'array', items: { enum: weekdays }, uniqueItems: true }
    const plannedActivity = { type: 'object', additionalProperties: false, required: ['activity_id', 'days'], properties: { activity_id: { type: 'integer' }, days } }
    const group = {
      type: 'object', additionalProperties: false, required: ['name', 'exercise_ids', 'days'],
      properties: { name: { ...name, maxLength: 50 }, exercise_ids: exerciseIds, days },
    }
    api.put<{ Body: Omit<Groups, 'activities'> & Partial<Groups> & { date: string } }>('/groups', body(['date', 'groups', 'ungrouped'], {
      date: { type: 'string' }, groups: { type: 'array', items: group, maxItems: 50 }, ungrouped: exerciseIds,
      activities: { type: 'array', items: plannedActivity, maxItems: 200 },
    }), async (req, reply) => {
      saveGroups(db, req.user.id, req.body.date, req.body)
      return reply.code(204).send()
    })

    const activityError = (err: unknown, reply: FastifyReply) => {
      if (isUniqueViolation(err)) return reply.code(409).send({ message: 'You already have an activity with that name (it may be archived)' })
      throw err
    }

    api.get('/activities', async (req) => listActivities(db, req.user.id))

    api.post<{ Body: { name: string; description?: string; links?: string[] } }>('/activities',
      body(['name'], { name, description, links }), async (req, reply) => {
        const { name, description = '', links = [] } = req.body
        try {
          return reply.code(201).send(addActivity(db, req.user.id, tidy(name), description.trim(), links))
        } catch (err) {
          return activityError(err, reply)
        }
      })

    // Archiving one that's in the plan needs the date, since it's taken off from that day on.
    api.patch<{ Params: { id: string }; Body: { name?: string; description?: string; links?: string[]; archived?: boolean; date?: string } }>('/activities/:id',
      body([], { name, description, links, archived: { type: 'boolean' }, date: { type: 'string' } }), async (req, reply) => {
        const { name, description, ...rest } = req.body
        try {
          return changeActivity(db, req.user.id, Number(req.params.id), { name: name && tidy(name), description: description?.trim(), ...rest })
        } catch (err) {
          return activityError(err, reply)
        }
      })

    // The days activities were done on, newest first.
    api.get<{ Querystring: { from?: string } }>('/activity-log', async (req) => listDone(db, req.user.id, { from: req.query.from }))

    api.put<{ Params: { id: string; date: string } }>('/activities/:id/done/:date',
      async (req) => markDone(db, req.user.id, Number(req.params.id), req.params.date).done)

    api.get('/notes', async (req) => listNotes(db, req.user.id))

    api.put<{ Params: { date: string }; Body: { text: string } }>('/notes/:date', body(['text'], { text: { type: 'string', maxLength: MAX_NOTE } }),
      async (req) => saveNote(db, req.user.id, req.params.date, req.body.text))

    // Newest first, by when they were done. Pass ?before=<id of the last set you have> for the next page,
    // and ?exercise_id= for just one exercise.
    api.get<{ Querystring: { before?: string; exercise_id?: string } }>('/sets', async (req) => {
      const before = Number(req.query.before) || undefined
      const exerciseId = req.query.exercise_id === undefined ? null : Number(req.query.exercise_id)
      const rows = listSets(db, req.user.id, { before, exerciseId, limit: PAGE_SIZE + 1 })
      return { sets: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE }
    })

    // Every set from one date up to, but not including, another. Oldest first.
    const date = { type: 'string', pattern: '^\\d{4}-\\d\\d-\\d\\d$' }
    api.get<{ Querystring: { from: string; before: string } }>('/calendar',
      { schema: { querystring: { type: 'object', required: ['from', 'before'], properties: { from: date, before: date } } } },
      async (req) => listCalendar(db, req.user.id, req.query.from, req.query.before))

    // Send a date only for sets done on another day.
    api.post<{ Body: NewSet & { exercise_id: number; date?: string } }>('/sets',
      body(['exercise_id'], { exercise_id: { type: 'integer' }, date: { type: 'string' }, note: setNoteSchema, ...setSchema }), async (req, reply) => {
        const { exercise_id, date, ...fields } = req.body
        return reply.code(201).send(logSets(db, req.user.id, exercise_id, [fields], { date })[0])
      })
  }, { prefix: '/api' })

  return app
}
