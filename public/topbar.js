// The username and log out button in the top bar of every page.

import { $, api, attempt } from './common.js'

/** Shows who's logged in, and returns the session. Keeps the user's time zone up to date, for agents. */
export async function loadUser() {
  const session = await api('GET', '/session')
  $('#username').textContent = session.username ?? ''
  $('#username').title = 'Profile'
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  if (session.username && timeZone && timeZone !== session.timezone) {
    await api('PUT', '/timezone', { timezone: timeZone }).then(() => { session.timezone = timeZone }, () => {}) // tried again on the next page
  }
  return session
}

$('#logout').addEventListener('click', (event) =>
  attempt(event.currentTarget, $('#logout-error'), async () => {
    await api('POST', '/logout')
    location.replace('/')
  }))

// The log and profile pages call this themselves, since they use the session too.
if (!$('#login-view') && location.pathname !== '/profile') loadUser().catch(() => {}) // the page shows its own error if the server is down
