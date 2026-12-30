import { newPhases, walk } from './sign-off-phases.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asksUser, lengthOf, merged, overlap, questionsOf, ranIn, waitsOf, withSince } from './activity.mjs'

const at = (time) => Date.parse(`2026-12-15T${time}Z`)
const entry = (time, type, content, rest = {}) => ({ type, timestamp: `2026-12-15T${time}Z`, uuid: `${time}${type}`, message: { id: `msg_${time}`, content }, ...rest })
const said = (time, text, rest) => entry(time, 'user', text, rest)
const wrote = (time, text) => entry(time, 'assistant', [{ type: 'text', text }])
const called = (time, id, name, input = {}) => entry(time, 'assistant', [{ type: 'tool_use', id, name, input }])
const returned = (time, id) => entry(time, 'user', [{ type: 'tool_result', tool_use_id: id, content: 'ok' }])
const notified = (time, id, status, summary) => said(time, `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>`, { origin: { kind: 'task-notification' } })

/** The spans [entries] ran in, as `from-to` clock times. */
const clock = (spans) => spans.map((span) => span.map((ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(11, 19) : 'never')).join('-'))

test('a transcript runs while the model answers and while a tool call runs, however long, and rests between turns', () => {
  // Given a turn whose one tool call takes three hours, an hour's rest, and a second turn
  const entries = [said('09:00:00', 'Go.'), called('09:00:10', 't1', 'Bash'), returned('12:00:10', 't1'), wrote('12:00:20', 'Done.'), said('13:00:20', 'Again.'), wrote('13:00:50', 'Done.')]

  // When its running time is read
  const spans = ranIn(withSince(entries))

  // Then the long call counts whole and the hour between the turns doesn't
  assert.deepEqual(clock(spans), ['09:00:00-12:00:20', '13:00:20-13:00:50'])
})

test('an agent that handed back rests until it is sent more, and the summary a compaction writes starts nothing', () => {
  // Given an agent resumed 40 minutes after its hand-back, then compacted with a summary dated before the line it follows
  const entries = [
    said('09:00:00', 'Judge it.'),
    called('09:02:00', 'h1', 'SubagentHandback'),
    returned('09:02:01', 'h1'),
    said('09:42:00', 'Settle two rows.', { origin: { kind: 'coordinator' } }),
    called('09:43:00', 't1', 'Read'),
    returned('09:43:01', 't1'),
    said('09:20:00', 'This session is being continued.', { isCompactSummary: true }),
    wrote('09:44:00', 'Settled.'),
  ]

  // When its running time is read
  const spans = ranIn(withSince(entries))

  // Then only its two stretches of work count
  assert.deepEqual(clock(spans), ['09:00:00-09:02:01', '09:42:00-09:44:00'])
})

test('a call its session’s end cut off counts until the last message before that, not until the session is resumed', () => {
  // Given a call cut off with nothing written after it, two cut off ten minutes after the first began, one cut off in the older of two transcripts read in a row, one that failed quoting those words, and one that printed them
  const CUT = "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown.]"
  const answered = (time, id, content, failed = true) => entry(time, 'user', [{ type: 'tool_result', tool_use_id: id, is_error: failed, content }])
  const alone = [called('01:00:00', 'a', 'Bash'), answered('11:00:00', 'a', CUT)]
  const beside = [
    called('01:00:00', 'b', 'Bash'),
    called('01:00:10', 'c', 'Bash'),
    called('01:09:00', 'd', 'Read'),
    returned('01:10:00', 'd'),
    { type: 'queue-operation', timestamp: '2026-12-15T11:00:00Z' },
    answered('11:00:00', 'b', CUT),
    answered('11:00:00', 'c', [{ type: 'text', text: CUT }]),
  ]
  const quoting = [called('01:00:00', 'e', 'Bash'), answered('03:00:00', 'e', `Exit code 1\n${CUT}`)]

  const printing = [called('01:00:00', 'f', 'Bash'), answered('03:00:00', 'f', CUT, false)]
  const older = [wrote('20:00:00', 'Done.'), called('01:00:00', 'g', 'Bash'), answered('11:00:00', 'g', CUT)]

  // When their running time is read
  const spans = [alone, beside, older, quoting, printing].map((entries) => clock(ranIn(entries)))

  // Then the last two count whole, and none counts past its own answer
  assert.deepEqual(spans, [['01:00:00-01:00:00'], ['01:00:00-01:10:00'], ['01:00:00-11:00:00'], ['01:00:00-03:00:00'], ['01:00:00-03:00:00']])
})

test('a background command counts from its launch to its end, unless it was stopped, as a server is', () => {
  // Given a check that finished, one that failed, a server that was killed and one that died by a signal
  const launch = (time, id) => [said(time, 'Go.'), called(time, id, 'Bash', { run_in_background: true }), returned(time, id)]
  const entries = [
    ...launch('09:00:00', 'c1'),
    notified('09:30:00', 'c1', 'completed', 'Background command "Check" completed (exit code 0)'),
    ...launch('10:00:00', 'c2'),
    { type: 'attachment', timestamp: '2026-12-15T10:20:00Z', uuid: 'q', attachment: { type: 'queued_command', prompt: notified('10:20:00', 'c2', 'failed', 'Background command "Check" failed with exit code 1').message.content } },
    ...launch('11:00:00', 's1'),
    notified('15:00:00', 's1', 'killed', 'Background command "Serve" was stopped'),
    ...launch('16:00:00', 's2'),
    notified('19:00:00', 's2', 'failed', 'Background command "Serve" failed with exit code 143'),
  ]

  // When its running time is read
  const spans = ranIn(withSince(entries))

  // Then the two checks count whole and neither server does
  assert.deepEqual(clock(spans).filter((span) => span.slice(0, 8) !== span.slice(9)), ['09:00:00-09:30:00', '10:00:00-10:20:00'])
})

test("a response after a turn's end that no line asked for isn't taken to have run since that turn", () => {
  // Given a turn that ended on a tool result, and a response an hour on with no prompt before it
  const entries = [said('09:00:00', 'Go.'), called('09:00:10', 't1', 'Bash'), returned('09:01:00', 't1'), { type: 'system', subtype: 'turn_duration', timestamp: '2026-12-15T09:01:01Z', uuid: 'd' }, wrote('10:01:00', 'Woken.')]

  // When its running time is read
  const spans = ranIn(withSince(entries))

  // Then only the first turn counts
  assert.deepEqual(clock(spans), ['09:00:00-09:01:00'])
})

test("a question waits from when it is put to the user's next message, through turns no one typed, and is no running time", () => {
  // Given an AskUserQuestion call answered after two hours, then a turn that ends asking, a notification's turn, and the user's answer an hour later
  const entries = [
    said('09:00:00', 'Go.'),
    called('09:01:00', 'q1', 'AskUserQuestion'),
    returned('11:01:00', 'q1'),
    wrote('11:02:00', 'Which one?\n\n1. Fix it.\n2. Leave it.'),
    notified('11:30:00', 'b1', 'completed', 'Done'),
    wrote('11:31:00', 'The sweep is done.'),
    said('12:02:00', 'Fix it.', { origin: { kind: 'human' } }),
    wrote('12:03:00', 'Fixed.'),
  ]

  // When its running time and its questions are read
  const spans = ranIn(withSince(entries))
  const waits = waitsOf([questionsOf(entries)])

  // Then both questions wait until their answers, and the first's two hours aren't running time
  assert.deepEqual(clock(waits), ['09:01:00-11:01:00', '11:02:00-12:02:00'])
  assert.deepEqual(clock(spans), ['09:00:00-09:01:00', '11:01:00-11:02:00', '11:30:00-11:31:00', '12:02:00-12:03:00'])
})

test('a question put mid-turn, or answered in a prompt queued while the session worked, waits for no one after', () => {
  // Given a response that asks and goes on to a tool call, and a closing question answered by a queued prompt, the session resting on
  const asksAndGoes = entry('09:01:00', 'assistant', [{ type: 'text', text: 'Does it fail?' }, { type: 'tool_use', id: 't1', name: 'Bash', input: {} }])
  const queued = { type: 'attachment', timestamp: '2026-12-15T09:10:00Z', uuid: 'q', attachment: { type: 'queued_command', commandMode: 'prompt', origin: { kind: 'human' }, prompt: 'Yes.' } }

  // When their questions are read
  const waits = waitsOf([questionsOf([said('09:00:00', 'Go.'), asksAndGoes, returned('09:02:00', 't1'), wrote('09:03:00', 'Shall I push?'), queued])])

  // Then only the closing question waited, up to the queued prompt
  assert.deepEqual(clock(waits), ['09:03:00-09:10:00'])
})

test('a question whose response goes on to a tool call on a line of its own waits for no one', () => {
  // Given one response written as two lines, as Claude Code does, the first asking and the second calling a tool
  const lines = [entry('09:01:00', 'assistant', [{ type: 'text', text: 'Does it fail?' }]), entry('09:01:01', 'assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }])]
  for (const line of lines) line.message.id = 'msg_1'

  // When its questions are read
  const { asked } = questionsOf([said('09:00:00', 'Go.'), ...lines, returned('09:02:00', 't1')])

  // Then none was put to the user
  assert.deepEqual(asked, [])
})

test("a question unanswered in its own session waits for the user's next message in another", () => {
  // Given one session that ends on an AskUserQuestion call no one answered, and a later one the user opened
  const first = questionsOf([said('09:00:00', 'Go.'), called('09:01:00', 'q1', 'AskUserQuestion')])
  const second = questionsOf([said('10:00:00', 'Carry on.')])

  // When the waits are read with the second session and without it
  const [answered, open] = [waitsOf([first, second]), waitsOf([first])]

  // Then the wait ends at the later session's prompt, or never
  assert.deepEqual([clock(answered), clock(open)], [['09:01:00-10:00:00'], ['09:01:00-never']])
})

test('a turn ends asking when its close holds a question or says it waits for the user, and not for one it quotes in code or left far above', () => {
  // Given closes that ask, and closes that don't
  const asking = ['All green. Shall I push?', 'Which one do you want?\n\n1. A\n2. B\n\nI recommend A.', '**Waiting for you:** type `/core:setup`.', 'Is that "right?"', 'I need your call on the two above.', "I'm waiting for your answer.", 'Tell me which you prefer.']
  const telling = ['Next is gate 2, mutation.', 'See `a ? b : c`.', '```\nok?\n```\nPushed.', 'See https://example.test/?q=1.', 'What changed?\n\nOne.\n\nTwo.\n\nThree.', '## What changed?\n\nThe total.', '| case | ok? |\n| --- | --- |\n| a | yes |']

  // When each is read
  const read = [asking, telling].map((texts) => texts.map(asksUser))

  // Then only the first list asks
  assert.deepEqual(read, [asking.map(() => true), telling.map(() => false)])
})

test('a sleep is taken out of the call or the response it falls in, only where they overlap', () => {
  // Given a response open from 09:00 to 10:00, a call from 10:00 to 15:00, and an hour's rest before a last response
  const entries = [said('09:00:00', 'Go.'), called('10:00:00', 't1', 'Bash'), returned('15:00:00', 't1'), said('16:00:00', 'Again.'), wrote('16:10:00', 'Done.')]
  const asleep = (...times) => times.map((span) => span.map(at))
  const sleeps = {
    'in the response': asleep(['09:10:00', '09:50:00']),
    'two in the call': asleep(['11:00:00', '12:00:00'], ['13:00:00', '14:00:00']),
    'begun before anything ran': asleep(['08:00:00', '09:30:00']),
    'in the rest': asleep(['15:10:00', '15:50:00']),
    'over the last response': asleep(['15:30:00', '17:00:00']),
  }

  // When the running time is read with each
  const spans = Object.fromEntries(Object.entries(sleeps).map(([name, asleep]) => [name, clock(ranIn(withSince(entries), asleep))]))

  // Then only what overlaps a sleep is gone, and one in the rest changes nothing
  assert.deepEqual(spans, {
    'in the response': ['09:00:00-09:10:00', '09:50:00-15:00:00', '16:00:00-16:10:00'],
    'two in the call': ['09:00:00-11:00:00', '12:00:00-13:00:00', '14:00:00-15:00:00', '16:00:00-16:10:00'],
    'begun before anything ran': ['09:30:00-15:00:00', '16:00:00-16:10:00'],
    'in the rest': ['09:00:00-15:00:00', '16:00:00-16:10:00'],
    'over the last response': ['09:00:00-15:00:00'],
  })
})

test('spans side by side count once, and an overlap is only what both hold', () => {
  // Given two spans that overlap, one apart, and a window across them
  const spans = merged([[at('10:00:00'), at('10:10:00')], [at('09:00:00'), at('09:20:00')], [at('09:10:00'), at('09:30:00')]])

  // When they are summed and clipped to the window
  const inWindow = overlap(spans, [[at('09:15:00'), at('10:05:00')]])

  // Then the shared ten minutes count once, and the window cuts each end
  assert.equal(lengthOf(spans), 40 * 60000)
  assert.deepEqual(clock(inWindow), ['09:15:00-09:30:00', '10:00:00-10:05:00'])
})

test('a session that ran beside the sign-off, read after it, ends no run before it began', () => {
  // Given a run begun on one day, and a session of the day before in which the user started another skill
  const state = newPhases()
  const command = (at, name) => said(at, `<command-name>/${name}</command-name>`)
  walk([command('10:00:00', 'core:feature-sign-off')], () => true, state)

  // When that session is read after it
  walk([command('09:00:00', 'core:tdd')], () => true, state)

  // Then the run has no end
  assert.equal(state.runs.length, 1)
  assert.equal(state.runs[0].to, null)
})
