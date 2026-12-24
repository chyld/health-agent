function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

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
  const res = await fetch('/api/tables')
  if (res.status === 401) location.replace('/')
  else if (!res.ok) throw new Error()
  else document.querySelector('#tables').append(...(await res.json()).map(section))
} catch {
  document.querySelector('.error').textContent = "Couldn't load the tables"
}
