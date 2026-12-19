import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLASSES, STEPS } from './finding-classes.mjs'
import { tableUnder } from './pack-lint.mjs'

const DOC = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'feature-sign-off', 'references', 'finding-classes.md')

test('the reference the conductor reads lists exactly the classes and steps the lint accepts, each as the module describes it', () => {
  // Given the sign-off's finding classes reference
  const doc = readFileSync(DOC, 'utf8')

  // When its two tables are read
  const classes = tableUnder(doc, 'Class: what the fix changes', ['class', 'covers'])
  const steps = tableUnder(doc, 'Step: the earliest that could have caught it', ['step', 'catches it'])

  // Then each holds the module's list, in its order, with its description
  const unquote = (cell) => cell.replace(/^`|`$/g, '')
  assert.deepEqual(Object.fromEntries(classes.map((row) => [unquote(row.class), row.covers])), CLASSES)
  assert.deepEqual(Object.fromEntries(steps.map((row) => [unquote(row.step), row['catches it']])), STEPS)
  assert.deepEqual(classes.map((row) => unquote(row.class)), Object.keys(CLASSES))
  assert.deepEqual(steps.map((row) => unquote(row.step)), Object.keys(STEPS))
})
