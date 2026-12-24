import { $, api, confirmButton, el, onSubmit } from './common.js'
import './plan.js'
import { loadUser } from './topbar.js'

let agents = []

const formatDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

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

onSubmit($('#agent-form'), async (data) => {
  agents.unshift(await api('POST', '/agents', { name: data.get('name') }))
  $('#agent-form').reset()
  render()
})

try {
  const { username, timezone } = await loadUser()
  if (username) $('#name').textContent = username
  if (timezone) $('#timezone').textContent = `Time zone: ${timezone.replaceAll('_', ' ')}, from this device. Agents use it to know what day it is for you.`
  agents = (await api('GET', '/agents')).reverse() // newest first
  render()
} catch (err) {
  $('#agent-error').textContent = err.message
}
