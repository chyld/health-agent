// AI agents that can log for a user through the MCP server. Each has its own token.
import { createHash, randomBytes } from 'node:crypto'
import type { DB } from './db.ts'

export type Agent = { id: number; name: string; user_id: number; username: string }

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** Returns the token, which can't be shown again: only its hash is stored. */
export function addAgent(db: DB, userId: number, name: string): string {
  const token = `ext_${randomBytes(32).toString('base64url')}`
  db.prepare('INSERT INTO agents (user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(userId, name, hashToken(token), new Date().toISOString())
  return token
}

/** The agent for an "Authorization: Bearer <token>" header. */
export function findAgent(db: DB, authorization: string | undefined): Agent | null {
  const token = authorization?.match(/^Bearer +(\S+)$/i)?.[1]
  if (!token) return null
  const agent = db.prepare(`
    SELECT agents.id, agents.name, user_id, username FROM agents JOIN users ON users.id = user_id WHERE token_hash = ?
  `).get(hashToken(token)) as Agent | undefined
  if (!agent) return null
  db.prepare('UPDATE agents SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), agent.id)
  return agent
}
