import { $, api, el, tagChip, tags } from './common.js'
import { exerciseCard } from './exercise-card.js'
import './topbar.js'

function group(heading, exercises) {
  return el('section', { className: 'tag-group' },
    el('h2', {}, heading, el('small', {}, String(exercises.length))),
    exercises.length ? el('ul', { className: 'cards' }, ...exercises.map((e) => exerciseCard(e, { showTag: false })))
      : el('p', { className: 'hint' }, 'No exercises yet.'))
}

try {
  const exercises = (await api('GET', '/exercises')).filter((e) => !e.hidden_at)
  const untagged = exercises.filter((e) => !e.tag)
  $('#groups').replaceChildren(
    ...tags.map((tag) => group(tagChip(tag), exercises.filter((e) => e.tag === tag.name))),
    ...(untagged.length ? [group('No tag', untagged)] : []))
} catch (err) {
  $('#page-error').textContent = err.message
}
