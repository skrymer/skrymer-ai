import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowMovesOntoASchema, reachTheVerdictLast, scopeObservedFailureToProductionWrites } from './tdd-instructions.mjs'

const LOOSE = `  - A test added to drive new behavior must be observed failing for
    the right reason (an assertion, not a syntax or import error) in
    a prior test run before production code may be written to satisfy
    it.`

test('the observed-failure rule is scoped to the production write, never the write adding the test', () => {
  // Given
  const defaults = `### Red phase\n${LOOSE}\n  - Another rule.`

  // When
  const instructions = scopeObservedFailureToProductionWrites(defaults)

  // Then
  assert.doesNotMatch(instructions, /A test added to drive new behavior must be observed failing/)
  assert.match(instructions, /This\n    gates the production write, never the write that adds the test/)
  assert.match(instructions, /^### Red phase\n[\s\S]*\n  - Another rule\.$/)
})

test('defaults without the loose wording pass through unchanged', () => {
  // Given
  const defaults = '### Red phase\n  - A rule upstream has reworded.'

  // When
  const instructions = scopeObservedFailureToProductionWrites(defaults)

  // Then
  assert.equal(instructions, defaults)
})

test('moving a check onto a schema is a refactor, and a rule the move adds is new behaviour', () => {
  // Given the refactor examples Probity ships, with the one on helpers among them
  const helpers = `  - Extracting helpers whose behavior already lives elsewhere (covered
    by existing tests). Extracting a helper whose behavior appears
    nowhere else is net new and requires a failing test first.`
  const defaults = `### Refactor phase\n${helpers}\n  - Another example.`

  // When the clause is added
  const instructions = allowMovesOntoASchema(defaults)

  // Then it follows that example, names both sides, and leaves the rest as it was
  assert.ok(instructions.startsWith(`### Refactor phase\n${helpers}\n  - Moving an existing inline check onto a library or a schema`))
  assert.match(instructions, /A rule the\n    replaced code does not enforce is new behavior and requires a\n    failing test first/)
  assert.ok(instructions.endsWith('\n  - Another example.'))
})

test('defaults without the example on helpers get no clause on schemas', () => {
  // Given defaults upstream has reworded
  const defaults = '### Refactor phase\n  - An example upstream has reworded.'

  // When the clause is added
  const instructions = allowMovesOntoASchema(defaults)

  // Then they pass through unchanged
  assert.equal(instructions, defaults)
})

test('a write that adds a test is reasoned about before its verdict, and any other write is judged as before', () => {
  // Given Probity's rules
  const defaults = '## TDD rules\n\nThe rules.'

  // When the order of the answer is added
  const instructions = reachTheVerdictLast(defaults)

  // Then it follows the rules, puts the reason first, and is for a write that adds a test alone
  assert.ok(instructions.startsWith(`${defaults}\n\n### When the pending write adds a test, reach the verdict last\n`))
  assert.match(instructions, /For a write that adds a test, and only then/)
  assert.ok(instructions.indexOf('{"reason":') < instructions.indexOf('"kind":"pass"|"violation"}'))
})
