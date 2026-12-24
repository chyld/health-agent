// Pieces shared by /exercises/new and the edit form on an exercise's own page.

import { api, kinds, tags } from './common.js'

export const mediaTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime']
const MAX_MEDIA_MB = 200

export const kindOptions = () => Object.entries(kinds).map(([value, { label }]) => new Option(label, value))
export const tagOptions = () => [new Option('No tag', ''), ...tags.map(({ name }) => new Option(name))]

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
