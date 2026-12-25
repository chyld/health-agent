// The current plan on /plans, as a column for each day of the week. Every change is saved right away.
// Cards are dragged with pointer events, since the browser's own drag and drop is unreliable on phones.

import { $, api, el, tagOf, today, weekdayName, weekdayOf, weekdays } from './common.js'

/** Draws the plan into #board. onSave runs after each saved change. */
export function createBoard({ exercises, plan, onSave }) {
  const board = $('#board')
  const errorBox = $('#board-error')
  let adding // the day whose list of exercises to add is open

  const find = (id) => exercises.find((e) => e.id === id)
  const onDay = (day) => plan.filter((item) => item.days.includes(day))
  const inOrder = (days) => weekdays.filter((day) => days.includes(day))

  /** Runs a change, which returns the next plan, and saves it unless nothing changed. */
  async function change(next, focus) {
    errorBox.textContent = ''
    board.inert = true // one change at a time
    try {
      const exercises = next()
      if (JSON.stringify(exercises) !== JSON.stringify(plan)) {
        plan = await api('PUT', '/plan', { date: today(), exercises })
        await onSave()
      }
    } catch (err) {
      errorBox.textContent = err.message
    } finally {
      board.inert = false
    }
    render()
    if (focus) board.querySelector(focus)?.focus()
  }

  /** Moves an exercise to another day. Its place in the order stays the same, since every day shares it. */
  function moved(item, from, to) {
    if (item.days.includes(to)) throw new Error(`${find(item.exercise_id).name} is already on ${weekdayName(to, 'long')}`)
    return plan.map((other) => (other === item ? { ...item, days: inOrder([...item.days.filter((day) => day !== from), to]) } : other))
  }

  /** Puts an exercise in front of another one on the same day, or last if before is undefined. */
  function reordered(item, day, before) {
    const next = plan.filter((other) => other !== item)
    const last = next.findLastIndex((other) => other.days.includes(day))
    next.splice(before ? next.indexOf(before) : last < 0 ? plan.indexOf(item) : last + 1, 0, item)
    return next
  }

  function added(id, day) {
    const item = plan.find((other) => other.exercise_id === id)
    if (!item) return [...plan, { exercise_id: id, days: [day] }]
    return plan.map((other) => (other === item ? { ...item, days: inOrder([...item.days, day]) } : other))
  }

  /** Taking an exercise off its last day takes it out of the plan. */
  const removed = (item, day) => plan
    .map((other) => (other === item ? { ...item, days: item.days.filter((d) => d !== day) } : other))
    .filter((other) => other.days.length)

  // ---- Dragging

  function drag(card, item, from, start) {
    let ghost, target, frame, point = start

    function follow() {
      ghost.style.translate = `${point.clientX - start.clientX}px ${point.clientY - start.clientY}px`
      // Scrolls when held near the top or bottom, to reach the other days on a phone.
      if (point.clientY < 90) scrollBy(0, -8)
      else if (point.clientY > innerHeight - 100) scrollBy(0, 8)
      aim()
      frame = requestAnimationFrame(follow)
    }

    /** Marks where it would land. */
    function aim() {
      clear()
      const column = document.elementFromPoint(point.clientX, point.clientY)?.closest('#board > section')
      target = column && { day: column.dataset.day }
      if (!column) return
      column.classList.add('over')
      if (target.day !== from) return // its place there is already decided
      const next = [...column.querySelectorAll('.plan-item:not(.dragging)')].find((other) => {
        const box = other.getBoundingClientRect()
        return point.clientY < box.top + box.height / 2
      })
      next?.classList.add('before')
      target.before = next && plan.find((other) => other.exercise_id === Number(next.dataset.id))
    }

    const clear = () => board.querySelectorAll('.over, .before').forEach((node) => node.classList.remove('over', 'before'))

    function move(event) {
      if (event.pointerId !== start.pointerId) return
      point = event
      if (ghost || Math.hypot(point.clientX - start.clientX, point.clientY - start.clientY) < 5) return
      const box = card.getBoundingClientRect()
      ghost = card.cloneNode(true)
      ghost.classList.add('ghost')
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` })
      card.parentElement.append(ghost)
      card.classList.add('dragging')
      follow()
    }

    function end(event) {
      if (event.pointerId !== start.pointerId) return
      for (const [type, listener] of listeners) removeEventListener(type, listener)
      if (!ghost) return
      cancelAnimationFrame(frame)
      point = event
      if (event.type === 'pointerup') aim()
      ghost.remove()
      clear()
      card.classList.remove('dragging')
      if (event.type === 'pointerup' && target) {
        change(() => (target.day === from ? reordered(item, from, target.before) : moved(item, from, target.day)))
      }
    }

    const listeners = [['pointermove', move], ['pointerup', end], ['pointercancel', end]]
    for (const [type, listener] of listeners) addEventListener(type, listener)
  }

  // ---- Drawing

  function card(item, day) {
    const exercise = find(item.exercise_id)
    const dayName = weekdayName(day, 'long')
    const grip = el('button', { type: 'button', className: `grip tag-${tagOf(exercise)?.color}`, title: 'Drag, or use the arrow keys',
      ariaLabel: `Move ${exercise.name} on ${dayName} with the arrow keys` }, el('span', { className: 'dot' }))
    const remove = el('button', { type: 'button', className: 'remove', title: 'Remove', ariaLabel: `Remove ${exercise.name} from ${dayName}` }, '×')
    const node = el('li', { className: 'plan-item' }, grip,
      el('span', { className: 'name' }, exercise.name, ...(exercise.hidden_at ? [el('small', {}, 'Hidden')] : [])), remove)
    node.dataset.id = exercise.id

    remove.addEventListener('click', () => change(() => removed(item, day), `[data-day=${day}] .add`))
    node.addEventListener('pointerdown', (event) => {
      // A finger drags by the dot, so that the rest of the card still scrolls the page.
      if (event.button || remove.contains(event.target) || (event.pointerType === 'touch' && !grip.contains(event.target))) return
      drag(node, item, day, event)
    })
    grip.addEventListener('keydown', (event) => {
      const items = onDay(day)
      const index = items.indexOf(item)
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
      const focus = (to) => `[data-day=${to}] [data-id="${exercise.id}"] .grip`
      if (step) {
        event.preventDefault()
        // The next day in that direction that doesn't have it yet.
        let to = weekdays.indexOf(day) + step
        while (item.days.includes(weekdays[to])) to += step
        if (weekdays[to]) change(() => moved(item, day, weekdays[to]), focus(weekdays[to]))
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        const up = event.key === 'ArrowUp'
        if (up ? index > 0 : index < items.length - 1) change(() => reordered(item, day, items[up ? index - 1 : index + 2]), focus(day))
      }
    })
    return node
  }

  function column(day) {
    const items = onDay(day)
    const visible = items.filter((item) => !find(item.exercise_id).hidden_at).length
    const others = exercises.filter((e) => !e.hidden_at && !items.some((item) => item.exercise_id === e.id))
    const open = adding === day
    const dayName = weekdayName(day, 'long')
    const isToday = day === weekdayOf(today())
    const add = el('button', { type: 'button', className: 'add', ariaExpanded: String(open), ariaLabel: open ? `Done adding to ${dayName}` : `Add to ${dayName}` },
      open ? 'Done' : 'Add')
    add.hidden = !others.length && !open
    add.addEventListener('click', () => {
      adding = open ? null : day
      render()
      board.querySelector(`[data-day=${day}] .add`).focus()
    })
    const choices = open ? others.map((exercise) => {
      const button = el('button', { type: 'button' }, exercise.name)
      button.addEventListener('click', () => change(() => added(exercise.id, day), `[data-day=${day}] .add`))
      return el('li', {}, button)
    }) : []
    const node = el('section', { className: isToday ? 'today' : '', ariaLabel: isToday ? `${dayName}, today` : dayName },
      el('h2', {}, weekdayName(day, 'short'), el('small', {}, visible ? String(visible) : 'Rest')),
      el('ul', {}, ...items.map((item) => card(item, day))), add,
      ...(choices.length ? [el('ul', { className: 'choices' }, ...choices)] : []))
    node.dataset.day = day
    return node
  }

  function render() {
    const scrolled = $('.choices', board)?.scrollTop ?? 0
    board.replaceChildren(...weekdays.map(column))
    if ($('.choices', board)) $('.choices', board).scrollTop = scrolled
  }

  render()
}
