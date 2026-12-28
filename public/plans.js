import { $, api, daysText, el, exercisePath, tagChip, tagOf } from './common.js'
import './topbar.js'
import { createPlanner } from './planner.js'

const formatDate = (value, daysBefore = 0) => {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d - daysBefore).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}

/** Plans are newest first, so each one lasted until the day before the one above it. */
function planCard(plan, newer, exercises, activities) {
  const items = plan.exercises.map(({ exercise_id, days }) => {
    const exercise = exercises.find((e) => e.id === exercise_id)
    return el('li', {}, el('span', { className: 'name' }, el('a', { href: exercisePath(exercise.name, exercise.public_id) }, exercise.name), el('small', {}, daysText(days))),
      ...(exercise.tag ? [tagChip(tagOf(exercise))] : []))
  })
  items.push(...plan.activities.map(({ activity_id, days }) =>
    el('li', {}, el('span', { className: 'name' }, activities.find((a) => a.id === activity_id).name, el('small', {}, `Activity, ${daysText(days)}`)))))
  return el('section', { className: 'plan-card' },
    el('h2', {}, formatDate(plan.from_date)),
    el('p', { className: 'hint' }, `Used through ${formatDate(newer.from_date, 1)}`),
    items.length ? el('ol', {}, ...items) : el('p', {}, 'Nothing. The plan was cleared.'))
}

function renderEarlier(plans, exercises, activities) {
  $('#plans').replaceChildren(...plans.slice(1).map((plan, i) => planCard(plan, plans[i], exercises, activities)))
  $('#earlier').hidden = plans.length < 2
}

try {
  const [plans, arrangement, exercises, activities] = await Promise.all(['/plans', '/groups', '/exercises', '/activities'].map((path) => api('GET', path)))
  const canPlan = arrangement.groups.length > 0 || exercises.some((e) => !e.hidden_at) || activities.some((a) => !a.archived_at)
  $('#empty').hidden = canPlan
  // The first change on a new day makes the plan until then an earlier one.
  const refresh = () => api('GET', '/plans').then((plans) => renderEarlier(plans, exercises, activities)).catch(() => {}) // the next change tries again
  if (canPlan) createPlanner({ exercises, activities: activities.filter((a) => !a.archived_at), arrangement, onSave: refresh })
  renderEarlier(plans, exercises, activities)
} catch (err) {
  $('#page-error').textContent = err.message
}
