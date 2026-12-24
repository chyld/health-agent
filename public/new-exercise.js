import { $, api, exercisePath, onSubmit } from './common.js'
import { checkFiles, kindOptions, mediaTypes, tagOptions, uploadFiles } from './exercise-form.js'
import './topbar.js'

const form = $('#exercise-form')
form.elements.kind.append(...kindOptions())
form.elements.tag.append(...tagOptions())
form.elements.files.accept = mediaTypes.join()

onSubmit(form, async (data) => {
  const files = checkFiles(form.elements.files)
  const exercise = await api('POST', '/exercises', {
    name: data.get('name'), description: data.get('description'), kind: data.get('kind'), tag: data.get('tag') || null,
  })
  // The exercise exists now, so go to its page even if a file fails, and show the problem there.
  await uploadFiles(exercise, files, $('button:not([type=button])', form))
    .catch((err) => sessionStorage.setItem('notice', err.message))
  location.replace(exercisePath(exercise.name, exercise.public_id))
})
