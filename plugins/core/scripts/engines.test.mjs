import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ENGINES } from './engines.mjs'

const { targets, mutants, survivors } = ENGINES.stryker

/** A Stryker `mutation.json` (schema 1) holding [files], each a path mapped to its mutants. */
const report = (files) =>
  JSON.stringify({
    schemaVersion: '1.0',
    thresholds: { high: 80, low: 60 },
    projectRoot: '/work/acme/web',
    files: Object.fromEntries(Object.entries(files).map(([file, mutants]) => [file, { language: 'typescript', source: '', mutants }])),
  })

const mutant = ({ id = '1', mutatorName = 'EqualityOperator', replacement = 'a <= b', status = 'Survived', line = 14 }) => ({
  id,
  mutatorName,
  replacement,
  status,
  static: false,
  coveredBy: [],
  location: { start: { line, column: 3 }, end: { line, column: 9 } },
})

test('Stryker survivors are the mutants no test detected', () => {
  // Given a report with a survivor, an uncovered mutant, and mutants that were killed, timed out or never compiled
  const json = report({
    'src/utils/cart.ts': [
      mutant({ id: '1', line: 14 }),
      mutant({ id: '2', status: 'Killed', line: 15 }),
      mutant({ id: '3', status: 'Timeout', line: 16 }),
    ],
    'src/components/CartLine.tsx': [
      mutant({ id: '4', mutatorName: 'ObjectLiteral', replacement: '{}', status: 'NoCoverage', line: 39 }),
      mutant({ id: '5', status: 'CompileError', line: 40 }),
    ],
  })

  // When the survivors are parsed
  const found = survivors(json)

  // Then only the two undetected mutants come back, keyed to their file and starting line
  assert.deepEqual(found, [
    { file: 'src/utils/cart.ts', line: 14, mutator: 'EqualityOperator', replacement: 'a <= b', status: 'Survived' },
    { file: 'src/components/CartLine.tsx', line: 39, mutator: 'ObjectLiteral', replacement: '{}', status: 'NoCoverage' },
  ])
})

test('a multi-line replacement is folded onto one line and capped', () => {
  // Given a survivor whose replacement is a block spanning lines, tabs and all
  const body = `{\n\tconst total = lines.reduce((sum, line) => sum + line.price * line.quantity, 0)\n\treturn total\n}`
  const json = report({ 'src/utils/cart.ts': [mutant({ mutatorName: 'BlockStatement', replacement: body })] })

  // When the survivors are parsed
  const [found] = survivors(json)

  // Then the replacement has no line breaks or tabs, and stops at 80 characters with an ellipsis
  assert.doesNotMatch(found.replacement, /[\n\t]/)
  assert.equal(found.replacement.length, 80)
  assert.ok(found.replacement.startsWith('{ const total = lines.reduce('))
  assert.ok(found.replacement.endsWith('…'))
})

test('Stryker targets are the scoped files themselves', () => {
  // Given two scoped files
  const files = ['src/utils/cart.ts', 'src/components/CartLine.tsx']

  // When the targets are computed
  const found = targets(files)

  // Then each file is its own --mutate target
  assert.deepEqual(found, files)
})

test('a route file named with brackets has them escaped, so Stryker does not read them as a glob class', () => {
  // Given a dynamic route and a catch-all route
  const files = ['src/app/blog/[slug]/page.tsx', 'src/app/docs/[...path]/page.tsx']

  // When the targets are computed
  const found = targets(files)

  // Then each opening bracket matches itself
  assert.deepEqual(found, ['src/app/blog/[[]slug]/page.tsx', 'src/app/docs/[[]...path]/page.tsx'])
})

test('the Stryker mutants are every one made, those that never ran marked with why', () => {
  // Given a report with mutants that survived, were killed or timed out, and ones that never ran
  const json = report({
    'src/utils/cart.ts': [mutant({}), mutant({ status: 'Killed' }), mutant({ status: 'Timeout' })],
    'src/pages/Home.tsx': [mutant({ status: 'CompileError' }), mutant({ status: 'RuntimeError' }), mutant({ status: 'Ignored' })],
  })

  // When its mutants are read
  const found = mutants(json)

  // Then each names its file, and those that never ran carry what became of them
  const [cart, home] = ['src/utils/cart.ts', 'src/pages/Home.tsx']
  assert.deepEqual(found, [{ file: cart }, { file: cart }, { file: cart }, { file: home, lost: 'failed to compile' }, { file: home, lost: 'crashed' }, { file: home, lost: 'ignored' }])
})
