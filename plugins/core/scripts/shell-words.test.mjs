import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stepsOf } from './shell-words.mjs'

/** [steps] as nested arrays: a command its words, one the shell completes marked `?`, a script of its own in an array of its own. */
const shown = (steps) => steps.map(({ words, inner, subshell }) => (subshell ? { subshell: shown(subshell) } : [...words.map(({ value, known }) => (known ? value : `${value}?`)), ...inner.map((script) => ({ inner: shown(script) }))]))

test('a script is read as the simple commands the shell runs, quotes, comments, redirects and heredocs taken off', () => {
  // Given scripts holding each
  const scripts = [
    ['a "b  c"\'d\'e\\ f && g;h|i # j; k\nl', [['a', 'b  cde f'], ['g'], ['h'], ['i'], ['l']]],
    ['a 2>/dev/null >"b c" <d e', [['a', 'e']]],
    ['a \\\n  b', [['a', 'b']]],
    ['a "b\nc" d', [['a', 'b\nc', 'd']]],
    ["cat <<'E O' <<-X | tr a b\nit's $(c)\nE O\n\tmore\n\tX\nd", [['cat'], ['tr', 'a', 'b'], ['d']]],
    ['bash <<X\na b\nX', [['bash'], { subshell: [['a', 'b']] }]],
    ['(a; b) && c', [{ subshell: [['a'], ['b']] }, ['c']]],
    ['a "x$(b "c)")y" `d e` $F *.ts', [['a', 'xy?', '?', '$F?', '*.ts?', { inner: [['b', 'c)']] }, { inner: [['d', 'e']] }]]],
  ]

  // When each is read
  const read = scripts.map(([script]) => shown(stepsOf(script)))

  // Then its commands are its words, in order
  assert.deepEqual(read, scripts.map(([, commands]) => commands))
})

test('a script cut short anywhere is still read to its end', () => {
  // Given a script using every form
  const script = 'if a "b $(c `d (g` \'e\')"; then (f <<-X >g 2>&1 | h `i "j"`); fi # k\n\tl\n\tX\nm \\'

  // When every prefix and suffix of it is read
  const reads = Array.from(script, (_, i) => [stepsOf(script.slice(0, i)), stepsOf(script.slice(i))])

  // Then each ends in a list of steps
  assert.ok(reads.flat().every(Array.isArray))
})
