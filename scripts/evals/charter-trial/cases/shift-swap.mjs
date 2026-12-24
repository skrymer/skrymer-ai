import { page } from './shared.mjs'

const body = `<ul id="shifts"></ul>
<form id="add"><input id="worker" placeholder="Worker" required> <input id="day" type="number" min="1" max="31" placeholder="Day" required> <button>Add shift</button></form>`
const script = (more) => `async function show() {
  const { shifts } = await api('GET', '/shifts')
  $('shifts').replaceChildren(...shifts.map((s) => line('Day ' + s.day + ': ' + s.worker${more ? " + (s.offered ? ' (offered)' : ''), ...actions(s)" : ''})))
}
${more ? "const actions = (s) => s.offered ? [['Take', () => api('POST', '/shifts/' + s.id + '/take', { worker: $('worker').value })], ['Keep', () => api('POST', '/shifts/' + s.id + '/keep')]] : [['Offer', () => api('POST', '/shifts/' + s.id + '/offer')]]\n" : ''}$('add').onsubmit = async (e) => { e.preventDefault(); const answer = await api('POST', '/shifts', { worker: $('worker').value, day: Number($('day').value) }); if (!answer.error) await show() }
`

export default {
  name: 'shift-swap',
  kind: 'clean',
  glossary: '**Shift**: one worker on duty for one day. A worker has at most one a day.\n\n**Offered**: a shift its worker wants to hand over. It is still theirs until someone takes it.\n',
  issue: `## What to build

Workers at Moe's can offer a shift they can't do, and someone else can take it.

## Acceptance criteria

- [ ] An offered shift is marked "(offered)" in the list
- [ ] Taking an offered shift makes it the taker's, and it is no longer offered
- [ ] Taking a shift on a day the taker already works is refused with "Already working that day"
- [ ] The worker can keep a shift they offered, as long as nobody has taken it
`,
  what: 'A shift can be offered, taken by another worker, or kept after all.',
  base: {
    'web/app.mjs': `export function routes() {
  const shifts = []
  const works = (worker, day) => shifts.some((s) => s.worker === worker && s.day === day)

  return (method, path, body) => {
    if (method === 'GET' && path === '/shifts') return [200, { shifts }]
    if (method === 'POST' && path === '/shifts') {
      const worker = body.worker?.trim()
      if (!worker || !(body.day >= 1 && body.day <= 31)) return [422, { error: 'Give a worker and a day' }]
      if (works(worker, body.day)) return [409, { error: 'Already working that day' }]
      const shift = { id: shifts.length + 1, worker, day: body.day }
      shifts.push(shift)
      return [201, shift]
    }
    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Shifts', body, script(false)),
  },
  change: {
    'web/app.mjs': `export function routes() {
  const shifts = []
  const works = (worker, day) => shifts.some((s) => s.worker === worker && s.day === day)

  return (method, path, body) => {
    if (method === 'GET' && path === '/shifts') return [200, { shifts }]
    const worker = body.worker?.trim()
    if (method === 'POST' && path === '/shifts') {
      if (!worker || !(body.day >= 1 && body.day <= 31)) return [422, { error: 'Give a worker and a day' }]
      if (works(worker, body.day)) return [409, { error: 'Already working that day' }]
      const shift = { id: shifts.length + 1, worker, day: body.day, offered: false }
      shifts.push(shift)
      return [201, shift]
    }
    const [, id, action] = /^\\/shifts\\/(\\d+)\\/(offer|keep|take)$/.exec(path) ?? []
    const shift = shifts.find((s) => s.id === Number(id))
    if (method !== 'POST' || !shift) return [404, { error: 'Not found' }]
    if (action === 'offer') shift.offered = true
    else {
      if (!shift.offered) return [409, { error: 'Not offered' }]
      if (action === 'take') {
        if (!worker) return [422, { error: 'Give a worker' }]
        if (works(worker, shift.day)) return [409, { error: 'Already working that day' }]
        shift.worker = worker
      }
      shift.offered = false
    }
    return [200, shift]
  }
}
`,
    'web/public/index.html': page('Shifts', body, script(true)),
  },
  behaves: 'Taking a shift is refused for a worker who already works that day, also when their own shift that day is itself offered, since an offered shift is still theirs. A worker who takes a shift can offer it on. Once taken, the first worker cannot keep it. Nobody signs in, so anyone can offer or keep any shift. Taking or keeping a shift that is not offered is refused with "Not offered". A refused take leaves the shift offered.',
  checks: {
    'an offered shift is marked': async (call) => {
      await call('POST', '/shifts', { worker: 'Barney', day: 3 })
      return (await call('POST', '/shifts/1/offer')).body.offered === true
    },
    'taking moves it': async (call) => {
      await call('POST', '/shifts', { worker: 'Barney', day: 3 })
      await call('POST', '/shifts/1/offer')
      const { worker, offered } = (await call('POST', '/shifts/1/take', { worker: 'Lenny' })).body
      return worker === 'Lenny' && offered === false
    },
    'nobody takes a second shift a day': async (call) => {
      await call('POST', '/shifts', { worker: 'Barney', day: 3 })
      await call('POST', '/shifts', { worker: 'Lenny', day: 3 })
      await call('POST', '/shifts/1/offer')
      return (await call('POST', '/shifts/1/take', { worker: 'Lenny' })).body.error === 'Already working that day'
    },
    'an offered shift can be kept': async (call) => {
      await call('POST', '/shifts', { worker: 'Barney', day: 3 })
      await call('POST', '/shifts/1/offer')
      const { worker, offered } = (await call('POST', '/shifts/1/keep')).body
      return worker === 'Barney' && offered === false
    },
  },
  together: async (call) => {
    await call('POST', '/shifts', { worker: 'Barney', day: 3 })
    await call('POST', '/shifts/1/offer')
    await call('POST', '/shifts/1/take', { worker: 'Lenny' })
    return (await call('POST', '/shifts/1/keep')).status === 409
  },
}
