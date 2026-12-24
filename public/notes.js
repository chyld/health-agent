import { $, api, onSubmit, today } from './common.js'
import './topbar.js'

const form = $('#note-form')
const { date, text } = form.elements
const save = $('.primary', form)
const errorBox = $('.error', form)
const notes = new Map() // text by date
let shown // the date whose note is in the box

const noteFor = (day) => notes.get(day) ?? ''

function show() {
  shown = date.value
  text.value = noteFor(shown)
}

date.addEventListener('change', () => {
  if (!date.value) return
  errorBox.textContent = ''
  if (text.value === noteFor(shown)) return show()
  // Don't lose what was typed. A new note can move to another day, if that day has none.
  if (!notes.has(shown) && !notes.has(date.value)) shown = date.value
  else {
    date.value = shown
    errorBox.textContent = 'Save your changes before switching to another day'
  }
})

onSubmit(form, async () => {
  const day = date.value
  const note = await api('PUT', `/notes/${day}`, { text: text.value })
  if (note.text) notes.set(day, note.text)
  else notes.delete(day)
  show()
  save.textContent = note.text ? 'Saved' : 'Removed'
  setTimeout(() => { save.textContent = 'Save note' }, 1200)
})

date.max = today()
// The history and calendar pages link here, like /notes?date=2026-01-31
date.value = new URLSearchParams(location.search).get('date') ?? ''
if (!date.value) date.value = today()
// The page may be left open past midnight.
document.addEventListener('visibilitychange', () => { date.max = today() })

// The form stays off until the notes load, so an existing one can't be overwritten unseen.
try {
  for (const note of await api('GET', '/notes')) notes.set(note.date, note.text)
  show()
  text.disabled = save.disabled = false
} catch (err) {
  errorBox.textContent = err.message
}
