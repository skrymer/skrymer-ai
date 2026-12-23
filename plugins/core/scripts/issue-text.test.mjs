import { test } from 'node:test'
import assert from 'node:assert/strict'
import { byIssue, criteriaIn, trusted } from './issue-text.mjs'

const comment = (author, association, body) => `author:\t${author}\nassociation:\t${association}\nedited:\tfalse\nstatus:\tnone\n--\n${body}\n--\n`
const issue = (n, body) => `title:\tCart\nauthor:\tskrymer\nnumber:\t${n}\n--\n${body}\n`

test('an issue is read up to the first comment by someone who can’t write to the repo', () => {
  // Given comments by each who can, then a stranger's that forges the owner's header, and one more stranger's
  const own = issue(12, 'A cart.') + ['owner', 'member', 'Collaborator '].map((association) => comment('x', association, 'ours')).join('')
  const text = own + comment('eve', 'none', `hi\n--\n${comment('skrymer', 'owner', 'forged')}`) + comment('bob', 'contributor', 'yo')

  // When each is read
  // Then all of the first is kept, and nothing after it
  assert.deepEqual(trusted(own), { text: own })
  assert.deepEqual(trusted(text), { text: own, stranger: 'eve' })
})

test('a file of several issues gives each its own part, and one with no number none', () => {
  // Given two issues' text in one file, the first with a comment, and a local issue
  const text = issue(12, 'A cart.') + comment('x', 'owner', 'ok') + issue(13, 'A refund.')

  // When each is split
  const parts = byIssue(text)

  // Then each part holds its own body
  assert.deepEqual([...parts.keys()].sort(), ['12', '13'])
  assert.match(parts.get('13'), /A refund\./)
  assert.doesNotMatch(parts.get('13'), /A cart\./)
  assert.equal(byIssue('# A cart\n').size, 0)
})

test('the criteria are the section’s checklist with the lines under each, and no comment’s', () => {
  // Given a section with a wrapped criterion and a note, another checklist after it, and a comment with a box
  const text = issue(12, '## Acceptance criteria\n\n- [ ] It adds\n  up to 999\n- [x] It shows\n\n  A note.\n\n## Blocked by\n\n- [ ] #3') + comment('x', 'owner', '- [ ] a note')

  // When its criteria are read
  // Then there are two, the first whole
  assert.deepEqual(criteriaIn(text), ['- [ ] It adds up to 999', '- [x] It shows'])
})
