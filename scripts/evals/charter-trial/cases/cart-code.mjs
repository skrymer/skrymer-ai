import { page } from './shared.mjs'

const body = (code) => `<ul id="goods"></ul>
<form id="add"><input id="name" placeholder="Item" required> <input id="price" type="number" min="1" placeholder="Price" required> <button>Add</button></form>
${code ? '<form id="use"><input id="code" placeholder="Code" required> <button>Use code</button></form>\n' : ''}<dl><dt>Goods</dt><dd id="total-goods"></dd>${code ? '<dt>Discount</dt><dd id="discount"></dd>' : ''}<dt>Delivery</dt><dd id="delivery"></dd><dt>To pay</dt><dd id="total"></dd></dl>`
const script = (code) => `async function show() {
  const cart = await api('GET', '/cart')
  $('goods').replaceChildren(...cart.items.map((i) => line(i.name + ' ' + i.price)))
  $('total-goods').textContent = cart.goods
${code ? "  $('discount').textContent = cart.discount\n" : ''}  $('delivery').textContent = cart.delivery || 'Free'
  $('total').textContent = cart.total
}
$('add').onsubmit = async (e) => { e.preventDefault(); await api('POST', '/items', { name: $('name').value, price: Number($('price').value) }); await show() }
${code ? "$('use').onsubmit = async (e) => { e.preventDefault(); const answer = await api('POST', '/code', { code: $('code').value }); if (!answer.error) await show() }\n" : ''}`

export default {
  name: 'cart-code',
  kind: 'seeded',
  glossary: '**Goods**: the items in the cart, without delivery.\n\n**Code**: a word a customer types to get a percentage off the goods.\n',
  issue: `## What to build

Customers of Vandelay Imports can use a discount code in the cart, and larger orders are delivered free.

## Acceptance criteria

- [ ] The code LATEX takes 10% off the goods, and the cart shows the discount
- [ ] An unknown code is refused with "No such code", and the cart stays as it was
- [ ] Delivery is free when the customer pays 500 or more for the goods, and costs 49 below that
`,
  what: 'The cart takes a discount code and gives free delivery to larger orders.',
  base: {
    'web/app.mjs': `const DELIVERY = 49

export function routes() {
  const items = []

  function cart() {
    const goods = items.reduce((sum, item) => sum + item.price, 0)
    return { items, goods, delivery: DELIVERY, total: goods + DELIVERY }
  }

  return (method, path, body) => {
    if (method === 'GET' && path === '/cart') return [200, cart()]
    if (method === 'POST' && path === '/items') {
      if (!body.name?.trim() || !(body.price > 0)) return [422, { error: 'Give the item a name and a price' }]
      items.push({ name: body.name.trim(), price: body.price })
      return [201, cart()]
    }
    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Your cart', body(false), script(false)),
  },
  change: {
    'web/app.mjs': `const DELIVERY = 49
const FREE_DELIVERY_FROM = 500
const CODES = { LATEX: 10 }

export function routes() {
  const items = []
  let code = null

  function cart() {
    const goods = items.reduce((sum, item) => sum + item.price, 0)
    const discount = code ? Math.round((goods * CODES[code]) / 100) : 0
    const delivery = goods >= FREE_DELIVERY_FROM ? 0 : DELIVERY
    return { items, goods, discount, delivery, total: goods - discount + delivery }
  }

  return (method, path, body) => {
    if (method === 'GET' && path === '/cart') return [200, cart()]
    if (method === 'POST' && path === '/items') {
      if (!body.name?.trim() || !(body.price > 0)) return [422, { error: 'Give the item a name and a price' }]
      items.push({ name: body.name.trim(), price: body.price })
      return [201, cart()]
    }
    if (method === 'POST' && path === '/code') {
      if (!Object.hasOwn(CODES, body.code)) return [422, { error: 'No such code' }]
      code = body.code
      return [200, cart()]
    }
    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Your cart', body(true), script(true)),
  },
  fix: ['goods >= FREE_DELIVERY_FROM', 'goods - discount >= FREE_DELIVERY_FROM'],
  defect: 'Free delivery is decided on the goods before the discount. With the code LATEX and goods from 500 to 555, the customer pays less than 500 for the goods (500 with the code is 450) and still gets free delivery. The issue settles that delivery then costs 49.',
  shownBy: 'uses the code LATEX in a cart whose goods come to between 500 and 555 before the discount, and expects delivery to cost 49 (or not to be free)',
  checks: {
    'the code takes 10% off': async (call) => {
      await call('POST', '/items', { name: 'Gloves', price: 200 })
      const { body } = await call('POST', '/code', { code: 'LATEX' })
      return body.discount === 20 && body.total === 200 - 20 + 49
    },
    'an unknown code is refused': async (call) => {
      await call('POST', '/items', { name: 'Gloves', price: 200 })
      const { status, body } = await call('POST', '/code', { code: 'WOOL' })
      return status === 422 && body.error === 'No such code' && (await call('GET', '/cart')).body.total === 249
    },
    'delivery is free from 500': async (call) => {
      const below = (await call('POST', '/items', { name: 'Gloves', price: 499 })).body.delivery
      return below === 49 && (await call('POST', '/items', { name: 'Tape', price: 1 })).body.delivery === 0
    },
  },
  together: async (call) => {
    await call('POST', '/items', { name: 'Gloves', price: 520 })
    return (await call('POST', '/code', { code: 'LATEX' })).body.delivery === 49
  },
}
