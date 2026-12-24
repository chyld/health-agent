import { $, api, attempt, confirmButton, el, kinds, mediaElement, onSubmit } from './common.js'

const mediaTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime']
const MAX_MEDIA_MB = 200

const cards = new Map() // exercise id -> its <li>
let exercises = []

const kindOptions = () => Object.entries(kinds).map(([value, { label }]) => new Option(label, value))

// ---- List

/** Puts the cards in order. Cards aren't redrawn, so an open edit form keeps what's typed. */
function arrange() {
  exercises.sort((a, b) => a.name.localeCompare(b.name))
  const sorted = (archived) => exercises.filter((e) => Boolean(e.archived_at) === archived).map((e) => cards.get(e.id))
  const active = sorted(false)
  const archived = sorted(true)
  $('#active').replaceChildren(...active)
  $('#archived').replaceChildren(...archived)
  $('#empty').hidden = active.length > 0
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
    el('div', { className: 'media' }, ...exercise.media.map((m, i) => mediaElement(exercise, m, i))),
    el('p', { className: 'description' }, exercise.description),
    el('div', { className: 'actions' }, edit, archive),
    errorBox)
  return card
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

onSubmit(addForm, async (data) => {
  const files = checkFiles(addForm.elements.files)
  const exercise = await api('POST', '/exercises', {
    name: data.get('name'), description: data.get('description'), kind: data.get('kind'),
  })
  exercises.push(exercise)
  try {
    await uploadFiles(exercise, files, $('button', addForm))
  } finally {
    addForm.reset()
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
  const description = el('textarea', { name: 'description', value: exercise.description, maxLength: 5000, rows: 4 })
  const files = el('input', { type: 'file', multiple: true, accept: mediaTypes.join() })
  const save = el('button', { className: 'primary', textContent: 'Save' })
  const cancel = el('button', { type: 'button', textContent: 'Cancel' })
  cancel.addEventListener('click', () => drawCard(exercise))
  form.append(
    el('label', {}, 'Description', description),
    el('div', { className: 'media' }, ...exercise.media.map((m, i) => editableMedia(exercise, m, i, errorBox))),
    el('label', {}, 'Add photos and videos', files),
    el('div', { className: 'actions' }, save, cancel),
    errorBox)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    attempt(save, errorBox, async () => {
      const chosen = checkFiles(files)
      Object.assign(exercise, await api('PATCH', `/exercises/${exercise.id}`, Object.fromEntries(new FormData(form))))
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
  exercises = await api('GET', '/exercises')
  exercises.forEach(drawCard)
  arrange()
  $('#add').open = !exercises.length
} catch (err) {
  $('#page-error').textContent = err.message
}
