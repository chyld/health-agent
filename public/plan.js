// The plan on the profile page. Every change is saved right away.

import { $, api, attempt, el, onSubmit, today, weekdayName, weekdays } from './common.js'

const form = $('#plan-form')
const list = $('#plan')
const select = form.elements.exercise_id
let exercises = []
let plan = [] // like { exercise_id: 1, days: ['mon', 'fri'] }, in order

async function save(next) {
  form.inert = true // one change at a time
  try {
    plan = await api('PUT', '/plan', { date: today(), exercises: next })
    render()
  } finally {
    form.inert = false
  }
}

function render() {
  list.replaceChildren(...plan.map(row))
  const others = exercises.filter((e) => !e.hidden_at && !plan.some((item) => item.exercise_id === e.id))
  select.replaceChildren(...others.map((e) => new Option(e.name, e.id)))
  $('#add-to-plan').hidden = !others.length
  $('#no-more').hidden = others.length > 0
  $('#no-more').textContent = plan.length ? 'All your exercises are in the plan.' : 'Add some exercises first, on the Exercises page.'
}

function row(item, index) {
  const exercise = exercises.find((e) => e.id === item.exercise_id)
  const button = (text, label, next) => {
    const node = el('button', { type: 'button', ariaLabel: `${label} ${exercise.name}`, title: label }, text)
    node.addEventListener('click', () => attempt(node, $('.error', form), () => save(next())))
    return node
  }
  const move = (to) => () => {
    const next = plan.filter((other) => other !== item)
    next.splice(to, 0, item)
    return next
  }
  const up = button('↑', 'Move up', move(index - 1))
  const down = button('↓', 'Move down', move(index + 1))
  up.disabled = index === 0
  down.disabled = index === plan.length - 1
  const days = weekdays.map((day) => {
    const on = item.days.includes(day)
    const toggle = el('button', { type: 'button', ariaPressed: String(on), title: weekdayName(day, 'long'),
      ariaLabel: `${exercise.name} on ${weekdayName(day, 'long')}` }, weekdayName(day, 'narrow'))
    toggle.addEventListener('click', () => attempt(toggle, $('.error', form), async () => {
      const next = on ? item.days.filter((d) => d !== day) : [...item.days, day]
      if (!next.length) throw new Error(`${exercise.name} needs at least one day. To stop doing it, remove it from the plan.`)
      await save(plan.map((other) => (other === item ? { ...item, days: next } : other)))
      list.children[index].querySelectorAll('.days button')[weekdays.indexOf(day)].focus() // the row was drawn again
    }))
    return toggle
  })
  return el('li', {}, el('span', { className: 'name' }, exercise.name, ...(exercise.hidden_at ? [el('small', {}, 'Hidden, so not on the Log page')] : [])),
    up, down, button('Remove', 'Remove', () => plan.filter((other) => other !== item)),
    el('div', { className: 'days', role: 'group', ariaLabel: `Days for ${exercise.name}` }, ...days))
}

onSubmit(form, () => save([...plan, { exercise_id: Number(select.value), days: weekdays }]))

try {
  [exercises, plan] = await Promise.all([api('GET', '/exercises'), api('GET', '/plan')])
  render()
} catch (err) {
  $('.error', form).textContent = err.message
}
