import { $, api, asDate, asText, dateOf, el, today } from './common.js'
import { chart, shortDate, steps, timeSteps } from './chart.js'
import { formatDuration } from './history.js'
import './topbar.js'

// ---- Which analytics to show, from the end of the address

function showView() {
  const links = [...document.querySelectorAll('.switch a')]
  const chosen = links.find((link) => link.hash === location.hash) ?? links[0]
  for (const link of links) {
    link.ariaCurrent = link === chosen ? 'true' : null
    $(`${link.hash}-view`).hidden = link !== chosen
  }
}
addEventListener('hashchange', showView)
showView()

// Coming back to this page, such as after logging a set, would otherwise show it as it was.
addEventListener('pageshow', (event) => { if (event.persisted) location.reload() })

const plural = (count, word) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`
const dayName = (date) => (date === today() ? 'Today' : shortDate(date))
const sum = (list) => list.reduce((total, n) => total + n, 0)
const pounds = (n) => `${n.toLocaleString()} lb`

function addDays(date, count) {
  const day = asDate(date)
  day.setDate(day.getDate() + count)
  return asText(day)
}
/** The Sunday a day's week began on. */
const weekOf = (date) => addDays(date, -asDate(date).getDay())

/** A column for each week from one date to another, sized by how many of these dates are in it. */
function weekChart({ title, dates, from, to, word, choices }) {
  const items = []
  for (let week = weekOf(from); week <= to; week = addDays(week, 7)) items.push({ date: week, values: [0] })
  for (const date of dates) {
    const item = items.find((i) => i.date === weekOf(date))
    if (item) item.values[0]++
  }
  return chart({ title, items, columns: true, choices,
    describe: ({ date, values: [count] }) => `${date === weekOf(today()) ? 'This week' : `Week of ${shortDate(date)}`}: ${plural(count, word)}` })
}

/** A number to notice, with what it is above it and more about it below. */
const tile = (label, lines, more) => el('div', { className: 'tile' }, el('span', {}, label),
  ...[lines].flat().map((line) => el('strong', {}, line)), ...(more ? [el('small', {}, more)] : []))

// ---- Sets of every exercise

const WEEKS = 12

async function showAllSets(exercises) {
  const from = addDays(weekOf(today()), -7 * (WEEKS - 1))
  // A day more on each side, since set times are in UTC.
  const sets = await api('GET', `/calendar?from=${addDays(from, -1)}&before=${addDays(today(), 2)}`)
  const dates = sets.map((set) => dateOf(set.performed_at))
  const last = new Map(sets.map((set, i) => [set.exercise_id, dates[i]]).sort(([, a], [, b]) => a.localeCompare(b)))
  const logged = exercises.filter((e) => e.set_count)
    .sort((a, b) => (last.get(b.id) ?? '').localeCompare(last.get(a.id) ?? '') || a.name.localeCompare(b.name))
  if (!logged.length) return [el('p', { className: 'nothing' }, 'No sets logged yet.')]
  return [
    weekChart({ title: 'Sets each week', dates, from, to: today(), word: 'set' }),
    el('ul', { className: 'list' }, ...logged.map((exercise) => el('li', {},
      el('span', { className: 'name' }, el('a', { href: `?exercise=${exercise.public_id}` }, exercise.name),
        el('small', {}, last.has(exercise.id) ? `Last done: ${dayName(last.get(exercise.id))}` : `Not done in the last ${WEEKS} weeks`)),
      el('span', { className: 'value' }, plural(exercise.set_count, 'set'))))),
  ]
}

// ---- Sets of one exercise

/** Every set there is, a page at a time. */
async function loadSets(exerciseId) {
  const sets = []
  for (let more = true; more;) {
    const page = await api('GET', `/sets?exercise_id=${exerciseId}${sets.length ? `&before=${sets.at(-1).id}` : ''}`)
    sets.push(...page.sets)
    more = page.more
  }
  return sets
}

/** A day's sets in the order they were done, with those of the same weight together, like "25 lb × 12, 12, 10". */
function describeSets(sets) {
  if (sets[0].distance_miles !== null) return sets.map((s) => `${s.distance_miles} mi in ${formatDuration(s.duration_seconds)}`)
  if (sets[0].duration_seconds !== null) return [sets.map((s) => formatDuration(s.duration_seconds)).join(', ')]
  const lines = []
  for (const { weight_lb, reps, kind } of sets) {
    if (lines.at(-1)?.weight_lb === weight_lb) lines.at(-1).reps.push(reps)
    else lines.push({ weight_lb, reps: [reps], bare: kind === 'reps' && !weight_lb })
  }
  return lines.map(({ weight_lb, reps, bare }) => (bare ? `${reps.join(', ')} reps` : `${pounds(weight_lb)} × ${reps.join(', ')}`))
}

const most = (sets, field) => Math.max(...sets.map((s) => s[field]))
const heaviest = (sets) => most(sets, 'weight_lb')
/** The most reps done with the heaviest weight. */
const repsAtHeaviest = (sets) => most(sets.filter((s) => s.weight_lb === heaviest(sets)), 'reps')
const miles = (sets) => Math.round(sum(sets.map((s) => s.distance_miles)) * 100) / 100
const pace = (sets) => sum(sets.map((s) => s.duration_seconds)) / sum(sets.map((s) => s.distance_miles))
const perMile = (seconds) => `${formatDuration(Math.round(seconds))} per mile`
const reps = (n) => plural(n, 'rep')

/** What to chart for each type of exercise: a value for each day, from its sets. The first of them decides the best day. */
const time = { format: (n) => formatDuration(n), choices: timeSteps }
const measures = {
  weight: [{ title: 'Heaviest weight', best: 'Heaviest', of: heaviest, text: pounds },
    { title: 'Most reps at that weight', of: repsAtHeaviest, text: reps }],
  reps: [{ title: 'Most reps in a set', best: 'Most in a set', of: (sets) => most(sets, 'reps'), text: reps },
    { title: 'Total reps', of: (sets) => sum(sets.map((s) => s.reps)), text: reps }],
  duration: [{ title: 'Longest set', best: 'Longest', of: (sets) => most(sets, 'duration_seconds'), text: formatDuration, ...time },
    { title: 'Total time', of: (sets) => sum(sets.map((s) => s.duration_seconds)), text: formatDuration, ...time }],
  distance_duration: [{ title: 'Miles', best: 'Farthest', of: miles, text: (n) => `${n.toLocaleString()} mi`, choices: [.1, .2, .5, ...steps] },
    { title: 'Pace, where lower is faster', of: pace, text: perMile, ...time }],
}

async function showExercise(exercise) {
  const sets = await loadSets(exercise.id)
  const log = exercise.hidden_at ? [] : [el('a', { className: 'button primary', href: `/?exercise=${exercise.public_id}` }, 'Log a set')]
  const actions = el('div', { className: 'actions' }, ...log, el('a', { className: 'button', href: `/exercises/${exercise.public_id}` }, 'About this exercise'))
  if (!sets.length) return [el('p', { className: 'nothing' }, 'No sets logged yet.'), actions]

  // Oldest first
  const days = [...Map.groupBy(sets, (set) => dateOf(set.performed_at))].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => ({ date, sets: list.sort((a, b) => a.performed_at.localeCompare(b.performed_at) || a.id - b.id) }))
  const latest = days.at(-1)
  // Bodyweight exercises can have added weight.
  const hasWeight = exercise.kind === 'weight_reps' || (exercise.kind === 'reps' && heaviest(sets) > 0)
  const charts = measures[hasWeight ? 'weight' : exercise.kind]
  const [first, second] = charts
  const best = days.reduce((a, b) => (first.of(b.sets) - first.of(a.sets) || (hasWeight ? second.of(b.sets) - second.of(a.sets) : 0)) >= 0 ? b : a)
  const bestText = hasWeight ? `${pounds(heaviest(best.sets))} × ${repsAtHeaviest(best.sets)}` : first.text(first.of(best.sets))

  let third = tile('Done on', plural(days.length, 'day'), days.length > 1 ? `since ${dayName(days[0].date)}` : '')
  if (hasWeight) {
    // How long it's been the same weight, which is what to know before adding more.
    const weight = heaviest(latest.sets)
    const before = days.findLastIndex((day) => heaviest(day.sets) !== weight)
    const count = days.length - 1 - before
    third = tile(weight || exercise.kind === 'weight_reps' ? `At ${pounds(weight)}` : 'With no added weight', plural(count, 'day'), count > 1 ? `in a row, since ${dayName(days[before + 1].date)}` : 'so far')
  }
  return [
    el('div', { className: 'tiles' },
      tile(`Last time: ${dayName(latest.date)}`, describeSets(latest.sets)), tile(first.best, bestText, dayName(best.date)), third),
    actions,
    ...(days.length === 1 ? [el('p', { className: 'hint' }, "Charts will show here once you've done this on another day.")]
      : charts.map(({ title, of, text, ...rest }) => chart({ title, ...rest, items: days.map(({ date, sets }) => ({ date, values: [of(sets)] })),
        describe: ({ date, values: [n] }) => `${dayName(date)}: ${text(n)}` }))),
    el('h2', {}, `Every time, ${plural(sets.length, 'set')} on ${plural(days.length, 'day')}`),
    el('ul', { className: 'list' }, ...days.toReversed().map(({ date, sets }) => el('li', {},
      el('span', { className: 'name' }, el('strong', {}, dayName(date)), ...sets.filter((s) => s.note).map((s) => el('span', { className: 'set-note' }, s.note))),
      el('span', { className: 'value' }, ...describeSets(sets).map((line) => el('div', {}, line)))))),
  ]
}

async function showSets() {
  const exercises = await api('GET', '/exercises')
  const wanted = new URLSearchParams(location.search).get('exercise')
  const exercise = exercises.find((e) => e.public_id === wanted)
  const select = $('#exercise')
  const options = (hidden) => exercises.filter((e) => Boolean(e.hidden_at) === hidden).map((e) => new Option(e.name, e.public_id))
  select.append(...options(false))
  if (options(true).length) select.append(el('optgroup', { label: 'Hidden' }, ...options(true)))
  select.value = exercise?.public_id ?? ''
  select.addEventListener('change', () => location.assign(`/analytics${select.value ? `?exercise=${select.value}` : ''}`))
  $('#exercise-label').hidden = false
  if (exercise) document.title = `${exercise.name} analytics`
  $('#sets').replaceChildren(...await (exercise ? showExercise(exercise) : showAllSets(exercises)))
}

// ---- Activities

async function showActivities() {
  const [activities, log] = await Promise.all([api('GET', '/activities'), api('GET', '/activity-log')]) // newest first
  activities.sort((a, b) => Boolean(a.archived_at) - Boolean(b.archived_at)) // each part stays in order of name
  $('#activities').replaceChildren(...activities.map(({ id, name, archived_at }) => {
    const dates = log.filter((entry) => entry.activity_id === id).map((entry) => entry.date)
    const about = !dates.length ? 'Not done yet'
      : `Done on ${plural(dates.length, 'day')}${dates.length > 1 ? ` since ${dayName(dates.at(-1))}` : ''}, last ${dates[0] === today() ? 'today' : `on ${dayName(dates[0])}`}`
    return el('section', { className: 'panel' }, el('h2', {}, name), el('small', {}, archived_at ? `Archived. ${about}` : about),
      ...(dates.length ? [weekChart({ title: 'Days done each week', dates, from: dates.at(-1), to: archived_at ? dates[0] : today(), word: 'day', choices: [7] })] : []))
  }), activities.length ? el('p', { className: 'hint' }, 'Every day is listed in ', el('a', { href: '/history#activity' }, 'History'), '.')
    : el('p', { className: 'nothing' }, 'No activities yet.'))
}

// ---- Daily weight and calories

async function showDaily() {
  const days = (await api('GET', '/days')).reverse() // now oldest first
  const parts = []
  const signed = (n) => n.toLocaleString(undefined, { signDisplay: 'exceptZero', maximumFractionDigits: 1 })
  const average = (list) => (list.length ? sum(list) / list.length : null)
  const tiles = []

  const weights = days.filter((day) => day.weight_lb !== null)
  if (weights.length) {
    const latest = weights.at(-1)
    tiles.push(tile(`Weight: ${dayName(latest.date)}`, pounds(latest.weight_lb)))
    // Compared with the first weight in the 30 days up to it.
    const earlier = weights.find((day) => day.date >= addDays(latest.date, -30))
    if (earlier !== latest) tiles.push(tile('Change in weight', `${signed(latest.weight_lb - earlier.weight_lb)} lb`, `since ${dayName(earlier.date)}`))
    parts.push(chart({ title: 'Weight', items: weights.map((day) => ({ date: day.date, values: [day.weight_lb] })),
      describe: ({ date, values: [n] }) => `${dayName(date)}: ${pounds(n)}` }))
  }

  const netOf = ([eaten, burned]) => (eaten === null || burned === null ? null : eaten - burned)
  const calories = days.map((day) => ({ date: day.date, values: [day.calories_in, day.calories_out] })).filter(({ values }) => values.some((n) => n !== null))
  if (calories.length) {
    // Today is left out, since it isn't over.
    const net = average(calories.filter(({ date }) => date >= addDays(today(), -7) && date < today()).map(({ values }) => netOf(values)).filter((n) => n !== null))
    if (net !== null) tiles.push(tile('Average net calories', signed(Math.round(net)), 'a day, over the last 7 days'))
    parts.push(chart({ title: 'Calories', items: calories, series: ['In', 'Out'],
      describe: ({ date, values }) => `${dayName(date)}: ${[
        values[0] !== null && `${values[0].toLocaleString()} in`,
        values[1] !== null && `${values[1].toLocaleString()} out`,
        netOf(values) !== null && `${signed(netOf(values))} net`].filter(Boolean).join(', ')}` }))
  }
  $('#daily').replaceChildren(...(days.length ? [el('div', { className: 'tiles even' }, ...tiles), ...parts,
    el('p', { className: 'hint' }, 'Every day is listed in ', el('a', { href: '/history#daily' }, 'History'), '.')]
    : [el('p', { className: 'nothing' }, 'No days logged yet.')]))
}

// ---- Loading

for (const [show, name] of [[showSets, 'sets'], [showActivities, 'activities'], [showDaily, 'daily']]) {
  show().catch((err) => { $(`#${name}-error`).textContent = err.message })
}
