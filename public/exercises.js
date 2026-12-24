import { $, api, attempt, confirmButton, el, hasTags, kinds, mediaElement, onSubmit, tagChip, tagToggles } from './common.js'

const mediaTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime']
const MAX_MEDIA_MB = 200

const cards = new Map() // exercise id -> its <li>
const tagColors = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'gray']
const filter = new Set() // ids of the tags being filtered by
let exercises = []
let tags = []

const kindOptions = () => Object.entries(kinds).map(([value, { label }]) => new Option(label, value))

// ---- List

/** Puts the cards in order. Cards aren't redrawn, so an open edit form keeps what's typed. */
function arrange() {
  exercises.sort((a, b) => a.name.localeCompare(b.name))
  const sorted = (archived) => exercises.filter((e) => Boolean(e.archived_at) === archived && hasTags(e, filter))
    .map((e) => cards.get(e.id))
  const active = sorted(false)
  const archived = sorted(true)
  $('#active').replaceChildren(...active)
  $('#archived').replaceChildren(...archived)
  $('#empty').hidden = active.length > 0
  $('#empty').textContent = filter.size ? 'No exercises have all of these tags.' : 'No exercises to show yet.'
  $('#archived-section').hidden = !archived.length
  $('#archived-section summary').textContent = `Archived (${archived.length})`
}

function drawCard(exercise) {
  if (!cards.has(exercise.id)) cards.set(exercise.id, el('li', { className: 'card' }))
  const card = cards.get(exercise.id)
  const errorBox = el('p', { className: 'error', role: 'alert' })
  const edit = el('button', { type: 'button', textContent: 'Edit', ariaLabel: `Edit ${exercise.name}` })
  const label = exercise.archived_at ? 'Restore' : 'Archive'
  const archive = el('button', { type: 'button', textContent: label, ariaLabel: `${label} ${exercise.name}` })
  edit.addEventListener('click', () => editCard(exercise))
  archive.addEventListener('click', () => attempt(archive, errorBox, async () => {
    Object.assign(exercise, await api('PATCH', `/exercises/${exercise.id}`, { archived: !exercise.archived_at }))
    drawCard(exercise)
    arrange()
  }))
  const count = `${exercise.set_count} ${exercise.set_count === 1 ? 'set' : 'sets'} logged`
  card.replaceChildren(
    el('div', {}, el('h2', {}, exercise.name), el('small', {}, `${kinds[exercise.kind].label}, ${count}`)),
    el('div', { className: 'tags' }, ...tags.filter((t) => exercise.tag_ids.includes(t.id)).map(tagChip)),
    el('div', { className: 'media' }, ...exercise.media.map((m, i) => mediaElement(exercise, m, i))),
    el('p', { className: 'description' }, exercise.description),
    el('div', { className: 'actions' }, edit, archive),
    errorBox)
  return card
}

// ---- Tags

/** Tag buttons for an exercise form, plus a box to create a new one. */
function tagPicker(selected, errorBox) {
  const toggles = el('div', { className: 'tags' })
  const input = el('input', { maxLength: 30, placeholder: 'New tag', ariaLabel: 'New tag', autocomplete: 'off' })
  const add = el('button', { type: 'button' }, 'Add tag')
  const picker = el('fieldset', { className: 'tag-picker' }, el('legend', {}, 'Tags'), toggles,
    el('div', { className: 'actions' }, input, add))
  picker.refresh = () => {
    for (const id of selected) if (!tags.some((t) => t.id === id)) selected.delete(id)
    toggles.replaceChildren(...tagToggles(tags, selected))
  }
  add.addEventListener('click', () => attempt(add, errorBox, async () => {
    const name = input.value.trim().replace(/\s+/g, ' ').toLowerCase()
    if (!name) return
    let tag = tags.find((t) => t.name === name)
    if (!tag) {
      tag = await api('POST', '/tags', { name })
      tags.push(tag)
    }
    selected.add(tag.id)
    input.value = ''
    tagsChanged()
  }))
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault() // or it would submit the whole exercise
    add.click()
  })
  picker.refresh()
  return picker
}

/** Redraws everything that shows tags, apart from what's typed in open edit forms. */
function tagsChanged() {
  tags.sort((a, b) => a.name.localeCompare(b.name))
  for (const id of filter) if (!tags.some((t) => t.id === id)) filter.delete(id)
  $('#tag-filter').replaceChildren(...tagToggles(tags, filter, arrange))
  $('#tag-list').replaceChildren(...tags.map(tagRow))
  document.querySelectorAll('.tag-picker').forEach((picker) => picker.refresh())
  for (const exercise of exercises) {
    exercise.tag_ids = exercise.tag_ids.filter((id) => tags.some((t) => t.id === id))
    if (!$('form', cards.get(exercise.id))) drawCard(exercise)
  }
  arrange()
}

function tagRow(tag) {
  const name = el('input', { name: 'name', value: tag.name, maxLength: 30, required: true, ariaLabel: `Name of ${tag.name}` })
  const color = el('select', { name: 'color', ariaLabel: `Color of ${tag.name}` }, ...tagColors.map((c) => new Option(c, c)))
  color.value = tag.color
  const save = el('button', {}, 'Save')
  const remove = confirmButton('Delete', `Delete tag ${tag.name}`, $('#tag-error'), async () => {
    await api('DELETE', `/tags/${tag.id}`)
    tags = tags.filter((t) => t !== tag)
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

// ---- Add and edit

function checkFiles(input) {
  const files = [...input.files]
  for (const file of files) {
    if (!mediaTypes.includes(file.type)) throw new Error(`${file.name}: use JPEG, PNG, GIF, WebP, AVIF, MP4, WebM or MOV`)
    if (file.size > MAX_MEDIA_MB * 1024 * 1024) throw new Error(`${file.name} is over ${MAX_MEDIA_MB} MB`)
  }
  return files
}

async function uploadFiles(exercise, files, button) {
  const label = button.textContent
  try {
    for (const [i, file] of files.entries()) {
      button.textContent = `Uploading ${i + 1} of ${files.length}…`
      try {
        exercise.media.push(await api('POST', `/exercises/${exercise.id}/media`, file))
      } catch (err) {
        throw new Error(`Exercise saved, but ${file.name} didn't upload: ${err.message}`)
      }
    }
  } finally {
    button.textContent = label
  }
}

const addForm = $('#exercise-form')
addForm.elements.kind.append(...kindOptions())
addForm.elements.files.accept = mediaTypes.join()
const newTags = new Set()
$('#new-tags').append(tagPicker(newTags, $('.error', addForm)))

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
    drawCard(exercise)
    arrange()
  }
})

function editCard(exercise) {
  const errorBox = el('p', { className: 'error', role: 'alert' })
  const name = el('input', { name: 'name', value: exercise.name, maxLength: 100, required: true })
  const form = el('form', {}, el('label', {}, 'Name', name))
  if (!exercise.set_count) {
    const kind = el('select', { name: 'kind' }, ...kindOptions())
    kind.value = exercise.kind
    form.append(el('label', {}, 'Type', kind))
  }
  const selected = new Set(exercise.tag_ids)
  const description = el('textarea', { name: 'description', value: exercise.description, maxLength: 5000, rows: 4 })
  const files = el('input', { type: 'file', multiple: true, accept: mediaTypes.join() })
  const save = el('button', { className: 'primary', textContent: 'Save' })
  const cancel = el('button', { type: 'button', textContent: 'Cancel' })
  cancel.addEventListener('click', () => drawCard(exercise))
  form.append(
    el('label', {}, 'Description', description),
    tagPicker(selected, errorBox),
    el('div', { className: 'media' }, ...exercise.media.map((m, i) => editableMedia(exercise, m, i, errorBox))),
    el('label', {}, 'Add photos and videos', files),
    el('div', { className: 'actions' }, save, cancel),
    errorBox)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    attempt(save, errorBox, async () => {
      const chosen = checkFiles(files)
      const changes = { ...Object.fromEntries(new FormData(form)), tag_ids: [...selected] }
      Object.assign(exercise, await api('PATCH', `/exercises/${exercise.id}`, changes))
      let failure
      await uploadFiles(exercise, chosen, save).catch((err) => { failure = err })
      const card = drawCard(exercise)
      if (failure) $('.error', card).textContent = failure.message
      arrange()
    })
  })
  cards.get(exercise.id).replaceChildren(form)
  name.focus()
}

function editableMedia(exercise, media, index, errorBox) {
  const item = el('div', {}, mediaElement(exercise, media, index))
  item.append(confirmButton('Remove', `Remove ${media.type.startsWith('video/') ? 'video' : 'photo'} ${index + 1}`,
    errorBox, async () => {
      await api('DELETE', `/media/${media.id}`)
      exercise.media = exercise.media.filter((m) => m !== media)
      item.remove()
    }))
  return item
}

// ---- Start

try {
  ;[exercises, tags] = await Promise.all([api('GET', '/exercises'), api('GET', '/tags')])
  exercises.forEach(drawCard)
  tagsChanged()
  $('#add').open = !exercises.length
} catch (err) {
  $('#page-error').textContent = err.message
}
