import { randomUUID } from 'node:crypto'
import { createWriteStream, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const MAX_MEDIA_BYTES = 200 * 1024 * 1024

// Only types browsers can show. SVG is left out because it can contain scripts.
export const mediaTypes: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
}

export class TooLargeError extends Error {}

/** Media files live in a folder next to the database, so they share its volume. */
export function mediaDirFor(dbPath: string): string {
  const dir = join(dirname(dbPath), 'media')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Streams an upload to disk under a random name. Leaves nothing behind if it fails. */
export async function saveMedia(dir: string, type: string, source: Readable): Promise<{ file: string; size: number }> {
  const file = `${randomUUID()}.${mediaTypes[type]}`
  let size = 0
  const limit = new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length
      done(size > MAX_MEDIA_BYTES ? new TooLargeError() : null, chunk)
    },
  })
  try {
    await pipeline(source, limit, createWriteStream(join(dir, file), { flags: 'wx' }))
  } catch (err) {
    await removeMedia(dir, file)
    throw err
  }
  return { file, size }
}

export async function removeMedia(dir: string, file: string): Promise<void> {
  await rm(join(dir, file), { force: true })
}
