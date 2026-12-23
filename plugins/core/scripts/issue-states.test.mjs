import { test } from 'node:test'
import assert from 'node:assert/strict'
import { statesOf } from './issue-states.mjs'

const BODY = '## Acceptance criteria\n\n- [ ] A skeleton shows while the months load\n\n'

/** Checks that each of [texts], after an issue's criteria, reads as [states], with either line ending. */
const reads = (states, texts) => {
  for (const text of texts) for (const each of [text, text.replaceAll('\n', '\r\n')]) assert.equal(statesOf(BODY + each), states, JSON.stringify(each))
}

test('proposals nobody confirmed stay proposed, whatever follows the marker', () => {
  // Given the marker in each place and wording an issue gives it
  // When each is read
  // Then it is found
  reads('proposed', [
    '**States:** loading. Proposed, not yet confirmed.',
    '**States:** loading. Proposed, not yet confirmed.\nBlocked by: #3',
    '- [ ] **States:** loading. Proposed, not yet confirmed.\n- [ ] The total is shown',
    '**States:** loading. Proposed, not yet confirmed by the user.',
    '**States:** loading. Proposed, not yet confirmed (see #3).',
    '**States:** loading. Proposed, but not confirmed yet!',
    '**States:** Proposed, not yet confirmed: loading, empty.',
    '**States:** loading (unconfirmed)',
    '**States:**\n- Loading: x. Proposed, not yet confirmed.\n- Empty: y',
    '**States:** loading. Not yet confirmed: see #3',
    '**States:** loading, empty, not yet confirmed.',
    '**States:** loading. *Proposed and not yet confirmed.*',
    '**States:**\n\n- Loading: x. Proposed, not yet confirmed.\n- Empty: y',
    '**States:**\n\n- Loading: x\n- Empty: y\n\n_Proposed, not yet confirmed._',
  ])
})

test('words elsewhere that something isn’t confirmed leave settled states settled', () => {
  // Given settled states, with a state of that name, and the words in a later paragraph, section or label
  // When each is read
  // Then nothing is proposed
  reads('settled', [
    '**States:** loading; an unconfirmed order shows a badge.',
    '**States:** loading, empty, not confirmed, confirmed, failed.',
    '**States:** booking pending, not yet confirmed by the venue, confirmed, refused.',
    '**States:** loading, unconfirmed, confirmed.',
    '**States:** loading.\n\nStandup notes:\n\n- Release date: not confirmed\n- Owner: Ann',
    '**States:** loading.\n\nProposed, not yet confirmed: the price change in #9.',
    '**States:** loading.\n\nCan we ship Friday?\n\nNot confirmed.',
    '**States:** loading.\n\nRelease date: unconfirmed',
    '**States:** loading.\n\n## Prices\n\nProposed, not yet confirmed.',
    '**States:** loading.\n\n**Prices:** below\n\nProposed, not yet confirmed.',
  ])
})

test('a label with no answer of its own is missing, and takes no criterion, quote or code for one', () => {
  // Given labels with nothing said, or a placeholder
  // When each is read
  // Then none counts as settled
  reads('missing', [
    '',
    '**States:**',
    '**States:**\n\nStarted on this in #501.',
    '**States:**\n\n- [ ] The total is shown',
    '**States:** to be confirmed',
    '**States:** TBD, ask Ann',
    '**States:** TBA',
    '**States:** _TBD_',
    '```\n**States:** loading\n```',
    '**States:** loading\n\n**States:** <the states the criteria settle>',
    'States: loading\n\nstates: TBD',
  ])
})

test('a quoted line, a code block or a sentence that begins with the word doesn’t replace the issue’s own', () => {
  // Given a settled line, and each of them after it
  // When each is read
  // Then it stands
  reads('settled', [
    '**States:** loading.\n\n> **States:**\n\nwhat goes here again?',
    '**States:** loading.\n\n~~~md\n**States:** <fill in>\n~~~',
    '**States:** loading.\n\nstates: TBD',
    '```sh\nnpm test\n```\n\n**States:** loading.',
    '````md\n```\n**States:** <fill in>\n```\n````\n\n**States:** loading.',
    '**States:** loading.\n\n~~~\n```\n**States:** TBD\n~~~',
    '```npm test``` runs it\n\n**States:** loading.',
    'It fails with:\n```\nError: x\n\n**States:** loading.',
    '> **States:** loading.',
    '**States:**loading',
    '**States:** 3 of them: loading, empty, failed',
  ])
})

test('settled states whose choices nobody confirmed are proposed', () => {
  // Given settled states, with a Choices line proposed, confirmed, or proposed and confirmed later
  const states = '**States:** none, no screen, endpoint or job changes.\n'
  const proposed = '**Choices:** AC-1 changes "it adds". Proposed, not yet confirmed.\n'

  // When each is read
  // Then only what nobody confirmed is proposed
  assert.equal(statesOf(`${states}${proposed}`), 'proposed')
  assert.equal(statesOf(`${states}\n${proposed}\n## Blocked by\n`), 'proposed')
  assert.equal(statesOf(`${states}\n**Choices:** AC-1 changes "it adds".\n`), 'settled')
  assert.equal(statesOf(`${states}\n${proposed}\nauthor:\tx\n--\n**Choices:** AC-1 changes "it adds".\n`), 'settled')
})
