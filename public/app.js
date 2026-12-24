import { $, api, el, kinds, mediaElement, onSubmit, tagFilter, today } from './common.js'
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
let isShowing // whether an exercise matches the chosen tag

// ---- Views

function showLogin(hasUsers) {
  $('.topbar').hidden = true
  $('#app-view').hidden = true
  $('#login-view').hidden = false
  $('#no-users').hidden = hasUsers
}

async function showApp() {
  exercises = await api('GET', '/exercises')
  $('#login-view').hidden = true
  $('.topbar').hidden = false
  $('#app-view').hidden = false
  // Only offer tags that would find something to log.
  isShowing = tagFilter($('#tag-filter'), exercises.filter((e) => !e.hidden_at), renderPicker)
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
  const matching = active.filter(isShowing)
  const previous = exerciseSelect.value
  exerciseSelect.replaceChildren(...matching.map((e) => new Option(e.name, e.id)))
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
  await api('POST', '/sets', body)
  const button = $('.primary', setForm)
  button.textContent = 'Logged'
  setTimeout(() => { button.textContent = 'Log set' }, 1200)
})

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
