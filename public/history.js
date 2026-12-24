// Logged sets grouped by day. Used by the log page and each exercise's page, which
// both have #history, #older and #history-error.

import { $, api, attempt, el, exercisePath } from './common.js'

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

// Sets logged for another day have only a date, with no time.
const hasTime = (set) => set.performed_at.includes('T')

/** When a set was done, in local time. Without the added time, a plain date would be read as UTC. */
export const dayOf = (set) => new Date(hasTime(set) ? set.performed_at : `${set.performed_at}T00:00`)

/** Newest day first, then newest set first, with sets that have no time last. */
const newestFirst = (a, b) => new Date(dayOf(b)).setHours(0, 0, 0, 0) - new Date(dayOf(a)).setHours(0, 0, 0, 0) ||
  hasTime(b) - hasTime(a) || dayOf(b) - dayOf(a) || b.id - a.id

/** Without an exerciseId, shows every exercise's sets and names each one. */
export function createHistory({ exerciseId, onChange = () => {} } = {}) {
  const errorBox = $('#history-error')
  const sets = []
  let more = false
  let last // id of the last set loaded, where the next page starts

  async function load() {
    const query = new URLSearchParams()
    if (exerciseId) query.set('exercise_id', exerciseId)
    if (last) query.set('before', last)
    const page = await api('GET', `/sets?${query}`)
    // A set added here for an older day can turn up again in a later page.
    sets.push(...page.sets.filter((set) => !sets.some((s) => s.id === set.id)))
    last = page.sets.at(-1)?.id ?? last
    more = page.more
    render()
  }

  function add(set) {
    sets.push(set)
    render()
    $(`#set-${set.id}`).classList.add('new')
  }

  function render() {
    const history = $('#history')
    history.replaceChildren()
    sets.sort(newestFirst)
    let day, list
    for (const set of sets) {
      const date = dayOf(set)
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
    const time = hasTime(set) ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''
    const when = [time, set.logged_by && `via ${set.logged_by}`].filter(Boolean).join(' ')
    const label = exerciseId ? [when]
      : [el('a', { href: exercisePath(set.exercise, set.exercise_public_id) }, set.exercise), el('small', {}, when)]
    return el('li', { id: `set-${set.id}` }, el('span', { className: 'name' }, ...label),
      el('span', { className: 'value' }, describe(set)))
  }

  $('#older').addEventListener('click', (event) => attempt(event.currentTarget, errorBox, load))
  return { load, add }
}
