import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lineOf, overlaps, rangeMajor, versionIn } from './versions.mjs'

test('a range gives mise the line it pins: an exact version whole, a named minor kept, a caret its major, an upper bound its highest major', () => {
  // Given the ranges a package manager pin takes
  const ranges = ['12.29.0', '~12.29.0', '10.4', '^12', '^12.29.0', '>=12 <13', '<13', '<=12.4', '12.x', '>=12.3', '^0.4.2']

  // When each is read for mise
  const lines = ranges.map(lineOf)

  // Then each keeps what it names, up to the minor, and a range bounded above only gives the highest major below its bound
  assert.deepEqual(lines, ['12.29.0', '12.29', '10.4', '12', '12', '12', '12', '12', '12', '12.3', '0.4'])
})

test('a range\'s major is its lowest version\'s, or the highest it admits when bounded above only, and 0 when it doesn\'t read', () => {
  // Given ranges bounded below, above only, and none that reads
  const ranges = ['^12', '>=12 <13', '<13', '<12.1', 'latest', '']

  // When each one's major is read
  const majors = ranges.map(rangeMajor)

  // Then <13 admits 12 at most, <12.1 admits 12.0, and an unreadable range pins none
  assert.deepEqual(majors, [12, 12, 12, 12, 0, 0])
})

test('two ranges overlap when some version satisfies both, mise\'s partial versions among them', () => {
  // Given a manifest's ^12 and mise values in and out of it, and alternatives
  const cases = [
    ['12', '^12', true],
    ['12.29.0', '^12', true],
    ['11', '^12', false],
    ['13', '^12', false],
    ['12', '~12.28.0', true],
    ['12.27', '~12.28.0', false],
    ['10.4.1', '^9 || ^10', true],
    ['12', '<12', false],
    ['latest', '^12', false],
  ]

  // When each pair is checked
  const found = cases.map(([a, b]) => overlaps(a, b))

  // Then only the pairs some version satisfies overlap
  assert.deepEqual(found, cases.map(([, , expected]) => expected))
})

test('a range\'s lowest version is its major and minor, as setup compares a pack\'s caret ranges', () => {
  // Given a caret range, an installed version, and a lower bound
  // When each is read
  // Then each gives its lowest major and minor, and an unreadable one none
  assert.deepEqual(versionIn('^19.0.0'), [19, 0])
  assert.deepEqual(versionIn('19.2.1'), [19, 2])
  assert.deepEqual(versionIn('>=3'), [3, 0])
  assert.equal(versionIn('latest'), null)
})
