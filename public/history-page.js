import { $, api, asDate, asText, attempt, dateOf, el, formatTime, today } from './common.js'
import { by, createHistory } from './history.js'
import './topbar.js'

// ---- Which history to show, from the end of the address

function showView() {
  const links = [...document.querySelectorAll('.switch a')]
  const chosen = links.find((link) => link.hash === location.hash) ?? links[0]
  for (const link of links) {
    link.ariaCurrent = link === chosen ? 'true' : null
    $(`${link.hash}-view`).hidden = link !== chosen
  }
}
addEventListener('hashchange', showView)
showView()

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
    const bar = el('span', { className: 'bar' })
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

function row(day) {
  const net = day.calories_in === null || day.calories_out === null ? null : day.calories_in - day.calories_out
  const cell = (value, options) =>
    el('td', { className: 'number' }, value === null ? '–' : value.toLocaleString(undefined, options))
  return el('tr', {}, el('td', {}, dateLabel(day), el('small', {}, by(day.logged_by))), cell(day.weight_lb), cell(day.calories_in), cell(day.calories_out),
    cell(net, { signDisplay: 'exceptZero' }))
}

async function loadDays() {
  const days = await api('GET', '/days') // newest first
  $('#days tbody').replaceChildren(...days.map(row))
  $('#days').hidden = !days.length
  $('#no-days').hidden = days.length > 0
}

// ---- Activities done

async function loadActivity() {
  const entries = await api('GET', '/activity-log') // newest first
  const byDay = [...Map.groupBy(entries, (entry) => entry.date)]
  $('#activity').replaceChildren(...byDay.flatMap(([date, list]) =>
    [el('h2', {}, date === today() ? 'Today' : formatDate(date)), el('ul', {}, ...list.map(activityRow))]))
  $('#no-activity').hidden = entries.length > 0
}

function activityRow({ activity_id, activity, date, created_at, logged_by }) {
  const markedOn = dateOf(created_at)
  const time = markedOn === date ? formatTime(created_at, { hour: 'numeric', minute: '2-digit' }) : `Added ${formatDate(markedOn)}`
  const undo = el('button', { type: 'button', ariaLabel: `Undo ${activity}` }, 'Undo')
  undo.addEventListener('click', () => attempt(undo, $('#activity-error'), async () => {
    await api('DELETE', `/activities/${activity_id}/done/${date}`)
    await loadActivity()
  }))
  return el('li', {}, el('span', { className: 'name' }, el('strong', {}, activity), el('small', {}, `${time} ${by([logged_by])}`)),
    ...(markedOn === today() ? [undo] : [])) // only the day it was marked done
}

// ---- Notes

async function loadNotes() {
  const notes = await api('GET', '/notes') // newest first
  $('#notes').replaceChildren(...notes.map(({ date, text, logged_by }) => el('li', {},
    el('a', { href: `/notes?date=${date}`, ariaLabel: `Edit ${formatDate(date)}` }, formatDate(date)),
    el('small', {}, by(logged_by)),
    el('p', {}, text))))
  $('#no-notes').hidden = notes.length > 0
}

createHistory({ onChange: renderWeek }).load().catch((err) => { $('#history-error').textContent = err.message })
loadDays().catch((err) => { $('#days-error').textContent = err.message })
loadActivity().catch((err) => { $('#activity-error').textContent = err.message })
loadNotes().catch((err) => { $('#notes-error').textContent = err.message })
