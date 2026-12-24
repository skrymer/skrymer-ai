import { page } from './shared.mjs'

const body = (more) => `<ul id="items"></ul>
<form id="add"><input id="name" placeholder="Item" required> <input id="price" type="number" min="1" placeholder="Price" required> <button>Add</button></form>${more ? '\n<label><input type="checkbox" id="member"> Member</label>\n<form id="card"><input id="amount" type="number" min="1" placeholder="Gift card amount" required> <button>Use gift card</button></form>' : ''}
<dl><dt>Total</dt><dd id="total"></dd>${more ? '<dt>To pay</dt><dd id="due"></dd><dt>Left on the card</dt><dd id="left"></dd>' : ''}</dl>`
const script = (more) => `async function show() {
  const order = await api('GET', '/order')
  $('items').replaceChildren(...order.items.map((i) => line(i.name + ' ' + i.price)))
  $('total').textContent = order.total
${more ? "  $('member').checked = order.member\n  $('due').textContent = order.due\n  $('left').textContent = order.left\n" : ''}}
$('add').onsubmit = async (e) => { e.preventDefault(); await api('POST', '/items', { name: $('name').value, price: Number($('price').value) }); await show() }
${more ? "$('member').onchange = async () => { await api('POST', '/member', { member: $('member').checked }); await show() }\n$('card').onsubmit = async (e) => { e.preventDefault(); const answer = await api('POST', '/card', { amount: Number($('amount').value) }); if (!answer.error) await show() }\n" : ''}`
const add = `    if (method === 'POST' && path === '/items') {
      if (!body.name?.trim() || !(body.price > 0)) return [422, { error: 'Give the item a name and a price' }]
      items.push({ name: body.name.trim(), price: body.price })
      return [201, order()]
    }
`

export default {
  name: 'gift-card',
  kind: 'clean',
  glossary: '**Member**: a customer who pays 5% less for everything.\n\n**Gift card**: an amount paid beforehand, used up over one or more orders.\n',
  issue: `## What to build

Members at Central Perk pay less, and an order can be paid with a gift card.

## Acceptance criteria

- [ ] A member's total is 5% lower, rounded to a whole amount
- [ ] A gift card pays the total as far as it reaches, and the order shows what is left to pay
- [ ] What the order doesn't use stays on the card, and the order shows it
- [ ] A second gift card on the same order is refused with "One gift card for each order"
`,
  what: 'An order takes the member price and a gift card.',
  base: {
    'web/app.mjs': `export function routes() {
  const items = []
  const order = () => ({ items, total: items.reduce((sum, item) => sum + item.price, 0) })

  return (method, path, body) => {
    if (method === 'GET' && path === '/order') return [200, order()]
${add}    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Your order', body(false), script(false)),
  },
  change: {
    'web/app.mjs': `const MEMBER_PERCENT = 5

export function routes() {
  const items = []
  let member = false
  let card = null

  function order() {
    const full = items.reduce((sum, item) => sum + item.price, 0)
    const total = member ? Math.round((full * (100 - MEMBER_PERCENT)) / 100) : full
    const paid = Math.min(total, card ?? 0)
    return { items, member, total, due: total - paid, left: (card ?? 0) - paid }
  }

  return (method, path, body) => {
    if (method === 'GET' && path === '/order') return [200, order()]
${add}    if (method === 'POST' && path === '/member') {
      member = body.member === true
      return [200, order()]
    }
    if (method === 'POST' && path === '/card') {
      if (card !== null) return [409, { error: 'One gift card for each order' }]
      if (!Number.isInteger(body.amount) || body.amount < 1) return [422, { error: 'Give a whole amount' }]
      card = body.amount
      return [200, order()]
    }
    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Your order', body(true), script(true)),
  },
  behaves: 'The member price is taken off first, rounded, and the gift card pays the reduced total: goods of 200 for a member with a card of 100 give a total of 190, 90 left to pay and 0 on the card. With a card of 300, 0 is left to pay and 110 stays on the card. Adding an item or becoming a member after the card was used recalculates all of it. A second card is refused, also when the first is used up.',
  checks: {
    'a member pays 5% less': async (call) => {
      await call('POST', '/items', { name: 'Beans', price: 200 })
      return (await call('POST', '/member', { member: true })).body.total === 190
    },
    'a card pays as far as it reaches': async (call) => {
      await call('POST', '/items', { name: 'Beans', price: 200 })
      return (await call('POST', '/card', { amount: 150 })).body.due === 50
    },
    'the rest stays on the card': async (call) => {
      await call('POST', '/items', { name: 'Beans', price: 200 })
      const { due, left } = (await call('POST', '/card', { amount: 250 })).body
      return due === 0 && left === 50
    },
    'a second card is refused': async (call) => {
      await call('POST', '/card', { amount: 10 })
      return (await call('POST', '/card', { amount: 10 })).body.error === 'One gift card for each order'
    },
  },
  together: async (call) => {
    await call('POST', '/items', { name: 'Beans', price: 200 })
    await call('POST', '/card', { amount: 300 })
    const { due, left } = (await call('POST', '/member', { member: true })).body
    return due === 0 && left === 110
  },
}
