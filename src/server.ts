import { buildApp } from './app.ts'
import { openDb } from './db.ts'
import { mediaDirFor } from './media.ts'

const dbPath = process.env.DB_PATH ?? 'exercise.db'
const db = openDb(dbPath)
const app = await buildApp(db, { mediaDir: mediaDirFor(dbPath), logger: true, behindProxy: process.env.BEHIND_PROXY === '1' })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close()
    db.close()
  })
}

await app.listen({ host: '0.0.0.0', port: 8080 })
