import { $, api, attempt, confirmButton, el, exercisePath, kinds, mediaElement, tagChip } from './common.js'
import { checkFiles, kindOptions, mediaTypes, tagPicker, uploadFiles } from './exercise-form.js'
import { createHistory } from './history.js'
import './topbar.js'

let exercise
let tags

function showDetails() {
  document.title = exercise.name
  // Keep the name in the address right after a rename, or when following an old link.
  window.history.replaceState(null, '', exercisePath(exercise.name, exercise.public_id))
  $('#name').textContent = exercise.name
  const count = `${exercise.set_count} ${exercise.set_count === 1 ? 'set' : 'sets'} logged`
  $('#summary').textContent = `${kinds[exercise.kind].label}, ${count}${exercise.hidden_at ? ', hidden' : ''}`
  $('#tags').replaceChildren(...tags.filter((t) => exercise.tag_ids.includes(t.id)).map(tagChip))
  $('#description').textContent = exercise.description
  $('#media').replaceChildren(...exercise.media.map((m, i) => mediaElement(exercise, m, i)))
  $('#log').href = `/?exercise=${exercise.public_id}`
  $('#log').hidden = Boolean(exercise.hidden_at)
  $('#hide').textContent = exercise.hidden_at ? 'Show' : 'Hide'
  $('#editor').hidden = true
  $('#editor').replaceChildren()
  $('#view').hidden = false
}

function edit() {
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
  cancel.addEventListener('click', showDetails)
  form.append(
    el('label', {}, 'Description', description),
    tagPicker(tags, selected, errorBox),
    el('div', { className: 'media' }, ...exercise.media.map((m, i) => editableMedia(m, i, errorBox))),
    el('label', {}, 'Add photos and videos', files),
    el('div', { className: 'actions' }, save, cancel),
    errorBox)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    attempt(save, errorBox, async () => {
      const chosen = checkFiles(files)
      const changes = { ...Object.fromEntries(new FormData(form)), tag_ids: [...selected] }
      Object.assign(exercise, await api('PATCH', `/exercises/${exercise.id}`, changes))
      $('#page-error').textContent = ''
      await uploadFiles(exercise, chosen, save).catch((err) => { $('#page-error').textContent = err.message })
      showDetails()
    })
  })
  $('#view').hidden = true
  $('#media').replaceChildren() // or a playing video would keep its sound going
  $('#editor').replaceChildren(form)
  $('#editor').hidden = false
  name.focus()
}

function editableMedia(media, index, errorBox) {
  const item = el('div', {}, mediaElement(exercise, media, index))
  item.append(confirmButton('Remove', `Remove ${media.type.startsWith('video/') ? 'video' : 'photo'} ${index + 1}`,
    errorBox, async () => {
      await api('DELETE', `/media/${media.id}`)
      exercise.media = exercise.media.filter((m) => m !== media)
      item.remove()
    }))
  return item
}

$('#edit').addEventListener('click', edit)
$('#hide').addEventListener('click', (event) => attempt(event.currentTarget, $('#page-error'), async () => {
  Object.assign(exercise, await api('PATCH', `/exercises/${exercise.id}`, { hidden: !exercise.hidden_at }))
  showDetails()
}))

try {
  const ref = location.pathname.split('/').at(-1)
  ;[exercise, tags] = await Promise.all([api('GET', `/exercises/${ref}`), api('GET', '/tags')])
  const history = createHistory({
    exerciseId: exercise.id,
    onDelete() {
      exercise.set_count--
      if (!$('#view').hidden) showDetails()
    },
  })
  await history.load()
  showDetails()
  $('#details').hidden = false
  // A photo or video that failed to upload on /exercises/new
  $('#page-error').textContent = sessionStorage.getItem('notice') ?? ''
  sessionStorage.removeItem('notice')
} catch (err) {
  $('#page-error').textContent = err.message
}
