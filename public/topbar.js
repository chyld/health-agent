// The username and log out button in the top bar of every page.

import { $, api, attempt } from './common.js'

/** Shows who's logged in, and returns the session. */
export async function loadUser() {
  const session = await api('GET', '/session')
  $('#username').textContent = session.username ?? ''
  return session
}

$('#logout').addEventListener('click', (event) =>
  attempt(event.currentTarget, $('#logout-error'), async () => {
    await api('POST', '/logout')
    location.replace('/')
  }))

// The log page calls this itself, since it also shows the login form.
if (!$('#login-view')) loadUser().catch(() => {}) // the page shows its own error if the server is down
