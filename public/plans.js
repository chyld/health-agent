import { $, api, el, exercisePath, tagChip, tagOf, weekdayName, weekdays } from './common.js'
import './topbar.js'

const formatDate = (value, daysBefore = 0) => {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d - daysBefore).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}

/** Plans are newest first, so each one lasted until the day before the one above it. */
function planCard(plan, index, plans, exercises) {
  const current = index === 0
  const lastDay = current ? '' : formatDate(plans[index - 1].from_date, 1)
  const items = plan.exercises.map(({ exercise_id, days }) => {
    const exercise = exercises.find((e) => e.id === exercise_id)
    const when = days.length === weekdays.length ? 'Every day' : days.map((day) => weekdayName(day, 'short')).join(', ')
    return el('li', {}, el('span', { className: 'name' }, el('a', { href: exercisePath(exercise.name, exercise.public_id) }, exercise.name), el('small', {}, when)),
      ...(exercise.tag ? [tagChip(tagOf(exercise))] : []))
  })
  return el('section', { className: `plan-card ${current ? 'current' : ''}` },
    el('h2', {}, current ? 'Current plan' : formatDate(plan.from_date)),
    el('p', { className: 'hint' }, current ? `Created ${formatDate(plan.from_date)}` : `Used through ${lastDay}`),
    items.length ? el('ol', {}, ...items) : el('p', {}, 'No exercises. The plan was cleared.'))
}

try {
  const [plans, exercises] = await Promise.all([api('GET', '/plans'), api('GET', '/exercises')])
  $('#plans').replaceChildren(...plans.map((plan, i) => planCard(plan, i, plans, exercises)))
  $('#empty').hidden = plans.length > 0
} catch (err) {
  $('#page-error').textContent = err.message
}
