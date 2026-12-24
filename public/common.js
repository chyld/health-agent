// Shared by every page.

export const $ = (selector, root = document) => root.querySelector(selector)

export const kinds = {
  weight_reps: { label: 'Weight + reps', fields: ['weight_lb', 'reps'] },
  reps: { label: 'Reps only', fields: ['reps', 'added_lb'] },
  duration: { label: 'Time', fields: ['minutes', 'seconds'] },
  distance_duration: { label: 'Distance + time', fields: ['distance_miles', 'minutes', 'seconds'] },
}

// The same names as in src/tags.ts. Each color has a .tag-<color> rule in style.css.
export const tags = [
  { name: 'Strength', color: 'red' },
  { name: 'Cardio', color: 'blue' },
  { name: 'Stretching & Mobility', color: 'green' },
  { name: 'Balance & Core', color: 'purple' },
  { name: 'Power & Agility', color: 'yellow' },
]

export const tagOf = (exercise) => tags.find((t) => t.name === exercise.tag)

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

// Local date, since toISOString would give tomorrow's date in the evening.
export function today() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

/** Sends body as JSON, or as is if it's a File. */
export async function api(method, path, body) {
  const isFile = body instanceof File
  let res
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': isFile ? body.type : 'application/json' } : {},
      body: isFile ? body : body && JSON.stringify(body),
    })
  } catch {
    throw new Error("Can't reach the server")
  }
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  // The session has ended, and / shows the login form.
  if (res.status === 401 && path !== '/login') location.replace('/')
  if (!res.ok) throw new Error(data.message ?? 'Something went wrong')
  return data
}

/** Runs an action with its button disabled, showing any failure in errorBox. */
export async function attempt(button, errorBox, action) {
  errorBox.textContent = ''
  button.disabled = true
  try {
    await action()
  } catch (err) {
    errorBox.textContent = err.message
  } finally {
    button.disabled = false
  }
}

/** A button that asks on the first press and acts on the second. */
export function confirmButton(label, ariaLabel, errorBox, action) {
  const button = el('button', { type: 'button' })
  const reset = () => {
    button.classList.remove('confirm')
    button.textContent = label
    button.ariaLabel = ariaLabel
  }
  reset()
  button.addEventListener('blur', reset)
  button.addEventListener('click', () => {
    if (button.classList.contains('confirm')) return attempt(button, errorBox, action)
    button.classList.add('confirm')
    button.textContent = 'Sure?'
    button.ariaLabel = `Confirm: ${ariaLabel}`
  })
  return button
}

export function onSubmit(form, action) {
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    attempt($('button:not([type=button])', form), $('.error', form), () => action(new FormData(form)))
  })
}

export const tagChip = (tag) => el('span', { className: `tag tag-${tag.color}` }, tag.name)

/**
 * Fills box with a button for each tag these exercises use. Pressing one shows only that tag, and
 * pressing it again shows everything. Returns a function that says whether an exercise is showing.
 */
export function tagFilter(box, exercises, onChange) {
  let chosen = null
  const buttons = tags.filter((t) => exercises.some((e) => e.tag === t.name)).map((tag) => {
    const button = el('button', { type: 'button', className: `tag tag-${tag.color}`, ariaPressed: 'false' }, tag.name)
    button.addEventListener('click', () => {
      chosen = chosen === tag.name ? null : tag.name
      for (const b of buttons) b.ariaPressed = String(b.textContent === chosen)
      onChange()
    })
    return button
  })
  box.replaceChildren(...buttons)
  return (exercise) => !chosen || exercise.tag === chosen
}

/** An exercise's page, like /exercises/goblet-squat-k7m2x9qf4t. Only the last part identifies it. */
export function exercisePath(name, publicId) {
  const slug = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `/exercises/${slug ? `${slug}-` : ''}${publicId}`
}

export function mediaElement(exercise, media, index) {
  const src = `/api/media/${media.id}`
  const label = `${exercise.name}, ${media.type.startsWith('video/') ? 'video' : 'photo'} ${index + 1}`
  if (media.type.startsWith('video/')) {
    // The wrapper keeps controls added by browser extensions on the video when the layout changes.
    return el('div', { className: 'video' },
      el('video', { src, controls: true, preload: 'metadata', playsInline: true, ariaLabel: label }))
  }
  return el('a', { href: src, target: '_blank' }, el('img', { src, alt: label, loading: 'lazy' }))
}
