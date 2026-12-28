import { $, api, attempt, confirmButton, daysText, el, linkList, onSubmit, today } from './common.js'
import './topbar.js'

let activities = []
const unfolded = new Set() // the ones that are open, which stay that way when the list is drawn again

const pageError = $('#page-error')

function replace(saved) {
  activities = [...activities.filter((a) => a.id !== saved.id), saved]
  render()
}

/** Where it is in the plan, and how often it was done. */
function summary({ archived_at, days, done_count }) {
  const done = done_count ? `done on ${done_count} ${done_count === 1 ? 'day' : 'days'}` : 'not done yet'
  if (archived_at) return done[0].toUpperCase() + done.slice(1)
  return `${days.length ? daysText(days) : 'Not in your plan yet'}, ${done}`
}

function row(activity) {
  const actions = el('div', { className: 'actions' })
  const details = el('details', { open: unfolded.has(activity.id) },
    el('summary', {}, el('div', {}, el('h2', {}, activity.name), el('small', {}, summary(activity)))),
    el('p', { className: 'description' }, activity.description), linkList(activity.links), actions)
  details.addEventListener('toggle', () => (details.open ? unfolded.add(activity.id) : unfolded.delete(activity.id)))
  const item = el('li', {}, details)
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

/** A field for each link, and a button for more. Blank ones aren't saved, so clearing one removes it. */
function linkFields(links) {
  const input = (value, i) => el('input', { name: 'link', value, inputMode: 'url', maxLength: 2000, autocomplete: 'off',
    placeholder: 'https://youtube.com/…', ariaLabel: `Link ${i + 1}` })
  const inputs = el('div', { className: 'link-inputs' }, ...(links.length ? links : ['']).map(input))
  const add = el('button', { type: 'button' }, 'Add another link')
  add.addEventListener('click', () => {
    inputs.append(input('', inputs.children.length))
    inputs.lastChild.focus()
    add.hidden = inputs.children.length >= 20 // as many as the server takes
  })
  add.hidden = links.length >= 20
  return el('div', { className: 'link-fields', role: 'group', ariaLabel: 'Links' }, el('span', {}, 'Links'), inputs, add)
}

const fieldsOf = (data) => ({ name: data.get('name'), description: data.get('description'), links: data.getAll('link').filter((link) => link.trim()) })

function editor(activity) {
  const cancel = el('button', { type: 'button' }, 'Cancel')
  const form = el('form', {},
    el('label', {}, 'Name', el('input', { name: 'name', value: activity.name, maxLength: 100, required: true, autocomplete: 'off' })),
    el('label', {}, 'Description', el('textarea', { name: 'description', value: activity.description, maxLength: 5000, rows: 5 })),
    linkFields(activity.links),
    el('div', { className: 'actions' }, el('button', { className: 'primary' }, 'Save'), cancel),
    el('p', { className: 'error', role: 'alert' }))
  const item = el('li', {}, form)
  cancel.addEventListener('click', () => item.replaceWith(row(activity)))
  onSubmit(form, async (data) => replace(await api('PATCH', `/activities/${activity.id}`, fieldsOf(data))))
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
  replace(await api('POST', '/activities', fieldsOf(data)))
  $('#activity-form').reset()
  $('#new-links').replaceChildren(linkFields([]))
})
$('#new-links').append(linkFields([]))

try {
  activities = await api('GET', '/activities')
  render()
} catch (err) {
  pageError.textContent = err.message
}
