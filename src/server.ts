import { buildApp } from './app.ts'
import { openDb } from './db.ts'

const db = openDb(process.env.DB_PATH ?? 'exercise.db')
const app = await buildApp(db, { logger: true })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close()
    db.close()
  })
}

await app.listen({ host: '0.0.0.0', port: 8080 })
