import { $, api, el, hasTags, kinds, mediaElement, onSubmit, tagToggles, today } from './common.js'
import { createHistory, dayOf } from './history.js'
import { loadUser } from './topbar.js'

const inputs = {
  weight_lb: { label: 'Weight (lb)', step: 'any', required: true },
  added_lb: { label: 'Added weight (lb)', step: 'any', placeholder: '0' },
  reps: { label: 'Reps', min: 1, required: true },
  distance_miles: { label: 'Miles', step: 'any', required: true },
  minutes: { label: 'Minutes', placeholder: '0' },
  seconds: { label: 'Seconds', placeholder: '0' },
}

let exercises = []
const filter = new Set() // ids of the tags being filtered by
const history = createHistory({ onChange: renderWeek })

// ---- Views

function showLogin(hasUsers) {
  $('.topbar').hidden = true
  $('#app-view').hidden = true
  $('#login-view').hidden = false
  $('#no-users').hidden = hasUsers
}

async function showApp() {
  const [allExercises, tags] = await Promise.all([api('GET', '/exercises'), api('GET', '/tags'), history.load()])
  exercises = allExercises
  $('#login-view').hidden = true
  $('.topbar').hidden = false
  $('#app-view').hidden = false
  // Only offer tags that would find something to log.
  const useful = tags.filter((t) => exercises.some((e) => !e.hidden_at && e.tag_ids.includes(t.id)))
  $('#tag-filter').replaceChildren(...tagToggles(useful, filter, renderPicker))
  renderPicker()
  // Links from an exercise's page look like /?exercise=k7m2x9qf4t
  const wanted = new URLSearchParams(location.search).get('exercise')
  const linked = exercises.find((e) => e.public_id === wanted && !e.hidden_at)
  if (linked) {
    exerciseSelect.value = linked.id
    renderFields()
    renderHowTo()
  }
}

async function start() {
  const { username, has_users } = await loadUser()
  if (username) await showApp()
  else showLogin(has_users)
}

// ---- Logging a set

const setForm = $('#set-form')
const exerciseSelect = setForm.elements.exercise_id

function renderPicker() {
  const active = exercises.filter((e) => !e.hidden_at)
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

const dateInput = setForm.elements.date
dateInput.value = dateInput.max = today()

/** The page may be left open past midnight. Moves the date along, unless another day was picked. */
function updateToday() {
  if (dateInput.value === dateInput.max) dateInput.value = today()
  dateInput.max = today()
}
document.addEventListener('visibilitychange', updateToday)

onSubmit(setForm, async (data) => {
  updateToday()
  const exercise = exercises.find((e) => e.id === Number(data.get('exercise_id')))
  const body = { exercise_id: exercise.id }
  // Sets done today are saved with the time instead.
  if (dateInput.value !== today()) body.date = dateInput.value
  for (const name of ['reps', 'weight_lb', 'distance_miles']) {
    if (data.get(name)) body[name] = Number(data.get(name))
  }
  if (data.get('added_lb')) body.weight_lb = Number(data.get('added_lb'))
  if (data.has('minutes')) {
    body.duration_seconds = Number(data.get('minutes')) * 60 + Number(data.get('seconds'))
    if (!body.duration_seconds) throw new Error('Enter a time')
  }
  history.add(await api('POST', '/sets', body))
  const button = $('.primary', setForm)
  button.textContent = 'Logged'
  setTimeout(() => { button.textContent = 'Log set' }, 1200)
})

// ---- Last 7 days

/** A bar for each of the last 7 days, sized by how many sets were logged. */
function renderWeek(sets) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date()
    date.setDate(date.getDate() - 6 + i)
    return { date, count: sets.filter((s) => dayOf(s).toDateString() === date.toDateString()).length }
  })
  const most = Math.max(...days.map((d) => d.count))
  const total = days.reduce((sum, d) => sum + d.count, 0)
  const active = days.filter((d) => d.count).length
  $('#week').hidden = !total
  $('#week-total').replaceChildren(el('strong', {}, String(total)),
    ` ${total === 1 ? 'set' : 'sets'} on ${active} of the last 7 days`)
  $('#week-days').replaceChildren(...days.map(({ date, count }) => {
    const bar = el('span', { className: 'bar' })
    bar.style.setProperty('--size', count / most || 0)
    const label = `${date.toLocaleDateString(undefined, { weekday: 'long' })}: ${count} ${count === 1 ? 'set' : 'sets'}`
    return el('li', { title: label }, bar,
      el('span', { ariaHidden: 'true' }, date.toLocaleDateString(undefined, { weekday: 'narrow' })),
      el('span', { className: 'sr-only' }, label))
  }))
}

// ---- Session

onSubmit($('#login-form'), async (data) => {
  await api('POST', '/login', Object.fromEntries(data))
  $('#login-form').reset()
  await start()
})

start().catch((err) => {
  showLogin(true)
  $('#login-form .error').textContent = err.message
})
