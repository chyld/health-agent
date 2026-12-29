// Logged sets grouped by day. Used by the history page and each exercise's page, which
// both have #history, #older and #history-error.

import { $, api, asDate, attempt, dateOf, el, exercisePath, formatTime, today } from './common.js'
import { session } from './topbar.js'

export function formatDuration(total) {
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

/** Who added an entry, like "by alice, grok". Names are agents, and null is the user. */
export const by = (names) => `by ${names.map((name) => name ?? session.username).join(', ')}`

/** Whether a set was saved on the day it was done. Only these count toward completing a plan. */
export const loggedSameDay = (set) => dateOf(set.created_at) === dateOf(set.performed_at)

/** Newest day first, then newest set first, with sets that have no time last. */
const newestFirst = (a, b) => dateOf(b.performed_at).localeCompare(dateOf(a.performed_at)) ||
  hasTime(b) - hasTime(a) || b.performed_at.localeCompare(a.performed_at) || b.id - a.id

/** A day as a heading. */
export const dayTitle = (date) => (date === today() ? 'Today'
  : asDate(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))

/** A set in a list, with its exercise's name unless the page is about that one. */
export function setRow(set, { named = true } = {}) {
  const time = hasTime(set) ? formatTime(set.performed_at, { hour: 'numeric', minute: '2-digit' }) : ''
  const when = [time, by([set.logged_by])].filter(Boolean).join(' ')
  const label = named ? [el('a', { href: exercisePath(set.exercise, set.exercise_public_id) }, set.exercise), el('small', {}, when)] : [when]
  return el('li', {}, el('span', { className: 'name' }, ...label, ...(set.note ? [el('span', { className: 'set-note' }, set.note)] : [])),
    el('span', { className: 'value' }, describe(set)))
}

/**
 * Without an exerciseId, shows every exercise's sets and names each one. load gets the next page of them, and
 * onChange is then told every set so far, newest first, and whether there are more.
 */
export function createHistory({ exerciseId, onChange = () => {} } = {}) {
  const errorBox = $('#history-error')
  const sets = []
  let more = false
  let last // id of the last set loaded, where the next page starts
  let loading // so that asking twice at once gets one page, not the same one twice

  const load = () => (loading ??= loadPage().finally(() => { loading = undefined }))

  async function loadPage() {
    const query = new URLSearchParams()
    if (exerciseId) query.set('exercise_id', exerciseId)
    if (last) query.set('before', last)
    const page = await api('GET', `/sets?${query}`)
    sets.push(...page.sets)
    last = page.sets.at(-1)?.id ?? last
    more = page.more
    render()
  }

  function render() {
    const history = $('#history')
    history.replaceChildren()
    sets.sort(newestFirst)
    let day, list
    for (const set of sets) {
      const date = dateOf(set.performed_at)
      if (date !== day) {
        day = date
        list = el('ul')
        history.append(el('h2', {}, dayTitle(day)), list)
      }
      list.append(setRow(set, { named: !exerciseId }))
    }
    if (!sets.length) history.append(el('p', {}, 'No sets logged yet.'))
    $('#older').hidden = !more
    onChange(sets, more)
  }

  $('#older').addEventListener('click', (event) => attempt(event.currentTarget, errorBox, load))
  return { load }
}
