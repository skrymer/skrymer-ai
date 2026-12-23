/**
 * The web-e2e pack's ESLint preset: in test files, it refuses every way of faking the API other
 * than the shared MSW handlers. It uses only core rules, so it needs no plugin.
 *
 *   import { mswBans } from '<this file>'
 *   export default [...yourConfig, ...mswBans({ apiModules: ['~/api/client'] })]
 *
 * A frontend whose handlers Hey API generates gets this file as `eslint/msw-bans.mjs`: `/core:setup`
 * copies it in and rewrites it to its release's, and its check reports a copy that differs (ADR 0044).
 * Change this file, not a project's copy.
 *
 * Spread it last. A later `no-restricted-syntax` replaces this one rather than merging, so a
 * project with selectors of its own adds `mswRestrictedSyntax(options)` to its list instead.
 *
 * Options:
 *   clients     extra HTTP client modules to refuse in `vi.mock`, beside the defaults
 *   apiModules  the project's own API-client modules, as the tests import them
 *   generatedHandlers  true where Hey API generates the MSW handlers from the project's OpenAPI
 *               document (react's frontend-dev): an msw `http` handler on the app's own API (a
 *               relative /api path, one behind a `*` wildcard, or [apiOrigin]'s) is refused too, as
 *               the generated `handle<Operation>` types what it answers, and so is one whose URL
 *               the ban can't read; in the shared handlers folder, the baseline's catch-all passes
 *   apiOrigin   the origin the app calls its API on, when it names one, as `http://localhost:8080`
 *   files       the test globs it judges
 *   handlerFiles  the shared handlers' globs it judges
 *   supportFiles  the globs of what the tests share, such as setup files and fixtures: judged as the tests are, apart from the ban on hand-written handlers; a test file is judged through [files] alone
 */

/** HTTP and GraphQL client modules a test must never mock. */
export const DEFAULT_CLIENTS = ['ofetch', 'axios', 'ky', 'node-fetch', 'cross-fetch', 'graphql-request', '@apollo/client', 'urql', '@urql/core']

export const DEFAULT_FILES = ['**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']

/** The shared MSW handlers, which the baseline and a test's overrides build on (the web-e2e:msw skill). */
export const DEFAULT_HANDLER_FILES = ['**/test/mocks/handlers/**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']

/** What the tests share beside the handlers: the setup file, and the Playwright fixtures and helpers. */
export const DEFAULT_SUPPORT_FILES = ['**/{test,e2e}/**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']

/** The baseline's catch-all, failing any API request no handler answers: legal in the shared handlers alone. */
const CATCH_ALL = '*/api/*'

const HANDLERS = 'Fake the API with the shared MSW handlers (server.use / network.use) instead; see the web-e2e:msw skill.'

/** [text] as a part of an esquery regex: its specials escaped, and its slashes \x2f, as an esquery regex literal ends at the first slash it holds. */
const regexPart = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('/', '\\x2f')

/**
 * An esquery regex for a URL on the app's own API, as a string or a template's first part spells it:
 * a relative /api path, with or without its slash, `*` before it, or [apiOrigin] before it. A
 * third-party host's /api path is none.
 */
const appApi = (apiOrigin) => `/^(?:(?:\\*${apiOrigin ? `|${regexPart(apiOrigin.replace(/\/+$/, ''))}` : ''})?\\x2f)?api(?:\\x2f|$)/`

/** The same as a regex literal's source spells it, `\/api` at its start, after a `^` or a `.*`: escaped, a host can't sit before it. */
const APP_API_REGEX = String.raw`/^\^?(?:\.\*)?\\\x2fapi(?:\\\x2f|\$|$)/`

/** An msw `http` handler, as an esquery selector. */
const HTTP_HANDLER = "CallExpression[callee.object.name='http'][callee.property.name=/^(?:all|get|head|post|put|patch|delete|options)$/]"

/** [value] as an esquery string literal. */
const quoted = (value) => JSON.stringify(String(value))

/** The `no-restricted-syntax` entries refusing HTTP mocks, for a project merging them into its own list. */
export function mswRestrictedSyntax({ clients = [], apiModules = [], generatedHandlers = false, apiOrigin } = {}, { catchAll = false } = {}) {
  const modules = [...DEFAULT_CLIENTS, ...clients, ...apiModules]
  // The module as vi.mock takes it, a string or an import(): a client or a subpath of it, the API module, or any module Hey API generates but the MSW handlers.
  const names = [
    ...modules.map((name) => `=${quoted(name)}`),
    ...[...DEFAULT_CLIENTS, ...clients].map((name) => `=/^${regexPart(name)}\\x2f/`),
    ...(generatedHandlers ? ['=/(?:^|\\x2f)(?!msw\\.)[\\w-]+\\.gen(?:\\.[jt]sx?)?$/', '=/(?:^|\\x2f)api\\x2fgenerated(?:\\x2findex(?:\\.[jt]s)?)?\\x2f?$/'] : []),
  ]
  const mocked = names.flatMap((name) => [`[arguments.0.value${name}]`, `[arguments.0.source.value${name}]`]).join(', ')
  // esquery's regex literals can't hold a slash, so the API test is a word and the catch-all `.*`.
  const route = "CallExpression:matches([callee.object.name=/^(?:page|context)$/], [callee.object.property.name=/^(?:page|context)$/])[callee.property.name='route']"
  return [
    {
      selector: `CallExpression[callee.object.name='vi'][callee.property.name=/^(?:mock|doMock)$/]:matches(${mocked})`,
      message: `Don't mock an HTTP client or the API module. ${HANDLERS}`,
    },
    {
      selector: "CallExpression[callee.object.name='vi'][callee.property.name='stubGlobal'][arguments.0.value=/^\\$?fetch$/]",
      message: `Don't stub fetch. ${HANDLERS}`,
    },
    {
      selector: "CallExpression[callee.object.name='vi'][callee.property.name='spyOn'][arguments.1.value=/^\\$?fetch$/]",
      message: `Don't spy on fetch. ${HANDLERS}`,
    },
    {
      selector: 'AssignmentExpression[left.property.name=/^\\$?fetch$/]',
      message: `Don't replace fetch. ${HANDLERS}`,
    },
    {
      selector: `${route}:matches([arguments.0.value=/(?:^|[^a-zA-Z])api(?:[^a-zA-Z]|$)/], [arguments.0.regex.pattern=/api/], [arguments.0.value=/^\\*\\*.?\\*?$/])`,
      message: `Don't route the app's API or every request in a spec; page.route is for third-party hosts. ${HANDLERS}`,
    },
    {
      selector: `${route}:not([arguments.0.type='Literal'])`,
      message: 'Pass route() a string or regex literal, so the API-mock ban can read it.',
    },
    ...(generatedHandlers ? handlerBans(apiOrigin, catchAll) : []),
  ]
}

/**
 * The entries refusing an msw `http` handler, where the handlers are generated, on the app's own API
 * by [apiOrigin] (the baseline's catch-all passing where [catchAll]), and on a URL the ban can't
 * read: anything but a string or regex literal, or a template beginning with its URL.
 */
function handlerBans(apiOrigin, catchAll) {
  const http = HTTP_HANDLER
  const app = appApi(apiOrigin)
  return [
    {
      selector: `${http}:matches([arguments.0.value=${app}], [arguments.0.regex.pattern=${APP_API_REGEX}], [arguments.0.quasis.0.value.raw=${app}])${catchAll ? `:not([arguments.0.value=${quoted(CATCH_ALL)}])` : ''}`,
      message:
        "Don't hand-write an msw http handler for the app's own API: answer through the handler Hey API generates from the OpenAPI document, handle<Operation> in msw.gen.ts, whose response the document types. http is for the baseline's catch-all and third-party hosts.",
    },
    {
      selector: `${http}:not([arguments.0.type='Literal'], [arguments.0.quasis.0.value.raw=/./])`,
      message: "Pass msw's http a string or regex literal, or a template beginning with its URL, so the ban can tell the app's API from a third party's; the app's API answers through handle<Operation>.",
    },
  ]
}

const UNHANDLED = "Start it with onUnhandledFrame: 'error' (msw 2 calls it onUnhandledRequest, which msw 3 ignores): a request no handler answers must fail the test, not reach the network with a warning; see the web-e2e:msw skill."

/**
 * The entries refusing a test server or Playwright fixture that lets a request no handler answers
 * through. Only [mswBans] adds them, to the tests' own files: the app's dev mocking lets requests through on purpose.
 */
const LETS_THROUGH = [
  {
    selector: ":matches(CallExpression[callee.object.name='server'][callee.property.name='listen'], CallExpression[callee.name='defineNetworkFixture']) > ObjectExpression > Property:matches([key.name=/^onUnhandled(?:Frame|Request)$/], [key.value=/^onUnhandled(?:Frame|Request)$/])[value.value=/^(?:bypass|warn)$/]",
    message: UNHANDLED,
  },
  { selector: "CallExpression[callee.object.name='server'][callee.property.name='listen'][arguments.length=0]", message: UNHANDLED },
]

/** The flat-config objects that refuse HTTP mocks in [files], in what the tests share, [supportFiles], and in the shared handlers, [handlerFiles], where the baseline's catch-all passes. Each later object's rule replaces an earlier one's for a file both match. */
export function mswBans({ files = DEFAULT_FILES, handlerFiles = DEFAULT_HANDLER_FILES, supportFiles = DEFAULT_SUPPORT_FILES, ...options } = {}) {
  return [
    { name: 'skrymer-ai/web-e2e/msw-bans/support', files: supportFiles, ignores: DEFAULT_FILES, rules: { 'no-restricted-syntax': ['error', ...mswRestrictedSyntax(options).filter(({ selector }) => !selector.startsWith(HTTP_HANDLER)), ...LETS_THROUGH] } },
    { name: 'skrymer-ai/web-e2e/msw-bans', files, rules: { 'no-restricted-syntax': ['error', ...mswRestrictedSyntax(options), ...LETS_THROUGH] } },
    { name: 'skrymer-ai/web-e2e/msw-bans/handlers', files: handlerFiles, ignores: files, rules: { 'no-restricted-syntax': ['error', ...mswRestrictedSyntax(options, { catchAll: true })] } },
  ]
}
