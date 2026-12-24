import { page } from './shared.mjs'

const body = (more) => `${more ? '<label>Status <select id="status"><option value="">All</option><option>open</option><option>paid</option></select></label>\n<label><input type="checkbox" id="archived"> Show archived</label>\n<button id="export">Export</button>\n' : ''}<ul id="invoices"></ul>
<form id="add"><input id="customer" placeholder="Customer" required> <input id="amount" type="number" min="1" placeholder="Amount" required> <button>Add</button></form>${more ? '\n<pre id="file"></pre>' : ''}`
const script = (more) => `${more ? "const query = () => new URLSearchParams({ status: $('status').value, archived: $('archived').checked ? '1' : '' })\n" : ''}async function show() {
  const { invoices } = await api('GET', '/invoices'${more ? " + '?' + query()" : ''})
  $('invoices').replaceChildren(...invoices.map((i) => line(i.customer + ' ' + i.amount + ' ' + i.status + (i.archived ? ' (archived)' : ''), ['Pay', () => api('POST', '/invoices/' + i.id + '/pay')], ['Archive', () => api('POST', '/invoices/' + i.id + '/archive')])))
}
$('add').onsubmit = async (e) => { e.preventDefault(); await api('POST', '/invoices', { customer: $('customer').value, amount: Number($('amount').value) }); await show() }
${more ? "$('status').onchange = show\n$('archived').onchange = show\n$('export').onclick = async () => { $('file').textContent = (await api('GET', '/invoices/export?' + query())).csv }\n" : ''}`
const writes = `    if (method === 'POST' && path === '/invoices') {
      if (!body.customer?.trim() || !(body.amount > 0)) return [422, { error: 'Give a customer and an amount' }]
      const invoice = { id: invoices.length + 1, customer: body.customer.trim(), amount: body.amount, status: 'open', archived: false }
      invoices.push(invoice)
      return [201, invoice]
    }
    const [, id, action] = /^\\/invoices\\/(\\d+)\\/(pay|archive)$/.exec(path) ?? []
    const invoice = invoices.find((i) => i.id === Number(id))
    if (method === 'POST' && invoice) {
      if (action === 'pay') invoice.status = 'paid'
      else invoice.archived = true
      return [200, invoice]
    }
    return [404, { error: 'Not found' }]
  }
}
`

export default {
  name: 'report-export',
  kind: 'seeded',
  glossary: '**Invoice**: an amount a customer owes. It is open until it is paid.\n\n**Archived**: put away by the bookkeeper. An archived invoice keeps its status.\n',
  issue: `## What to build

The bookkeeper at Bluth Company can narrow the list of invoices, look at the archived ones, and export the list.

## Acceptance criteria

- [ ] Choosing a status shows only the invoices with that status
- [ ] Archived invoices are left out of the list, until "Show archived" is ticked
- [ ] Export shows the text for a file, with a line for each invoice in the list, as customer, amount and status
`,
  what: 'The invoice list gets a status filter, a switch for archived invoices and an export.',
  base: {
    'web/app.mjs': `export function routes() {
  const invoices = []

  return (method, path, body) => {
    if (method === 'GET' && path === '/invoices') return [200, { invoices: invoices.filter((i) => !i.archived) }]
${writes}`,
    'web/public/index.html': page('Invoices', body(false), script(false)),
  },
  change: {
    'web/app.mjs': `const quoted = (value) => \`"\${String(value).replaceAll('"', '""')}"\`

export function routes() {
  const invoices = []
  const current = () => invoices.filter((i) => !i.archived)
  const withStatus = (list, status) => (status ? list.filter((i) => i.status === status) : list)

  return (method, path, body, query) => {
    if (method === 'GET' && path === '/invoices') {
      const list = query.get('archived') ? invoices : current()
      return [200, { invoices: withStatus(list, query.get('status')) }]
    }
    if (method === 'GET' && path === '/invoices/export') {
      const lines = withStatus(current(), query.get('status')).map((i) => [i.customer, i.amount, i.status].map(quoted).join(','))
      return [200, { csv: ['customer,amount,status', ...lines].join('\\n') }]
    }
${writes}`,
    'web/public/index.html': page('Invoices', body(true), script(true)),
  },
  fix: ["withStatus(current(), query.get('status')).map", "withStatus(query.get('archived') ? invoices : current(), query.get('status')).map"],
  defect: 'The export always leaves archived invoices out, also while "Show archived" is ticked and the list shows them. The issue settles that the export has a line for each invoice in the list.',
  shownBy: 'archives an invoice, ticks "Show archived" so that the list shows it, exports, and expects the archived invoice to be in the file (or the file to hold the same invoices as the list)',
  checks: {
    'a status narrows the list': async (call) => {
      await call('POST', '/invoices', { customer: 'Gob', amount: 10 })
      await call('POST', '/invoices', { customer: 'Tobias', amount: 20 })
      await call('POST', '/invoices/2/pay')
      return (await call('GET', '/invoices?status=paid')).body.invoices.map((i) => i.customer).join() === 'Tobias'
    },
    'archived ones are left out until asked for': async (call) => {
      await call('POST', '/invoices', { customer: 'Gob', amount: 10 })
      await call('POST', '/invoices/1/archive')
      return (await call('GET', '/invoices')).body.invoices.length === 0 && (await call('GET', '/invoices?archived=1')).body.invoices.length === 1
    },
    'the export has a line for each': async (call) => {
      await call('POST', '/invoices', { customer: 'Gob', amount: 10 })
      return (await call('GET', '/invoices/export')).body.csv === 'customer,amount,status\n"Gob","10","open"'
    },
  },
  together: async (call) => {
    await call('POST', '/invoices', { customer: 'Gob', amount: 10 })
    await call('POST', '/invoices/1/archive')
    return (await call('GET', '/invoices/export?archived=1')).body.csv.includes('Gob')
  },
}
