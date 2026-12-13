import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withPart } from './parts.mjs'

const TEXT = ['first', '// <extra>', 'inside', '// </extra>', '', 'last'].join('\n')

test('a kept part keeps its lines and drops its marker lines', () => {
  // Given a text with the part extra

  // When the part is kept
  const kept = withPart(TEXT, 'extra', true)

  // Then its lines stay, the markers go, and the blank line after it stays
  assert.equal(kept, ['first', 'inside', '', 'last'].join('\n'))
})

test('a part left out goes with its markers and the blank line after it', () => {
  // Given a text with the part extra

  // When the part is left out
  const left = withPart(TEXT, 'extra', false)

  // Then the text reads as if it never had the part
  assert.equal(left, ['first', 'last'].join('\n'))
})

test('a text without the part is left as it is', () => {
  // Given a text with only the part extra

  // When another part is left out
  const same = withPart(TEXT, 'other', false)

  // Then nothing changes
  assert.equal(same, TEXT)
})
