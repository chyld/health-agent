import { $, api, el, exercisePath, tagChip, tagOf, weekdayName, weekdays } from './common.js'
import './topbar.js'
import { createBoard } from './week-board.js'

const formatDate = (value, daysBefore = 0) => {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d - daysBefore).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}

/** Plans are newest first, so each one lasted until the day before the one above it. */
function planCard(plan, newer, exercises) {
  const items = plan.exercises.map(({ exercise_id, days }) => {
    const exercise = exercises.find((e) => e.id === exercise_id)
    const when = days.length === weekdays.length ? 'Every day' : days.map((day) => weekdayName(day, 'short')).join(', ')
    return el('li', {}, el('span', { className: 'name' }, el('a', { href: exercisePath(exercise.name, exercise.public_id) }, exercise.name), el('small', {}, when)),
      ...(exercise.tag ? [tagChip(tagOf(exercise))] : []))
  })
  return el('section', { className: 'plan-card' },
    el('h2', {}, formatDate(plan.from_date)),
    el('p', { className: 'hint' }, `Used through ${formatDate(newer.from_date, 1)}`),
    items.length ? el('ol', {}, ...items) : el('p', {}, 'No exercises. The plan was cleared.'))
}

function renderEarlier(plans, exercises) {
  $('#plans').replaceChildren(...plans.slice(1).map((plan, i) => planCard(plan, plans[i], exercises)))
  $('#earlier').hidden = plans.length < 2
}

try {
  const [plans, exercises] = await Promise.all([api('GET', '/plans'), api('GET', '/exercises')])
  const plan = plans[0]?.exercises ?? []
  const canPlan = plan.length > 0 || exercises.some((e) => !e.hidden_at)
  $('#empty').hidden = canPlan
  $('#about').hidden = !canPlan
  // The first change on a new day makes the plan until then an earlier one.
  if (canPlan) createBoard({ exercises, plan, onSave: async () => renderEarlier(await api('GET', '/plans'), exercises) })
  renderEarlier(plans, exercises)
} catch (err) {
  $('#page-error').textContent = err.message
}
