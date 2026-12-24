import { $, api, exercisePath, onSubmit } from './common.js'
import { checkFiles, kindOptions, mediaTypes, tagPicker, uploadFiles } from './exercise-form.js'
import './topbar.js'

const form = $('#exercise-form')
const selected = new Set()
form.elements.kind.append(...kindOptions())
form.elements.files.accept = mediaTypes.join()

onSubmit(form, async (data) => {
  const files = checkFiles(form.elements.files)
  const exercise = await api('POST', '/exercises', {
    name: data.get('name'), description: data.get('description'), kind: data.get('kind'), tag_ids: [...selected],
  })
  // The exercise exists now, so go to its page even if a file fails, and show the problem there.
  await uploadFiles(exercise, files, $('button:not([type=button])', form))
    .catch((err) => sessionStorage.setItem('notice', err.message))
  location.replace(exercisePath(exercise.name, exercise.public_id))
})

try {
  $('#new-tags').append(tagPicker(await api('GET', '/tags'), selected, $('.error', form)))
} catch (err) {
  $('#page-error').textContent = err.message
}
