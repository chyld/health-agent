// Dates where the user is. Their time zone comes from their browser each time they open the app,
// unless they picked one on the profile page.

export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return true
  } catch {
    return false
  }
}

/** Turns UTC times into dates there, like 2026-01-31. Plain dates stay as they are. */
export function localDates(timeZone: string): (time: string) => string {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }) // Sweden writes dates this way
  return (time) => (time.includes('T') ? format.format(new Date(time)) : time)
}

export const todayIn = (timeZone: string): string => localDates(timeZone)(new Date().toISOString())
