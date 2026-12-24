import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import { ESLINT, TEST_LINTERS } from '../../web-e2e/lint/eslint-pin.mjs'

const PRESET = join(dirname(fileURLToPath(import.meta.url)), 'eslint-tests.mjs')

// The tests run the real ESLint through npx, so its first download happens before them.
before(() => execFileSync('npx', ['-y', ESLINT, '--version'], { stdio: 'ignore' }))

/** The lines [rule] refuses in each of [files], a path to its lines of code, linted with the preset given [options]. */
function refused(rule, files, options = '') {
  const dir = tempDir('eslint-tests-')
  const config = `import { testRules } from ${JSON.stringify(pathToFileURL(PRESET).href)}\n\nexport default [{ files: ['**/*.jsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }, ...testRules(${options})]\n`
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
      "expect(screen.getByRole('row', { name: /A-1/ }).cells[2]).toBeVisible()",
      'expect(table.rows[1].cells[2]).toBeVisible()',
    ],
  }

  // When it is linted
  const lines = refused('cell-by-header', files)

  // Then each read by position is refused, and the list of cells itself is not
  assert.deepEqual(lines, { 'src/OrderTable.test.jsx': [1, 2, 3, 4, 5, 7, 8, 9, 10] })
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
      "const fifteenth = screen.getAllByRole('gridcell', { name: '15' })[0]",
      'expect(onSave.mock.calls[0][0].cells[0]).toBe(1)',
      'expect(notebook.cells[1]).toBe(2)',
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
    'src/Helper.test.jsx': ['function advance() { vi.advanceTimersByTime(3) }', 'act(advance)', 'advance()'],
  }

  // When they are linted
  const lines = refused('timers-in-act', files)

  // Then the two that render are refused, and the plain one is not
  assert.deepEqual(lines, { 'src/Toast.test.jsx': [1, 2, 3], 'src/useDelay.test.js': [2], 'src/debounce.test.js': [], 'src/Helper.test.jsx': [1] })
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
      'const advance = () => vi.advanceTimersByTime(3)',
      'act(() => advance())',
      'act(advance)',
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

test('a wait is judged by the clock as it runs: set as the file is collected, by hooks from the outside in, or in the hook that waits', () => {
  // Given clocks faked in a describe, by a nested hook written above a file-level one that restores it, in the waiting hook, and beside user-event's own clock
  const files = {
    'src/Collected.test.jsx': ["describe('d', () => {", '  vi.useFakeTimers()', "  it('x', async () => { await screen.findByText('x') })", '})', "it('y', async () => { await screen.findByText('y') })"],
    'src/Nested.test.jsx': ["describe('d', () => {", '  beforeEach(() => { vi.useFakeTimers() })', "  it('x', async () => { await screen.findByText('x') })", '})', 'beforeEach(() => { vi.useRealTimers() })'],
    'src/Restored.test.jsx': ["describe('d', () => {", '  beforeEach(() => { vi.useRealTimers() })', "  it('x', async () => { await screen.findByText('x') })", '})', 'beforeEach(() => { vi.useFakeTimers() })'],
    'src/Hook.test.jsx': ['beforeEach(async () => {', "  await screen.findByText('before')", '  vi.useFakeTimers()', "  await screen.findByText('after')", '})'],
    'src/Clocked.test.jsx': ['const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })', "it('clicks', async () => { vi.useFakeTimers(); await user.click(button) })"],
  }

  // When they are linted
  const lines = refused('no-wait-under-fake-timers', files)

  // Then only the waits that run on a frozen clock are refused; Testing Library waits on a timer after each user action, whatever clock user-event has
  assert.deepEqual(lines, { 'src/Clocked.test.jsx': [2], 'src/Collected.test.jsx': [3], 'src/Hook.test.jsx': [4], 'src/Nested.test.jsx': [3], 'src/Restored.test.jsx': [] })
})

test("a waitFor on a mock's calls is refused while setInterval alone is faked, since no DOM change makes it look again, and one on the DOM is not", () => {
  // Given waits on a mock under a faked setInterval, on the DOM, with the timers real again, and on a mock with only the date faked
  const files = {
    'src/Save.test.jsx': [
      "const POLL = { toFake: ['Date', 'setInterval', 'clearInterval'] }",
      "it('mock', async () => { vi.useFakeTimers(POLL); await waitFor(() => expect(onSave).toHaveBeenCalledWith(1)) })",
      "it('block', async () => { vi.useFakeTimers(POLL); await waitFor(() => { expect(onSave).not.toHaveBeenCalled() }) })",
      "it('dom', async () => { vi.useFakeTimers(POLL); await waitFor(() => expect(screen.getByRole('status')).toBeVisible()) })",
      "it('real', async () => { vi.useFakeTimers(POLL); vi.useRealTimers(); await waitFor(() => expect(onSave).toHaveBeenCalled()) })",
      "it('date', async () => { vi.useFakeTimers({ toFake: ['Date'] }); await waitFor(() => expect(onSave).toHaveBeenCalled()) })",
    ],
  }

  // When they are linted
  const lines = refused('no-wait-under-fake-timers', files)

  // Then only the two on a mock with the interval faked are refused
  assert.deepEqual(lines, { 'src/Save.test.jsx': [2, 3] })
})

test('a wait the fake clock does not freeze passes', () => {
  // Given waits before faking, after going back to real timers, under a clock that advances itself or leaves the timers real, through Vitest's own wait, and in a neighbouring test
  const files = {
    'src/Toast.test.jsx': [
      "it('before', async () => { await user.click(button); vi.useFakeTimers(); act(() => vi.advanceTimersByTime(3000)) })",
      "it('after', async () => { vi.useFakeTimers(); vi.useRealTimers(); await screen.findByRole('status') })",
      "it('advancing', async () => { vi.useFakeTimers({ shouldAdvanceTime: true }); await screen.findByRole('status') })",
      "it('date', async () => { vi.useFakeTimers({ toFake: ['Date'] }); await user.click(button) })",
      "it('neighbour', async () => { await screen.findByRole('status') })",
      "it('kept', async () => { vi.useFakeTimers({ toNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }); await screen.findByRole('status') })",
      "const DATE_ONLY = { toFake: ['Date'] }",
      "it('named', async () => { vi.useFakeTimers(DATE_ONLY); await screen.findByRole('status') })",
      "it('imported', async () => { vi.useFakeTimers(clockOptions); await screen.findByRole('status') })",
      "it('interval', async () => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); await screen.findByRole('status') })",
      "it('polls', async () => { vi.useFakeTimers(); await vi.waitFor(() => expect(done).toBe(true)) })",
    ],
  }
  const frozen = { 'src/Toast.test.jsx': ["it('x', async () => { vi.useFakeTimers(); await screen.findByRole('status') })"] }
  const timeout = { 'src/Toast.test.jsx': ["it('x', async () => { vi.useFakeTimers({ toFake: ['setTimeout'] }); await screen.findByRole('status') })"] }

  // When they are linted, and a frozen one in a project whose clock advances by itself
  const lines = refused('no-wait-under-fake-timers', files)
  const advancing = refused('no-wait-under-fake-timers', frozen, '{ clockAdvances: true }')

  // Then none is refused, though one with setTimeout alone faked is
  assert.deepEqual(lines, { 'src/Toast.test.jsx': [] })
  assert.deepEqual(advancing, { 'src/Toast.test.jsx': [] })
  assert.deepEqual(refused('no-wait-under-fake-timers', timeout), { 'src/Toast.test.jsx': [1] })
})

test('a test with a bare marker, or without its When or Then, is refused, in Vitest and Playwright alike', () => {
  // Given a component test with bare markers, one with none, one joining two bare ones, and a spec missing its Then
  const files = {
    'src/Cart.test.jsx': ["it('adds', () => {", '  // Given', '  // When:', '  add()', '  // Then the cart holds it', '})', "it('clears', () => {", '  clear()', '})', "it('totals', () => {", '  // When / Then', '  total()', '})'],
    'e2e/cart.spec.js': ["test('checks out', async ({ page }) => {", '  // When the user checks out', "  await page.goto('/')", '})'],
  }

  // When they are linted
  const lines = refused('described-markers', files)

  // Then each bare marker is refused on its line, and each missing one on its test
  assert.deepEqual(lines, { 'src/Cart.test.jsx': [2, 3, 7, 7, 11], 'e2e/cart.spec.js': [1] })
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
      "const withDb = test.extend('db', async ({}, { onCleanup }) => { onCleanup(close); return db })",
    ],
    'e2e/cart.spec.js': ["test.skip(({ isMobile }) => !isMobile, 'Phones only')", "test.skip(({ isMobile }) => { return isMobile }, 'Desktops only')", 'test.beforeEach(async ({ page }) => { await page.goto("/") })', "test.describe('cart', () => { setup() })"],
  }

  // When they are linted
  const lines = refused('described-markers', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/Cart.test.jsx': [], 'e2e/cart.spec.js': [] })
})

test('a component’s test in another folder than its component is refused, and one beside it, or named for no component, is not', () => {
  // Given a component tested from a __tests__ folder, ones tested beside themselves through an alias, one a folder, and tests of data and of a behaviour across two components
  const files = {
    'src/OrderTable.jsx': ['export const OrderTable = () => null'],
    'src/__tests__/OrderTable.test.jsx': ["import { OrderTable } from '../OrderTable'"],
    'src/orders/Cart.jsx': ['export const Cart = () => null'],
    'src/orders/Cart.test.jsx': ["import { Cart } from '@/orders/Cart'"],
    'src/Tabs/index.jsx': ['export const Tabs = () => null'],
    'src/Tabs.test.jsx': ["import { Tabs } from '@/Tabs'"],
    'src/orders/orders.test.jsx': ["import { orders } from '../../test/mocks/handlers/orders'"],
    'src/__tests__/order-table.test.jsx': ["import { OrderTable } from '../order-table'"],
    'src/orders/Missing.test.jsx': ["import { Missing } from './Missing'"],
    'src/orders/checkout.test.jsx': ["import { Cart } from './Cart'", "import { OrderTable } from '../OrderTable'"],
  }

  // When they are linted
  const lines = refused('beside-its-component', files)

  // Then only the two in __tests__ are refused, at their import
  assert.deepEqual(Object.entries(lines).filter(([, found]) => found.length), [['src/__tests__/OrderTable.test.jsx', [1]], ['src/__tests__/order-table.test.jsx', [1]]])
})

test('where the project has renderWithProviders, a test that renders by itself is refused, the helper is not, and elsewhere neither is', () => {
  // Given a test importing render, one going through the helper with a client of its own, and the helper itself
  const files = {
    'src/A.test.jsx': ["import { render, screen } from '@testing-library/react'"],
    'src/B.test.jsx': ["import { renderHook, screen } from '@testing-library/react'", "import { renderWithProviders } from '../test/utils'", 'const queryClient = new QueryClient()'],
    'test/utils.jsx': ["import { render } from '@testing-library/react'", 'export const queryClient = new QueryClient()'],
  }

  // When they are linted with the option on, and without it
  const [on, off] = ['{ providers: true }', ''].map((options) => refused('renders-with-providers', files, options))

  // Then only the first test is refused, and only with the option
  assert.deepEqual(on, { 'src/A.test.jsx': [1], 'src/B.test.jsx': [], 'test/utils.jsx': [] })
  assert.deepEqual(off, { 'src/A.test.jsx': [], 'src/B.test.jsx': [], 'test/utils.jsx': [] })
})

test('a spec or its support that reaches the database or a test-only endpoint is refused, and seeding through the public API is not', () => {
  // Given a spec and a fixture each going behind the API, a spec seeding through it, and a backend script outside e2e/
  const files = {
    'e2e/orders.spec.js': ["import { Client } from 'pg'", "await request.post('/api/test/reset')", 'await request.post(`${origin}/api/test/reset`)', 'await request.post(`http://localhost:${port}/api/test/reset`)', "await request.post('api/test')"],
    'e2e/support/db.js': ["const { PrismaClient } = require('@prisma/client')", "const db = await import('drizzle-orm/node-postgres')", "export { Client } from 'pg'", "import { PrismaClient as Db } from '@prisma/client'"],
    'e2e/cart.spec.js': ["await request.post('/api/orders', { data: anOrder() })", "await request.get('/api/tests/1')", "import page from 'pg-page'", "import { OrderStatus } from '@prisma/client'", 'const row = `${name} api/test`'],
    'scripts/seed.js': ["import { Client } from 'pg'"],
  }

  // When they are linted
  const lines = refused('seeds-through-the-api', files)

  // Then only what goes behind the API under e2e/ is refused
  assert.deepEqual(lines, { 'e2e/cart.spec.js': [], 'e2e/orders.spec.js': [1, 2, 3, 4, 5], 'e2e/support/db.js': [1, 2, 3, 4], 'scripts/seed.js': [] })
})

test('random data in a spec or its support is refused, however it is made', () => {
  // Given specs and support making data with crypto, Math.random and the packages that make values up
  const files = {
    'e2e/support/keys.js': [
      "import { randomUUID as id } from 'node:crypto'",
      "import { faker } from '@faker-js/faker'",
      "import { v4 } from 'uuid'",
      "import { nanoid } from 'nanoid'",
      "export { v7 } from 'uuid'",
      "const chance = require('chance')",
      "const lazy = await import('@faker-js/faker')",
      "import * as nodeCrypto from 'node:crypto'",
      'const bytes = nodeCrypto.randomBytes(8)',
      'const key = id()',
      "export * from '@faker-js/faker'",
      "const e = require('crypto').randomUUID()",
      "import * as c from 'node:crypto'",
      'const f = c.randomUUID()',
      "const { v4: make } = require('uuid')",
      "import * as u from 'uuid'",
      'const g = u.v4()',
    ],
    'e2e/orders.spec.js': [
      'const a = crypto.randomUUID()',
      'const b = globalThis.crypto.randomUUID()',
      'const c = `order-${Math.random().toString(36).slice(2)}`',
      'const { randomUUID } = crypto',
      'const d = randomUUID()',
      'const ids = Array.from({ length: 2 }, Math.random)',
      'const more = rows.map(randomUUID)',
      'const { random } = Math',
      'const e = `order-${random()}`',
      "expect((await request.post('/api/orders', { data: { id: crypto.randomUUID() } })).ok()).toBe(true)",
    ],
  }

  // When they are linted
  const lines = refused('steady-data', files)

  // Then each is refused
  assert.deepEqual(lines, { 'e2e/support/keys.js': [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16], 'e2e/orders.spec.js': [1, 2, 3, 5, 6, 7, 9, 10] })
})

test('data keyed by the clock is refused, directly or through a const', () => {
  // Given a spec putting the time into strings: in a template, a sum, a conversion and through consts
  const files = {
    'e2e/orders.spec.js': [
      'const a = `e2e-${Date.now()}@example.com`',
      "const b = 'order-' + Date.now()",
      'const c = `order-${new Date().toISOString()}`',
      'const d = `order-${new Date().getTime()}`',
      'const stamp = Date.now()',
      'const e = `order-${stamp}`',
      'const f = `order-${Math.floor(Date.now() / 1000)}`',
      'const g = Date.now().toString(36)',
      'const h = String(Date.now())',
      'const i = `order-${+new Date()}`',
      "const j = `order-${new Date().toISOString().replace(/:/g, '')}`",
      'const k = `order-${Date.now().toString().slice(0, 8)}`',
      "expect((await request.post('/api/orders', { data: { reference: `order-${Date.now()}` } })).ok()).toBe(true)",
      'const l = `order-${process.env.RUN_ID ?? Date.now()}`',
      'const m = (+new Date()).toString(36)',
      'const at = new Date().getTime()',
      'const n = String(at)',
      "const o = `order-${new Date().toISOString().split('.')[0]}`",
      "const p = ['order', Date.now()].join('-')",
      "const prefix = 'order-'",
      'const q = prefix + Date.now()',
      'const uniq = () => Date.now()',
      'const r = `order-${uniq()}`',
      'let once = Date.now()',
      'const t = `order-${once}`',
      'const v = `order-${performance.now()}`',
      "await request.post('/api/pages', { data: { path: `/docs/${Date.now()}` } })",
      'const shared = `order-${Date.now()}`',
      'console.log(shared)',
      "await page.getByLabel('Name').fill(shared)",
    ],
  }

  // When it is linted
  const lines = refused('steady-data', files)

  // Then each reading of the clock is refused once, where it is made
  assert.deepEqual(lines, { 'e2e/orders.spec.js': [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 21, 22, 24, 26, 27, 28] })
})

test('steady keys, elapsed time, a day, a fixed or stubbed source and the report’s own texts pass', () => {
  // Given a spec doing each, and a unit test, which the rule doesn't judge
  const files = {
    'e2e/orders.spec.js': [
      "import { createHash } from 'node:crypto'",
      "import { v5 } from 'uuid'",
      'const key = `${testInfo.testId}-${testInfo.retry}-${counter++}`',
      'const kept = `${process.env.RUN_ID}-${testInfo.testId}`',
      'const started = Date.now()',
      'console.log(`took ${Date.now() - started}ms at ${new Date().toISOString()}`)',
      'const took = `${Date.now() - started}ms`',
      'const deadline = Date.now() + 5_000',
      'while (Date.now() < deadline) await poll()',
      "await page.clock.setFixedTime(new Date('2026-03-01T09:00:00Z'))",
      "const fixed = `order-${new Date('2026-03-01').toISOString()}`",
      'await page.clock.install({ time: new Date() })',
      'const today = new Date().toISOString().slice(0, 10)',
      "const booking = { startsAt: `${today}T09:00:00Z`, day: new Date().toISOString().split('T')[0] }",
      'await expect(page.getByText(`© ${new Date().getFullYear()}`)).toBeVisible()',
      "await page.getByText('Due ' + new Date().toLocaleDateString('en-GB')).click()",
      'await page.addInitScript(() => { Math.random = () => 0.5 })',
      'await page.screenshot({ path: `shots/${Date.now()}.png` })',
      'if (late) throw new Error(`not ready at ${Date.now()}`)',
      "testInfo.annotations.push({ type: 'at', description: `${Date.now()}` })",
      'const shot = `shots/${Date.now()}.png`',
      'await page.screenshot({ path: shot })',
      'await download.saveAs(`out/${Date.now()}.csv`)',
      'await page.screenshot({ path: `shots/${crypto.randomUUID()}.png` })',
      "testInfo.annotations.push({ type: 'id', description: crypto.randomUUID() })",
      'const soon = `/orders?dueBefore=${new Date(Date.now() + 86_400_000).toISOString()}`',
      "const field = `${new Date().toISOString().slice(0, 16)}`",
      'const late = `${Date.now() < deadline}`',
      'const due = new Date()',
      'due.setUTCHours(0, 0, 0, 0)',
      'const url = `/orders?due=${due.toISOString()}`',
      "const month = `Spent in ${new Date().toLocaleString('en-GB', { month: 'long' })}`",
      'function randomInt(seed) { return (seed * 7) % 5 }',
      'const picked = randomInt(3)',
      "const { validate } = await import('uuid')",
      "const { v5: named } = require('uuid')",
      "import * as steady from 'uuid'",
      "const id = steady.v5('a', steady.v5.URL)",
    ],
    'src/id.test.js': ['const a = `x-${Date.now()}-${Math.random()}`'],
  }

  // When they are linted
  const lines = refused('steady-data', files)

  // Then none is refused
  assert.deepEqual(lines, { 'e2e/orders.spec.js': [], 'src/id.test.js': [] })
})

test('code that names itself is judged without the lint run failing', () => {
  // Given helpers that call themselves and each other, and variables set from themselves
  const files = {
    'e2e/loop.spec.js': [
      'const again = () => (done ? Date.now() : again())',
      'const a = `x-${again()}`',
      'const g = () => h()',
      'const h = () => g()',
      'const b = String(g())',
      "let c = c + 'x'",
      'const d = `y-${c}`',
      'const own = own',
      'const e = own.randomUUID()',
      'const f = `z-${f}-${Date.now()}`',
    ],
  }

  // When they are linted
  const lines = refused('steady-data', files)

  // Then the clock is still found and the rest is let be
  assert.deepEqual(lines, { 'e2e/loop.spec.js': [1, 10] })
})

test('a fixture keyed by workerIndex is refused, and one keyed by parallelIndex is not', () => {
  // Given fixtures naming their owner by workerIndex, as a member, destructured and from the environment, a port and an annotation using it, and one by parallelIndex
  const files = { 'e2e/support/owner.js': ['const a = `owner-${workerInfo.workerIndex}`', 'const { workerIndex } = workerInfo', 'const c = `owner-${workerIndex}`', 'const d = `owner-${process.env.TEST_WORKER_INDEX}`', 'const port = 9000 + workerInfo.workerIndex', "testInfo.annotations.push({ type: 'worker', description: String(testInfo.workerIndex) })", 'const b = `owner-${workerInfo.parallelIndex}`'] }

  // When they are linted
  const lines = refused('parallel-index', files)

  // Then the owners named by workerIndex are refused, and a port and an annotation are not
  assert.deepEqual(lines, { 'e2e/support/owner.js': [1, 2, 4] })
})

/** What parses the TypeScript starters. */
const TYPESCRIPT = ['typescript-eslint@8.77.0', 'typescript@6.0.3']

/** Where npx keeps the plugins the preset takes rules from, installed on first use. */
const linterModules = () => {
  const path = execFileSync('npx', ['-y', ...[ESLINT, ...TEST_LINTERS, ...TYPESCRIPT].flatMap((name) => ['-p', name]), 'node', '-p', 'process.env.PATH'], { encoding: 'utf8' })
  return dirname(path.split(':').find((folder) => /_npx\/[^/]+\/node_modules\/\.bin$/.test(folder)))
}

/** Each line of [files] that a rule of the plugins refuses, as `rule:line` by file, with the plugins passed in; with [own], a rule of the preset's too. */
function refusedByPlugins(files, { own = false } = {}) {
  const dir = tempDir('eslint-test-plugins-')
  symlinkSync(linterModules(), join(dir, 'node_modules'))
  const config = `import testingLibrary from 'eslint-plugin-testing-library'
import vitest from '@vitest/eslint-plugin'
import playwright from 'eslint-plugin-playwright'
import { parser } from 'typescript-eslint'
import { testRules } from ${JSON.stringify(pathToFileURL(PRESET).href)}
export default [{ files: ['**/*.jsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }, { files: ['**/*.{ts,tsx}'], languageOptions: { parser } }, ...testRules({ testingLibrary, vitest, playwright })]
`
  for (const [path, lines] of Object.entries({ 'eslint.config.mjs': [config], ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), lines.join('\n'))
  }
  const { stdout, stderr } = spawnSync('npx', ['-y', ESLINT, '--format', 'json', '.'], { cwd: dir, encoding: 'utf8' })
  assert.ok(stdout, stderr)
  const results = JSON.parse(stdout).filter(({ filePath }) => !filePath.endsWith('eslint.config.mjs'))
  for (const { messages } of results) assert.deepEqual(messages.filter(({ fatal }) => fatal), [])
  return Object.fromEntries(results.map(({ filePath, messages }) => [filePath.slice(dir.length + 1), messages.filter(({ ruleId }) => own || !ruleId.startsWith('skrymer-ai-tests/')).map(({ ruleId, line }) => `${ruleId}:${line}`)]))
}

test('fireEvent for what a user does is refused, and passes on a frozen clock, for a slider and for what user-event cannot do', () => {
  // Given a test clicking and typing with fireEvent, one on fake timers, one back on real ones, and events user-event has no action for
  const files = {
    'src/Save.test.jsx': [
      "it('saves', () => {",
      "  fireEvent.click(screen.getByRole('button'))",
      "  fireEvent.change(name, { target: { value: 'Ada' } })",
      '  fireEvent.submit(form)',
      "  fireEvent(window, new Event('storage'))",
      "  fireEvent.change(screen.getByRole('slider'), { target: { value: 3 } })",
      '})',
      "it('closes late', () => {",
      '  vi.useFakeTimers()',
      '  fireEvent.click(close)',
      '  vi.useRealTimers()',
      '  fireEvent.click(close)',
      '})',
    ],
    'src/Toast.test.jsx': ['beforeEach(() => vi.useFakeTimers())', "it('closes', () => {", '  fireEvent.click(close)', '})'],
    'src/Menu.test.jsx': ['const open = () => fireEvent.click(menu)', "it('opens', () => {", '  open()', '})'],
  }

  // When they are linted
  const lines = refused('user-event-first', files)

  // Then only what user-event could do on a running clock is refused
  assert.deepEqual(lines, { 'src/Save.test.jsx': [2, 3, 12], 'src/Toast.test.jsx': [], 'src/Menu.test.jsx': [1] })
})

test('fireEvent passes where the clock may be frozen, and to set a colour', () => {
  // Given fake timers whose options can't be read, a helper declared above the line that fakes the clock, and a colour input
  const files = {
    'src/Save.test.jsx': [
      "import { opts } from './opts'",
      "it('closes', () => {",
      '  vi.useFakeTimers(opts)',
      '  fireEvent.click(close)',
      '})',
      "it('closes late', () => {",
      '  const press = () => fireEvent.click(close)',
      '  vi.useFakeTimers()',
      '  press()',
      '})',
      "it('paints', () => {",
      "  fireEvent.input(screen.getByLabelText('Colour'), { target: { value: '#ff0000' } })",
      '})',
    ],
    'src/Clock.test.jsx': ["it('ticks', () => {", '  vi.useFakeTimers({ shouldAdvanceTime: true })', '  fireEvent.click(start)', '})'],
  }

  // When they are linted
  const lines = refused('user-event-first', files)

  // Then only the click on a clock known to run is refused
  assert.deepEqual(lines, { 'src/Save.test.jsx': [], 'src/Clock.test.jsx': [3] })
})

test('a sleep in a page object, a fixture or an imported helper is refused under e2e/, and a poll or a slow answer there is not', () => {
  // Given support files sleeping in a method and a fixture, a helper polling, a route answering late, and a spec on an imported sleep
  const files = {
    'e2e/support/page.js': [
      'export class Orders {',
      '  async open() { await new Promise((r) => setTimeout(r, 500)) }',
      '}',
      'export const test = base.extend({ orders: async ({}, use) => { await new Promise((r) => setTimeout(r, 500)); await use(1) } })',
      'export async function ready() { while (!(await up())) { await new Promise((r) => setTimeout(r, 100)) } }',
      "export const slow = (page) => page.route('**/ads', async (route) => { await new Promise((r) => setTimeout(r, 100)); await route.abort() })",
    ],
    'e2e/orders.spec.js': ["import { sleep } from './support/sleep'", "test('opens', async () => {", '  await sleep(500)', '  await sleep(0)', '})'],
  }

  // When they are linted
  const lines = refused('no-sleep', files)

  // Then each fixed wait is refused, and the poll and the late answer are not
  assert.deepEqual(lines, { 'e2e/support/page.js': [2, 4], 'e2e/orders.spec.js': [3] })
})

test('a sleep in a test, a hook or a step is refused, however it is written, in Vitest and Playwright alike', () => {
  // Given tests sleeping by a promise, a helper of the file and node's timers
  const files = {
    'src/sync.test.js': [
      "import { setTimeout as pause } from 'node:timers/promises'",
      'const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))',
      'function rest() { return new Promise((resolve) => { setTimeout(resolve, 50) }) }',
      "it('syncs', async () => {",
      '  await new Promise((resolve) => setTimeout(resolve, 100))',
      '  await sleep(100)',
      '  await rest()',
      '  await pause(100)',
      '  await act(async () => { await sleep(10) })',
      '})',
      'beforeEach(async () => { await sleep(5) })',
    ],
    'e2e/sync.spec.js': ["test('syncs', async ({ page }) => {", "  await test.step('waits', async () => { await new Promise((r) => setTimeout(r, 500)) })", '})'],
  }

  // When they are linted
  const lines = refused('no-sleep', files)

  // Then each sleep is refused
  assert.deepEqual(lines, { 'src/sync.test.js': [5, 6, 7, 8, 9, 11], 'e2e/sync.spec.js': [2] })
})

test('the wizard\'s own starter tests pass the preset with every plugin', () => {
  // Given every starter test and spec the wizard writes, for a frontend alone, beside a backend and with its stack
  const create = join(dirname(PRESET), '..', 'create')
  const files = Object.fromEntries(
    readdirSync(create, { recursive: true })
      .filter((path) => /(?:\.(?:test|spec)\.tsx?|(?:^|\/)e2e\/.*\.ts)$/.test(path))
      .map((path) => [path, [readFileSync(join(create, path), 'utf8')]]),
  )

  // When they are linted
  const found = refusedByPlugins(files, { own: true })

  // Then there are some, and none is refused
  assert.ok(Object.keys(found).some((path) => path.includes('greeting')), Object.keys(found).join(' '))
  assert.deepEqual(Object.values(found).flat(), [])
})

test('a slow answer, a race against a timeout, a flush and a wait for something pass as no sleep', () => {
  // Given a handler and a mock answering late, a timeout racing the work, a zero-length flush, and a wait on an event
  const files = {
    'src/sync.test.js': [
      "import { setTimeout as pause } from 'node:timers/promises'",
      'const rest = (ms) => new Promise((r) => setTimeout(r, ms))',
      "it('shows it is loading', async () => {",
      "  server.use(http.get('/api/orders', async () => { await new Promise((r) => setTimeout(r, 50)); return HttpResponse.json([]) }))",
      '  const load = vi.fn(async () => { await new Promise((r) => setTimeout(r, 50)) })',
      '  await Promise.race([work, new Promise((_, reject) => setTimeout(reject, 1000))])',
      '  await new Promise((r) => setTimeout(r, 0))',
      "  await new Promise((r) => { worker.on('ready', r); setTimeout(r, 1000) })",
      '  await load()',
      '  await pause(0)',
      '  await rest(0)',
      '  await pause()',
      '})',
    ],
  }

  // When they are linted
  const lines = refused('no-sleep', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/sync.test.js': [] })
})

test('with the plugins passed in, a component test that queries, waits or asserts as no user would is refused', () => {
  // Given a component test breaking each rule family on a line of its own
  const files = {
    'src/Save.test.jsx': [
      "import { act, render, screen, waitFor } from '@testing-library/react'",
      "import userEvent from '@testing-library/user-event'",
      "it('saves', async () => {",
      '  const { container } = render(<Save />)',
      "  const save = screen.getByRole('button')",
      "  screen.getByTestId('save')",
      "  container.querySelector('.save')",
      '  save.parentElement',
      '  await userEvent.click(save)',
      "  screen.findByText('Saved')",
      '  act(() => { render(<Save />) })',
      "  await waitFor(() => { userEvent.click(save); expect(save).toBeDisabled() })",
      "  expect(screen.queryByText('Saved')).toBeInTheDocument()",
      "  expect(save).toHaveClass('btn--disabled')",
      '  expect(save).toMatchSnapshot()',
      '  if (save) expect(save).toBeDisabled()',
      '  expect(save)',
      '})',
      "it('asserts nothing', () => { render(<Save />) })",
      "it.only('saves', () => { expect(1).toBe(1) })",
      "it.skip('later', () => { expect(1).toBe(1) })",
      "it('waits twice', async () => { await waitFor(() => { expect(save).toBeDisabled(); expect(save).toBeVisible() }) })",
      "it('is enabled', () => { expect(save).not.toHaveClass('btn--disabled') })",
      "it('looks new', () => { expect(save).not.toMatchSnapshot() })",
    ],
  }

  // When it is linted
  const { 'src/Save.test.jsx': found } = refusedByPlugins(files)

  // Then each line is refused by the rule that holds it
  for (const expected of ['testing-library/no-test-id-queries:6', 'testing-library/no-container:7', 'testing-library/no-node-access:8', 'testing-library/prefer-user-event-setup:9', 'testing-library/await-async-queries:10', 'testing-library/no-unnecessary-act:11', 'skrymer-ai-wait-for/no-side-effects:12', 'testing-library/prefer-presence-queries:13', 'vitest/no-restricted-matchers:14', 'vitest/no-restricted-matchers:15', 'vitest/no-conditional-expect:16', 'vitest/valid-expect:17', 'vitest/expect-expect:19', 'vitest/no-focused-tests:20', 'vitest/no-identical-title:20', 'vitest/no-disabled-tests:21', 'skrymer-ai-wait-for/one-assertion:22', 'vitest/no-restricted-matchers:23', 'vitest/no-restricted-matchers:24']) assert.ok(found.includes(expected), `${expected} in ${found.join(' ')}`)
})

test('with the plugins passed in, tests written as the skills say pass, as does what only resembles a query', () => {
  // Given a component test on user-event, a fake-timer test, an assertion helper, a unit test of a findBy… of the project's, and a spec
  const files = {
    'src/Save.test.jsx': [
      "import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'",
      "import userEvent from '@testing-library/user-event'",
      "it('saves', async () => {",
      '  const user = userEvent.setup()',
      '  render(<Save />)',
      "  await user.click(screen.getByRole('button', { name: 'Save' }))",
      "  expect(await screen.findByText('Saved')).toBeVisible()",
      "  expect(screen.queryByRole('alert')).not.toBeInTheDocument()",
      "  const row = screen.getByRole('row', { name: /^A-1/ })",
      "  expect(cellIn(row, 'Total')).toHaveTextContent('42')",
      "  const header = within(row).getByRole('columnheader', { name: 'Total' })",
      '  expect(row.cells[header.cellIndex]).toBeVisible()',
      '  await waitFor(() => expect(onSave).toHaveBeenCalled())',
      '})',
      "it('hides the toast after 3 seconds', () => {",
      '  vi.useFakeTimers()',
      '  render(<Save />)',
      "  fireEvent.click(screen.getByRole('button'))",
      '  act(() => vi.advanceTimersByTime(3000))',
      "  expect(screen.queryByText('Saved')).not.toBeInTheDocument()",
      '})',
      "it('asserts through a helper', () => { render(<Save />); expectSaved() })",
      'describe(Save, () => { for (const name of names) it(name, () => { expect(name).toBeTruthy() }) })',
    ],
    'src/repository.test.js': ["it('finds a customer', () => {", "  const customer = customers.findByEmail('ada@example.com')", "  expect(customer.name).toBe('Ada')", '})'],
    'e2e/save.spec.js': [
      "test('saves', async ({ page }) => {",
      "  test.skip(process.env.CI === undefined, 'needs the stack')",
      "  await page.goto('/')",
      "  await page.getByRole('button', { name: 'Save' }).click()",
      "  await expect(page.locator('html')).toHaveClass(/dark/)",
      "  await expect(page.getByText('Saved')).toBeVisible()",
      '})',
      "test('greets', async ({ page }) => { await home(page).expectGreeting() })",
    ],
  }

  // When they are linted
  const found = refusedByPlugins(files)

  // Then nothing is refused
  assert.deepEqual(found, { 'src/Save.test.jsx': [], 'src/repository.test.js': [], 'e2e/save.spec.js': [] })
})

test('with the plugins passed in, a spec or a page object that locates by structure or waits a fixed time is refused', () => {
  // Given a page object and a spec breaking each rule family on a line of its own
  const files = {
    'e2e/support/orders.js': [
      'export async function open(page) {',
      "  await page.locator('.orders > li').click()",
      "  await page.getByTestId('orders').click()",
      '  await page.waitForTimeout(500)',
      "  await page.waitForSelector('ul')",
      "  await page.waitForLoadState('networkidle')",
      "  await page.$('ul')",
      '}',
    ],
    'e2e/orders.spec.js': [
      "test('opens an order', async ({ page }) => {",
      "  expect(await page.getByRole('heading').isVisible()).toBe(true)",
      "  expect(page.getByRole('heading')).toBeVisible()",
      '})',
      "test('asserts nothing', async ({ page }) => { await page.goto('/') })",
      "test.only('alone', async ({ page }) => { await expect(page).toHaveTitle('Orders') })",
      "test.skip('later', async ({ page }) => { await expect(page).toHaveTitle('Orders') })",
    ],
  }

  // When they are linted
  const found = refusedByPlugins(files)

  // Then each line is refused by the rule that holds it
  const expected = {
    'e2e/support/orders.js': ['playwright/no-raw-locators:2', 'playwright/no-restricted-locators:3', 'playwright/no-wait-for-timeout:4', 'playwright/no-wait-for-selector:5', 'playwright/no-networkidle:6', 'playwright/no-element-handle:7'],
    'e2e/orders.spec.js': ['playwright/prefer-web-first-assertions:2', 'playwright/missing-playwright-await:3', 'playwright/expect-expect:5', 'playwright/no-focused-test:6', 'playwright/no-skipped-test:7'],
  }
  for (const [file, rules] of Object.entries(expected)) for (const rule of rules) assert.ok(found[file].includes(rule), `${rule} in ${found[file].join(' ')}`)
})

test('a clock a helper of the file fakes counts from where the helper is called', () => {
  // Given tests that stop and start the clock through helpers, one calling another, in the test and in a hook, declared above and below, and one only named
  const files = {
    'src/Toast.test.jsx': [
      'function stopClock() { vi.useFakeTimers() }',
      'const freeze = () => stopClock()',
      'function restart() { vi.useFakeTimers(); vi.useRealTimers() }',
      "it('before', async () => { fireEvent.click(close); await screen.findByRole('status'); stopClock() })",
      "it('after', async () => { stopClock(); fireEvent.click(close); await screen.findByRole('status') })",
      "it('nested', async () => { freeze(); fireEvent.click(close); await screen.findByRole('status') })",
      "it('restarted', async () => { stopClock(); restart(); fireEvent.click(close); await screen.findByRole('status') })",
      "it('never', async () => { fireEvent.click(close); await screen.findByRole('status') })",
    ],
    'src/Hook.test.jsx': ['beforeEach(() => { stopClock() })', "it('x', async () => { fireEvent.click(close); await screen.findByRole('status') })", 'function stopClock() { vi.useFakeTimers() }'],
    'src/Passed.test.jsx': ['function stopClock() { vi.useFakeTimers() }', 'beforeEach(stopClock)', "it('x', async () => { fireEvent.click(close); await screen.findByRole('status') })"],
    'src/Below.test.jsx': ["it('x', async () => { stopClock(); vi.useRealTimers(); fireEvent.click(close); await screen.findByRole('status') })", 'function stopClock() { vi.useFakeTimers() }'],
    'src/Named.test.jsx': ['function stopClock() { vi.useFakeTimers() }', 'const clock = { stopClock }', "it('x', async () => { fireEvent.click(close); await screen.findByRole('status') })"],
    'src/Cleaned.test.jsx': ['function restore() { vi.useRealTimers() }', 'vi.useFakeTimers()', 'afterEach(restore)', "it('x', async () => { fireEvent.click(close); await screen.findByRole('status') })"],
    'src/Loop.test.jsx': ['function a() { b() }', 'function b() { vi.useFakeTimers(); a() }', "it('x', async () => { a(); fireEvent.click(close) })"],
  }

  // When they are linted
  const [fired, waited] = [refused('user-event-first', files), refused('no-wait-under-fake-timers', files)]

  // Then fireEvent is refused and a wait passes on a running clock, and the other way round on a stopped one
  assert.deepEqual(fired, { 'src/Toast.test.jsx': [4, 7, 8], 'src/Hook.test.jsx': [], 'src/Passed.test.jsx': [], 'src/Below.test.jsx': [1], 'src/Named.test.jsx': [3], 'src/Cleaned.test.jsx': [], 'src/Loop.test.jsx': [] })
  assert.deepEqual(waited, { 'src/Toast.test.jsx': [5, 6], 'src/Hook.test.jsx': [2], 'src/Passed.test.jsx': [3], 'src/Below.test.jsx': [], 'src/Named.test.jsx': [], 'src/Cleaned.test.jsx': [4], 'src/Loop.test.jsx': [] })
})
