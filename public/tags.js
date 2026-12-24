import { $, api, attempt, confirmButton, el, onSubmit, tagChip } from './common.js'
import './topbar.js'

// The same list as tagColors in src/tags.ts.
const tagColors = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'gray']
const colorOptions = () => tagColors.map((c) => new Option(c, c))
const tags = []

function render() {
  tags.sort((a, b) => a.name.localeCompare(b.name))
  $('#tag-list').replaceChildren(...tags.map(tagRow))
  $('#empty').hidden = tags.length > 0
}

function tagRow(tag) {
  const name = el('input', { name: 'name', value: tag.name, maxLength: 30, required: true, ariaLabel: `Name of ${tag.name}` })
  const color = el('select', { name: 'color', ariaLabel: `Color of ${tag.name}` }, ...colorOptions())
  color.value = tag.color
  const save = el('button', {}, 'Save')
  const remove = confirmButton('Delete', `Delete tag ${tag.name}`, $('#tag-error'), async () => {
    await api('DELETE', `/tags/${tag.id}`)
    tags.splice(tags.indexOf(tag), 1)
    render()
  })
  const chip = tagChip(tag)
  color.addEventListener('change', () => { chip.className = `tag tag-${color.value}` })
  const form = el('form', {}, el('span', { className: 'preview' }, chip), name, color, save, remove)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    attempt(save, $('#tag-error'), async () => {
      Object.assign(tag, await api('PATCH', `/tags/${tag.id}`, { name: name.value, color: color.value }))
      render()
    })
  })
  const count = `${tag.exercise_count} ${tag.exercise_count === 1 ? 'exercise' : 'exercises'}`
  $('.preview', form).append(el('small', {}, count))
  return el('li', {}, form)
}

const form = $('#tag-form')
form.elements.color.append(...colorOptions())

onSubmit(form, async (data) => {
  const color = data.get('color')
  tags.push(await api('POST', '/tags', { name: data.get('name'), ...(color && { color }) }))
  form.reset()
  render()
  form.elements.name.focus()
})

try {
  tags.push(...await api('GET', '/tags'))
  render()
} catch (err) {
  $('#tag-error').textContent = err.message
}
