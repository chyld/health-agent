// Shared by every page.

export const $ = (selector, root = document) => root.querySelector(selector)

export const kinds = {
  weight_reps: { label: 'Weight + reps', fields: ['weight_lb', 'reps'] },
  reps: { label: 'Reps only', fields: ['reps', 'added_lb'] },
  duration: { label: 'Time', fields: ['minutes', 'seconds'] },
  distance_duration: { label: 'Distance + time', fields: ['distance_miles', 'minutes', 'seconds'] },
}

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

/** Buttons that switch tags on and off in the selected Set of tag ids. */
export function tagToggles(tags, selected, onChange = () => {}) {
  return tags.map((tag) => {
    const on = () => String(selected.has(tag.id))
    const button = el('button', { type: 'button', className: `tag tag-${tag.color}`, ariaPressed: on() }, tag.name)
    button.addEventListener('click', () => {
      if (!selected.delete(tag.id)) selected.add(tag.id)
      button.ariaPressed = on()
      onChange()
    })
    return button
  })
}

export const hasTags = (exercise, selected) => [...selected].every((id) => exercise.tag_ids.includes(id))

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
