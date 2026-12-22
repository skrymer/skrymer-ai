import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import { ESLINT } from './eslint-pin.mjs'

const PRESET = join(dirname(fileURLToPath(import.meta.url)), 'eslint-msw.mjs')

// The tests run the real ESLint through npx, so its first download happens before them.
before(() => execFileSync('npx', ['-y', ESLINT, '--version'], { stdio: 'ignore' }))

/** A temp project holding [files] and an eslint.config.mjs spreading the preset with [options]. */
function fixture(files, options = '') {
  const dir = tempDir('eslint-msw-')
  const config = `import { mswBans } from ${JSON.stringify(pathToFileURL(PRESET).href)}\n\nexport default [...mswBans(${options})]\n`
  for (const [path, content] of Object.entries({ 'eslint.config.mjs': config, ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}

/** The line and message of each problem ESLint reports in [dir], per file other than the config. */
function lint(dir) {
  const { stdout, stderr } = spawnSync('npx', ['-y', ESLINT, '--format', 'json', '.'], { cwd: dir, encoding: 'utf8' })
  assert.ok(stdout, stderr)
  return Object.fromEntries(
    JSON.parse(stdout)
      .filter(({ filePath }) => !filePath.endsWith('eslint.config.mjs'))
      .map(({ filePath, messages }) => [filePath.slice(dir.length + 1), messages.map(({ line, message }) => ({ line, message }))]),
  )
}

const linesOf = (problems) => problems.map(({ line }) => line)

test('a test that mocks an HTTP client or stubs fetch is refused, with the handlers named', () => {
  // Given a component test mocking ofetch, axios and Apollo, and stubbing fetch three ways
  const dir = fixture({
    'src/invoices.test.js': [
      "vi.mock('ofetch')",
      "vi.doMock('axios', () => ({}))",
      "vi.mock('@apollo/client')",
      "vi.stubGlobal('fetch', vi.fn())",
      "vi.spyOn(globalThis, 'fetch')",
      'window.$fetch = vi.fn()',
      '',
    ].join('\n'),
  })

  // When it is linted
  const problems = lint(dir)['src/invoices.test.js']

  // Then every line is refused, each message pointing at the MSW handlers
  assert.deepEqual(linesOf(problems), [1, 2, 3, 4, 5, 6])
  for (const { message } of problems) assert.match(message, /MSW handlers/)
})

test('a spec routing the app API, a catch-all or a pattern the ban cannot read is refused', () => {
  // Given a Playwright spec routing /api by string and by regex, everything, and a variable
  const dir = fixture({
    'e2e/invoices.spec.js': [
      "await page.route('**/api/invoices', (route) => route.fulfill({ json: [] }))",
      'await context.route(/\\/api\\//, (route) => route.abort())',
      "await page.route('**/*', (route) => route.continue())",
      'await page.route(pattern, (route) => route.abort())',
      '',
    ].join('\n'),
  })

  // When it is linted
  const problems = lint(dir)['e2e/invoices.spec.js']

  // Then all four are refused
  assert.deepEqual(linesOf(problems), [1, 2, 3, 4])
})

test('third-party routes, non-HTTP mocks and MSW overrides stay legal', () => {
  // Given a spec aborting a CDN, a test mocking a clock module, and an MSW override
  const dir = fixture({
    'e2e/scanner.spec.js': "await page.route('https://cdn.acme.test/**', (route) => route.abort())\n",
    'src/reminder.test.js': [
      "vi.mock('./clock')",
      'vi.useFakeTimers()',
      "server.use(http.get('*/api/invoices', () => HttpResponse.json([])))",
      '',
    ].join('\n'),
    'src/fetcher.js': 'globalThis.fetch = wrapped\n',
  })

  // When it is linted
  const problems = lint(dir)

  // Then nothing is reported, and source outside tests is not judged
  assert.deepEqual(problems, { 'e2e/scanner.spec.js': [], 'src/reminder.test.js': [], 'src/fetcher.js': [] })
})

test("the project's own API module and its extra clients are refused too", () => {
  // Given options naming the project's API module and a client of its own, and a test mocking both
  const dir = fixture(
    {
      'src/invoices.test.js': ["vi.mock('~/api/client')", "vi.mock('@acme/http')", ''].join('\n'),
    },
    "{ clients: ['@acme/http'], apiModules: ['~/api/client'] }",
  )

  // When it is linted
  const problems = lint(dir)['src/invoices.test.js']

  // Then both are refused
  assert.deepEqual(linesOf(problems), [1, 2])
})

/** Each of [cases], `[code, verdict]`, as a line of a file, and the lines whose verdict is [verdict]. */
const linesOfFile = (cases) => [...cases.map(([code]) => code), ''].join('\n')
const verdictLines = (cases, verdict) => cases.flatMap(([, each], index) => (each === verdict ? [index + 1] : []))

/** The lines of a test in a project generating its handlers, each with the verdict the ban gives it. */
const HANDLER_CASES = [
  ["server.use(http.get('*/api/invoices', () => HttpResponse.json([])))", 'api'],
  ["server.use(http.all('/api/invoices/:id', () => new HttpResponse(null, { status: 204 })))", 'api'],
  ["server.use(http.get('api/invoices', () => HttpResponse.json([])))", 'api'],
  ['server.use(http.get(/\\/api\\/invoices/, () => HttpResponse.json([])))', 'api'],
  ["server.use(http.get(`/api/invoices/${id}`, () => HttpResponse.json({})))", 'api'],
  ["server.use(http.all('*/api/*', () => HttpResponse.json({})))", 'api'],
  ["server.use(http.get(`${origin}/api/invoices/${id}`, () => HttpResponse.json({})))", 'unread'],
  ["server.use(http.get(`${STRIPE}/v1/charges`, () => HttpResponse.json({})))", 'unread'],
  ['server.use(http.get(INVOICES, () => HttpResponse.json([])))', 'unread'],
  ["server.use(http.get('/api' + '/invoices', () => HttpResponse.json([])))", 'unread'],
  ["server.use(http.post('https://api.stripe.test/v1/charges', () => HttpResponse.json({})))", 'legal'],
  ['server.use(http.post(/https:\\/\\/api\\.stripe\\.test\\/v1\\/charges/, () => HttpResponse.json({})))', 'legal'],
  ['server.use(http.get(/rapidapi\\.com\\/v1/, () => HttpResponse.json({})))', 'legal'],
  ["server.use(http.get('https://partner.test/api/orders', () => HttpResponse.json([])))", 'legal'],
  ["server.use(http.get(`https://api.stripe.test/v1/charges/${id}`, () => HttpResponse.json({})))", 'legal'],
  ['server.use(handleInvoices({ body: [] }))', 'legal'],
]

test('where the handlers are generated from the OpenAPI document, a test\'s hand-written http handler for the app\'s own API is refused, and one for a third-party host stays legal', () => {
  // Given a test overriding the app's API with msw's http by relative path, */api, a regex and a template, others by a path the ban can't read, and third parties' by URL, in a project generating its handlers
  const dir = fixture({ 'src/invoices.test.js': linesOfFile(HANDLER_CASES) }, '{ generatedHandlers: true }')

  // When it is linted
  const problems = lint(dir)['src/invoices.test.js']

  // Then those on the app's API are refused, naming the generated handlers, those it can't read are refused, asking for a literal, and the third parties' and the generated one pass
  assert.deepEqual(linesOf(problems), [...verdictLines(HANDLER_CASES, 'api'), ...verdictLines(HANDLER_CASES, 'unread')].sort((a, b) => a - b))
  for (const { line, message } of problems) assert.match(message, verdictLines(HANDLER_CASES, 'api').includes(line) ? /handle<Operation>/ : /literal/, `line ${line}`)
})

test('a third party\'s URL gives the same verdict as a string and as a regex', () => {
  // Given the same URLs, the app's and a third party's, spelled as strings and as regexes, in a project generating its handlers
  const dir = fixture(
    {
      'src/spellings.test.js': [
        "server.use(http.get('https://api.stripe.test/v1', () => HttpResponse.json({})))",
        'server.use(http.get(/https:\\/\\/api\\.stripe\\.test\\/v1/, () => HttpResponse.json({})))',
        "server.use(http.get('/api/invoices', () => HttpResponse.json([])))",
        'server.use(http.get(/\\/api\\/invoices/, () => HttpResponse.json([])))',
        '',
      ].join('\n'),
    },
    '{ generatedHandlers: true }',
  )

  // When it is linted
  const problems = lint(dir)['src/spellings.test.js']

  // Then both spellings of the third party's pass and both of the app's are refused
  assert.deepEqual(linesOf(problems), [3, 4])
})

test('with the API origin configured, a handler on that origin\'s /api is refused as the app\'s own', () => {
  // Given a test on the configured API origin and one on another host's /api, in a project generating its handlers
  const dir = fixture(
    {
      'src/origin.test.js': [
        "server.use(http.get('http://localhost:8080/api/invoices', () => HttpResponse.json([])))",
        "server.use(http.get('https://partner.test/api/orders', () => HttpResponse.json([])))",
        '',
      ].join('\n'),
    },
    "{ generatedHandlers: true, apiOrigin: 'http://localhost:8080' }",
  )

  // When it is linted
  const problems = lint(dir)['src/origin.test.js']

  // Then the configured origin's is refused, naming the generated handlers, and the other host's passes
  assert.deepEqual(linesOf(problems), [1])
  assert.match(problems[0].message, /handle<Operation>/)
})

test('the shared handlers folder is judged too, its baseline catch-all and third-party hosts alone passing', () => {
  // Given the baseline with its catch-all, a third party's handler, and a hand-written one on the app's API, in a project generating its handlers
  const dir = fixture(
    {
      'test/mocks/handlers/index.js': [
        "export const handlers = [http.all('*/api/*', () => HttpResponse.json({}, { status: 501 }))]",
        "export const stripe = [http.post('https://api.stripe.test/v1/charges', () => HttpResponse.json({}))]",
        "export const notes = [http.get('/api/notes', () => HttpResponse.json([]))]",
        '',
      ].join('\n'),
    },
    '{ generatedHandlers: true }',
  )

  // When it is linted
  const problems = lint(dir)['test/mocks/handlers/index.js']

  // Then only the hand-written handler on the app's API is refused
  assert.deepEqual(linesOf(problems), [3])
})

test('the API client mocked through an import, a subpath or its generated module is refused, and another module is not', () => {
  // Given a component test mocking axios by import(), Apollo's React entry, the generated SDK, client, query options and index, and then a module of its own
  const dir = fixture(
    { 'src/orders.test.js': ['vi.mock(import("axios"))', 'vi.mock("@apollo/client/react")', 'vi.mock("../src/api/generated/sdk.gen")', 'vi.mock(import("../api/generated/client.gen.ts"))', 'vi.mock("@/api/generated/@tanstack/react-query.gen")', 'vi.mock("@/api/generated")', 'vi.mock("./clock")', 'vi.mock("axios-like")', 'vi.mock("@/api/generated/msw.gen")', ''].join('\n') },
    '{ generatedHandlers: true }',
  )

  // When it is linted
  const problems = lint(dir)['src/orders.test.js']

  // Then the six mocks of the API client are refused alone
  assert.deepEqual(linesOf(problems), [1, 2, 3, 4, 5, 6])
})

test('what the tests share is judged too: a routed API or a let-through request is refused, a third-party route and a handler factory are not', () => {
  // Given a page object routing the API, a setup file letting unhandled requests through, and one that fails on them, routes a font host and builds a handler
  const dir = fixture(
    {
      'e2e/support/orders-page.js': ["this.page.route('/api/orders', stub)", "page.route('https://fonts.example/**', stub)", ''].join('\n'),
      'test/setup.js': ["server.listen({ onUnhandledFrame: 'bypass' })", "server.listen({ onUnhandledRequest: 'warn' })", "server.listen({ onUnhandledFrame: 'error' })", 'server.listen()', 'backend.listen()', 'server.listen(0)', ''].join('\n'),
      'test/mocks/failing.js': 'export const failing = (path) => http.get(path, () => HttpResponse.error())\n',
      'src/dev.js': "worker.start({ onUnhandledRequest: 'bypass' })\n",
    },
    '{ generatedHandlers: true }',
  )

  // When it is linted
  const problems = lint(dir)

  // Then only the API route and the three let-throughs are refused, and the app's own dev mocking is left alone
  assert.deepEqual(Object.fromEntries(Object.entries(problems).map(([file, found]) => [file, linesOf(found)])), { 'e2e/support/orders-page.js': [1], 'test/mocks/failing.js': [], 'test/setup.js': [1, 2, 4], 'src/dev.js': [] })
})

test('a spec the project leaves out of its files is judged by nothing, and merged selectors leave the app\'s dev mocking alone', () => {
  // Given a project whose files name the component tests only, with an older spec routing the API, and dev mocking that lets requests through
  const files = { 'e2e/legacy/orders.spec.js': "page.route('**/api/**', stub)\n", 'src/main.js': "worker.start({ onUnhandledFrame: 'bypass' })\n" }
  const narrowed = fixture(files, "{ files: ['src/**/*.test.js'] }")
  const merged = fixture({ 'src/main.js': files['src/main.js'], 'eslint.config.mjs': `import { mswRestrictedSyntax } from ${JSON.stringify(pathToFileURL(PRESET).href)}\n\nexport default [{ rules: { 'no-restricted-syntax': ['error', ...mswRestrictedSyntax()] } }]\n` })

  // When each is linted
  const [left, app] = [narrowed, merged].map(lint)

  // Then nothing is refused
  assert.deepEqual(left, { 'e2e/legacy/orders.spec.js': [], 'src/main.js': [] })
  assert.deepEqual(app, { 'src/main.js': [] })
})
