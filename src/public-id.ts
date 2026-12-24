import { randomInt } from 'node:crypto'

// Lowercase, without the lookalikes 0/o and 1/i/l. It has no dash, so an ID can
// always be found at the end of an address like goblet-squat-k7m2x9qf4t.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'

export function newPublicId(): string {
  return Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
}

/** The ID in an address. The name before it is only for people, and may be out of date. */
export const publicIdFrom = (ref: string): string => ref.slice(ref.lastIndexOf('-') + 1)
