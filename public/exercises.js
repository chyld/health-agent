import { $, api, tagFilter } from './common.js'
import { exerciseCard } from './exercise-card.js'
import './topbar.js'

let exercises = []
let isShowing // whether an exercise matches the chosen tag

function render() {
  exercises.sort((a, b) => a.name.localeCompare(b.name))
  const shown = exercises.filter(isShowing)
  const active = shown.filter((e) => !e.hidden_at)
  const hidden = shown.filter((e) => e.hidden_at)
  $('#active').replaceChildren(...active.map((e) => exerciseCard(e)))
  $('#hidden').replaceChildren(...hidden.map((e) => exerciseCard(e)))
  $('#empty').hidden = active.length > 0
  $('#hidden-section').hidden = !hidden.length
  $('#hidden-section summary').textContent = `Hidden (${hidden.length})`
}

try {
  exercises = await api('GET', '/exercises')
  isShowing = tagFilter($('#tag-filter'), exercises, render)
  render()
} catch (err) {
  $('#page-error').textContent = err.message
}
