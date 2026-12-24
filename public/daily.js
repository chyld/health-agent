import { $, api, el, onSubmit } from './common.js'
import './topbar.js'

const FIELDS = ['weight_lb', 'calories_in', 'calories_out']
const form = $('#day-form')
const { date } = form.elements
let days = []

// Local date, since toISOString would give tomorrow's date in the evening.
function today() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

const findDay = () => days.find((d) => d.date === date.value)

const isBlank = (day, field) => (day?.[field] ?? null) === null

/** Shows what's logged for the chosen date. Saved values are locked, blanks can be filled in. */
function fillForm() {
  const day = findDay()
  for (const field of FIELDS) {
    form.elements[field].value = day?.[field] ?? ''
    form.elements[field].disabled = !isBlank(day, field)
  }
  const open = FIELDS.some((field) => isBlank(day, field))
  $('.primary', form).hidden = !open
  $('.hint', form).textContent = open ? "Check your numbers. Once saved, they can't be changed." : "This day is complete and can't be changed."
  $('.error', form).textContent = ''
}

function formatDate(value) {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: y === new Date().getFullYear() ? undefined : 'numeric',
  })
}

/** The date, as a button that opens the day in the form if it still has blanks. */
function dateLabel(day) {
  const blank = FIELDS.find((field) => isBlank(day, field))
  if (!blank) return formatDate(day.date)
  const pick = el('button', { type: 'button', className: 'link', ariaLabel: `Fill in ${formatDate(day.date)}` }, formatDate(day.date))
  pick.addEventListener('click', () => {
    date.value = day.date
    fillForm()
    form.scrollIntoView({ block: 'nearest' })
    form.elements[blank].focus()
  })
  return pick
}

function row(day) {
  const net = day.calories_in === null || day.calories_out === null ? null : day.calories_in - day.calories_out
  const cell = (value, options) =>
    el('td', { className: 'number' }, value === null ? '–' : value.toLocaleString(undefined, options))
  return el('tr', {}, el('td', {}, dateLabel(day)), cell(day.weight_lb), cell(day.calories_in), cell(day.calories_out),
    cell(net, { signDisplay: 'exceptZero' }))
}

function render() {
  days.sort((a, b) => b.date.localeCompare(a.date))
  $('#days tbody').replaceChildren(...days.map(row))
  $('#days').hidden = !days.length
  $('#no-days').hidden = days.length > 0
  fillForm()
}

onSubmit(form, async () => {
  const values = {}
  for (const field of FIELDS) {
    const { value, disabled } = form.elements[field]
    if (!disabled && value !== '') values[field] = Number(value)
  }
  const saved = await api('PATCH', `/days/${date.value}`, values)
  days = [...days.filter((d) => d.date !== saved.date), saved]
  render()
})

date.addEventListener('change', fillForm)
date.value = date.max = today()
// The page may be left open past midnight.
document.addEventListener('visibilitychange', () => { date.max = today() })

try {
  days = await api('GET', '/days')
  render()
} catch (err) {
  $('.error', form).textContent = err.message
}
