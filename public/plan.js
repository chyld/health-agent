// The daily plan on the profile page. Every change is saved right away.

import { $, api, attempt, el, onSubmit, today } from './common.js'

const form = $('#plan-form')
const list = $('#plan')
const select = form.elements.exercise_id
let exercises = []
let plan = [] // exercise ids, in order

async function save(next) {
  form.inert = true // one change at a time
  try {
    plan = await api('PUT', '/plan', { date: today(), exercise_ids: next })
    render()
  } finally {
    form.inert = false
  }
}

function render() {
  list.replaceChildren(...plan.map(row))
  const others = exercises.filter((e) => !e.hidden_at && !plan.includes(e.id))
  select.replaceChildren(...others.map((e) => new Option(e.name, e.id)))
  $('#add-to-plan').hidden = !others.length
  $('#no-more').hidden = others.length > 0
  $('#no-more').textContent = plan.length ? 'All your exercises are in the plan.' : 'Add some exercises first, on the Exercises page.'
}

function row(id, index) {
  const exercise = exercises.find((e) => e.id === id)
  const button = (text, label, next) => {
    const node = el('button', { type: 'button', ariaLabel: `${label} ${exercise.name}`, title: label }, text)
    node.addEventListener('click', () => attempt(node, $('.error', form), () => save(next())))
    return node
  }
  const move = (to) => () => {
    const next = plan.filter((other) => other !== id)
    next.splice(to, 0, id)
    return next
  }
  const up = button('↑', 'Move up', move(index - 1))
  const down = button('↓', 'Move down', move(index + 1))
  up.disabled = index === 0
  down.disabled = index === plan.length - 1
  return el('li', {}, el('span', { className: 'name' }, exercise.name, ...(exercise.hidden_at ? [el('small', {}, 'Hidden, so not on the Log page')] : [])),
    up, down, button('Remove', 'Remove', () => plan.filter((other) => other !== id)))
}

onSubmit(form, () => save([...plan, Number(select.value)]))

try {
  [exercises, plan] = await Promise.all([api('GET', '/exercises'), api('GET', '/plan')])
  render()
} catch (err) {
  $('.error', form).textContent = err.message
}
