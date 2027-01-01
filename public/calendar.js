import { $, api, asDate, asText, dateOf, el, today, weekdayName, weekdayOf, weekdays } from './common.js'
import { loggedSameDay } from './history.js'
import './topbar.js'

const firstOfMonth = (date) => new Date(date.getFullYear(), date.getMonth(), 1)
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)
const thisMonth = () => firstOfMonth(asDate(today()))

let month = thisMonth()

/** kind is set, activity or daily, which each have a color. */
const dot = (kind, title = '') => el('span', { className: `dot ${kind}-dot`, title })

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** What was logged of a day's weight and calories, like "Weight: 180 lb". */
const dailyValues = (day) => [['weight_lb', 'Weight', ' lb'], ['calories_in', 'Calories in', ''], ['calories_out', 'Calories out', '']]
  .filter(([field]) => (day?.[field] ?? null) !== null).map(([field, name, unit]) => `${name}: ${day[field].toLocaleString()}${unit}`)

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

/** A dot for each set, then each activity done, then each daily value. */
function dayCell(date, { sets, done, daily, note, completed }) {
  const isToday = asText(date) === today()
  const values = dailyValues(daily)
  const label = `${date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}: ${[plural(sets.length, 'set'),
    ...(done.length ? [plural(done.length, 'activity', 'activities')] : []), ...values, ...(completed ? ['plan completed'] : [])].join(', ')}`
  const dots = [...sets.map((set) => dot('set', set.exercise)), ...done.map((entry) => dot('activity', entry.activity)), ...values.map((value) => dot('daily', value))]
  const star = note && el('a', { className: 'star', href: `/notes?date=${note.date}`, title: note.text, ariaLabel: 'Has a note' }, '★')
  return el('li', { className: `${isToday ? 'today' : ''} ${completed ? 'completed' : ''}` },
    el('span', { className: 'date', ariaHidden: 'true' }, String(date.getDate())),
    el('span', { className: 'sr-only' }, label),
    ...(star ? [star] : []),
    el('div', { className: 'dots', ariaHidden: 'true' }, ...dots))
}

function render({ sets = [], done = [], days = [], notes = [], plans = [], exercises = [] } = {}) {
  const byDay = Map.groupBy(sets, (set) => dateOf(set.performed_at))
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells = Array.from({ length: count }, (_, i) => addDays(month, i)).map((date) => {
    const isThisDay = (entry) => entry.date === asText(date)
    const daySets = byDay.get(asText(date)) ?? []
    return dayCell(date, { sets: daySets, done: done.filter(isThisDay), daily: days.find(isThisDay), note: notes.find(isThisDay),
      completed: planCompleted(date, daySets, done, plans, exercises) })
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
    const [sets, done, days, notes, plans, exercises] = await Promise.all(
      [`/calendar?${query}`, `/activity-log?from=${asText(month)}`, '/days', '/notes', '/plans', '/exercises'].map((path) => api('GET', path)))
    if (month === date) render({ sets, done, days, notes, plans, exercises }) // unless another month was picked meanwhile
  } catch (err) {
    if (month === date) $('#page-error').textContent = err.message
  }
}

const move = (months) => show(new Date(month.getFullYear(), month.getMonth() + months, 1))
$('#previous').addEventListener('click', () => move(-1))
$('#next').addEventListener('click', () => move(1))
$('#this-month').addEventListener('click', () => show(thisMonth()))

$('#weekdays').append(...weekdays.map((day) => el('span', {}, weekdayName(day, 'short'))))
$('#legend').append(el('li', {}, dot('set'), 'Set'), el('li', {}, dot('activity'), 'Activity'), el('li', {}, dot('daily'), 'Daily: weight, calories in, calories out'),
  el('li', {}, el('span', { className: 'star' }, '★'), 'Note'),
  el('li', {}, el('span', { className: 'completed-key' }), 'Plan completed'))

show(month)
