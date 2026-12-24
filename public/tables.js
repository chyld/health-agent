import { $, api, el } from './common.js'
import './topbar.js'

function cell(value) {
  if (value === null) return el('td', { className: 'null' }, 'NULL')
  return el('td', { className: typeof value === 'number' ? 'number' : '' }, String(value))
}

function section({ name, columns, rows, total }) {
  const count = rows.length < total ? `newest ${rows.length} of ${total} rows` : `${total} ${total === 1 ? 'row' : 'rows'}`
  const head = el('tr', {}, ...columns.map((c) => el('th', { scope: 'col' }, c.name, el('small', {}, c.type))))
  const body = rows.map((row) => el('tr', {}, ...columns.map((c) => cell(row[c.name]))))
  const table = el('table', {}, el('thead', {}, head), el('tbody', {}, ...body))
  return el('section', {},
    el('h2', {}, `${name} (${count})`),
    // Focusable so the keyboard can scroll it sideways.
    el('div', { className: 'table-scroll', tabIndex: 0, role: 'region', ariaLabel: `${name} table` }, table))
}

try {
  $('#tables').append(...(await api('GET', '/tables')).map(section))
} catch (err) {
  $('.error').textContent = err.message
}
