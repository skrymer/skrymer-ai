import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import { ESLINT } from '../../web-e2e/lint/eslint-pin.mjs'

const PRESET = join(dirname(fileURLToPath(import.meta.url)), 'eslint-tests.mjs')

// The tests run the real ESLint through npx, so its first download happens before them.
before(() => execFileSync('npx', ['-y', ESLINT, '--version'], { stdio: 'ignore' }))

/** The lines [rule] refuses in each of [files], a path to its lines of code, linted with the preset. */
function refused(rule, files) {
  const dir = tempDir('eslint-tests-')
  const config = `import { testRules } from ${JSON.stringify(pathToFileURL(PRESET).href)}\n\nexport default [{ files: ['**/*.jsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }, ...testRules()]\n`
  for (const [path, lines] of Object.entries({ 'eslint.config.mjs': [config], ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), lines.join('\n'))
  }
  const { stdout, stderr } = spawnSync('npx', ['-y', ESLINT, '--format', 'json', '.'], { cwd: dir, encoding: 'utf8' })
  assert.ok(stdout, stderr)
  const results = JSON.parse(stdout).filter(({ filePath }) => !filePath.endsWith('eslint.config.mjs'))
  for (const { messages } of results) assert.deepEqual(messages.filter(({ fatal }) => fatal), [])
  return Object.fromEntries(results.map(({ filePath, messages }) => [filePath.slice(dir.length + 1), messages.filter(({ ruleId }) => ruleId === `skrymer-ai-tests/${rule}`).map(({ line }) => line)]))
}

test('a table cell read by its position is refused, however the position is written', () => {
  // Given a component test reading cells by index, by slice and at, by destructuring, and through a const
  const files = {
    'src/OrderTable.test.jsx': [
      "const total = within(row).getAllByRole('cell')[3]",
      'const status = row.cells[2]',
      "const rest = within(row).getAllByRole('gridcell').slice(1)",
      "const last = within(row).queryAllByRole('cell').at(-1)",
      "const [, customer] = within(row).getAllByRole('cell')",
      "const cells = within(row).getAllByRole('cell')",
      'expect(cells[0]).toBeVisible()',
      "expect((await within(row).findAllByRole('cell'))[2]).toBeVisible()",
    ],
  }

  // When it is linted
  const lines = refused('cell-by-header', files)

  // Then each read by position is refused, and the list of cells itself is not
  assert.deepEqual(lines, { 'src/OrderTable.test.jsx': [1, 2, 3, 4, 5, 7, 8] })
})

test('a cell found under its header passes, as do rows by position and a cells list that is no table’s', () => {
  // Given tests finding a cell through its header's index, taking rows by position, and reading a game board's cells
  const files = {
    'src/OrderTable.test.jsx': [
      "const header = within(table).getByRole('columnheader', { name: 'Total' })",
      'const native = row.cells[header.cellIndex]',
      "const cell = within(row).getAllByRole('cell')[headers.indexOf(header)]",
      "const [, ...rows] = screen.getAllByRole('row')",
      "const first = screen.getAllByRole('row')[1]",
      "const [...all] = within(row).getAllByRole('cell')",
    ],
    'src/board.test.js': ['expect(board.cells[0]).toBe(empty)'],
  }

  // When they are linted
  const lines = refused('cell-by-header', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/OrderTable.test.jsx': [], 'src/board.test.js': [] })
})

test('fake timers advanced outside act are refused in a component test alone', () => {
  // Given a component test, a hook's test importing Testing Library, and a plain helper's test, each advancing the clock
  const files = {
    'src/Toast.test.jsx': ['vi.advanceTimersByTime(3000)', 'await vi.runAllTimersAsync()', 'vi.runOnlyPendingTimers()'],
    'src/useDelay.test.js': ["import { renderHook } from '@testing-library/react'", 'vi.advanceTimersByTime(3000)'],
    'src/debounce.test.js': ['vi.advanceTimersByTime(3000)'],
  }

  // When they are linted
  const lines = refused('timers-in-act', files)

  // Then the two that render are refused, and the plain one is not
  assert.deepEqual(lines, { 'src/Toast.test.jsx': [1, 2, 3], 'src/useDelay.test.js': [2], 'src/debounce.test.js': [] })
})

test('fake timers advanced inside act pass, as do user-event’s clock and a clean-up', () => {
  // Given a component test advancing in act, plain and async, handing user-event the clock, and draining timers after each test
  const files = {
    'src/Toast.test.jsx': [
      'act(() => vi.advanceTimersByTime(3000))',
      'await act(async () => { await vi.advanceTimersByTimeAsync(3000) })',
      'React.act(() => { vi.runAllTimers() })',
      'const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })',
      'afterEach(() => { vi.runOnlyPendingTimers(); vi.useRealTimers() })',
    ],
  }

  // When it is linted
  const lines = refused('timers-in-act', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/Toast.test.jsx': [] })
})

test('a wait or a user action after the clock is faked is refused, whether the test or a hook faked it', () => {
  // Given tests that wait and click under fake timers, faked in the test, in a file's beforeEach and in a describe's
  const files = {
    'src/Toast.test.jsx': [
      "it('hides', async () => {",
      '  vi.useFakeTimers()',
      '  await user.click(button)',
      "  await screen.findByRole('status')",
      '  await waitFor(() => expect(toast).toBeVisible())',
      '})',
    ],
    'src/Banner.test.jsx': ['beforeEach(() => { vi.useFakeTimers() })', "it('hides', async () => {", "  await screen.findByRole('status')", '})'],
    'src/Menu.test.jsx': [
      "describe('timed', () => {",
      '  beforeEach(() => { vi.useFakeTimers() })',
      "  it.each([1, 2])('closes after %i', async () => { await userEvent.hover(item) })",
      '})',
      "it('opens', async () => { await screen.findByRole('menu') })",
    ],
  }

  // When they are linted
  const lines = refused('no-wait-under-fake-timers', files)

  // Then each frozen wait is refused, and the one outside the describe is not
  assert.deepEqual(lines, { 'src/Toast.test.jsx': [3, 4, 5], 'src/Banner.test.jsx': [3], 'src/Menu.test.jsx': [3] })
})

test('a wait the fake clock does not freeze passes', () => {
  // Given waits before faking, after going back to real timers, under a clock that advances itself or fakes only Date, and in a neighbouring test
  const files = {
    'src/Toast.test.jsx': [
      "it('before', async () => { await user.click(button); vi.useFakeTimers(); act(() => vi.advanceTimersByTime(3000)) })",
      "it('after', async () => { vi.useFakeTimers(); vi.useRealTimers(); await screen.findByRole('status') })",
      "it('advancing', async () => { vi.useFakeTimers({ shouldAdvanceTime: true }); await screen.findByRole('status') })",
      "it('date', async () => { vi.useFakeTimers({ toFake: ['Date'] }); await user.click(button) })",
      "it('neighbour', async () => { await screen.findByRole('status') })",
    ],
    'src/Clocked.test.jsx': [
      'const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })',
      "it('clicks', async () => { vi.useFakeTimers(); await user.click(button) })",
    ],
  }

  // When they are linted
  const lines = refused('no-wait-under-fake-timers', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/Toast.test.jsx': [], 'src/Clocked.test.jsx': [] })
})

test('a test with a bare marker, or without its When or Then, is refused, in Vitest and Playwright alike', () => {
  // Given a component test with bare markers, one with none, and a spec missing its Then
  const files = {
    'src/Cart.test.jsx': ["it('adds', () => {", '  // Given', '  // When:', '  add()', '  // Then the cart holds it', '})', "it('clears', () => {", '  clear()', '})'],
    'e2e/cart.spec.js': ["test('checks out', async ({ page }) => {", '  // When the user checks out', "  await page.goto('/')", '})'],
  }

  // When they are linted
  const lines = refused('described-markers', files)

  // Then each bare marker is refused on its line, and each missing one on its test
  assert.deepEqual(lines, { 'src/Cart.test.jsx': [2, 3, 7, 7], 'e2e/cart.spec.js': [1] })
})

test('described markers pass, with no Given needed, two on one line, and nothing asked of what is no test', () => {
  // Given a test without a Given, one naming two markers on a line, a table of cases, a todo, and Playwright's own calls
  const files = {
    'src/Cart.test.jsx': [
      "it('adds', () => {",
      '  // When a book is added',
      '  add()',
      '  // Then the cart holds it',
      '})',
      "it.each([1, 2])('holds %i', (count) => {",
      '  // Given the cart, When it renders',
      '  render()',
      '  // Then it says the count',
      '})',
      "it.todo('empties')",
      "describe('totals', () => { beforeEach(() => { reset() }) })",
    ],
    'e2e/cart.spec.js': ["test.skip(({ isMobile }) => !isMobile, 'Phones only')", 'test.beforeEach(async ({ page }) => { await page.goto("/") })', "test.describe('cart', () => { setup() })"],
  }

  // When they are linted
  const lines = refused('described-markers', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/Cart.test.jsx': [], 'e2e/cart.spec.js': [] })
})
