import { $, api, attempt, confirmButton, el, hasTags, kinds, mediaElement, onSubmit, tagToggles } from './common.js'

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
const filter = new Set() // ids of the tags being filtered by
let more = false

// ---- Views

function showLogin(hasUsers) {
  $('#app-view').hidden = true
  $('#login-view').hidden = false
  $('#no-users').hidden = hasUsers
}

async function showApp(username) {
  const [allExercises, tags, page] = await Promise.all([
    api('GET', '/exercises'), api('GET', '/tags'), api('GET', '/sets')])
  exercises = allExercises
  sets = page.sets
  more = page.more
  $('#username').textContent = username
  $('#login-view').hidden = true
  $('#app-view').hidden = false
  // Only offer tags that would find something to log.
  const useful = tags.filter((t) => exercises.some((e) => !e.archived_at && e.tag_ids.includes(t.id)))
  $('#tag-filter').replaceChildren(...tagToggles(useful, filter, renderPicker))
  renderPicker()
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

function renderPicker() {
  const active = exercises.filter((e) => !e.archived_at)
  const matching = active.filter((e) => hasTags(e, filter))
  const previous = exerciseSelect.value
  exerciseSelect.replaceChildren(...matching.map((e) => new Option(e.name, e.id)))
  if (!matching.length) exerciseSelect.append(new Option('No exercises have all of these tags', ''))
  if (matching.some((e) => String(e.id) === previous)) exerciseSelect.value = previous
  $('#set-form').hidden = !active.length
  $('#no-exercises').hidden = active.length > 0
  // Leave typed values alone if the exercise hasn't changed.
  if (exerciseSelect.value !== previous) {
    renderFields()
    renderHowTo()
  }
}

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
  renderHistory()
})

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
