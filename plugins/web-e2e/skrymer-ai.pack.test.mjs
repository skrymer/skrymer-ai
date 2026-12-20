import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import { fileURLToPath } from 'node:url'
import pack from './skrymer-ai.pack.mjs'
import react from '../react/skrymer-ai.pack.mjs'

/** The skills the fragment's file rules require for [path] under a web-e2e root at web/, anchored there as the config anchors them. */
const skillsFor = (path) => [
  ...new Set(pack.skills.files.filter((rule) => new RegExp(`(^|/)web/(?:${rule.path.source})`).test(`web/${path}`)).flatMap((rule) => rule.skills)),
]

test('editing a mock handler requires the MSW skill', () => {
  // Given handler files at the usual depths, and a Vitest manual mock that is not one
  const handlers = ['test/mocks/handlers/invoices.ts', 'mocks/handlers.ts', 'test/mocks/node.ts']

  // When the rules are read for each
  const required = handlers.map(skillsFor)

  // Then each handler needs web-e2e:msw, and __mocks__ does not
  for (const skills of required) assert.ok(skills.includes('web-e2e:msw'))
  assert.ok(!skillsFor('src/__mocks__/clock.ts').includes('web-e2e:msw'))
})

test('writing a unit, component or e2e test requires the MSW skill', () => {
  // Given a Vitest component test, an API-client test and a Playwright spec
  const tests = ['src/components/InvoiceList.test.tsx', 'src/api/invoices.spec.ts', 'e2e/invoices.spec.ts']

  // When the rules are read for each
  const required = tests.map(skillsFor)

  // Then each needs web-e2e:msw, and the spec keeps the Playwright skill
  for (const skills of required) assert.ok(skills.includes('web-e2e:msw'))
  assert.ok(required[2].includes('web-e2e:e2e-testing'))
})

test('e2e specs and their support code require the e2e playbook, never the vendored reference', () => {
  // Given a spec and a fixture under e2e/, and an e2e prompt
  const files = ['e2e/invoices.spec.ts', 'e2e/support/fixtures.ts'].map(skillsFor)
  const prompts = pack.skills.prompts.filter((rule) => rule.pattern.test('Write a Playwright check that the invoice list loads'))

  // When the skills they ask for are listed
  const asked = [...files.flat(), ...prompts.flatMap((rule) => rule.skills)]

  // Then each asks for web-e2e:e2e-testing, and none for the vendored skill the model can't invoke
  for (const skills of [...files, prompts.flatMap((rule) => rule.skills)]) assert.ok(skills.includes('web-e2e:e2e-testing'))
  assert.ok(!asked.includes('web-e2e:playwright-best-practices'))
})

const vendored = join(fileURLToPath(new URL('.', import.meta.url)), 'skills', 'playwright-best-practices')

test('the vendored Playwright skill is reference only, and carries none of the workflow\'s notes', () => {
  // Given the vendored skill's files
  const files = readdirSync(vendored, { recursive: true }).filter((name) => name.endsWith('.md'))

  // When its frontmatter and its text are read
  const frontmatter = readFileSync(join(vendored, 'SKILL.md'), 'utf8').match(/^---\n([\s\S]*?)\n---/)[1]
  const noted = files.filter((name) => readFileSync(join(vendored, name), 'utf8').includes('skrymer-ai'))

  // Then the model can't invoke it on its own, and no file holds a workflow note
  assert.match(frontmatter, /^disable-model-invocation: true$/m)
  assert.deepEqual(noted, [])
})

test('a prompt about faking an API response asks for the MSW skill, and one about the clock does not', () => {
  // Given the fragment's prompt rules
  const fires = (words) => pack.skills.prompts.some((rule) => rule.skills.includes('web-e2e:msw') && rule.pattern.test(words))

  // When prompts about API mocks and about time are matched
  // Then only the API ones fire
  assert.ok(fires('mock the users API in this test'))
  assert.ok(fires('why does vi.mock of ofetch break here?'))
  assert.ok(fires('add an MSW handler for invoices'))
  assert.ok(!fires('freeze the clock with vi.useFakeTimers'))
})

test('handlers under test/mocks are outside the react mutation sweep and the TDD gate', () => {
  // Given a handler and the react fragment's mutation and TDD globs
  const handler = 'test/mocks/handlers/invoices.ts'
  const globs = [...react.mutation.source, ...react.tdd.files]

  // When the handler is matched against them
  const matched = globs.filter((glob) => matchesGlob(handler, glob))

  // Then none matches
  assert.deepEqual(matched, [])
})
