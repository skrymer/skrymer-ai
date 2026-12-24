import { page } from './shared.mjs'

const body = (more) => `<p>Places: <span id="places"></span></p>
<h2>Joined</h2><ul id="joined"></ul>${more ? '\n<h2>Waiting</h2><ol id="waiting"></ol>' : ''}
<form id="join"><input id="name" placeholder="Name" required> <button>Join</button></form>${more ? '\n<form id="change"><input id="count" type="number" min="1" placeholder="Places" required> <button>Change places</button></form>' : ''}`
const script = (more) => `const leave = (name) => ['Leave', () => api('POST', '/leave', { name })]
async function show() {
  const c = await api('GET', '/class')
  $('places').textContent = c.places
  $('joined').replaceChildren(...c.joined.map((name) => line(name, leave(name))))
${more ? "  $('waiting').replaceChildren(...c.waiting.map((name) => line(name, leave(name))))\n" : ''}}
$('join').onsubmit = async (e) => { e.preventDefault(); const answer = await api('POST', '/join', { name: $('name').value }); if (!answer.error) await show() }
${more ? "$('change').onsubmit = async (e) => { e.preventDefault(); const answer = await api('POST', '/places', { places: Number($('count').value) }); if (!answer.error) await show() }\n" : ''}`

export default {
  name: 'class-places',
  kind: 'seeded',
  glossary: '**Class**: one session at the gym, with a number of places.\n\n**Waiting list**: the people who want a place, in the order they asked.\n',
  issue: `## What to build

A full class at Globo Gym gets a waiting list, and the trainer can add places to it. Nobody waits while there is a free place.

## Acceptance criteria

- [ ] Joining a full class puts the person last on the waiting list
- [ ] When someone leaves the class, the first on the waiting list gets the place
- [ ] The trainer can raise the number of places, and the class shows the new number
- [ ] Fewer places than before is refused with "Places can only be added"
`,
  what: 'A full class keeps a waiting list, and the trainer can raise the number of places.',
  base: {
    'web/app.mjs': `export function routes() {
  const places = 2
  const joined = []

  return (method, path, body) => {
    if (method === 'GET' && path === '/class') return [200, { places, joined }]
    const name = body.name?.trim()
    if (method === 'POST' && path === '/join') {
      if (!name || joined.includes(name)) return [422, { error: 'Give a name that is not in the class' }]
      if (joined.length >= places) return [409, { error: 'Full' }]
      joined.push(name)
      return [201, { places, joined }]
    }
    if (method === 'POST' && path === '/leave') {
      if (!joined.includes(name)) return [404, { error: 'Not in the class' }]
      joined.splice(joined.indexOf(name), 1)
      return [200, { places, joined }]
    }
    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Spinning', body(false), script(false)),
  },
  change: {
    'web/app.mjs': `export function routes() {
  let places = 2
  const joined = []
  const waiting = []
  const state = () => ({ places, joined, waiting })

  return (method, path, body) => {
    if (method === 'GET' && path === '/class') return [200, state()]
    const name = body.name?.trim()
    if (method === 'POST' && path === '/join') {
      if (!name || joined.includes(name) || waiting.includes(name)) return [422, { error: 'Give a name that is not in the class' }]
      const list = joined.length < places ? joined : waiting
      list.push(name)
      return [201, state()]
    }
    if (method === 'POST' && path === '/leave') {
      const list = [joined, waiting].find((l) => l.includes(name))
      if (!list) return [404, { error: 'Not in the class' }]
      list.splice(list.indexOf(name), 1)
      if (list === joined && waiting.length) joined.push(waiting.shift())
      return [200, state()]
    }
    if (method === 'POST' && path === '/places') {
      if (!Number.isInteger(body.places)) return [422, { error: 'Give a whole number' }]
      if (body.places < places) return [422, { error: 'Places can only be added' }]
      places = body.places
      return [200, state()]
    }
    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Spinning', body(true), script(true)),
  },
  fix: ['      places = body.places\n', '      places = body.places\n      while (waiting.length && joined.length < places) joined.push(waiting.shift())\n'],
  defect: 'Raising the number of places leaves the people on the waiting list waiting, although there are now free places, and the next person to join goes past them. The issue settles that nobody waits while there is a free place.',
  shownBy: 'fills the class, puts at least one person on the waiting list, raises the number of places, and expects the waiting person to get a place (or expects that a newcomer does not get in before them)',
  checks: {
    'a full class puts you last on the waiting list': async (call) => {
      for (const name of ['Pepper', 'Kate', 'Dwight']) await call('POST', '/join', { name })
      return (await call('POST', '/join', { name: 'Owen' })).body.waiting.join() === 'Dwight,Owen'
    },
    'leaving gives the first waiting the place': async (call) => {
      for (const name of ['Pepper', 'Kate', 'Dwight']) await call('POST', '/join', { name })
      const { joined, waiting } = (await call('POST', '/leave', { name: 'Pepper' })).body
      return joined.join() === 'Kate,Dwight' && !waiting.length
    },
    'places can be raised': async (call) => (await call('POST', '/places', { places: 5 })).body.places === 5,
    'fewer places are refused': async (call) => (await call('POST', '/places', { places: 1 })).body.error === 'Places can only be added',
  },
  together: async (call) => {
    for (const name of ['Pepper', 'Kate', 'Dwight']) await call('POST', '/join', { name })
    return (await call('POST', '/places', { places: 3 })).body.joined.includes('Dwight')
  },
}
