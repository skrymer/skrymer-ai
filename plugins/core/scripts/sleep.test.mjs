import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fakeJournal } from './journal-fixture.mjs'
import { sleepsSince } from './sleep.mjs'

const BOOTED = 'Linux version 6.17.0'
const SLEEPS = 'PM: suspend entry (s2idle)'
const WAKES = 'PM: suspend exit'

/** The sleeps read since [since] from a journal of [lines], or by [command], as ISO times, with the note on what is unknown. */
function read(lines, { since = '2026-12-01T00:00:00Z', command = fakeJournal(lines) } = {}) {
  process.env.SKRYMER_AI_JOURNAL = command
  const { spans, note } = sleepsSince(Date.parse(since))
  return { spans: spans.map((span) => span.map((ms) => new Date(ms).toISOString().replace('.000Z', 'Z'))), note }
}

test('each suspend and hibernation of every boot is a sleep, from its entry to its exit', () => {
  // Given a suspend in an earlier boot, and in the last one a suspend and two hibernations, one logged as an older kernel does, with no state
  const lines = [
    ['2026-11-01T00:00:00Z', BOOTED, 'b1'],
    ['2026-12-02T20:00:00Z', SLEEPS, 'b1'],
    ['2026-12-03T06:00:00Z', WAKES, 'b1'],
    ['2026-12-04T08:00:00Z', BOOTED, 'b2'],
    ['2026-12-04T20:00:00Z', 'PM: suspend entry (deep)', 'b2'],
    ['2026-12-04T21:00:00Z', WAKES, 'b2'],
    ['2026-12-05T20:00:00Z', 'PM: hibernation: hibernation entry (platform)', 'b2'],
    ['2026-12-05T21:00:00Z', 'PM: hibernation: hibernation exit', 'b2'],
    ['2026-12-06T20:00:00Z', 'PM: hibernation: hibernation entry', 'b2'],
    ['2026-12-06T21:00:00Z', 'PM: hibernation: hibernation exit', 'b2'],
  ]

  // When the sleeps are read
  const { spans, note } = read(lines)

  // Then all four are there, and nothing is unknown
  assert.deepEqual(spans, [
    ['2026-12-02T20:00:00Z', '2026-12-03T06:00:00Z'],
    ['2026-12-04T20:00:00Z', '2026-12-04T21:00:00Z'],
    ['2026-12-05T20:00:00Z', '2026-12-05T21:00:00Z'],
    ['2026-12-06T20:00:00Z', '2026-12-06T21:00:00Z'],
  ])
  assert.equal(note, null)
})

test('a sleep the computer never woke from ends at the first line of the next boot', () => {
  // Given a suspend and, a boot later, a hibernation, each with no exit, as when the battery ran out
  const lines = [
    ['2026-11-01T00:00:00Z', BOOTED, 'b1'],
    ['2026-12-02T20:00:00Z', SLEEPS, 'b1'],
    ['2026-12-03T06:00:00Z', BOOTED, 'b2'],
    ['2026-12-03T20:00:00Z', 'PM: hibernation: hibernation entry (shutdown)', 'b2'],
    ['2026-12-04T07:00:00Z', BOOTED, 'b3'],
    ['2026-12-04T09:00:00Z', SLEEPS, 'b3'],
    ['2026-12-04T10:00:00Z', WAKES, 'b3'],
  ]

  // When the sleeps are read
  const { spans } = read(lines)

  // Then each ends as the next boot begins
  assert.deepEqual(spans, [
    ['2026-12-02T20:00:00Z', '2026-12-03T06:00:00Z'],
    ['2026-12-03T20:00:00Z', '2026-12-04T07:00:00Z'],
    ['2026-12-04T09:00:00Z', '2026-12-04T10:00:00Z'],
  ])
})

test('with no journalctl, or a journal this user can’t read, no sleep is known, and the note says so', () => {
  // Given a command that isn't there, one that fails, and a journal that shows this user no kernel line
  const commands = ['no-such-journalctl', 'false', 'true']

  // When the sleeps are read by each
  const results = commands.map((command) => read([], { command }))

  // Then none finds a sleep, and each says sleep is unknown
  const note = "sleep: unknown, since the system's log can't be read here, so any time the computer was asleep during a call or a response counts as active"
  assert.deepEqual(results, commands.map(() => ({ spans: [], note })))
})

test('a journal that begins after the time asked for gives the sleeps it holds, and the note says up to when sleep is unknown', () => {
  // Given a journal whose first line is a day after the time asked for
  const lines = [['2026-12-02T00:00:00Z', 'usb 1-1: new device', 'b1'], ['2026-12-02T20:00:00Z', SLEEPS, 'b1'], ['2026-12-02T21:00:00Z', WAKES, 'b1']]

  // When the sleeps are read
  const result = read(lines)

  // Then its sleep is there, and the note names the journal's first line
  assert.deepEqual(result, {
    spans: [['2026-12-02T20:00:00Z', '2026-12-02T21:00:00Z']],
    note: "sleep: unknown up to 2026-12-02T00:00:00Z, where the system's log begins, so any before it during a call or a response counts as active",
  })
})

test('a journal with no sleep in it leaves nothing unknown', () => {
  // Given a journal that begins in time and holds no sleep, which journalctl's search ends with a failing exit
  const lines = [['2026-11-01T00:00:00Z', BOOTED, 'b1']]

  // When the sleeps are read
  const result = read(lines)

  // Then there is none, and no note
  assert.deepEqual(result, { spans: [], note: null })
})
