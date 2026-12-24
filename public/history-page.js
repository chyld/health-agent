import { $, api, el } from './common.js'
import { createHistory, dayOf } from './history.js'
import './topbar.js'

// ---- Sets or daily entries, from the end of the address

function showView() {
  const daily = location.hash === '#daily'
  $('#sets-view').hidden = daily
  $('#daily-view').hidden = !daily
  for (const link of document.querySelectorAll('.switch a')) {
    link.ariaCurrent = (link.hash === '#daily') === daily ? 'true' : null
  }
}
addEventListener('hashchange', showView)
showView()

// ---- Last 7 days

/** A bar for each of the last 7 days, sized by how many sets were logged. */
function renderWeek(sets) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date()
    date.setDate(date.getDate() - 6 + i)
    return { date, count: sets.filter((s) => dayOf(s).toDateString() === date.toDateString()).length }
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
  return el('tr', {}, el('td', {}, dateLabel(day)), cell(day.weight_lb), cell(day.calories_in), cell(day.calories_out),
    cell(net, { signDisplay: 'exceptZero' }))
}

async function loadDays() {
  const days = await api('GET', '/days') // newest first
  $('#days tbody').replaceChildren(...days.map(row))
  $('#days').hidden = !days.length
  $('#no-days').hidden = days.length > 0
}

createHistory({ onChange: renderWeek }).load().catch((err) => { $('#history-error').textContent = err.message })
loadDays().catch((err) => { $('#days-error').textContent = err.message })
