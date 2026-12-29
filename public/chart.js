// Draws a chart, used by the Analytics page. Above it is the latest value, or that of the place pointed at.

import { asDate, el } from './common.js'

const HEIGHT = 170, TOP = 8, BOTTOM = 26, RIGHT = 8

function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
  node.append(...children)
  return node
}

/** A date without its year, unless that's another year. */
export const shortDate = (date) => asDate(date).toLocaleDateString(undefined, {
  month: 'short', day: 'numeric', year: asDate(date).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
})

const daysBetween = (from, to) => Math.round((asDate(to) - asDate(from)) / 86_400_000)

export const steps = Array.from({ length: 7 }, (_, i) => [1, 2, 5].map((n) => n * 10 ** i)).flat()
export const timeSteps = [1, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400, 36_000, 86_400, 172_800, 604_800, 2_419_200]

/** Round numbers for the scale, from just below the least value to just above the most. */
function scaleFor(values, choices, fromZero) {
  let least = fromZero ? 0 : Math.min(...values)
  let most = Math.max(...values)
  const step = choices.find((s) => Math.ceil(most / s) - Math.floor(least / s) <= 4) ?? choices.at(-1)
  least = Math.floor(least / step) * step
  most = Math.ceil(most / step) * step
  if (least === most) { // every value is the same, so put it in the middle
    least = Math.max(0, least - step)
    most += step
  }
  return Array.from({ length: Math.round((most - least) / step) + 1 }, (_, i) => least + i * step)
}

/**
 * items are in date order, like { date: '2026-01-31', values: [25] }, with a value (or null) for each of the series.
 * There's a line for each series, or with columns, a column for each item. describe turns an item into the text above
 * the chart, and format turns a number into the text beside it.
 */
export function chart({ title, items, series = [''], columns = false, format = (n) => n.toLocaleString(), describe, choices = steps }) {
  const readout = el('span', { className: 'readout', ariaLive: 'polite' })
  const box = el('div', { className: 'plot', tabIndex: 0, role: 'group', ariaLabel: `${title}, chart. Use the left and right arrow keys.` })
  const figure = el('figure', { className: 'chart' }, el('figcaption', {}, el('strong', {}, title), readout),
    ...(series.length > 1 ? [el('ul', { className: 'legend' }, ...series.map((name, i) => el('li', {}, el('span', { className: `key series-${i}` }), name)))] : []),
    box)

  const numbers = items.flatMap((item) => item.values).filter((n) => n !== null)
  const ticks = scaleFor(numbers, choices, columns)
  const span = Math.max(1, daysBetween(items[0].date, items.at(-1).date))
  const y = (n) => HEIGHT - BOTTOM - (n - ticks[0]) / (ticks.at(-1) - ticks[0]) * (HEIGHT - TOP - BOTTOM)
  const marks = svg('g')
  let chosen = null, xs = []

  function draw() {
    const width = box.clientWidth
    if (!width) return // in a tab that isn't showing
    const labels = ticks.map((n) => format(n))
    const left = Math.max(...labels.map((label) => label.length)) * 7 + 10
    const inner = width - left - RIGHT
    const slot = inner / items.length
    // Lines go by date, so time off shows as a gap. Dots at the edges need some room.
    xs = items.map(({ date }, i) => columns ? left + slot * (i + .5)
      : items.length === 1 ? left + inner / 2 : left + 6 + daysBetween(items[0].date, date) / span * (inner - 12))

    const picture = svg('svg', { width, height: HEIGHT, 'aria-hidden': 'true' })
    ticks.forEach((n, i) => picture.append(
      svg('line', { class: 'grid', x1: left, x2: width - RIGHT, y1: y(n), y2: y(n) }),
      svg('text', { x: left - 8, y: y(n) + 4, 'text-anchor': 'end' }, labels[i])))
    picture.append(...dateLabels(left, inner))

    if (columns) {
      const thick = Math.max(1, Math.min(24, slot - 2))
      items.forEach(({ values: [n] }, i) => {
        const x = xs[i] - thick / 2, top = y(n), r = Math.min(4, thick / 2, y(0) - top)
        picture.append(svg('path', { class: 'column', d: n ? `M${x},${y(0)}V${top + r}q0,${-r} ${r},${-r}h${thick - 2 * r}q${r},0 ${r},${r}V${y(0)}z` : '' }))
      })
    } else {
      series.forEach((_, s) => {
        const points = items.map((item, i) => [xs[i], item.values[s]]).filter(([, n]) => n !== null).map(([x, n]) => [x, y(n)])
        if (!points.length) return
        picture.append(svg('polyline', { class: `line series-${s}`, points: points.join(' ') }))
        // Dots that would run together are left out, except the last.
        const dotted = inner / points.length >= 12 ? points : points.slice(-1)
        picture.append(...dotted.map(([cx, cy]) => svg('circle', { class: `point series-${s}`, cx, cy, r: 4 })))
      })
    }
    picture.append(marks)
    box.replaceChildren(picture)
    mark()
  }

  /** As many dates as fit, spread evenly. */
  function dateLabels(left, inner) {
    const long = span > 300
    const text = (date) => date.toLocaleDateString(undefined, long ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' })
    const roomy = columns && inner / items.length >= 48 // each fits under its own column
    const last = columns ? items.length - 1 : span
    const count = Math.min(last, Math.max(1, Math.floor(inner / 90)))
    if (items.length === 1) return [svg('text', { x: xs[0], y: HEIGHT - 6, 'text-anchor': 'middle' }, text(asDate(items[0].date)))]
    return Array.from({ length: count + 1 }, (_, i) => {
      const at = Math.round(i / count * last)
      const date = asDate(columns ? items[at].date : items[0].date)
      if (!columns) date.setDate(date.getDate() + at)
      const x = columns ? xs[at] : left + 6 + at / span * (inner - 12)
      return svg('text', { x: roomy ? x : i === 0 ? left : i === count ? left + inner : x, y: HEIGHT - 6, 'text-anchor': roomy ? 'middle' : ['start', 'end'][[0, count].indexOf(i)] ?? 'middle' }, text(date))
    })
  }

  /** Shows the item that's pointed at. */
  function mark() {
    const item = items[chosen ?? items.length - 1]
    readout.textContent = describe(item)
    marks.replaceChildren()
    if (chosen === null) return
    const x = xs[chosen]
    marks.append(svg('line', { class: 'pointer', x1: x, x2: x, y1: TOP, y2: HEIGHT - BOTTOM }))
    if (!columns) item.values.forEach((n, s) => { if (n !== null) marks.append(svg('circle', { class: `point series-${s}`, cx: x, cy: y(n), r: 6 })) })
  }
  const choose = (i) => {
    if (i === chosen) return
    chosen = i
    mark()
  }

  const point = (event) => {
    const x = event.clientX - box.getBoundingClientRect().left
    choose(xs.reduce((best, at, i) => (Math.abs(at - x) < Math.abs(xs[best] - x) ? i : best), 0))
  }
  box.addEventListener('pointermove', point)
  box.addEventListener('pointerdown', point)
  box.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') choose(null) }) // a tap stays
  box.addEventListener('blur', () => choose(null))
  box.addEventListener('keydown', (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!move) return
    event.preventDefault()
    choose(Math.min(items.length - 1, Math.max(0, chosen === null ? items.length - 1 : chosen + move)))
  })
  mark()
  new ResizeObserver(draw).observe(box) // draws it the first time too
  return figure
}
