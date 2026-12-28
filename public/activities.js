import { $, api, attempt, confirmButton, daysText, el, onSubmit, today } from './common.js'
import './topbar.js'

let activities = []

const pageError = $('#page-error')

function replace(saved) {
  activities = [...activities.filter((a) => a.id !== saved.id), saved]
  render()
}

/** Where it is in the plan, and how often it was done. */
function summary({ archived_at, days, done_count }) {
  const done = done_count ? `done on ${done_count} ${done_count === 1 ? 'day' : 'days'}` : 'not done yet'
  if (archived_at) return [done[0].toUpperCase() + done.slice(1)]
  return days.length ? [`${daysText(days)}, ${done}`] : [el('a', { href: '/plans' }, 'Put it on days'), ` to see it in your plan, ${done}`]
}

function row(activity) {
  const actions = el('div', { className: 'actions' })
  const item = el('li', {}, el('div', {}, el('h2', {}, activity.name), el('small', {}, ...summary(activity))),
    el('p', { className: 'description' }, activity.description), actions)
  const change = (changes) => async () => replace(await api('PATCH', `/activities/${activity.id}`, changes()))
  if (activity.archived_at) {
    const restore = el('button', { type: 'button', ariaLabel: `Restore ${activity.name}` }, 'Restore')
    restore.addEventListener('click', () => attempt(restore, pageError, change(() => ({ archived: false }))))
    actions.append(restore)
  } else {
    const edit = el('button', { type: 'button', ariaLabel: `Edit ${activity.name}` }, 'Edit')
    edit.addEventListener('click', () => item.replaceWith(editor(activity)))
    // It comes off the plan too, and its days aren't remembered.
    actions.append(edit, confirmButton('Archive', `Archive ${activity.name}`, pageError, change(() => ({ archived: true, date: today() }))))
  }
  return item
}

function editor(activity) {
  const cancel = el('button', { type: 'button' }, 'Cancel')
  const form = el('form', {},
    el('label', {}, 'Name', el('input', { name: 'name', value: activity.name, maxLength: 100, required: true, autocomplete: 'off' })),
    el('label', {}, 'Description', el('textarea', { name: 'description', value: activity.description, maxLength: 5000, rows: 2 })),
    el('div', { className: 'actions' }, el('button', { className: 'primary' }, 'Save'), cancel),
    el('p', { className: 'error', role: 'alert' }))
  const item = el('li', {}, form)
  cancel.addEventListener('click', () => item.replaceWith(row(activity)))
  onSubmit(form, async (data) => replace(await api('PATCH', `/activities/${activity.id}`, Object.fromEntries(data))))
  return item
}

function render() {
  activities.sort((a, b) => a.name.localeCompare(b.name))
  const active = activities.filter((a) => !a.archived_at)
  const archived = activities.filter((a) => a.archived_at)
  $('#active').replaceChildren(...active.map(row))
  $('#archived').replaceChildren(...archived.map(row))
  $('#empty').hidden = active.length > 0
  $('#archived-section').hidden = !archived.length
  $('#archived-section summary').textContent = `Archived (${archived.length})`
}

onSubmit($('#activity-form'), async (data) => {
  replace(await api('POST', '/activities', Object.fromEntries(data)))
  $('#activity-form').reset()
})

try {
  activities = await api('GET', '/activities')
  render()
} catch (err) {
  pageError.textContent = err.message
}
