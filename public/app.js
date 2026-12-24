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

async function api(method, path, body) {
  let res
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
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
exerciseSelect.addEventListener('change', renderFields)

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
  renderExerciseList()
})

// ---- Exercises

const exerciseForm = $('#exercise-form')
exerciseForm.elements.kind.append(...Object.entries(kinds).map(([value, { label }]) => new Option(label, value)))

onSubmit(exerciseForm, async (data) => {
  const added = await api('POST', '/exercises', { name: data.get('name'), kind: data.get('kind') })
  exercises.push(added)
  exerciseForm.reset()
  renderExercises(added.id)
})

async function updateExercise(exercise, changes) {
  Object.assign(exercise, await api('PATCH', `/exercises/${exercise.id}`, changes))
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
  const name = el('input', { name: 'name', value: exercise.name, maxLength: 100, required: true, ariaLabel: 'Name' })
  const form = el('form', {}, name)
  if (!exercise.set_count) {
    const kind = el('select', { name: 'kind', ariaLabel: 'Type' },
      ...Object.entries(kinds).map(([value, { label }]) => new Option(label, value)))
    kind.value = exercise.kind
    form.append(kind)
  }
  const save = el('button', { textContent: 'Save' })
  form.append(save)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const kindChanged = form.elements.kind && form.elements.kind.value !== exercise.kind
    attempt(save, $('#exercise-error'), async () => {
      await updateExercise(exercise, Object.fromEntries(new FormData(form)))
      if (kindChanged) renderFields()
    })
  })
  form.addEventListener('keydown', (event) => { if (event.key === 'Escape') renderExerciseList() })
  row.replaceChildren(form)
  name.select()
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
  const remove = el('button', { type: 'button', textContent: 'Delete', ariaLabel: `Delete ${set.exercise}, ${describe(set)}` })
  // First press asks, second press deletes.
  remove.addEventListener('click', () => {
    if (!remove.classList.contains('confirm')) {
      remove.classList.add('confirm')
      remove.textContent = 'Sure?'
      remove.ariaLabel = 'Confirm delete'
      return
    }
    attempt(remove, $('#history-error'), async () => {
      await api('DELETE', `/sets/${set.id}`)
      sets = sets.filter((s) => s !== set)
      const exercise = exercises.find((e) => e.id === set.exercise_id)
      if (exercise) exercise.set_count--
      renderHistory()
      renderExerciseList()
    })
  })
  remove.addEventListener('blur', () => {
    remove.classList.remove('confirm')
    remove.textContent = 'Delete'
    remove.ariaLabel = `Delete ${set.exercise}, ${describe(set)}`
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
