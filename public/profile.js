import { $, api, attempt, confirmButton, deviceTimeZone, el, formatTime, onSubmit, useTimeZone } from './common.js'
import './plan.js'
import { session } from './topbar.js'

let agents = []

const formatDate = (iso) => formatTime(iso, { month: 'short', day: 'numeric', year: 'numeric' })

function render() {
  $('#agent-list').replaceChildren(...agents.map(agentRow))
  $('#empty').hidden = agents.length > 0
}

function agentRow(agent) {
  const used = agent.last_used_at ? `last used ${formatDate(agent.last_used_at)}` : 'never used'
  const remove = confirmButton('Remove', `Remove ${agent.name}`, $('#agent-error'), async () => {
    await api('DELETE', `/agents/${agent.id}`)
    agents = agents.filter((a) => a !== agent)
    render()
  })
  const fields = agent.token
    ? [copyField('Server URL', `${location.origin}/mcp`), copyField('Token', agent.token),
      copyField('Authorization header', `Bearer ${agent.token}`)]
    : [el('p', { className: 'hint' }, "This token was created before tokens were kept, so it can't be shown. It still works. To get one you can see, remove this agent and create it again.")]
  return el('li', {},
    el('div', { className: 'agent' }, el('span', { className: 'name' }, el('h2', {}, agent.name),
      el('small', {}, `Created ${formatDate(agent.created_at)}, ${used}`)), remove),
    ...fields)
}

function copyField(label, value) {
  const input = el('input', { value, readOnly: true })
  input.addEventListener('focus', () => input.select())
  const copy = el('button', { type: 'button', ariaLabel: `Copy ${label}` }, 'Copy')
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(value)
      copy.textContent = 'Copied'
      setTimeout(() => { copy.textContent = 'Copy' }, 2000)
    } catch {
      input.focus() // selects it, ready to copy by hand
    }
  })
  return el('div', { className: 'copy' }, el('label', {}, label, input), copy)
}

// ---- Time zone

const zoneForm = $('#timezone-form')
const zones = zoneForm.elements.timezone
const zoneName = (zone) => zone.replaceAll('_', ' ')

function showNow(saved) {
  const now = formatTime(new Date(), { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  $('#now').textContent = `${saved ? 'Saved. ' : ''}It's ${now} there.`
}

if (session) {
  const chosen = session.timezone_automatic ? '' : session.timezone
  const names = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', ...(chosen ? [chosen] : [])])
  zones.append(new Option(`Automatic: ${zoneName(deviceTimeZone)}, from this device`, ''), ...[...names].sort().map((zone) => new Option(zoneName(zone), zone)))
  zones.value = chosen
  let saved = chosen
  zones.addEventListener('change', () => attempt(zones, $('.error', zoneForm), async () => {
    const zone = zones.value || deviceTimeZone
    try {
      await api('PUT', '/timezone', { timezone: zone, automatic: !zones.value })
    } catch (err) {
      zones.value = saved
      throw err
    }
    saved = zones.value
    useTimeZone(zone)
    showNow(true)
    render()
  }))
  showNow()
}

// ---- Agents

onSubmit($('#agent-form'), async (data) => {
  agents.unshift(await api('POST', '/agents', { name: data.get('name') }))
  $('#agent-form').reset()
  render()
})

try {
  if (session?.username) $('#name').textContent = session.username
  agents = (await api('GET', '/agents')).reverse() // newest first
  render()
} catch (err) {
  $('#agent-error').textContent = err.message
}
