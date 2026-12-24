const $ = (selector, root = document) => root.querySelector(selector)

const kinds = {
  weight_reps: { label: 'Weight + reps', fields: ['weight_lb', 'reps'] },
  reps: { label: 'Reps only', fields: ['reps', 'added_lb'] },
  duration: { label: 'Time', fields: ['minutes', 'seconds'] },
  distance_duration: { label: 'Distance + time', fields: ['distance_miles', 'minutes', 'seconds'] },
}
const inputs = {
  weight_lb: { label: 'Weight (lb)', step: 'any', required: true },
  added_lb: { label: 'Added weight (lb)', step: 'any', placeholder: '0' },
  reps: { label: 'Reps', min: 1, required: true },
  distance_miles: { label: 'Miles', step: 'any', required: true },
  minutes: { label: 'Minutes', placeholder: '0' },
  seconds: { label: 'Seconds', placeholder: '0' },
}

let exercises = []
let sets = []
let more = false

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

const mediaTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime']
const MAX_MEDIA_MB = 200

/** Sends body as JSON, or as is if it's a File. */
async function api(method, path, body) {
  const isFile = body instanceof File
  let res
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': isFile ? body.type : 'application/json' } : {},
      body: isFile ? body : body && JSON.stringify(body),
    })
  } catch {
    throw new Error("Can't reach the server")
  }
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && path !== '/login') showLogin(true)
  if (!res.ok) throw new Error(data.message ?? 'Something went wrong')
  return data
}

/** Runs an action with its button disabled, showing any failure in errorBox. */
async function attempt(button, errorBox, action) {
  errorBox.textContent = ''
  button.disabled = true
  try {
    await action()
  } catch (err) {
    errorBox.textContent = err.message
  } finally {
    button.disabled = false
  }
}

/** A button that asks on the first press and acts on the second. */
function confirmButton(label, ariaLabel, errorBox, action) {
  const button = el('button', { type: 'button' })
  const reset = () => {
    button.classList.remove('confirm')
    button.textContent = label
    button.ariaLabel = ariaLabel
  }
  reset()
  button.addEventListener('blur', reset)
  button.addEventListener('click', () => {
    if (button.classList.contains('confirm')) return attempt(button, errorBox, action)
    button.classList.add('confirm')
    button.textContent = 'Sure?'
    button.ariaLabel = `Confirm: ${ariaLabel}`
  })
  return button
}

function onSubmit(form, action) {
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    attempt($('button', form), $('.error', form), () => action(new FormData(form)))
  })
}

// ---- Views

function showLogin(hasUsers) {
  $('#app-view').hidden = true
  $('#login-view').hidden = false
  $('#no-users').hidden = hasUsers
}

async function showApp(username) {
  const [allExercises, page] = await Promise.all([api('GET', '/exercises'), api('GET', '/sets')])
  exercises = allExercises
  sets = page.sets
  more = page.more
  $('#username').textContent = username
  $('#login-view').hidden = true
  $('#app-view').hidden = false
  $('#exercises').open = !exercises.some((e) => !e.archived_at)
  renderExercises()
  renderHistory()
}

async function start() {
  const { username, has_users } = await api('GET', '/session')
  if (username) await showApp(username)
  else showLogin(has_users)
}

// ---- Logging a set

const setForm = $('#set-form')
const exerciseSelect = setForm.elements.exercise_id

function renderFields() {
  const exercise = exercises.find((e) => e.id === Number(exerciseSelect.value))
  $('#set-fields').replaceChildren(...(exercise ? kinds[exercise.kind].fields : []).map((name) => {
    const { label, ...props } = inputs[name]
    const input = el('input', { name, type: 'number', min: 0, ...props })
    input.inputMode = props.step === 'any' ? 'decimal' : 'numeric'
    return el('label', {}, label, input)
  }))
}
exerciseSelect.addEventListener('change', () => {
  renderFields()
  renderHowTo()
})

function renderHowTo() {
  const exercise = exercises.find((e) => e.id === Number(exerciseSelect.value))
  $('#how-to').hidden = !exercise?.description && !exercise?.media.length
  $('#how-to-text').textContent = exercise?.description ?? ''
  $('#how-to-media').replaceChildren(...(exercise?.media ?? []).map((m, i) => mediaElement(exercise, m, i)))
}

function mediaElement(exercise, media, index) {
  const src = `/api/media/${media.id}`
  const label = `${exercise.name}, ${media.type.startsWith('video/') ? 'video' : 'photo'} ${index + 1}`
  if (media.type.startsWith('video/')) {
    return el('video', { src, controls: true, preload: 'metadata', playsInline: true, ariaLabel: label })
  }
  return el('a', { href: src, target: '_blank' }, el('img', { src, alt: label, loading: 'lazy' }))
}

onSubmit(setForm, async (data) => {
  const exercise = exercises.find((e) => e.id === Number(data.get('exercise_id')))
  const body = { exercise_id: exercise.id }
  for (const name of ['reps', 'weight_lb', 'distance_miles']) {
    if (data.get(name)) body[name] = Number(data.get(name))
  }
  if (data.get('added_lb')) body.weight_lb = Number(data.get('added_lb'))
  if (data.has('minutes')) {
    body.duration_seconds = Number(data.get('minutes')) * 60 + Number(data.get('seconds'))
    if (!body.duration_seconds) throw new Error('Enter a time')
  }
  sets.unshift(await api('POST', '/sets', body))
  exercise.set_count++
  renderHistory()
})

// ---- Exercises

const exerciseForm = $('#exercise-form')
exerciseForm.elements.kind.append(...Object.entries(kinds).map(([value, { label }]) => new Option(label, value)))

exerciseForm.elements.files.accept = mediaTypes.join()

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
    renderHowTo()
  }
}

onSubmit(exerciseForm, async (data) => {
  const files = checkFiles(exerciseForm.elements.files)
  const added = await api('POST', '/exercises', {
    name: data.get('name'), description: data.get('description'), kind: data.get('kind'),
  })
  exercises.push(added)
  exerciseForm.reset()
  renderExercises(added.id)
  await uploadFiles(added, files, $('button', exerciseForm))
})

async function updateExercise(exercise, changes) {
  Object.assign(exercise, await api('PATCH', `/exercises/${exercise.id}`, changes))
  refreshExercise(exercise)
}

function refreshExercise(exercise) {
  for (const set of sets) if (set.exercise_id === exercise.id) set.exercise = exercise.name
  renderExercises()
  renderHistory()
}

/** Redraws the picker and the list, keeping the current choice unless given another. */
function renderExercises(selectId = Number(exerciseSelect.value)) {
  exercises.sort((a, b) => a.name.localeCompare(b.name))
  const active = exercises.filter((e) => !e.archived_at)
  const previous = Number(exerciseSelect.value)
  exerciseSelect.replaceChildren(...active.map((e) => new Option(e.name, e.id)))
  if (!active.length) exerciseSelect.append(new Option('Add an exercise first', ''))
  if (active.some((e) => e.id === selectId)) exerciseSelect.value = selectId
  // Leave typed values alone if the exercise hasn't changed.
  if (Number(exerciseSelect.value) !== previous || !$('#set-fields').children.length) renderFields()
  renderHowTo()
  renderExerciseList()
}

function renderExerciseList() {
  const sorted = [...exercises].sort((a, b) => Boolean(a.archived_at) - Boolean(b.archived_at))
  $('#exercise-list').replaceChildren(...sorted.map(exerciseRow))
}

function exerciseRow(exercise) {
  const archived = Boolean(exercise.archived_at)
  const row = el('li', { className: archived ? 'archived' : '' })
  const edit = el('button', { type: 'button', textContent: 'Edit' })
  const archive = el('button', { type: 'button', textContent: archived ? 'Restore' : 'Archive' })
  edit.addEventListener('click', () => editExercise(row, exercise))
  archive.addEventListener('click', () =>
    attempt(archive, $('#exercise-error'), () => updateExercise(exercise, { archived: !archived })))
  row.append(
    el('span', { className: 'name' }, exercise.name,
      el('small', { textContent: kinds[exercise.kind].label + (archived ? ', archived' : '') })),
    edit, archive)
  return row
}

function editExercise(row, exercise) {
  const errorBox = el('p', { className: 'error', role: 'alert' })
  const name = el('input', { name: 'name', value: exercise.name, maxLength: 100, required: true })
  const form = el('form', {}, el('label', {}, 'Name', name))
  if (!exercise.set_count) {
    const kind = el('select', { name: 'kind' },
      ...Object.entries(kinds).map(([value, { label }]) => new Option(label, value)))
    kind.value = exercise.kind
    form.append(el('label', {}, 'Type', kind))
  }
  const description = el('textarea', { name: 'description', value: exercise.description, maxLength: 5000, rows: 4 })
  const files = el('input', { type: 'file', multiple: true, accept: mediaTypes.join() })
  const save = el('button', { className: 'primary', textContent: 'Save' })
  const cancel = el('button', { type: 'button', textContent: 'Cancel' })
  cancel.addEventListener('click', renderExerciseList)
  form.append(
    el('label', {}, 'Description', description),
    el('div', { className: 'media' }, ...exercise.media.map((m, i) => editableMedia(exercise, m, i, errorBox))),
    el('label', {}, 'Add photos and videos', files),
    el('div', { className: 'actions' }, save, cancel),
    errorBox)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const kindChanged = form.elements.kind && form.elements.kind.value !== exercise.kind
    attempt(save, errorBox, async () => {
      const chosen = checkFiles(files)
      const changes = Object.fromEntries(new FormData(form))
      Object.assign(exercise, await api('PATCH', `/exercises/${exercise.id}`, changes))
      try {
        await uploadFiles(exercise, chosen, save)
      } catch (err) {
        $('#exercise-error').textContent = err.message
      }
      refreshExercise(exercise)
      if (kindChanged) renderFields()
    })
  })
  row.replaceChildren(form)
  name.focus()
}

function editableMedia(exercise, media, index, errorBox) {
  const item = el('div', {}, mediaElement(exercise, media, index))
  item.append(confirmButton('Remove', `Remove ${media.type.startsWith('video/') ? 'video' : 'photo'} ${index + 1}`,
    errorBox, async () => {
      await api('DELETE', `/media/${media.id}`)
      exercise.media = exercise.media.filter((m) => m !== media)
      item.remove()
      renderHowTo()
    }))
  return item
}

// ---- History

function formatDuration(total) {
  const h = Math.floor(total / 3600)
  const m = Math.floor(total / 60) % 60
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

function describe(set) {
  if (set.distance_miles !== null) return `${set.distance_miles} mi in ${formatDuration(set.duration_seconds)}`
  if (set.duration_seconds !== null) return formatDuration(set.duration_seconds)
  const kind = exercises.find((e) => e.id === set.exercise_id)?.kind
  if (kind === 'reps') return `${set.reps} reps${set.weight_lb ? ` + ${set.weight_lb} lb` : ''}`
  return `${set.weight_lb} lb × ${set.reps}`
}

function renderHistory() {
  const history = $('#history')
  history.replaceChildren()
  let day, list
  for (const set of sets) {
    const date = new Date(set.performed_at)
    if (date.toDateString() !== day) {
      day = date.toDateString()
      list = el('ul')
      const title = day === new Date().toDateString() ? 'Today'
        : date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
      history.append(el('h2', { textContent: title }), list)
    }
    list.append(setRow(set, date))
  }
  if (!sets.length) history.append(el('p', { textContent: 'No sets logged yet.' }))
  $('#older').hidden = !more
}

function setRow(set, date) {
  const remove = confirmButton('Delete', `Delete ${set.exercise}, ${describe(set)}`, $('#history-error'), async () => {
    await api('DELETE', `/sets/${set.id}`)
    sets = sets.filter((s) => s !== set)
    const exercise = exercises.find((e) => e.id === set.exercise_id)
    if (exercise) exercise.set_count--
    renderHistory()
  })
  return el('li', {},
    el('span', { className: 'name' }, set.exercise,
      el('small', { textContent: date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) })),
    el('span', { className: 'value', textContent: describe(set) }), remove)
}

$('#older').addEventListener('click', (event) =>
  attempt(event.currentTarget, $('#history-error'), async () => {
    const page = await api('GET', `/sets?before=${sets.at(-1)?.id ?? ''}`)
    sets.push(...page.sets)
    more = page.more
    renderHistory()
  }))

// ---- Session

onSubmit($('#login-form'), async (data) => {
  await api('POST', '/login', Object.fromEntries(data))
  $('#login-form').reset()
  await start()
})

$('#logout').addEventListener('click', (event) =>
  attempt(event.currentTarget, $('#history-error'), async () => {
    await api('POST', '/logout')
    location.reload()
  }))

start().catch((err) => {
  showLogin(true)
  $('#login-form .error').textContent = err.message
})
