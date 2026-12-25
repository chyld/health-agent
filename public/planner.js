// The current plan on /plans, in three steps: choose exercises, put them in groups, and put the groups on days.
// Every change is saved right away. Cards are dragged with pointer events, since the browser's own drag and drop
// is unreliable on phones.

import { $, api, confirmButton, el, tagFilter, tagOf, today, weekdayName, weekdayOf, weekdays } from './common.js'

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`
const without = (list, item) => list.filter((other) => other !== item)
const inOrder = (days) => weekdays.filter((day) => days.includes(day))

/** Moves an item in a list to just before another one, or to the end if before is undefined. */
function reorder(list, item, before) {
  const next = without(list, item)
  next.splice(before === undefined ? next.length : next.indexOf(before), 0, item)
  return next
}

/** Fills in #planner. arrangement is { groups: [{ name, exercise_ids, days }], ungrouped: [ids] }. onSave runs once changes are saved. */
export function createPlanner({ exercises, arrangement, onSave }) {
  const planner = $('#planner')
  const errorBox = $('#planner-error')
  const search = $('#search')
  const byId = new Map(exercises.map((e) => [e.id, e]))

  let { groups, ungrouped } = arrangement
  const picked = new Set() // exercises pressed in step 2, about to go in a group
  let open = null // the index of the group in step 3 whose days are showing

  const isGrouped = (id) => groups.some((group) => group.exercise_ids.includes(id))
  const isChosen = (id) => ungrouped.includes(id) || isGrouped(id)

  // ---- Changing and saving

  let saved = JSON.stringify(arrangement)
  let saving = false

  /** Saves until the server has the latest. Changes made meanwhile go in the next round. */
  async function save() {
    if (saving) return
    saving = true
    try {
      while (JSON.stringify({ groups, ungrouped }) !== saved) {
        const sending = JSON.stringify({ groups, ungrouped })
        await api('PUT', '/groups', { date: today(), ...JSON.parse(sending) })
        saved = sending
      }
    } catch (err) {
      ({ groups, ungrouped } = JSON.parse(saved))
      render()
      errorBox.textContent = `That wasn't saved: ${err.message}`
    } finally {
      saving = false
    }
    onSave()
  }

  /** Shows and saves a change. Exercises no longer in any group go back to the ungrouped ones. */
  function change(next, { focus } = {}) {
    const before = groups.flatMap((group) => group.exercise_ids)
    ;({ groups, ungrouped } = { groups, ungrouped, ...next })
    ungrouped = [...new Set([...ungrouped, ...before])].filter((id) => !isGrouped(id))
    errorBox.textContent = ''
    render()
    if (focus) planner.querySelector(focus)?.focus()
    save()
  }

  const replaceGroup = (index, changes) => groups.map((group, i) => (i === index ? { ...group, ...changes } : group))

  function withNew(groups, ids) {
    let number = 1
    while (groups.some((group) => group.name === `Group ${number}`)) number++
    return [...groups, { name: `Group ${number}`, exercise_ids: ids, days: [] }]
  }

  /** Makes a group with these exercises, ready to be named. */
  function addGroup(ids, from = groups) {
    picked.clear()
    change({ groups: withNew(from, ids) }, { focus: `#plan-groups [data-group="${groups.length}"] input` })
    document.activeElement.select()
  }

  /** Adds exercises to a group. They stay in any others they're in. */
  function addToGroup(index, ids) {
    picked.clear()
    change({ groups: replaceGroup(index, { exercise_ids: [...new Set([...groups[index].exercise_ids, ...ids])] }) })
  }

  const setDays = (index, days, focus) => change({ groups: replaceGroup(index, { days: inOrder(days) }) }, { focus })

  // ---- Dragging

  /**
   * Drags a card onto one of the zones, a selector. In its own zone, home, it can be put in front of another card.
   * drop gets the zone and the card it was put in front of, if any.
   */
  function drag(card, start, { zones, home, drop }) {
    let ghost, zone, before, frame, point = start

    function follow() {
      ghost.style.translate = `${point.clientX - start.clientX}px ${point.clientY - start.clientY}px`
      // Scrolls when held near the top or bottom, to reach what's off the screen.
      if (point.clientY < 90) scrollBy(0, -8)
      else if (point.clientY > innerHeight - 100) scrollBy(0, 8)
      aim()
      frame = requestAnimationFrame(follow)
    }

    const clear = () => planner.querySelectorAll('.over, .before').forEach((node) => node.classList.remove('over', 'before'))

    /** Marks where it would land. */
    function aim() {
      clear()
      before = undefined
      zone = document.elementFromPoint(point.clientX, point.clientY)?.closest(zones)
      zone?.classList.add('over')
      if (!zone || zone !== home) return
      before = [...zone.querySelectorAll('.plan-item:not(.dragging, .ghost)')].find((other) => {
        const box = other.getBoundingClientRect()
        return point.clientY < box.top + box.height / 2
      })
      before?.classList.add('before')
    }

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
      if (event.type === 'pointerup' && zone) drop(zone, before)
    }

    const listeners = [['pointermove', move], ['pointerup', end], ['pointercancel', end]]
    for (const [type, listener] of listeners) addEventListener(type, listener)
  }

  /** Lets a card be dragged. A finger drags by the grip, so that the rest of the card still scrolls the page. */
  function draggable(card, options) {
    card.addEventListener('pointerdown', (event) => {
      if (event.button || event.target.closest('.remove') || (event.pointerType === 'touch' && !event.target.closest('.grip'))) return
      drag(card, event, { ...options, home: options.home && card.closest(options.home) })
    })
  }

  // ---- Pieces

  const dotOf = (exercise) => el('span', { className: `dot tag-${tagOf(exercise)?.color}` })
  const hiddenNote = (exercise) => (exercise.hidden_at ? [el('small', {}, 'Hidden')] : [])
  const removeButton = (label, onclick) => el('button', { type: 'button', className: 'remove', title: 'Remove', ariaLabel: label, onclick }, '×')

  /** The part of a card to drag by. With keys, a function for each arrow key, it also works from the keyboard. */
  function gripFor(content, label, keys) {
    const props = { className: 'grip', title: keys ? 'Drag, or use the arrow keys' : 'Drag' }
    if (!keys) return el('span', props, content)
    const grip = el('button', { ...props, type: 'button', ariaLabel: `Move ${label} with the arrow keys` }, content)
    grip.addEventListener('keydown', (event) => {
      if (!event.key.startsWith('Arrow') || !keys[event.key]) return
      event.preventDefault()
      keys[event.key]()
    })
    return grip
  }

  // ---- Step 1: choose exercises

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
      const button = el('button', { type: 'button', ariaPressed: String(isChosen(id)) }, dotOf(exercise), name)
      // It's only taken out of its groups on purpose, further down.
      button.disabled = isGrouped(id)
      if (button.disabled) button.title = 'Already in a group'
      button.dataset.choice = id
      button.addEventListener('click', () => {
        change({ ungrouped: isChosen(id) ? without(ungrouped, id) : [...ungrouped, id] })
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
    const first = matching().find((e) => !isChosen(e.id))
    if (first) change({ ungrouped: [...ungrouped, first.id] })
    search.select() // ready to type the next one
  })
  $('#done-choosing').addEventListener('click', () => {
    $('#choose').open = false
    $('#grouping').open = true
    $('#grouping summary').focus()
  })

  // ---- Step 2: put them in groups

  /** An exercise in a group, or an ungrouped one if there's no index. Press it to pick it, or drag it to a group. */
  function exerciseCard(id, index) {
    const exercise = byId.get(id)
    const group = groups[index]
    const place = group ? `#plan-groups [data-group="${index}"]` : '#ungrouped'
    const swap = (step) => {
      const ids = group.exercise_ids
      const at = ids.indexOf(id)
      if (!ids[at + step]) return
      change({ groups: replaceGroup(index, { exercise_ids: reorder(ids, id, step < 0 ? ids[at - 1] : ids[at + 2]) }) },
        { focus: `${place} [data-id="${id}"] .grip` })
    }
    const name = el('button', { type: 'button', className: 'name', ariaPressed: String(picked.has(id)) }, exercise.name, ...hiddenNote(exercise))
    name.addEventListener('click', () => {
      if (!picked.delete(id)) picked.add(id)
      render()
      planner.querySelector(`${place} [data-id="${id}"] .name`).focus()
    })
    const remove = group
      ? removeButton(`Take ${exercise.name} out of ${group.name}`, () => change({ groups: replaceGroup(index, { exercise_ids: without(group.exercise_ids, id) }) }))
      : removeButton(`Remove ${exercise.name}`, () => {
        picked.delete(id)
        change({ ungrouped: without(ungrouped, id) })
      })
    const node = el('li', { className: `plan-item ${picked.has(id) ? 'selected' : ''}` },
      gripFor(dotOf(exercise), exercise.name, group && { ArrowUp: () => swap(-1), ArrowDown: () => swap(1) }), name, remove)
    node.dataset.id = id

    draggable(node, {
      zones: '#plan-groups > section, #new-group, #ungrouped',
      home: group && '#plan-groups > section',
      drop(zone, before) {
        const from = groups.map((other) => (other === group ? { ...other, exercise_ids: without(other.exercise_ids, id) } : other))
        if (zone.id === 'ungrouped') return group && change({ groups: from })
        if (zone.id === 'new-group') return addGroup([id], from)
        const to = Number(zone.dataset.group)
        if (to === index) {
          return change({ groups: replaceGroup(index, { exercise_ids: reorder(group.exercise_ids, id, before && Number(before.dataset.id)) }) })
        }
        if (groups[to].exercise_ids.includes(id)) {
          errorBox.textContent = `${exercise.name} is already in ${groups[to].name}`
          return
        }
        change({ groups: from.map((other, i) => (i === to ? { ...other, exercise_ids: [...other.exercise_ids, id] } : other)) })
      },
    })
    return node
  }

  function groupBox(group, index) {
    const name = el('input', { value: group.name, maxLength: 50, ariaLabel: 'Group name', autocomplete: 'off' })
    // Only the steps below are drawn again, or it would interrupt the typing, or the click that ends it.
    name.addEventListener('input', () => {
      if (!name.value.trim()) return
      groups = replaceGroup(index, { name: name.value.trim() })
      renderPicked()
      renderDays()
    })
    name.addEventListener('change', () => {
      name.value = groups[index].name
      save()
    })
    name.addEventListener('keydown', (event) => { if (event.key === 'Enter') name.blur() })

    const drop = () => {
      open = null
      change({ groups: groups.filter((_, i) => i !== index) })
    }
    const remove = group.exercise_ids.length ? confirmButton('×', `Remove ${group.name}`, errorBox, drop) : removeButton(`Remove ${group.name}`, drop)
    remove.classList.add('remove')
    const node = el('section', { className: 'bin', ariaLabel: group.name }, el('div', { className: 'bin-head' }, name, remove),
      el('ul', {}, ...group.exercise_ids.map((id) => exerciseCard(id, index))),
      ...(group.exercise_ids.length ? [] : [el('p', { className: 'hint' }, 'Empty')]))
    node.dataset.group = index
    return node
  }

  function renderPicked() {
    const ids = [...picked]
    $('#picked').hidden = !ids.length
    if (!ids.length) return
    const button = (label, index) => el('button', { type: 'button', onclick: () => (index === undefined ? addGroup(ids) : addToGroup(index, ids)) }, label)
    $('#picked').replaceChildren(el('strong', {}, `Put ${ids.length === 1 ? byId.get(ids[0]).name : `${ids.length} exercises`} in`),
      el('div', { className: 'actions' }, ...groups.map((group, i) => button(group.name, i)), button('New group')))
  }

  function renderGroups() {
    for (const id of picked) if (!isChosen(id)) picked.delete(id)
    const chosen = ungrouped.length + new Set(groups.flatMap((group) => group.exercise_ids)).size
    $('#chosen-count').textContent = chosen ? `${chosen} chosen` : ''
    $('#done-choosing').hidden = !chosen
    $('#none-chosen').hidden = chosen > 0 || groups.length > 0
    $('#group-count').textContent = [groups.length && plural(groups.length, 'group'), ungrouped.length && `${ungrouped.length} not in one`].filter(Boolean).join(', ')
    $('#ungrouped').hidden = !ungrouped.length
    $('#ungrouped ul').replaceChildren(...ungrouped.map((id) => exerciseCard(id)))
    $('#plan-groups').replaceChildren(...groups.map(groupBox),
      el('button', { type: 'button', id: 'new-group', onclick: () => addGroup([...picked]) }, 'New group'))
    renderPicked()
  }

  // ---- Step 3: put the groups on days

  const gripDots = () => el('span', { className: 'grip-dots' })

  /** A group to drag onto a day, or press to pick its days. */
  function groupCard(group, index) {
    const count = group.days.length
    const name = el('button', { type: 'button', className: 'name', ariaExpanded: String(open === index) }, group.name,
      el('small', {}, `${plural(group.exercise_ids.length, 'exercise')}, ${count === 7 ? 'every day' : count ? plural(count, 'day') : 'no days yet'}`))
    name.addEventListener('click', () => {
      open = open === index ? null : index
      renderDays()
      planner.querySelector(`#group-list [data-group="${index}"] .name`).focus()
    })
    const node = el('li', { className: `plan-item ${count ? '' : 'unplaced'} ${open === index ? 'selected' : ''}` }, gripFor(gripDots()), name)
    node.dataset.group = index
    draggable(node, { zones: '#board > section', drop: (zone) => putOnDay(index, zone.dataset.day) })
    return node
  }

  /** Puts a group on a day, taking it off another one if from is given. */
  function putOnDay(index, day, from) {
    const group = groups[index]
    if (group.days.includes(day)) errorBox.textContent = `${group.name} is already on ${weekdayName(day, 'long')}`
    else setDays(index, [...without(group.days, from), day])
  }

  function dayCard(index, day) {
    const group = groups[index]
    const onDay = groups.filter((other) => other.days.includes(day))
    const at = onDay.indexOf(group)
    const grip = (to, i) => `[data-day=${to}] [data-group="${i}"] .grip`
    function swap(step) {
      if (!onDay[at + step]) return
      open = null
      const next = reorder(groups, group, step < 0 ? onDay[at - 1] : onDay[at + 2])
      change({ groups: next }, { focus: grip(day, next.indexOf(group)) })
    }
    /** The next day in that direction that doesn't have it yet. */
    function shift(step) {
      let to = weekdays.indexOf(day) + step
      while (group.days.includes(weekdays[to])) to += step
      if (weekdays[to]) setDays(index, [...without(group.days, day), weekdays[to]], grip(weekdays[to], index))
    }
    const node = el('li', { className: 'plan-item' },
      gripFor(gripDots(), `${group.name} on ${weekdayName(day, 'long')}`,
        { ArrowLeft: () => shift(-1), ArrowRight: () => shift(1), ArrowUp: () => swap(-1), ArrowDown: () => swap(1) }),
      el('div', { className: 'name' }, group.name,
        el('ul', { className: 'inside' }, ...group.exercise_ids.map((id) => el('li', {}, dotOf(byId.get(id)), el('span', {}, byId.get(id).name, ...hiddenNote(byId.get(id))))))),
      removeButton(`Take ${group.name} off ${weekdayName(day, 'long')}`, () => setDays(index, without(group.days, day))))
    node.dataset.group = index
    draggable(node, {
      zones: '#board > section',
      home: '#board > section',
      drop(zone, before) {
        if (zone.dataset.day !== day) return putOnDay(index, zone.dataset.day, day)
        open = null
        change({ groups: reorder(groups, group, before && groups[before.dataset.group]) })
      },
    })
    return node
  }

  function column(day) {
    const indexes = groups.flatMap((group, i) => (group.days.includes(day) ? [i] : []))
    const count = new Set(indexes.flatMap((i) => groups[i].exercise_ids).filter((id) => !byId.get(id).hidden_at)).size
    const isToday = day === weekdayOf(today())
    const node = el('section', { className: `bin ${isToday ? 'today' : ''}`, ariaLabel: `${weekdayName(day, 'long')}${isToday ? ', today' : ''}` },
      el('h3', { className: 'bin-head' }, weekdayName(day, 'short'), el('small', {}, count ? String(count) : 'Rest')),
      el('ul', {}, ...indexes.map((i) => dayCard(i, day))))
    node.dataset.day = day
    return node
  }

  function renderDays() {
    if (!groups[open]) open = null
    $('#group-list').replaceChildren(...groups.map(groupCard))
    $('#no-groups').hidden = groups.length > 0
    $('#days-for').hidden = open === null
    if (open !== null) {
      const index = open
      const { name, days } = groups[index]
      $('#days-for').replaceChildren(el('strong', {}, name), el('div', { className: 'day-buttons', role: 'group', ariaLabel: `Days for ${name}` },
        ...weekdays.map((day) => {
          const on = days.includes(day)
          const button = el('button', { type: 'button', ariaPressed: String(on), ariaLabel: weekdayName(day, 'long') }, weekdayName(day, 'short'))
          button.dataset.pick = day
          button.addEventListener('click', () => setDays(index, on ? without(days, day) : [...days, day], `[data-pick=${day}]`))
          return button
        })))
    }
    $('#board').replaceChildren(...weekdays.map(column))
  }

  // ---- Everything

  function render() {
    renderChoices()
    renderGroups()
    renderDays()
  }

  // Start at the first step with something left to do.
  $('#choose').open = !ungrouped.length && !groups.length
  $('#grouping').open = ungrouped.length > 0
  render()
  planner.hidden = false
}
