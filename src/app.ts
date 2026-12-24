import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { login, logout, SESSION_DAYS, sessionUser, type User } from './auth.ts'
import { isUniqueViolation, type DB } from './db.ts'
import { MAX_MEDIA_BYTES, mediaTypes, removeMedia, saveMedia, TooLargeError } from './media.ts'

declare module 'fastify' {
  interface FastifyRequest { user: User }
}

type Kind = 'weight_reps' | 'reps' | 'duration' | 'distance_duration'
type Media = { id: number; type: string }
type Exercise = {
  id: number; name: string; description: string; kind: Kind
  archived_at: string | null; set_count: number; media: Media[]
}
type DayFields = { weight_lb?: number | null; calories_in?: number | null; calories_out?: number | null }
type SetFields = { reps?: number; weight_lb?: number; duration_seconds?: number; distance_miles?: number }

const COOKIE = 'exercise_session'
const PAGE_SIZE = 200
const TABLE_ROWS = 500

const fieldsFor: Record<Kind, { required: (keyof SetFields)[]; optional: (keyof SetFields)[] }> = {
  weight_reps: { required: ['weight_lb', 'reps'], optional: [] },
  reps: { required: ['reps'], optional: ['weight_lb'] },
  duration: { required: ['duration_seconds'], optional: [] },
  distance_duration: { required: ['distance_miles', 'duration_seconds'], optional: [] },
}

const name = { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }
const description = { type: 'string', maxLength: 5000 }
const kind = { enum: Object.keys(fieldsFor) }
const body = (required: string[], properties: object) =>
  ({ schema: { body: { type: 'object', additionalProperties: false, required, properties } } })
const isDate = (s: string) => {
  const date = new Date(`${s}T00:00:00Z`)
  return /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(date.getTime()) && date.toISOString().startsWith(s)
}
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ')

const EXERCISE = `
  SELECT id, name, description, kind, archived_at,
    (SELECT count(*) FROM sets WHERE exercise_id = exercises.id) AS set_count,
    (SELECT json_group_array(json_object('id', media.id, 'type', type) ORDER BY media.id)
      FROM media WHERE exercise_id = exercises.id) AS media
  FROM exercises WHERE user_id = ?`
const SET = `
  SELECT sets.id, exercise_id, exercises.name AS exercise, performed_at,
    reps, weight_lb, duration_seconds, distance_miles
  FROM sets JOIN exercises ON exercises.id = exercise_id WHERE user_id = ?`

const toExercise = (row: object) => {
  const { media, ...rest } = row as Omit<Exercise, 'media'> & { media: string }
  return { ...rest, media: JSON.parse(media) } as Exercise
}

export async function buildApp(db: DB, options: { mediaDir: string; logger?: boolean }): Promise<FastifyInstance> {
  const { mediaDir } = options
  const app = Fastify({
    logger: options.logger ?? false,
    // Reject wrong types instead of guessing: "" or null must not become 0 reps.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  })
  await app.register(cookie)
  await app.register(rateLimit, { global: false })
  await app.register(fastifyStatic, { root: join(import.meta.dirname, '../public') })

  app.addHook('onRequest', async (req, reply) => {
    reply.header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
    reply.header('X-Content-Type-Options', 'nosniff')
    // SameSite cookies ignore ports, so another app on localhost could still post here.
    const site = req.headers['sec-fetch-site']
    if (req.method !== 'GET' && site && site !== 'same-origin') {
      return reply.code(403).send({ message: 'Cross-site request blocked' })
    }
  })

  app.get('/daily', (_req, reply) => reply.sendFile('daily.html'))
  app.get('/exercises', (_req, reply) => reply.sendFile('exercises.html'))
  app.get('/tables', (_req, reply) => reply.sendFile('tables.html'))

  app.get('/api/session', async (req) => ({
    username: sessionUser(db, req.cookies[COOKIE])?.username ?? null,
    has_users: db.prepare('SELECT 1 FROM users LIMIT 1').get() !== undefined,
  }))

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
      path: '/', httpOnly: true, sameSite: 'strict', maxAge: SESSION_DAYS * 86_400,
    })
    return reply.code(204).send()
  })

  app.post('/api/logout', async (req, reply) => {
    logout(db, req.cookies[COOKIE])
    return reply.clearCookie(COOKIE, { path: '/' }).code(204).send()
  })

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

    api.post<{ Body: { name: string; description?: string; kind: Kind } }>('/exercises',
      body(['name', 'kind'], { name, description, kind }),
      async (req, reply) => {
        try {
          const { lastInsertRowid } = db.prepare('INSERT INTO exercises (user_id, name, description, kind) VALUES (?, ?, ?, ?)')
            .run(req.user.id, tidy(req.body.name), req.body.description?.trim() ?? '', req.body.kind)
          return reply.code(201).send(findExercise(req.user.id, Number(lastInsertRowid)))
        } catch (err) {
          if (isUniqueViolation(err)) {
            return reply.code(409).send({ message: 'You already have an exercise with that name (it may be archived)' })
          }
          throw err
        }
      })

    api.patch<{ Params: { id: string }; Body: { name?: string; description?: string; kind?: Kind; archived?: boolean } }>(
      '/exercises/:id', body([], { name, description, kind, archived: { type: 'boolean' } }),
      async (req, reply) => {
        const exercise = findExercise(req.user.id, Number(req.params.id))
        if (!exercise) return reply.code(404).send({ message: 'Exercise not found' })
        const next = {
          name: req.body.name === undefined ? exercise.name : tidy(req.body.name),
          description: req.body.description?.trim() ?? exercise.description,
          kind: req.body.kind ?? exercise.kind,
          archived_at: req.body.archived === undefined ? exercise.archived_at
            : req.body.archived ? exercise.archived_at ?? new Date().toISOString() : null,
        }
        if (next.kind !== exercise.kind && exercise.set_count > 0) {
          return reply.code(409).send({ message: "Can't change the type once sets are logged" })
        }
        try {
          db.prepare('UPDATE exercises SET name = ?, description = ?, kind = ?, archived_at = ? WHERE id = ?')
            .run(next.name, next.description, next.kind, next.archived_at, exercise.id)
        } catch (err) {
          if (isUniqueViolation(err)) {
            return reply.code(409).send({ message: 'You already have an exercise with that name (it may be archived)' })
          }
          throw err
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

    api.delete<{ Params: { id: string } }>('/media/:id', async (req, reply) => {
      const media = findMedia(req.user.id, Number(req.params.id))
      if (!media) return reply.code(404).send({ message: 'File not found' })
      db.prepare('DELETE FROM media WHERE id = ?').run(media.id)
      await removeMedia(mediaDir, media.file)
      return reply.code(204).send()
    })

    const DAY = 'SELECT date, weight_lb, calories_in, calories_out FROM days WHERE user_id = ?'

    api.get('/days', async (req) => db.prepare(`${DAY} ORDER BY date DESC`).all(req.user.id))

    // Creates or updates a day. Fields left out are kept, and null clears one, so logging
    // calories from one device can't wipe a weight logged from another.
    api.patch<{ Params: { date: string }; Body: DayFields }>('/days/:date', body([], {
      weight_lb: { type: 'number', nullable: true, exclusiveMinimum: 0, maximum: 2000 },
      calories_in: { type: 'integer', nullable: true, minimum: 0, maximum: 100_000 },
      calories_out: { type: 'integer', nullable: true, minimum: 0, maximum: 100_000 },
    }), async (req, reply) => {
      const { date } = req.params
      if (!isDate(date)) return reply.code(400).send({ message: 'Use a real date, like 2026-01-31' })
      const current = db.prepare(`${DAY} AND date = ?`).get(req.user.id, date) as DayFields | undefined
      const { weight_lb = null, calories_in = null, calories_out = null } = { ...current, ...req.body }
      if (weight_lb === null && calories_in === null && calories_out === null) {
        return reply.code(400).send({ message: 'Enter at least one value' })
      }
      db.prepare(`
        INSERT INTO days (user_id, date, weight_lb, calories_in, calories_out) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (user_id, date) DO UPDATE SET
          weight_lb = excluded.weight_lb, calories_in = excluded.calories_in, calories_out = excluded.calories_out
      `).run(req.user.id, date, weight_lb, calories_in, calories_out)
      return db.prepare(`${DAY} AND date = ?`).get(req.user.id, date)
    })

    api.delete<{ Params: { date: string } }>('/days/:date', async (req, reply) => {
      const { changes } = db.prepare('DELETE FROM days WHERE user_id = ? AND date = ?').run(req.user.id, req.params.date)
      return changes ? reply.code(204).send() : reply.code(404).send({ message: 'Nothing logged that day' })
    })

    // Raw rows for the /tables page. Only the user's own, and never users or sessions.
    api.get('/tables', async (req) => {
      const owned = {
        days: 'user_id = ?',
        exercises: 'user_id = ?',
        media: 'exercise_id IN (SELECT id FROM exercises WHERE user_id = ?)',
        sets: 'exercise_id IN (SELECT id FROM exercises WHERE user_id = ?)',
      }
      return Object.entries(owned).map(([table, where]) => ({
        name: table,
        columns: db.prepare('SELECT name, type FROM pragma_table_info(?)').all(table),
        total: db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(req.user.id)!.n,
        rows: db.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY id DESC LIMIT ?`).all(req.user.id, TABLE_ROWS),
      }))
    })

    // Newest first. Pass ?before=<id of the last set you have> for the next page.
    api.get<{ Querystring: { before?: string } }>('/sets', async (req) => {
      const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER
      const rows = db.prepare(`${SET} AND sets.id < ? ORDER BY sets.id DESC LIMIT ?`)
        .all(req.user.id, before, PAGE_SIZE + 1)
      return { sets: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE }
    })

    api.post<{ Body: SetFields & { exercise_id: number } }>('/sets', body(['exercise_id'], {
      exercise_id: { type: 'integer' },
      reps: { type: 'integer', minimum: 1, maximum: 10_000 },
      weight_lb: { type: 'number', minimum: 0, maximum: 10_000 },
      duration_seconds: { type: 'integer', minimum: 1, maximum: 604_800 },
      distance_miles: { type: 'number', exclusiveMinimum: 0, maximum: 10_000 },
    }), async (req, reply) => {
      const { exercise_id, ...fields } = req.body
      const exercise = findExercise(req.user.id, exercise_id)
      if (!exercise) return reply.code(404).send({ message: 'Exercise not found' })
      if (exercise.archived_at) return reply.code(409).send({ message: 'That exercise is archived' })

      const { required, optional } = fieldsFor[exercise.kind]
      const missing = required.filter((f) => fields[f] === undefined)
      const extra = (Object.keys(fields) as (keyof SetFields)[]).filter((f) => ![...required, ...optional].includes(f))
      if (missing.length) return reply.code(400).send({ message: `Missing ${missing.join(', ')}` })
      if (extra.length) return reply.code(400).send({ message: `${extra.join(', ')} doesn't apply to this exercise` })

      // For bodyweight exercises, no added weight is recorded as 0.
      const weight = exercise.kind === 'reps' ? fields.weight_lb ?? 0 : fields.weight_lb ?? null
      const { lastInsertRowid } = db.prepare(`
        INSERT INTO sets (exercise_id, performed_at, reps, weight_lb, duration_seconds, distance_miles)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(exercise.id, new Date().toISOString(), fields.reps ?? null, weight,
        fields.duration_seconds ?? null, fields.distance_miles ?? null)
      return reply.code(201).send(db.prepare(`${SET} AND sets.id = ?`).get(req.user.id, lastInsertRowid))
    })

    api.delete<{ Params: { id: string } }>('/sets/:id', async (req, reply) => {
      const { changes } = db.prepare(`
        DELETE FROM sets WHERE id = ? AND exercise_id IN (SELECT id FROM exercises WHERE user_id = ?)
      `).run(Number(req.params.id), req.user.id)
      return changes ? reply.code(204).send() : reply.code(404).send({ message: 'Set not found' })
    })
  }, { prefix: '/api' })

  return app
}
