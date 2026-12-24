import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { addAgent, agentNamePattern, agentNameRule, listAgents } from './agents.ts'
import { login, logout, SESSION_DAYS, sessionUser, type User } from './auth.ts'
import { isUniqueViolation, transaction, type DB } from './db.ts'
import { daySchema, fieldsFor, listDays, listSets, logDay, logSets, setSchema, type DayFields, type Kind, type SetFields } from './log.ts'
import { registerMcp } from './mcp.ts'
import { MAX_MEDIA_BYTES, mediaTypes, removeMedia, saveMedia, TooLargeError } from './media.ts'
import { newPublicId, publicIdFrom } from './public-id.ts'
import { nextColor, tagColors, type TagColor } from './tags.ts'

declare module 'fastify' {
  interface FastifyRequest { user: User }
}

type Media = { id: number; type: string }
type Exercise = {
  id: number; public_id: string; name: string; description: string; kind: Kind
  hidden_at: string | null; set_count: number; media: Media[]; tag_ids: number[]
}

const COOKIE = 'exercise_session'
const PAGE_SIZE = 200

const name = { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }
const description = { type: 'string', maxLength: 5000 }
const tag_ids = { type: 'array', items: { type: 'integer' }, uniqueItems: true, maxItems: 100 }
const kind = { enum: Object.keys(fieldsFor) }
const body = (required: string[], properties: object) =>
  ({ schema: { body: { type: 'object', additionalProperties: false, required, properties } } })
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ')

const EXERCISE = `
  SELECT id, public_id, name, description, kind, hidden_at,
    (SELECT count(*) FROM sets WHERE exercise_id = exercises.id) AS set_count,
    (SELECT json_group_array(json_object('id', media.id, 'type', type) ORDER BY media.id)
      FROM media WHERE exercise_id = exercises.id) AS media,
    (SELECT json_group_array(tag_id ORDER BY tag_id) FROM exercise_tags WHERE exercise_id = exercises.id) AS tag_ids
  FROM exercises WHERE user_id = ?`

const toExercise = (row: object) => {
  const { media, tag_ids, ...rest } = row as Omit<Exercise, 'media' | 'tag_ids'> & { media: string; tag_ids: string }
  return { ...rest, media: JSON.parse(media), tag_ids: JSON.parse(tag_ids) } as Exercise
}

class UnknownTagError extends Error {}

function exerciseError(err: unknown, reply: FastifyReply) {
  if (err instanceof UnknownTagError) return reply.code(400).send({ message: 'One of those tags no longer exists' })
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
  app.get('/exercises', (_req, reply) => reply.sendFile('exercises.html'))
  app.get('/exercises/new', (_req, reply) => reply.sendFile('new-exercise.html'))
  app.get('/profile', (_req, reply) => reply.sendFile('profile.html'))
  app.get('/tags', (_req, reply) => reply.sendFile('tags.html'))
  app.get('/exercises/:ref', (_req, reply) => reply.sendFile('exercise.html'))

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

    function setTags(userId: number, exerciseId: number | bigint, tagIds: number[]) {
      db.prepare('DELETE FROM exercise_tags WHERE exercise_id = ?').run(exerciseId)
      const insert = db.prepare(`
        INSERT INTO exercise_tags (exercise_id, tag_id) SELECT ?, id FROM tags WHERE id = ? AND user_id = ?
      `)
      for (const id of tagIds) {
        if (!insert.run(exerciseId, id, userId).changes) throw new UnknownTagError()
      }
    }

    api.get('/exercises', async (req) =>
      db.prepare(`${EXERCISE} ORDER BY name`).all(req.user.id).map(toExercise))

    // Looked up by the end of its page address, such as goblet-squat-k7m2x9qf4t.
    api.get<{ Params: { ref: string } }>('/exercises/:ref', async (req, reply) => {
      const row = db.prepare(`${EXERCISE} AND public_id = ?`).get(req.user.id, publicIdFrom(req.params.ref))
      return row ? toExercise(row) : reply.code(404).send({ message: 'Exercise not found' })
    })

    api.post<{ Body: { name: string; description?: string; kind: Kind; tag_ids?: number[] } }>('/exercises',
      body(['name', 'kind'], { name, description, kind, tag_ids }),
      async (req, reply) => {
        try {
          const id = transaction(db, () => {
            const { lastInsertRowid } = db.prepare(`
              INSERT INTO exercises (public_id, user_id, name, description, kind) VALUES (?, ?, ?, ?, ?)
            `).run(newPublicId(), req.user.id, tidy(req.body.name), req.body.description?.trim() ?? '', req.body.kind)
            setTags(req.user.id, lastInsertRowid, req.body.tag_ids ?? [])
            return Number(lastInsertRowid)
          })
          return reply.code(201).send(findExercise(req.user.id, id))
        } catch (err) {
          return exerciseError(err, reply)
        }
      })

    api.patch<{
      Params: { id: string }
      Body: { name?: string; description?: string; kind?: Kind; hidden?: boolean; tag_ids?: number[] }
    }>(
      '/exercises/:id', body([], { name, description, kind, tag_ids, hidden: { type: 'boolean' } }),
      async (req, reply) => {
        const exercise = findExercise(req.user.id, Number(req.params.id))
        if (!exercise) return reply.code(404).send({ message: 'Exercise not found' })
        const next = {
          name: req.body.name === undefined ? exercise.name : tidy(req.body.name),
          description: req.body.description?.trim() ?? exercise.description,
          kind: req.body.kind ?? exercise.kind,
          hidden_at: req.body.hidden === undefined ? exercise.hidden_at
            : req.body.hidden ? exercise.hidden_at ?? new Date().toISOString() : null,
        }
        if (next.kind !== exercise.kind && exercise.set_count > 0) {
          return reply.code(409).send({ message: "Can't change the type once sets are logged" })
        }
        try {
          transaction(db, () => {
            db.prepare('UPDATE exercises SET name = ?, description = ?, kind = ?, hidden_at = ? WHERE id = ?')
              .run(next.name, next.description, next.kind, next.hidden_at, exercise.id)
            if (req.body.tag_ids) setTags(req.user.id, exercise.id, req.body.tag_ids)
          })
        } catch (err) {
          return exerciseError(err, reply)
        }
        return findExercise(req.user.id, exercise.id)
      })

    const TAG = `
      SELECT id, name, color, (SELECT count(*) FROM exercise_tags WHERE tag_id = tags.id) AS exercise_count
      FROM tags WHERE user_id = ?`
    const tagFields = { name: { ...name, maxLength: 30 }, color: { enum: tagColors } }
    const tagName = (s: string) => tidy(s).toLowerCase()

    api.get('/tags', async (req) => db.prepare(`${TAG} ORDER BY name`).all(req.user.id))

    api.post<{ Body: { name: string; color?: TagColor } }>('/tags', body(['name'], tagFields), async (req, reply) => {
      try {
        const { lastInsertRowid } = db.prepare('INSERT INTO tags (user_id, name, color) VALUES (?, ?, ?)')
          .run(req.user.id, tagName(req.body.name), req.body.color ?? nextColor(db, req.user.id))
        return reply.code(201).send(db.prepare(`${TAG} AND id = ?`).get(req.user.id, lastInsertRowid))
      } catch (err) {
        if (isUniqueViolation(err)) return reply.code(409).send({ message: 'You already have that tag' })
        throw err
      }
    })

    api.patch<{ Params: { id: string }; Body: { name?: string; color?: TagColor } }>('/tags/:id', body([], tagFields),
      async (req, reply) => {
        const id = Number(req.params.id)
        try {
          const { changes } = db.prepare(`
            UPDATE tags SET name = coalesce(?, name), color = coalesce(?, color) WHERE id = ? AND user_id = ?
          `).run(req.body.name === undefined ? null : tagName(req.body.name), req.body.color ?? null, id, req.user.id)
          if (!changes) return reply.code(404).send({ message: 'Tag not found' })
        } catch (err) {
          if (isUniqueViolation(err)) return reply.code(409).send({ message: 'You already have that tag' })
          throw err
        }
        return db.prepare(`${TAG} AND id = ?`).get(req.user.id, id)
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

    // Newest first, by when they were done. Pass ?before=<id of the last set you have> for the next page,
    // and ?exercise_id= for just one exercise.
    api.get<{ Querystring: { before?: string; exercise_id?: string } }>('/sets', async (req) => {
      const before = Number(req.query.before) || undefined
      const exerciseId = req.query.exercise_id === undefined ? null : Number(req.query.exercise_id)
      const rows = listSets(db, req.user.id, { before, exerciseId, limit: PAGE_SIZE + 1 })
      return { sets: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE }
    })

    // Send a date only for sets done on another day.
    api.post<{ Body: SetFields & { exercise_id: number; date?: string } }>('/sets',
      body(['exercise_id'], { exercise_id: { type: 'integer' }, date: { type: 'string' }, ...setSchema }), async (req, reply) => {
        const { exercise_id, date, ...fields } = req.body
        return reply.code(201).send(logSets(db, req.user.id, exercise_id, [fields], { date })[0])
      })
  }, { prefix: '/api' })

  return app
}
