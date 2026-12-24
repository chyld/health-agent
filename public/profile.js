import { $, api, confirmButton, el, onSubmit } from './common.js'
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
    if ($('#new-token').dataset.agent === String(agent.id)) hideToken()
    render()
  })
  return el('li', {}, el('span', { className: 'name' }, el('b', {}, agent.name),
    el('small', {}, `Created ${formatDate(agent.created_at)}, ${used}`)), remove)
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

function showToken({ id, name, token }) {
  $('#new-token').dataset.agent = id
  $('#new-token-title').textContent = `Connect ${name}`
  $('#copy-fields').replaceChildren(
    copyField('Token', token),
    copyField('Server URL', `${location.origin}/mcp`),
    copyField('Authorization header', `Bearer ${token}`))
  $('#new-token').hidden = false
  $('#new-token').focus()
}

function hideToken() {
  $('#new-token').hidden = true
  $('#copy-fields').replaceChildren()
}

$('#done').addEventListener('click', hideToken)

onSubmit($('#agent-form'), async (data) => {
  const { token, ...agent } = await api('POST', '/agents', { name: data.get('name') })
  agents.push(agent)
  $('#agent-form').reset()
  render()
  showToken({ ...agent, token })
})

try {
  const { username } = await loadUser()
  if (username) $('#name').textContent = username
  agents = await api('GET', '/agents')
  render()
} catch (err) {
  $('#agent-error').textContent = err.message
}
