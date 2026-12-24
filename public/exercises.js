import { $, api, attempt, confirmButton, el, exercisePath, hasTags, kinds, onSubmit, tagChip, tagToggles } from './common.js'
import { checkFiles, kindOptions, mediaTypes, tagPicker, uploadFiles } from './exercise-form.js'
import './topbar.js'

const tagColors = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'gray']
const filter = new Set() // ids of the tags being filtered by
const exercises = []
const tags = []

// ---- List

function render() {
  exercises.sort((a, b) => a.name.localeCompare(b.name))
  const shown = exercises.filter((e) => hasTags(e, filter))
  const active = shown.filter((e) => !e.hidden_at)
  const hidden = shown.filter((e) => e.hidden_at)
  $('#active').replaceChildren(...active.map(card))
  $('#hidden').replaceChildren(...hidden.map(card))
  $('#empty').hidden = active.length > 0
  $('#empty').textContent = filter.size ? 'No exercises have all of these tags.' : 'No exercises to show yet.'
  $('#hidden-section').hidden = !hidden.length
  $('#hidden-section summary').textContent = `Hidden (${hidden.length})`
}

function card(exercise) {
  const photo = exercise.media.find((m) => m.type.startsWith('image/'))
  const count = `${exercise.set_count} ${exercise.set_count === 1 ? 'set' : 'sets'} logged`
  const own = tags.filter((t) => exercise.tag_ids.includes(t.id))
  // The first tag's color tints the card.
  return el('li', { className: `card ${own.length ? `tag-${own[0].color}` : ''}` },
    photo ? el('img', { src: `/api/media/${photo.id}`, alt: '', loading: 'lazy' })
      : el('span', { className: 'initial', ariaHidden: 'true' }, [...exercise.name][0]),
    el('div', {},
      el('h2', {}, el('a', { href: exercisePath(exercise.name, exercise.public_id) }, exercise.name)),
      el('small', {}, `${kinds[exercise.kind].label}, ${count}`)),
    el('div', { className: 'tags' }, ...own.map(tagChip)))
}

// ---- Tags

function tagsChanged() {
  tags.sort((a, b) => a.name.localeCompare(b.name))
  for (const id of filter) if (!tags.some((t) => t.id === id)) filter.delete(id)
  $('#tag-filter').replaceChildren(...tagToggles(tags, filter, render))
  $('#tag-list').replaceChildren(...tags.map(tagRow))
  $('.tag-picker').refresh()
  render()
}

function tagRow(tag) {
  const name = el('input', { name: 'name', value: tag.name, maxLength: 30, required: true, ariaLabel: `Name of ${tag.name}` })
  const color = el('select', { name: 'color', ariaLabel: `Color of ${tag.name}` }, ...tagColors.map((c) => new Option(c, c)))
  color.value = tag.color
  const save = el('button', {}, 'Save')
  const remove = confirmButton('Delete', `Delete tag ${tag.name}`, $('#tag-error'), async () => {
    await api('DELETE', `/tags/${tag.id}`)
    tags.splice(tags.indexOf(tag), 1)
    tagsChanged()
  })
  const chip = tagChip(tag)
  color.addEventListener('change', () => { chip.className = `tag tag-${color.value}` })
  const form = el('form', {}, el('span', { className: 'preview' }, chip), name, color, save, remove)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    attempt(save, $('#tag-error'), async () => {
      Object.assign(tag, await api('PATCH', `/tags/${tag.id}`, { name: name.value, color: color.value }))
      tagsChanged()
    })
  })
  return el('li', {}, form)
}

// ---- Add

const addForm = $('#exercise-form')
addForm.elements.kind.append(...kindOptions())
addForm.elements.files.accept = mediaTypes.join()
const newTags = new Set()
$('#new-tags').append(tagPicker(tags, newTags, $('.error', addForm), tagsChanged))

onSubmit(addForm, async (data) => {
  const files = checkFiles(addForm.elements.files)
  const exercise = await api('POST', '/exercises', {
    name: data.get('name'), description: data.get('description'), kind: data.get('kind'), tag_ids: [...newTags],
  })
  exercises.push(exercise)
  try {
    await uploadFiles(exercise, files, $('button:not([type=button])', addForm))
  } finally {
    addForm.reset()
    newTags.clear()
    $('.tag-picker', addForm).refresh()
    render()
  }
})

// ---- Start

try {
  const [allExercises, allTags] = await Promise.all([api('GET', '/exercises'), api('GET', '/tags')])
  exercises.push(...allExercises)
  tags.push(...allTags)
  tagsChanged()
  $('#add').open = !exercises.length
} catch (err) {
  $('#page-error').textContent = err.message
}
