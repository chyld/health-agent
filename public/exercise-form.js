// Pieces shared by the add form on /exercises and the edit form on an exercise's own page.

import { api, attempt, el, kinds, tagToggles } from './common.js'

export const mediaTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime']
const MAX_MEDIA_MB = 200

export const kindOptions = () => Object.entries(kinds).map(([value, { label }]) => new Option(label, value))

export function checkFiles(input) {
  const files = [...input.files]
  for (const file of files) {
    if (!mediaTypes.includes(file.type)) throw new Error(`${file.name}: use JPEG, PNG, GIF, WebP, AVIF, MP4, WebM or MOV`)
    if (file.size > MAX_MEDIA_MB * 1024 * 1024) throw new Error(`${file.name} is over ${MAX_MEDIA_MB} MB`)
  }
  return files
}

export async function uploadFiles(exercise, files, button) {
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
  }
}

/** Tag buttons for an exercise form, plus a box to create a new one, which is added to tags. */
export function tagPicker(tags, selected, errorBox, onNewTag = () => {}) {
  const toggles = el('div', { className: 'tags' })
  const input = el('input', { maxLength: 30, placeholder: 'New tag', ariaLabel: 'New tag', autocomplete: 'off' })
  const add = el('button', { type: 'button' }, 'Add tag')
  const picker = el('fieldset', { className: 'tag-picker' }, el('legend', {}, 'Tags'), toggles,
    el('div', { className: 'actions' }, input, add))
  picker.refresh = () => {
    for (const id of selected) if (!tags.some((t) => t.id === id)) selected.delete(id)
    toggles.replaceChildren(...tagToggles(tags, selected))
  }
  add.addEventListener('click', () => attempt(add, errorBox, async () => {
    const name = input.value.trim().replace(/\s+/g, ' ').toLowerCase()
    if (!name) return
    let tag = tags.find((t) => t.name === name)
    if (!tag) {
      tag = await api('POST', '/tags', { name })
      tags.push(tag)
      tags.sort((a, b) => a.name.localeCompare(b.name))
    }
    selected.add(tag.id)
    input.value = ''
    picker.refresh()
    onNewTag()
  }))
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault() // or it would submit the whole exercise
    add.click()
  })
  picker.refresh()
  return picker
}
