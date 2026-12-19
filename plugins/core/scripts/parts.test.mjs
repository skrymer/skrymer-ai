import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withPart } from './parts.mjs'

const TEXT = ['first', '', '// <extra>', 'inside', '// </extra>', '', 'last'].join('\n')

test('a kept part keeps its lines and drops its marker lines', () => {
  // Given a text with the part extra

  // When the part is kept
  const kept = withPart(TEXT, 'extra', true)

  // Then its lines stay, the markers go, and the blank lines around it stay
  assert.equal(kept, ['first', '', 'inside', '', 'last'].join('\n'))
})

test('a part left out goes with its markers and the blank line after it', () => {
  // Given a text with the part extra

  // When the part is left out
  const left = withPart(TEXT, 'extra', false)

  // Then the text reads as if it never had the part
  assert.equal(left, ['first', '', 'last'].join('\n'))
})

test('a part left out at the top of a text goes with the blank line after it', () => {
  // Given a text starting with the part extra
  const text = ['// <extra>', 'inside', '// </extra>', '', 'last'].join('\n')

  // When the part is left out
  const left = withPart(text, 'extra', false)

  // Then the text starts at what followed the part
  assert.equal(left, 'last')
})

test('a part left out from the end of a block keeps the blank line that ends the block', () => {
  // Given a table whose last row is the part extra, then a paragraph
  const text = ['| a |', '| - |', '| 1 |', '<!-- <extra> -->', '| 2 |', '<!-- </extra> -->', '', 'After the table.'].join('\n')

  // When the part is left out
  const left = withPart(text, 'extra', false)

  // Then the table still ends at a blank line, so the paragraph isn't read as a row
  assert.equal(left, ['| a |', '| - |', '| 1 |', '', 'After the table.'].join('\n'))
})

test("a part left out from the end of a file keeps the file's last newline", () => {
  // Given a file whose last lines are the part extra, ending in a newline
  const text = 'first\n// <extra>\ninside\n// </extra>\n'

  // When the part is left out
  const left = withPart(text, 'extra', false)

  // Then the file still ends in a newline
  assert.equal(left, 'first\n')
})

test('a text without the part is left as it is', () => {
  // Given a text with only the part extra

  // When another part is left out
  const same = withPart(TEXT, 'other', false)

  // Then nothing changes
  assert.equal(same, TEXT)
})
