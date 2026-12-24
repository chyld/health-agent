import { $, api, onSubmit, today } from './common.js'
import './topbar.js'

const FIELDS = ['weight_lb', 'calories_in', 'calories_out']
const form = $('#day-form')
const { date } = form.elements
let days = []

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

onSubmit(form, async () => {
  const values = {}
  for (const field of FIELDS) {
    const { value, disabled } = form.elements[field]
    if (!disabled && value !== '') values[field] = Number(value)
  }
  const saved = await api('PATCH', `/days/${date.value}`, values)
  days = [...days.filter((d) => d.date !== saved.date), saved]
  fillForm()
  const button = $('.primary', form)
  button.textContent = 'Saved'
  setTimeout(() => { button.textContent = 'Save day' }, 1200)
})

date.addEventListener('change', fillForm)
date.max = today()
// The history page links here to fill in a day's blanks, like /daily?date=2026-01-31
date.value = new URLSearchParams(location.search).get('date') ?? ''
if (!date.value) date.value = today()
// The page may be left open past midnight.
document.addEventListener('visibilitychange', () => { date.max = today() })

try {
  days = await api('GET', '/days')
  fillForm()
} catch (err) {
  $('.error', form).textContent = err.message
}
