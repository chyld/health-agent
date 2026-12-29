import { $, api, asDate, asText, attempt, dateOf, el, formatTime, today } from './common.js'
import { by, createHistory, dayTitle, setRow } from './history.js'
import './topbar.js'

// ---- Which history to show, from the end of the address

function showView() {
  const links = [...document.querySelectorAll('.switch a')]
  const chosen = links.find((link) => link.hash === location.hash) ?? links[0]
  for (const link of links) {
    link.ariaCurrent = link === chosen ? 'true' : null
    $(`${link.hash}-view`).hidden = link !== chosen
  }
  $('#week-view').hidden = !['#all', '#sets'].includes(chosen.hash)
}
addEventListener('hashchange', showView)
showView()

// ---- Everything, by day

const logged = { sets: [], days: [], activities: [], notes: [] }
let moreSets = false

/** Sets and activities are together, newest first, between the day's weight and calories and its note. */
function renderAll() {
  const byDay = new Map()
  const on = (date) => byDay.get(date) ?? byDay.set(date, { done: [] }).get(date)
  // Those without a time of their own, because they were added on another day, have none here and so go last.
  for (const set of logged.sets) on(dateOf(set.performed_at)).done.push({ time: set.performed_at.includes('T') ? set.performed_at : '', row: setRow(set) })
  // Sets come a page at a time, so days from before the oldest one so far have to wait for the rest of theirs.
  const oldest = moreSets ? [...byDay.keys()].sort()[0] : ''
  for (const entry of logged.activities.filter(({ date }) => date >= oldest)) {
    const row = activityRow(entry)
    row.append(el('span', { className: 'value' }, 'Done'))
    on(entry.date).done.push({ time: dateOf(entry.created_at) === entry.date ? entry.created_at : '', row })
  }
  for (const day of logged.days.filter(({ date }) => date >= oldest)) on(day.date).daily = dailyRow(day)
  for (const note of logged.notes.filter(({ date }) => date >= oldest)) on(note.date).note = noteRow(note)

  const newestFirst = [...byDay].sort(([a], [b]) => b.localeCompare(a))
  $('#all').replaceChildren(...newestFirst.flatMap(([date, { daily, done, note }]) => [
    el('h2', {}, dayTitle(date)),
    el('ul', {}, ...[daily, ...done.sort((a, b) => b.time.localeCompare(a.time)).map(({ row }) => row), note].filter(Boolean)),
  ]))
  $('#all-older').hidden = !moreSets
}

function dailyRow(day) {
  const { date, weight_lb, calories_in, calories_out, logged_by } = day
  const calories = [
    calories_in !== null && `${calories_in.toLocaleString()}\u00a0in`,
    calories_out !== null && `${calories_out.toLocaleString()}\u00a0out`,
    netOf(day) !== null && `${netOf(day).toLocaleString(undefined, { signDisplay: 'exceptZero' })}\u00a0net`,
  ].filter(Boolean)
  return el('li', {},
    el('span', { className: 'name' }, el('a', { href: `/daily?date=${date}` }, 'Daily'), el('small', {}, by(logged_by))),
    el('span', { className: 'value' }, ...(weight_lb === null ? [] : [`${weight_lb.toLocaleString()} lb`]),
      ...(calories.length ? [el('small', {}, `Calories: ${calories.join(', ')}`)] : [])))
}

const noteRow = ({ date, text, logged_by }) => el('li', {}, el('span', { className: 'name' },
  el('a', { href: `/notes?date=${date}` }, 'Note'), el('small', {}, by(logged_by)), el('span', { className: 'set-note' }, text)))

// ---- Last 7 days

/** A bar for each of the last 7 days, sized by how many sets were logged. */
function renderWeek(sets) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = asDate(today())
    date.setDate(date.getDate() - 6 + i)
    return { date, count: sets.filter((s) => dateOf(s.performed_at) === asText(date)).length }
  })
  const most = Math.max(...days.map((d) => d.count))
  const total = days.reduce((sum, d) => sum + d.count, 0)
  const active = days.filter((d) => d.count).length
  $('#week').hidden = !total
  $('#week-total').replaceChildren(el('strong', {}, String(total)),
    ` ${total === 1 ? 'set' : 'sets'} on ${active} of the last 7 days`)
  $('#week-days').replaceChildren(...days.map(({ date, count }) => {
    const bar = el('span', { className: 'day-bar' })
    bar.style.setProperty('--size', count / most || 0)
    const label = `${date.toLocaleDateString(undefined, { weekday: 'long' })}: ${count} ${count === 1 ? 'set' : 'sets'}`
    return el('li', { title: label }, bar,
      el('span', { ariaHidden: 'true' }, date.toLocaleDateString(undefined, { weekday: 'narrow' })),
      el('span', { className: 'sr-only' }, label))
  }))
}

// ---- Daily entries

function formatDate(value) {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: y === new Date().getFullYear() ? undefined : 'numeric',
  })
}

/** The date, as a link to fill in the day if it still has blanks. */
function dateLabel(day) {
  const text = formatDate(day.date)
  if (![day.weight_lb, day.calories_in, day.calories_out].includes(null)) return text
  return el('a', { href: `/daily?date=${day.date}`, ariaLabel: `Fill in ${text}` }, text)
}

const netOf = ({ calories_in, calories_out }) => (calories_in === null || calories_out === null ? null : calories_in - calories_out)

function row(day) {
  const cell = (value, options) =>
    el('td', { className: 'number' }, value === null ? '–' : value.toLocaleString(undefined, options))
  return el('tr', {}, el('td', {}, dateLabel(day), el('small', {}, by(day.logged_by))), cell(day.weight_lb), cell(day.calories_in), cell(day.calories_out),
    cell(netOf(day), { signDisplay: 'exceptZero' }))
}

async function loadDays() {
  const days = logged.days = await api('GET', '/days') // newest first
  $('#days tbody').replaceChildren(...days.map(row))
  $('#days').hidden = !days.length
  $('#no-days').hidden = days.length > 0
}

// ---- Activities done

async function loadActivity() {
  const entries = logged.activities = await api('GET', '/activity-log') // newest first
  const byDay = [...Map.groupBy(entries, (entry) => entry.date)]
  $('#activity').replaceChildren(...byDay.flatMap(([date, list]) =>
    [el('h2', {}, date === today() ? 'Today' : formatDate(date)), el('ul', {}, ...list.map(activityRow))]))
  $('#no-activity').hidden = entries.length > 0
}

function activityRow({ activity, date, created_at, logged_by }) {
  const markedOn = dateOf(created_at)
  const time = markedOn === date ? formatTime(created_at, { hour: 'numeric', minute: '2-digit' }) : `Added ${formatDate(markedOn)}`
  return el('li', {}, el('span', { className: 'name' }, el('strong', {}, activity), el('small', {}, `${time} ${by([logged_by])}`)))
}

// ---- Notes

async function loadNotes() {
  const notes = logged.notes = await api('GET', '/notes') // newest first
  $('#notes').replaceChildren(...notes.map(({ date, text, logged_by }) => el('li', {},
    el('a', { href: `/notes?date=${date}`, ariaLabel: `Edit ${formatDate(date)}` }, formatDate(date)),
    el('small', {}, by(logged_by)),
    el('p', {}, text))))
  $('#no-notes').hidden = notes.length > 0
}

// ---- Loading

let isReady = false // everything is there, so it can be shown together

const history = createHistory({
  onChange(sets, more) {
    logged.sets = sets
    moreSets = more
    renderWeek(sets)
    if (isReady) renderAll()
  },
})
$('#all-older').addEventListener('click', (event) => attempt(event.currentTarget, $('#all-error'), history.load))

const failures = new Set()
const load = (loading, errorBox) => loading.catch((err) => {
  errorBox.textContent = err.message
  failures.add(err.message)
})
await Promise.all([
  load(history.load(), $('#history-error')),
  load(loadDays(), $('#days-error')),
  load(loadActivity(), $('#activity-error')),
  load(loadNotes(), $('#notes-error')),
])
isReady = true
renderAll()
$('#all-error').textContent = [...failures].join('. ')
$('#no-entries').hidden = failures.size > 0 || $('#all').children.length > 0
