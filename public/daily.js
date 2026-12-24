import { $, api, confirmButton, el, onSubmit } from './common.js'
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

const remove = confirmButton('Delete day', 'Delete day', $('.error', form), async () => {
  const deleted = date.value
  await api('DELETE', `/days/${deleted}`)
  days = days.filter((d) => d.date !== deleted)
  render()
})
$('.actions', form).append(remove)

/** Fills the form with what's logged for the chosen date. */
function fillForm() {
  const day = findDay()
  for (const field of FIELDS) form.elements[field].value = day?.[field] ?? ''
  remove.hidden = !day
  $('.error', form).textContent = ''
}

function formatDate(value) {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: y === new Date().getFullYear() ? undefined : 'numeric',
  })
}

function row(day) {
  const pick = el('button', { type: 'button', className: 'link', ariaLabel: `Edit ${formatDate(day.date)}` }, formatDate(day.date))
  pick.addEventListener('click', () => {
    date.value = day.date
    fillForm()
    form.scrollIntoView({ block: 'nearest' })
    form.elements.weight_lb.focus()
  })
  const net = day.calories_in === null || day.calories_out === null ? null : day.calories_in - day.calories_out
  const cell = (value, options) =>
    el('td', { className: 'number' }, value === null ? '–' : value.toLocaleString(undefined, options))
  return el('tr', {}, el('td', {}, pick), cell(day.weight_lb), cell(day.calories_in), cell(day.calories_out),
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
  const day = findDay()
  // Send only what changed, so values logged elsewhere since this page loaded are kept.
  const changes = {}
  for (const field of FIELDS) {
    const { value } = form.elements[field]
    const next = value === '' ? null : Number(value)
    if (next !== (day?.[field] ?? null)) changes[field] = next
  }
  const saved = await api('PATCH', `/days/${date.value}`, changes)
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
