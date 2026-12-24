import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { DB } from './db.ts'

export const SESSION_DAYS = 30
export const MIN_PASSWORD = 8

const argon2Async = promisify(argon2)

// OWASP's recommended Argon2id settings: 19 MiB, 2 passes, 1 lane.
function derive(password: string, nonce: Buffer): Promise<Buffer> {
  return argon2Async('argon2id', {
    message: password, nonce, memory: 19456, passes: 2, parallelism: 1, tagLength: 32,
  }) as Promise<Buffer>
}

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16)
  return `${nonce.toString('hex')}:${(await derive(password, nonce)).toString('hex')}`
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [nonce, tag] = stored.split(':').map((part) => Buffer.from(part, 'hex'))
  return timingSafeEqual(await derive(password, nonce), tag)
}

const dummyHash = await hashPassword(randomBytes(16).toString('hex'))
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export type User = { id: number; username: string; timezone: string | null; timezone_automatic: number }

/** Returns a session token, or null if the credentials are wrong. */
export async function login(db: DB, username: string, password: string): Promise<string | null> {
  const user = db.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(username) as
    { id: number; password_hash: string } | undefined
  // Hash even for unknown users, so timing doesn't reveal which usernames exist.
  const ok = await verifyPassword(password, user?.password_hash ?? dummyHash)
  if (!user || !ok) return null

  const now = Date.now()
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date(now).toISOString())
  const token = randomBytes(32).toString('base64url')
  // Re-check the hash: the password may have changed, or the user gone, while we were hashing.
  const { changes } = db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    SELECT ?, id, ? FROM users WHERE id = ? AND password_hash = ?
  `).run(hashToken(token), new Date(now + SESSION_DAYS * 86_400_000).toISOString(), user.id, user.password_hash)
  return changes ? token : null
}

export function sessionUser(db: DB, token: string | undefined): User | null {
  if (!token) return null
  return (db.prepare(`
    SELECT users.id, users.username, users.timezone, users.timezone_automatic FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE token_hash = ? AND expires_at > ?
  `).get(hashToken(token), new Date().toISOString()) as User | undefined) ?? null
}

export function logout(db: DB, token: string | undefined): void {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
}
