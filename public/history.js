// Logged sets grouped by day. Used by the log page and each exercise's page, which
// both have #history, #older and #history-error.

import { $, api, attempt, confirmButton, el, exercisePath } from './common.js'

function formatDuration(total) {
  const h = Math.floor(total / 3600)
  const m = Math.floor(total / 60) % 60
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

function describe(set) {
  if (set.distance_miles !== null) return `${set.distance_miles} mi in ${formatDuration(set.duration_seconds)}`
  if (set.duration_seconds !== null) return formatDuration(set.duration_seconds)
  if (set.kind === 'reps') return `${set.reps} reps${set.weight_lb ? ` + ${set.weight_lb} lb` : ''}`
  return `${set.weight_lb} lb × ${set.reps}`
}

/** Without an exerciseId, shows every exercise's sets and names each one. */
export function createHistory({ exerciseId, onDelete = () => {}, onChange = () => {} } = {}) {
  const errorBox = $('#history-error')
  let sets = []
  let more = false

  async function load() {
    const query = new URLSearchParams()
    if (exerciseId) query.set('exercise_id', exerciseId)
    if (sets.length) query.set('before', sets.at(-1).id)
    const page = await api('GET', `/sets?${query}`)
    sets.push(...page.sets)
    more = page.more
    render()
  }

  function add(set) {
    sets.unshift(set)
    render()
    $('#history li').classList.add('new')
  }

  function render() {
    const history = $('#history')
    history.replaceChildren()
    let day, list
    for (const set of sets) {
      const date = new Date(set.performed_at)
      if (date.toDateString() !== day) {
        day = date.toDateString()
        list = el('ul')
        const title = day === new Date().toDateString() ? 'Today'
          : date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
        history.append(el('h2', {}, title), list)
      }
      list.append(row(set, date))
    }
    if (!sets.length) history.append(el('p', {}, 'No sets logged yet.'))
    $('#older').hidden = !more
    onChange(sets)
  }

  function row(set, date) {
    const remove = confirmButton('Delete', `Delete ${set.exercise}, ${describe(set)}`, errorBox, async () => {
      await api('DELETE', `/sets/${set.id}`)
      sets = sets.filter((s) => s !== set)
      render()
      onDelete()
    })
    const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    const label = exerciseId ? [time]
      : [el('a', { href: exercisePath(set.exercise, set.exercise_public_id) }, set.exercise), el('small', {}, time)]
    return el('li', {}, el('span', { className: 'name' }, ...label),
      el('span', { className: 'value' }, describe(set)), remove)
  }

  $('#older').addEventListener('click', (event) => attempt(event.currentTarget, errorBox, load))
  return { load, add }
}
