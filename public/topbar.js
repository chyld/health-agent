// The username and log out button in the top bar of every page.

import { $, api, attempt, deviceTimeZone, useTimeZone } from './common.js'

/** Shows who's logged in, uses their time zone, and returns the session. */
export async function loadUser() {
  const session = await api('GET', '/session')
  $('#username').textContent = session.username ?? ''
  $('#username').title = 'Profile'
  useTimeZone(session.timezone_automatic ? deviceTimeZone : session.timezone)
  if (session.username && session.timezone_automatic && session.timezone !== deviceTimeZone) {
    // Agents need it too. If this fails, the next page tries again.
    api('PUT', '/timezone', { timezone: deviceTimeZone, automatic: true }).catch(() => {})
  }
  return session
}

// Pages wait for this, since they need the time zone. Null if the server is down, which each page reports itself.
export const session = await loadUser().catch(() => null)

$('#logout').addEventListener('click', (event) =>
  attempt(event.currentTarget, $('#logout-error'), async () => {
    await api('POST', '/logout')
    location.replace('/')
  }))
