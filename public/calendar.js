import { $, api, asDate, asText, dateOf, el, tagOf, tags, today, weekdayName, weekdayOf, weekdays } from './common.js'
import { loggedSameDay } from './history.js'
import './topbar.js'

const firstOfMonth = (date) => new Date(date.getFullYear(), date.getMonth(), 1)
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)
const thisMonth = () => firstOfMonth(asDate(today()))

let month = thisMonth()

const dot = (tag) => el('span', { className: `dot ${tag ? `tag-${tag.color}` : ''}` })

/** Whether every exercise and activity planned for that weekday was logged, on the day itself. Agents get the same rule from src/plan.ts. */
function planCompleted(date, sets, done, plans, exercises) {
  const plan = plans.find((p) => p.from_date <= asText(date)) // newest first
  // Hidden exercises can't be logged, so they don't count from the day they were hidden.
  const isPlanned = (item) => item.days.includes(weekdayOf(asText(date)))
  const needed = (plan?.exercises ?? []).filter(isPlanned).map((item) => item.exercise_id).filter((id) => {
    const hiddenAt = exercises.find((e) => e.id === id)?.hidden_at
    return !hiddenAt || dateOf(hiddenAt) > asText(date)
  })
  const activities = (plan?.activities ?? []).filter(isPlanned)
  return needed.length + activities.length > 0 && needed.every((id) => sets.some((s) => s.exercise_id === id && loggedSameDay(s))) &&
    activities.every((item) => done.some((d) => d.activity_id === item.activity_id && d.date === asText(date) && dateOf(d.created_at) === d.date))
}

function dayCell(date, sets, note, completed) {
  const isToday = asText(date) === today()
  const label = `${date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}: ${sets.length} ${sets.length === 1 ? 'set' : 'sets'}${completed ? ', plan completed' : ''}`
  const dots = sets.map((set) => Object.assign(dot(tagOf(set)), { title: `${set.exercise}${set.tag ? ` (${set.tag})` : ''}` }))
  const star = note && el('a', { className: 'star', href: `/notes?date=${note.date}`, title: note.text, ariaLabel: 'Has a note' }, '★')
  return el('li', { className: `${isToday ? 'today' : ''} ${completed ? 'completed' : ''}` },
    el('span', { className: 'date', ariaHidden: 'true' }, String(date.getDate())),
    el('span', { className: 'sr-only' }, label),
    ...(star ? [star] : []),
    el('div', { className: 'dots', ariaHidden: 'true' }, ...dots))
}

function render({ sets = [], done = [], notes = [], plans = [], exercises = [] } = {}) {
  const byDay = Map.groupBy(sets, (set) => dateOf(set.performed_at))
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells = Array.from({ length: count }, (_, i) => addDays(month, i)).map((date) => {
    const daySets = byDay.get(asText(date)) ?? []
    return dayCell(date, daySets, notes.find((n) => n.date === asText(date)), planCompleted(date, daySets, done, plans, exercises))
  })
  cells[0].style.gridColumnStart = month.getDay() + 1
  $('#days-grid').replaceChildren(...cells)
}

async function show(date) {
  month = date
  $('#month').textContent = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  $('#next').disabled = month >= thisMonth()
  $('#page-error').textContent = ''
  render()
  // Set times are in UTC, so ask for a day more on each side. Only this month's days are drawn.
  const nextMonth = new Date(month.getFullYear(), month.getMonth() + 1, 1)
  const query = new URLSearchParams({ from: asText(addDays(month, -1)), before: asText(addDays(nextMonth, 2)) })
  try {
    const [sets, done, notes, plans, exercises] = await Promise.all(
      [`/calendar?${query}`, `/activity-log?from=${asText(month)}`, '/notes', '/plans', '/exercises'].map((path) => api('GET', path)))
    if (month === date) render({ sets, done, notes, plans, exercises }) // unless another month was picked meanwhile
  } catch (err) {
    if (month === date) $('#page-error').textContent = err.message
  }
}

const move = (months) => show(new Date(month.getFullYear(), month.getMonth() + months, 1))
$('#previous').addEventListener('click', () => move(-1))
$('#next').addEventListener('click', () => move(1))
$('#this-month').addEventListener('click', () => show(thisMonth()))

$('#weekdays').append(...weekdays.map((day) => el('span', {}, weekdayName(day, 'short'))))
$('#legend').append(...tags.map((tag) => el('li', {}, dot(tag), tag.name)), el('li', {}, dot(), 'No tag'),
  el('li', {}, el('span', { className: 'star' }, '★'), 'Note'),
  el('li', {}, el('span', { className: 'completed-key' }), 'Plan completed'))

show(month)
