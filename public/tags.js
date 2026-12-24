import { $, api, attempt, el, onSubmit, tagChip } from './common.js'
import './topbar.js'

// The same list as tagColors in src/tags.ts.
const tagColors = ['red', 'orange', 'yellow', 'green', 'teal', 'cyan', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray']
const tags = []

/** A button showing the chosen color, which opens a palette to pick another. '' is automatic. */
function colorPicker(label, value, { auto = false, onChange = () => {} } = {}) {
  const palette = el('div', { className: 'palette', popover: 'auto' })
  const button = el('button', { type: 'button', popoverTargetElement: palette })
  const swatches = [...(auto ? [''] : []), ...tagColors].map((color) => {
    const swatch = el('button', { type: 'button', className: `swatch tag-${color || 'auto'}`, title: color || 'automatic', ariaLabel: color || 'automatic' })
    swatch.addEventListener('click', () => {
      set(color)
      palette.hidePopover()
      onChange(color)
    })
    return swatch
  })
  function set(color) {
    value = color
    button.className = `swatch tag-${color || 'auto'}`
    button.title = button.ariaLabel = `${label}: ${color || 'automatic'}`
    for (const swatch of swatches) swatch.ariaPressed = String(swatch.title === (color || 'automatic'))
  }
  set(value)
  palette.append(...swatches)
  return { element: el('span', { className: 'color-picker' }, button, palette), get value() { return value }, set }
}

function render() {
  tags.sort((a, b) => a.name.localeCompare(b.name))
  $('#tag-list').replaceChildren(...tags.map(tagRow))
  $('#empty').hidden = tags.length > 0
}

function tagRow(tag) {
  const name = el('input', { name: 'name', value: tag.name, maxLength: 30, required: true, ariaLabel: `Name of ${tag.name}` })
  const save = el('button', {}, 'Save')
  const chip = tagChip(tag)
  const color = colorPicker(`Color of ${tag.name}`, tag.color, { onChange: (c) => { chip.className = `tag tag-${c}` } })
  const form = el('form', {}, el('span', { className: 'preview' }, chip), name, color.element, save)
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
const newColor = colorPicker('Color', '', { auto: true })
$('#new-color').append(newColor.element)

onSubmit(form, async (data) => {
  const color = newColor.value
  tags.push(await api('POST', '/tags', { name: data.get('name'), ...(color && { color }) }))
  form.reset()
  newColor.set('')
  render()
  form.elements.name.focus()
})

try {
  tags.push(...await api('GET', '/tags'))
  render()
} catch (err) {
  $('#tag-error').textContent = err.message
}
