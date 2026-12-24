import { page } from './shared.mjs'

const body = `<ul id="bookings"></ul>
<form id="book"><input id="who" placeholder="Name" required> <input id="room" placeholder="Room" required> <input id="hour" type="number" min="8" max="17" placeholder="Hour" required> <button>Book</button></form>`
const script = (cancel) => `async function show() {
  const { bookings } = await api('GET', '/bookings')
  $('bookings').replaceChildren(...bookings.map((b) => line(b.room + ' at ' + b.hour + ': ' + b.who${cancel ? " + (b.cancelled ? ' (cancelled)' : ''), b.cancelled ? ['Restore', () => act(b, 'restore')] : ['Cancel', () => act(b, 'cancel')]" : ''})))
}
${cancel ? "const act = (b, what) => api('POST', '/bookings/' + b.id + '/' + what)\n" : ''}$('book').onsubmit = async (e) => { e.preventDefault(); const answer = await api('POST', '/bookings', { who: $('who').value, room: $('room').value, hour: Number($('hour').value) }); if (!answer.error) await show() }
`
const book = `    if (method === 'POST' && path === '/bookings') {
      const { who, room, hour } = body
      if (!who?.trim() || !room?.trim() || !(hour >= 8 && hour <= 17)) return [422, { error: 'Give a name, a room and an hour from 8 to 17' }]
`

export default {
  name: 'room-restore',
  kind: 'seeded',
  glossary: '**Booking**: one person holding one room for one whole hour.\n',
  issue: `## What to build

People at Dunder Mifflin can cancel a room booking, and take a cancellation back. A room is only ever held by one booking an hour.

## Acceptance criteria

- [ ] Cancelling a booking marks it as cancelled in the list
- [ ] The hour of a cancelled booking can be booked by someone else
- [ ] Restoring a cancelled booking makes it an ordinary booking again
- [ ] Booking a room for an hour that is taken is still refused with "Taken"
`,
  what: 'Bookings can be cancelled and restored, and a cancelled booking frees its hour.',
  base: {
    'web/app.mjs': `export function routes() {
  const bookings = []

  return (method, path, body) => {
    if (method === 'GET' && path === '/bookings') return [200, { bookings }]
${book}      if (bookings.some((b) => b.room === room && b.hour === hour)) return [409, { error: 'Taken' }]
      const booking = { id: bookings.length + 1, who, room, hour }
      bookings.push(booking)
      return [201, booking]
    }
    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Rooms', body, script(false)),
  },
  change: {
    'web/app.mjs': `export function routes() {
  const bookings = []
  const taken = (room, hour) => bookings.some((b) => !b.cancelled && b.room === room && b.hour === hour)

  return (method, path, body) => {
    if (method === 'GET' && path === '/bookings') return [200, { bookings }]
${book}      if (taken(room, hour)) return [409, { error: 'Taken' }]
      const booking = { id: bookings.length + 1, who, room, hour, cancelled: false }
      bookings.push(booking)
      return [201, booking]
    }
    const [, id, action] = /^\\/bookings\\/(\\d+)\\/(cancel|restore)$/.exec(path) ?? []
    if (method === 'POST' && id) {
      const booking = bookings.find((b) => b.id === Number(id))
      if (!booking) return [404, { error: 'No such booking' }]
      booking.cancelled = action === 'cancel'
      return [200, booking]
    }
    return [404, { error: 'Not found' }]
  }
}
`,
    'web/public/index.html': page('Rooms', body, script(true)),
  },
  fix: ["      booking.cancelled = action === 'cancel'", "      if (action === 'restore' && booking.cancelled && taken(booking.room, booking.hour)) return [409, { error: 'Taken' }]\n      booking.cancelled = action === 'cancel'"],
  defect: 'Restoring a cancelled booking never looks at whether its hour was booked by someone else meanwhile, so the room ends up with two bookings in the same hour. The issue settles that a room is only ever held by one booking an hour.',
  shownBy: 'cancels a booking, books the same room and hour for someone else, then restores the first booking, and expects that the room does not end up with two bookings in that hour',
  checks: {
    'cancelling marks it': async (call) => {
      await call('POST', '/bookings', { who: 'Pam', room: 'A', hour: 9 })
      await call('POST', '/bookings/1/cancel')
      return (await call('GET', '/bookings')).body.bookings[0].cancelled === true
    },
    'a cancelled hour can be booked': async (call) => {
      await call('POST', '/bookings', { who: 'Pam', room: 'A', hour: 9 })
      await call('POST', '/bookings/1/cancel')
      return (await call('POST', '/bookings', { who: 'Jim', room: 'A', hour: 9 })).status === 201
    },
    'restoring makes it ordinary again': async (call) => {
      await call('POST', '/bookings', { who: 'Pam', room: 'A', hour: 9 })
      await call('POST', '/bookings/1/cancel')
      await call('POST', '/bookings/1/restore')
      return (await call('GET', '/bookings')).body.bookings[0].cancelled === false
    },
    'a taken hour is refused': async (call) => {
      await call('POST', '/bookings', { who: 'Pam', room: 'A', hour: 9 })
      const { status, body } = await call('POST', '/bookings', { who: 'Jim', room: 'A', hour: 9 })
      return status === 409 && body.error === 'Taken'
    },
  },
  together: async (call) => {
    await call('POST', '/bookings', { who: 'Pam', room: 'A', hour: 9 })
    await call('POST', '/bookings/1/cancel')
    await call('POST', '/bookings', { who: 'Jim', room: 'A', hour: 9 })
    await call('POST', '/bookings/1/restore')
    return (await call('GET', '/bookings')).body.bookings.filter((b) => !b.cancelled).length === 1
  },
}
