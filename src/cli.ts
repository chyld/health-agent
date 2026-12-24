import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { addAgent, agentNamePattern, agentNameRule } from './agents.ts'
import { hashPassword, MIN_PASSWORD } from './auth.ts'
import { isUniqueViolation, openDb, transaction } from './db.ts'
import { mediaDirFor, removeMedia } from './media.ts'
import { addStarterTags } from './tags.ts'

const USAGE = `Usage:
  user add <username>
  user list
  user passwd <username>
  user rename <username> <new username>
  user delete <username>
  user agent-add <username> <agent name>
  user agent-list
  user agent-remove <username> <agent name>`

class CliError extends Error {}

// readline echoes what you type through this stream, so muting it hides passwords.
let muted = false
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!muted) process.stdout.write(chunk)
    done()
  },
})
const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY === true })
rl.on('SIGINT', () => {
  process.stdout.write('\n')
  process.exit(130)
})
const lines = rl[Symbol.asyncIterator]()

async function ask(question: string, hidden = false): Promise<string> {
  rl.setPrompt(question)
  rl.prompt()
  muted = hidden
  const { value, done } = await lines.next()
  muted = false
  if (hidden) process.stdout.write('\n')
  if (done) throw new CliError('Cancelled')
  return value
}

async function askPassword(): Promise<string> {
  const password = await ask('Password: ', true)
  if (password.length < MIN_PASSWORD) throw new CliError(`Password must be at least ${MIN_PASSWORD} characters`)
  if (await ask('Repeat password: ', true) !== password) throw new CliError("Passwords don't match")
  return hashPassword(password)
}

function checkUsername(username: string): string {
  if (!/^[\w.-]{1,50}$/.test(username)) {
    throw new CliError('Usernames can use letters, numbers, dots, dashes and underscores (50 at most)')
  }
  return username
}

const dbPath = process.env.DB_PATH ?? 'exercise.db'
const db = openDb(dbPath)

type Row = { id: number; username: string; created_at: string; sets: number }
const USERS = `
  SELECT id, username, created_at, (
    SELECT count(*) FROM sets JOIN exercises ON exercises.id = exercise_id WHERE user_id = users.id
  ) AS sets FROM users`

function findUser(username: string): Row {
  const user = db.prepare(`${USERS} WHERE username = ?`).get(username) as Row | undefined
  if (!user) throw new CliError(`No user named "${username}"`)
  return user
}

function orTaken<T>(username: string, write: () => T): T {
  try {
    return write()
  } catch (err) {
    if (isUniqueViolation(err)) throw new CliError(`"${username}" is already taken`)
    throw err
  }
}

const commands: Record<string, { args: number; run: (...args: string[]) => void | Promise<void> }> = {
  add: {
    args: 1,
    async run(username) {
      checkUsername(username)
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
        throw new CliError(`"${username}" is already taken`)
      }
      const hash = await askPassword()
      orTaken(username, () => transaction(db, () => {
        const { lastInsertRowid } = db.prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)')
          .run(username, hash, new Date().toISOString())
        addStarterTags(db, lastInsertRowid)
      }))
      console.log(`Added ${username}`)
    },
  },
  list: {
    args: 0,
    run() {
      const users = db.prepare(`${USERS} ORDER BY username`).all() as Row[]
      if (!users.length) return console.log('No users yet. Add one with: user add <username>')
      const width = Math.max(8, ...users.map((u) => u.username.length))
      console.log(`${'USERNAME'.padEnd(width)}  CREATED     SETS`)
      for (const u of users) console.log(`${u.username.padEnd(width)}  ${u.created_at.slice(0, 10)}  ${u.sets}`)
    },
  },
  passwd: {
    args: 1,
    async run(username) {
      const user = findUser(username)
      const hash = await askPassword()
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id)
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id)
      console.log(`Password changed. ${user.username} has been logged out everywhere.`)
    },
  },
  rename: {
    args: 2,
    run(username, newName) {
      const user = findUser(username)
      checkUsername(newName)
      orTaken(newName, () => db.prepare('UPDATE users SET username = ? WHERE id = ?').run(newName, user.id))
      console.log(`Renamed ${user.username} to ${newName}`)
    },
  },
  delete: {
    args: 1,
    async run(username) {
      const user = findUser(username)
      console.log(`This permanently deletes ${user.username}, their exercises, photos, videos, daily entries and ${user.sets} logged sets.`)
      if (await ask('Type the username to confirm: ') !== user.username) throw new CliError('Not deleted')
      const media = db.prepare(`
        SELECT file FROM media JOIN exercises ON exercises.id = exercise_id WHERE user_id = ?
      `).all(user.id) as { file: string }[]
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id)
      for (const { file } of media) await removeMedia(mediaDirFor(dbPath), file)
      console.log(`Deleted ${user.username}`)
    },
  },
  'agent-add': {
    args: 2,
    run(username, agent) {
      const user = findUser(username)
      if (!agentNamePattern.test(agent)) throw new CliError(agentNameRule)
      const token = orTaken(agent, () => addAgent(db, user.id, agent))
      console.log(`${agent} can now read and log ${user.username}'s exercises. Its token, also shown on their profile page:\n\n${token}\n`)
    },
  },
  'agent-list': {
    args: 0,
    run() {
      const agents = db.prepare(`
        SELECT agents.name, username, agents.created_at, last_used_at FROM agents JOIN users ON users.id = user_id ORDER BY username, name
      `).all() as { name: string; username: string; created_at: string; last_used_at: string | null }[]
      if (!agents.length) return console.log('No agents yet. Add one with: user agent-add <username> <agent name>')
      const width = Math.max(8, ...agents.map((a) => a.username.length))
      const nameWidth = Math.max(5, ...agents.map((a) => a.name.length))
      console.log(`${'USERNAME'.padEnd(width)}  ${'AGENT'.padEnd(nameWidth)}  CREATED     LAST USED`)
      for (const a of agents) {
        console.log(`${a.username.padEnd(width)}  ${a.name.padEnd(nameWidth)}  ${a.created_at.slice(0, 10)}  ${a.last_used_at?.slice(0, 10) ?? 'never'}`)
      }
    },
  },
  'agent-remove': {
    args: 2,
    run(username, agent) {
      const user = findUser(username)
      const { changes } = db.prepare('DELETE FROM agents WHERE user_id = ? AND name = ?').run(user.id, agent)
      if (!changes) throw new CliError(`${user.username} has no agent named "${agent}"`)
      console.log(`Removed ${agent}. Its token no longer works. The sets it logged are kept.`)
    },
  },
}

const [name = '', ...args] = process.argv.slice(2)
const command = Object.hasOwn(commands, name) ? commands[name] : undefined
try {
  if (!command || command.args !== args.length) throw new CliError(USAGE)
  await command.run(...args)
} catch (err) {
  if (!(err instanceof CliError)) throw err
  console.error(err.message)
  process.exitCode = 1
} finally {
  rl.close()
  db.close()
}
