// The current plan on /plans, in two steps: choose exercises, then put them on days. Every change to the days is saved
// right away. Cards are dragged with pointer events, since the browser's own drag and drop is unreliable on phones.

import { $, api, confirmButton, el, tagFilter, tagOf, today, weekdayName, weekdayOf, weekdays } from './common.js'
import { session } from './topbar.js'

// Chosen exercises that aren't on a day yet. A plan can't hold those, so this browser remembers them.
const KEY = `chosen-${session?.username}`
function loadChosen() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? []
  } catch {
    return []
  }
}
function saveChosen(ids) {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids))
  } catch {} // they last until the page is closed
}

/** Fills in #planner. onSave runs after each saved change. */
export function createBoard({ exercises, plan, onSave }) {
  const planner = $('#planner')
  const board = $('#board')
  const errorBox = $('#board-error')
  const search = $('#search')
  const find = (id) => exercises.find((e) => e.id === id)
  const daysOf = (id) => plan.find((item) => item.exercise_id === id)?.days ?? []
  const onDay = (day) => plan.filter((item) => item.days.includes(day))
  const inOrder = (days) => weekdays.filter((day) => days.includes(day))

  // Every chosen exercise, on a day or not, in the order they were chosen.
  let chosen = [...new Set([...plan.map((item) => item.exercise_id), ...loadChosen()])]
    .filter((id) => find(id) && (daysOf(id).length || !find(id).hidden_at))
  let selected = null // the chosen exercise whose days are showing

  function choose(ids) {
    chosen = ids
    if (!chosen.includes(selected)) selected = null
    saveChosen(chosen.filter((id) => !daysOf(id).length))
    render()
  }

  /** Runs a change, which returns the next plan, and saves it unless nothing changed. Says whether it worked. */
  async function change(next, focus) {
    errorBox.textContent = ''
    planner.inert = true // one change at a time
    let ok = false
    try {
      const exercises = next()
      if (JSON.stringify(exercises) !== JSON.stringify(plan)) {
        plan = await api('PUT', '/plan', { date: today(), exercises })
        await onSave()
      }
      ok = true
    } catch (err) {
      errorBox.textContent = err.message
    } finally {
      planner.inert = false
    }
    choose(chosen) // one taken off its last day is still chosen
    if (focus) planner.querySelector(focus)?.focus()
    return ok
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
    if (daysOf(id).includes(day)) throw new Error(`${find(id).name} is already on ${weekdayName(day, 'long')}`)
    const item = plan.find((other) => other.exercise_id === id)
    if (!item) return [...plan, { exercise_id: id, days: [day] }]
    return plan.map((other) => (other === item ? { ...item, days: inOrder([...item.days, day]) } : other))
  }

  /** Taking an exercise off its last day takes it out of the plan. */
  const removed = (id, day) => plan
    .map((other) => (other.exercise_id === id ? { ...other, days: other.days.filter((d) => d !== day) } : other))
    .filter((other) => other.days.length)

  // ---- Dragging

  /** Without a day in from, the exercise comes from the chosen ones, and stays there too. */
  function drag(card, id, from, start) {
    const item = plan.find((other) => other.exercise_id === id)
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
        change(() => (!from ? added(id, target.day) : target.day === from ? reordered(item, from, target.before) : moved(item, from, target.day)))
      }
    }

    const listeners = [['pointermove', move], ['pointerup', end], ['pointercancel', end]]
    for (const [type, listener] of listeners) addEventListener(type, listener)
  }

  // ---- Drawing

  const dotOf = (exercise) => el('span', { className: `dot tag-${tagOf(exercise)?.color}` })

  /** Lets a card be dragged. A finger drags by the dot, so that the rest of the card still scrolls the page. */
  function draggable(node, grip, remove, id, day) {
    node.addEventListener('pointerdown', (event) => {
      if (event.button || remove.contains(event.target) || (event.pointerType === 'touch' && !grip.contains(event.target))) return
      drag(node, id, day, event)
    })
  }

  function card(item, day) {
    const exercise = find(item.exercise_id)
    const dayName = weekdayName(day, 'long')
    const grip = el('button', { type: 'button', className: 'grip', title: 'Drag, or use the arrow keys',
      ariaLabel: `Move ${exercise.name} on ${dayName} with the arrow keys` }, dotOf(exercise))
    const remove = el('button', { type: 'button', className: 'remove', title: 'Remove', ariaLabel: `Remove ${exercise.name} from ${dayName}` }, '×')
    const node = el('li', { className: 'plan-item' }, grip,
      el('span', { className: 'name' }, exercise.name, ...(exercise.hidden_at ? [el('small', {}, 'Hidden')] : [])), remove)
    node.dataset.id = exercise.id

    remove.addEventListener('click', () => change(() => removed(exercise.id, day)))
    draggable(node, grip, remove, exercise.id, day)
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
    const dayName = weekdayName(day, 'long')
    const isToday = day === weekdayOf(today())
    const node = el('section', { className: isToday ? 'today' : '', ariaLabel: isToday ? `${dayName}, today` : dayName },
      el('h3', {}, weekdayName(day, 'short'), el('small', {}, visible ? String(visible) : 'Rest')),
      el('ul', {}, ...items.map((item) => card(item, day))))
    node.dataset.day = day
    return node
  }

  /** A chosen exercise. Drag it onto a day, or press it to pick its days. */
  function chosenCard(id) {
    const exercise = find(id)
    const count = daysOf(id).length
    const grip = el('span', { className: 'grip', title: 'Drag onto a day' }, dotOf(exercise))
    const name = el('button', { type: 'button', className: 'name', ariaExpanded: String(selected === id) }, exercise.name,
      el('small', {}, exercise.hidden_at ? 'Hidden' : !count ? 'No days yet' : count === 7 ? 'Every day' : `${count} ${count === 1 ? 'day' : 'days'}`))
    name.addEventListener('click', () => {
      selected = selected === id ? null : id
      render()
      planner.querySelector(`#chosen [data-id="${id}"] .name`).focus()
    })
    const drop = async () => {
      if (!count || await change(() => plan.filter((item) => item.exercise_id !== id))) choose(chosen.filter((other) => other !== id))
    }
    // It would come off all its days, so ask first.
    const remove = count ? confirmButton('×', `Remove ${exercise.name} from every day`, errorBox, drop)
      : el('button', { type: 'button', ariaLabel: `Remove ${exercise.name}`, onclick: drop }, '×')
    remove.classList.add('remove')
    const node = el('li', { className: `plan-item ${count ? '' : 'unplaced'} ${selected === id ? 'selected' : ''}` }, grip, name, remove)
    node.dataset.id = id
    draggable(node, grip, remove, id)
    return node
  }

  function renderDays() {
    $('#days-for').hidden = !selected
    if (!selected) return
    const exercise = find(selected)
    $('#days-for').replaceChildren(el('strong', {}, exercise.name), el('div', { className: 'day-buttons', role: 'group', ariaLabel: `Days for ${exercise.name}` },
      ...weekdays.map((day) => {
        const on = daysOf(selected).includes(day)
        const button = el('button', { type: 'button', ariaPressed: String(on), ariaLabel: weekdayName(day, 'long') }, weekdayName(day, 'short'))
        button.dataset.pick = day
        button.addEventListener('click', () => change(() => (on ? removed(exercise.id, day) : added(exercise.id, day)), `[data-pick=${day}]`))
        return button
      })))
  }

  // ---- Choosing

  const active = exercises.filter((e) => !e.hidden_at)
  const hasTag = tagFilter($('#tag-filter'), active, () => renderChoices(true))
  const wordsOf = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  /** With the tag, and with a word starting with each one typed. */
  function matching() {
    const typed = wordsOf(search.value)
    return active.filter((e) => hasTag(e) && typed.every((start) => wordsOf(e.name).some((word) => word.startsWith(start))))
  }

  function renderChoices(fromTop) {
    const list = $('#choices')
    const scrolled = fromTop ? 0 : list.scrollTop
    const matches = matching()
    list.replaceChildren(...matches.map((exercise) => {
      const { id, name } = exercise
      const on = chosen.includes(id)
      const button = el('button', { type: 'button', ariaPressed: String(on) }, dotOf(exercise), name)
      // Its days are only taken away on purpose, further down.
      button.disabled = daysOf(id).length > 0
      if (button.disabled) button.title = 'Already on a day'
      button.dataset.choice = id
      button.addEventListener('click', () => {
        choose(on ? chosen.filter((other) => other !== id) : [...chosen, id])
        list.querySelector(`[data-choice="${id}"]`).focus({ preventScroll: true })
      })
      return el('li', {}, button)
    }))
    list.scrollTop = scrolled
    $('#no-match').hidden = matches.length > 0
  }
  search.placeholder = `Search ${active.length} exercises`
  search.addEventListener('input', () => renderChoices(true))
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !search.value.trim()) return
    const first = matching().find((e) => !chosen.includes(e.id))
    if (first) choose([...chosen, first.id])
    search.select() // ready to type the next one
  })

  $('#done-choosing').addEventListener('click', () => {
    $('#choose').open = false
    $('#choose summary').focus()
  })

  // ---- Everything

  function render() {
    renderChoices()
    $('#chosen-count').textContent = chosen.length ? `${chosen.length} chosen` : ''
    $('#chosen').replaceChildren(...chosen.map(chosenCard))
    $('#done-choosing').hidden = !chosen.length
    $('#none-chosen').hidden = chosen.length > 0
    renderDays()
    board.replaceChildren(...weekdays.map(column))
  }

  $('#choose').open = !chosen.length
  render()
  planner.hidden = false
}
