// An exercise in a list, used by /exercises and /tags.

import { el, exercisePath, kinds, tagChip, tagOf } from './common.js'

export function exerciseCard(exercise, { showTag = true } = {}) {
  const photo = exercise.media.find((m) => m.type.startsWith('image/'))
  const count = `${exercise.set_count} ${exercise.set_count === 1 ? 'set' : 'sets'} logged`
  const tag = tagOf(exercise)
  // The tag's color is the card's accent.
  return el('li', { className: `card ${tag ? `tag-${tag.color}` : ''}` },
    photo ? el('img', { src: `/api/media/${photo.id}`, alt: '', loading: 'lazy' })
      : el('span', { className: 'initial', ariaHidden: 'true' }, [...exercise.name][0]),
    el('div', { className: 'name' },
      el('h2', {}, el('a', { href: exercisePath(exercise.name, exercise.public_id) }, exercise.name)),
      el('small', {}, `${kinds[exercise.kind].label}, ${count}`)),
    ...(tag && showTag ? [tagChip(tag)] : []))
}
