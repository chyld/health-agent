import { $, api, attempt, dateOf, el, kinds, linkList, mediaElement, onSubmit, tagFilter, today, weekdayOf } from './common.js'
import { loggedSameDay } from './history.js'
import { loadUser, session } from './topbar.js'

const inputs = {
  weight_lb: { label: 'Weight (lb)', step: 'any', required: true },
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
  ;[exercises] = await Promise.all([api('GET', '/exercises'), loadPlan()])
  $('#login-view').hidden = true
  $('.topbar').hidden = false
  $('#app-view').hidden = false
  resetFilter()
  renderPlan()
  // Links from an exercise's page look like /?exercise=k7m2x9qf4t
  const wanted = new URLSearchParams(location.search).get('exercise')
  const linked = exercises.find((e) => e.public_id === wanted && !e.hidden_at)
  if (linked) choose(linked)
}

async function start({ username, has_users }) {
  if (username) await showApp()
  else showLogin(has_users)
}

// ---- Logging a set

const setForm = $('#set-form')
const exerciseSelect = setForm.elements.exercise_id

/** Shows every tag's exercises. Only offers tags that would find something to log. */
function resetFilter() {
  isShowing = tagFilter($('#tag-filter'), exercises.filter((e) => !e.hidden_at), renderPicker)
  renderPicker()
}

function choose(exercise) {
  if (!isShowing(exercise)) resetFilter()
  if (exerciseSelect.value === String(exercise.id)) return
  exerciseSelect.value = exercise.id
  renderFields()
  renderHowTo()
}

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

const analyticsPath = (exercise) => `/analytics?exercise=${exercise.public_id}`

/** Highlights the exercise in the form, if it's in today's plan. */
function markChosen() {
  for (const button of document.querySelectorAll('#today-list button')) button.ariaCurrent = button.dataset.id === exerciseSelect.value ? 'true' : null
}

function renderFields() {
  markChosen()
  const exercise = exercises.find((e) => e.id === Number(exerciseSelect.value))
  if (exercise) {
    $('#analytics').href = analyticsPath(exercise)
    $('#analytics').textContent = `${exercise.name} analytics`
  }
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

const noteBox = $('#set-note')
const noteInput = setForm.elements.note
noteBox.addEventListener('toggle', () => {
  // A folded note is still saved with the set, so say it's there.
  $('summary', noteBox).textContent = !noteBox.open && noteInput.value.trim() ? 'Note added' : 'Add a note'
  if (noteBox.open) noteInput.focus()
})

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
  if (data.has('minutes')) {
    body.duration_seconds = Number(data.get('minutes')) * 60 + Number(data.get('seconds'))
    if (!body.duration_seconds) throw new Error('Enter a time')
  }
  const note = noteInput.value.trim()
  if (note) body.note = note
  recentSets.push(await api('POST', '/sets', body))
  // Ready for the next set. The exercise and date stay, since it's often another one of the same.
  renderFields()
  noteInput.value = ''
  noteBox.open = false
  $('summary', noteBox).textContent = 'Add a note'
  renderPlan()
  const button = $('.primary', setForm)
  button.textContent = 'Logged'
  setTimeout(() => { button.textContent = 'Log set' }, 1200)
})

// ---- Today's plan

let groups = [] // the plan's, like { name: 'Legs', exercise_ids: [1, 2], days: ['mon', 'fri'] }, in order
let recentSets = [] // from around today, since set times are in UTC
let activities = []
let activityLog = [] // the activities done today

async function loadPlan() {
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
  ;[{ groups }, recentSets, activities, activityLog] = await Promise.all(['/groups', `/calendar?from=${day(-2)}&before=${day(3)}`,
    '/activities', `/activity-log?from=${today()}`].map((path) => api('GET', path)))
}

function renderPlan() {
  const planned = groups.filter(({ days }) => days.length).map(({ name, days, exercise_ids }) =>
    ({ name, days, exercises: exercise_ids.map((id) => exercises.find((e) => e.id === id)).filter((e) => e && !e.hidden_at) }))
    .filter((group) => group.exercises.length)
  const todays = planned.filter(({ days }) => days.includes(weekdayOf(today())))
  const todaysSets = recentSets.filter((s) => dateOf(s.performed_at) === today() && loggedSameDay(s))
  const setCount = (exercise) => todaysSets.filter((s) => s.exercise_id === exercise.id).length
  const todaysActivities = activities.filter(({ days }) => days.includes(weekdayOf(today())))
  const isDone = (activity) => activityLog.some((entry) => entry.activity_id === activity.id && entry.date === today())
  const progress = (list, isFinished = setCount) => `${list.filter(isFinished).length} of ${list.length} done`

  // Only what's left. An exercise goes away once it has a set, and a group once all of its exercises do.
  $('#today-list').replaceChildren(...todays.filter((group) => !group.exercises.every(setCount)).flatMap((group) => [
    el('h3', {}, el('span', { className: 'name' }, group.name), el('small', {}, progress(group.exercises))),
    el('ul', {}, ...group.exercises.filter((exercise) => !setCount(exercise)).map((exercise) => {
      const button = el('button', { type: 'button' }, el('span', { className: 'name' }, exercise.name), el('span', { className: 'log' }, 'Log'))
      button.dataset.id = exercise.id
      button.addEventListener('click', () => {
        choose(exercise)
        setForm.scrollIntoView({ block: 'nearest' })
        $('#set-fields input').focus()
      })
      const analytics = el('a', { className: 'button analytics-link', href: analyticsPath(exercise), title: `${exercise.name} analytics`, ariaLabel: `${exercise.name} analytics` },
        el('span', {}, 'Analytics'))
      return el('li', {}, button, analytics)
    }))]), ...(todaysActivities.every(isDone) ? [] : [
    el('h3', {}, el('span', { className: 'name' }, 'Activities'), el('small', {}, progress(todaysActivities, isDone))),
    el('ul', {}, ...todaysActivities.filter((activity) => !isDone(activity)).map(activityRow))]))
  markChosen()
  // An exercise can be in two of today's groups, but only needs doing once.
  const all = [...new Set(todays.flatMap((group) => group.exercises))]
  const finished = [...all.map(setCount), ...todaysActivities.map(isDone)]
  $('#today-count').textContent = !finished.length ? 'Rest day' : finished.every(Boolean) ? 'All done!' : progress(finished, Boolean)
  showProgress(finished.filter(Boolean).length, finished.length)
  // Only today's plan can be worked on, so it's out of the way while logging for another day.
  const otherDay = dateInput.value && dateInput.value !== today()
  const hasPlan = planned.length > 0 || activities.some(({ days }) => days.length)
  $('#today').hidden = otherDay || !hasPlan
  $('#no-plan').hidden = otherDay || hasPlan || !exercises.some((e) => !e.hidden_at)
}

/** A block for each exercise and activity, filled in from the left. Blocks are kept when the plan is drawn again, so that they fade in. */
function showProgress(done, total) {
  const bar = $('#today-progress')
  if (bar.children.length !== total) bar.replaceChildren(...Array.from({ length: total }, () => el('span')))
  for (const [i, block] of [...bar.children].entries()) block.classList.toggle('done', i < done)
}

const presses = new Map() // how far along each Done button is, by day and activity
const unfolded = new Set() // the activities whose descriptions and links are showing, which stay that way when the plan is drawn again

/**
 * An activity has nothing to fill in, so it's marked done right here. That can't be undone, so it takes three presses:
 * the button goes from red to yellow to green, and then the activity goes away.
 */
function activityRow(activity) {
  const { id, name, description, links } = activity
  const key = `${today()} ${id}`
  const button = el('button', { type: 'button' }, 'Done')
  const show = () => {
    const count = presses.get(key) ?? 0
    button.className = `log ${['', 'yellow', 'green'][count]}`
    button.ariaLabel = `Mark ${name} done, ${['3 presses', '2 more presses', '1 more press'][count]}`
  }
  show()
  const finish = () => attempt(button, $('#activity-error'), async () => {
    activityLog.push(await api('PUT', `/activities/${id}/done/${today()}`))
    presses.delete(key)
    renderPlan()
  })
  button.addEventListener('click', () => {
    const count = presses.get(key) ?? 0
    if (count === 2) return finish()
    presses.set(key, count + 1)
    show()
  })
  if (!description && !links.length) return el('li', { className: 'activity' }, el('span', { className: 'name' }, name), button)
  const details = el('details', { className: 'name', open: unfolded.has(id) }, el('summary', {}, name),
    el('p', { className: 'description' }, description), linkList(links))
  details.addEventListener('toggle', () => (details.open ? unfolded.add(id) : unfolded.delete(id)))
  return el('li', { className: 'activity' }, details, button)
}

dateInput.addEventListener('change', renderPlan)

// Catch up after midnight, or on sets logged elsewhere, such as by an agent.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !$('#app-view').hidden) loadPlan().then(renderPlan).catch(() => {}) // logging still works, and shows its own errors
})

// ---- Session

onSubmit($('#login-form'), async (data) => {
  await api('POST', '/login', Object.fromEntries(data))
  $('#login-form').reset()
  await start(await loadUser())
})

;(session ? start(session) : Promise.reject(new Error("Can't reach the server"))).catch((err) => {
  showLogin(true)
  $('#login-form .error').textContent = err.message
})
