import { $, api, el, exercisePath, hasTags, kinds, tagChip, tagToggles } from './common.js'
import './topbar.js'

const filter = new Set() // ids of the tags being filtered by
const exercises = []
const tags = []

function render() {
  exercises.sort((a, b) => a.name.localeCompare(b.name))
  const shown = exercises.filter((e) => hasTags(e, filter))
  const active = shown.filter((e) => !e.hidden_at)
  const hidden = shown.filter((e) => e.hidden_at)
  $('#active').replaceChildren(...active.map(card))
  $('#hidden').replaceChildren(...hidden.map(card))
  $('#empty').hidden = active.length > 0
  $('#empty').textContent = filter.size ? 'No exercises have all of these tags.' : 'No exercises to show yet.'
  $('#hidden-section').hidden = !hidden.length
  $('#hidden-section summary').textContent = `Hidden (${hidden.length})`
}

function card(exercise) {
  const photo = exercise.media.find((m) => m.type.startsWith('image/'))
  const count = `${exercise.set_count} ${exercise.set_count === 1 ? 'set' : 'sets'} logged`
  const own = tags.filter((t) => exercise.tag_ids.includes(t.id))
  // The first tag's color is the card's accent.
  return el('li', { className: `card ${own.length ? `tag-${own[0].color}` : ''}` },
    photo ? el('img', { src: `/api/media/${photo.id}`, alt: '', loading: 'lazy' })
      : el('span', { className: 'initial', ariaHidden: 'true' }, [...exercise.name][0]),
    el('div', { className: 'name' },
      el('h2', {}, el('a', { href: exercisePath(exercise.name, exercise.public_id) }, exercise.name)),
      el('small', {}, `${kinds[exercise.kind].label}, ${count}`)),
    el('div', { className: 'tags' }, ...own.map(tagChip)))
}

try {
  const [allExercises, allTags] = await Promise.all([api('GET', '/exercises'), api('GET', '/tags')])
  exercises.push(...allExercises)
  tags.push(...allTags)
  // Only offer tags that are in use.
  const used = tags.filter((t) => exercises.some((e) => e.tag_ids.includes(t.id)))
  $('#tag-filter').replaceChildren(...tagToggles(used, filter, render))
  render()
} catch (err) {
  $('#page-error').textContent = err.message
}
