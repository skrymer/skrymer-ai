/**
 * The react pack's default rule fragment. Each `path`, TDD glob and format glob is relative to
 * a stack root the project config names, so a project states only its roots. `/core:setup`
 * proposes a root wherever `detect` finds a package.json depending on React (in its
 * dependencies or devDependencies, not an override or a peer), and enables the `lsp` plugins.
 * A test command matches within one shell command. A prompt rule matches the words of a
 * prompt, whatever the roots. The formatter runs in the root, so the root's own Prettier and ESLint
 * configs apply. Its commands, like `check` (the build and tests the sign-off and CI run in the
 * root), `lint` (what the pre-commit hook runs when the root has staged files) and `test` (one
 * named test, for the sign-off's red-proof recorder), are written for pnpm: the `node` toolchain
 * runs them through the root's own package manager, gives a CI job its setup steps, and runs
 * lint-staged at pre-commit when the root configures it, and `dev`, the justfile's recipe running
 * the root's dev server (ADR 0026), goes through it too. A stack's own `format`, `check`,
 * `lint` or `test` replaces the pack's and runs as written. A root on shadcn/ui (a `components.json`)
 * gets shadcn's own skill, installed from upstream at its latest (ADR 0015), and the TDD gate leaves
 * the components, and the few named hooks and libs, shadcn copies in alone.
 * `architectures` are the stack's architecture variants, as in the kotlin-spring pack; `/core:setup`
 * writes the default into a project's architecture ADR when it has none. React has one: a
 * form-and-table admin app is feature folders with a feature per resource, under the same import
 * rules, so a variant of its own would add no rule a test could tell apart (ADR 0019).
 * Each variant's `template` is its starter dependency-cruiser config. `architectureTest` says where
 * setup writes the chosen variant's: at `path` in a root holding no config the tool discovers. `check` runs it through a pinned dlx (ADR 0008's
 * precedent), so the project installs nothing.
 * `container` is what the root runs in, as in the kotlin-spring pack: a Dockerfile that builds with
 * the root's package manager and serves from unprivileged nginx, its `.dockerignore`, the nginx
 * config `files` gives (falling back to the index for client-side routes, and proxying `/api/` to
 * the first service that `provides` the API), marked `image` as a file only the image needs, and
 * the app `service`, which waits for that one.
 * `create` is how the new-project wizard scaffolds a React SPA in an empty root: shadcn's Vite
 * template, then the test tooling the pack's commands run, each pinned, and the starter files under
 * `create/`. Its steps run in order in the root: a command, a file written, a file edited, or a
 * folder whose contents move up into the root (shadcn scaffolds into a folder of its own).
 * A root beside a REST backend calls it through the client Hey API generates from the backend's
 * committed OpenAPI document (ADR 0040): its `openapi-ts.config.*` names the document and writes
 * API_CLIENT, which is committed, and `generate:api` regenerates it. The check regenerates it
 * first and fails on drift, as kotlin-spring's does the document, CI compares it with the commit
 * after the check, and setup names what such a root lacks, given the documents beside it. The
 * wizard sets it up beside a backend that commits a document, and generates the client once the
 * backend's settled step has written the document. There it writes the starter screen too: the
 * backend's example greeting, asked for through the generated options under a QueryClientProvider,
 * its tests answering through the generated MSW handlers (`create/api/`). A root generating those
 * handlers gets web-e2e's MSW lint preset, `copies` naming the file setup copies in, and its ESLint
 * config spreads it with `generatedHandlers: true`: the wizard writes that, setup names it (ADR 0044).
 * Beside a backend compose runs (a document with no host of its own), the wizard also writes the
 * `stack` Playwright project (`create/stack/`): setup and teardown projects bring the compose app
 * up under its production overlay on fresh volumes, on a loopback port and a compose project of the
 * checkout's own, one run at a time, and take it down with them, keeping its logs; its specs, a smoke
 * test and a journey through the generated client, seed through the public API with `request`
 * fixtures typed by the generated types (ADR 0045). The mocked project ignores their folder, and the
 * stack projects run only in CI, the sign-off (SKRYMER_AI_SIGN_OFF) and `pnpm test:e2e:stack`.
 * Every scaffolded root's ESLint config lets the fixtures under `e2e/` call Playwright's `use()`,
 * which React's hooks rule would take for React's.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, matchesGlob, posix, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { restrictions } from './lint/eslint-theme.mjs'

/**
 * The pnpm major the scaffold pins, the wizard names and the image copies pnpm from: the current
 * line (https://pnpm.io/installation). A pack loads apart from core, so core keeps its own
 * PNPM_MAJOR, for a root that pins none, and a test holds the two equal.
 */
export const PNPM_MAJOR = 12

const prettier = ['pnpm', 'exec', 'prettier', '--write', '--log-level', 'warn']

/** Where React code lives: `src/` in a Vite app, or the top-level folders of a Next.js, Remix or Expo one. */
const DIRS = ['src', 'app', 'pages', 'components', 'hooks', 'lib', 'utils']
const SOURCE = DIRS.map((dir) => `${dir}/**/*.{ts,tsx,js,jsx}`)

/**
 * The TypeScript the tools that parse the project's code run on, pinned to the 6 line: Hey API 0.99
 * crashes on TypeScript 7 ("Cannot read properties of undefined (reading 'AnyKeyword')"), as it reads
 * the compiler API 7 no longer exposes, so the wizard pins it in a project that generates its client,
 * and dependency-cruiser parses with it.
 */
const TYPESCRIPT_VERSION = '6.0.3'

/**
 * The architecture check, pinned like the duplication gate's jscpd. TypeScript is pinned beside it
 * because a dlx package can't import the project's own, and without it dependency-cruiser skips
 * every .ts file. `err-long` prints each rule's comment, its remedy, with the failure.
 */
const DEPENDENCY_CRUISER = ['pnpm', 'dlx', '--package', 'dependency-cruiser@18.9.0', '--package', `typescript@${TYPESCRIPT_VERSION}`, 'depcruise', '--output-type', 'err-long', '.']

/** Vite's own default port (https://vite.dev/config/server-options#server-port), which a project that names none shares with every other. */
const VITE_PORT = 5173

/**
 * The range the wizard picks a project's dev port from (#302): below 32768, from where Linux takes a
 * port for each outgoing connection by default, and beside the desktop pack's range for the backend.
 */
export const DEV_PORTS = { from: 24000, to: 24999 }

/** The port the wizard suggests for [name]: the same for the same name, from its 32-bit FNV-1a hash, as the desktop pack picks the backend's. */
export function devPortFor(name) {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(name)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  return DEV_PORTS.from + (hash % (DEV_PORTS.to - DEV_PORTS.from + 1))
}

/** Whether nothing holds [port] on [host] now; a host the machine lacks, such as ::1 without IPv6, holds none. */
const freeOn = (port, host) =>
  new Promise((resolve) => {
    const server = createServer()
    server.once('error', ({ code }) => resolve(code !== 'EADDRINUSE' && code !== 'EACCES'))
    server.listen(port, host, () => server.close(() => resolve(true)))
  })

/** Whether [port] is free on both loopback addresses, as localhost, where Vite listens, may be either. */
export const devPortFree = async (port) => (await freeOn(port, '127.0.0.1')) && (await freeOn(port, '::1'))

/** [name]'s port, or the next free one after it in the range, wrapping round; the hashed one when none is free. */
export async function freeDevPortFor(name, free = devPortFree) {
  const start = devPortFor(name)
  const size = DEV_PORTS.to - DEV_PORTS.from + 1
  for (let step = 0; step < size; step++) {
    const port = DEV_PORTS.from + ((start - DEV_PORTS.from + step) % size)
    if (await free(port)) return port
  }
  return start
}

/** Why [value] won't do for the dev port, or nothing. One [recorded] in an answers file may be any an app can listen on, as a project made before the question, or moved since, has its own. */
export function devPortProblem(value, { recorded = false } = {}) {
  const port = /^\d+$/.test(value ?? '') ? Number(value) : NaN
  if (!(port >= DEV_PORTS.from && port <= DEV_PORTS.to) && !(recorded && port >= 1024 && port <= 65535)) return `the port must be a whole number from ${DEV_PORTS.from} to ${DEV_PORTS.to}`
}

export default {
  create: {
    title: 'React SPA',
    why: 'Vite, shadcn/ui and Tailwind, tested with Vitest, Playwright and Stryker',
    withBackend: 'the app calls the backend at /api/, proxied by Vite in dev and nginx in compose',
    // 11 is the first pnpm to switch itself to a devEngines pin (https://pnpm.io/settings/cli), so any 11 or newer runs the scaffold on the pinned major.
    needs: [{ command: 'pnpm', install: `mise use -g pnpm@${PNPM_MAJOR}, or see https://pnpm.io/installation`, version: { args: ['--version'], pattern: /^(\d+)\.(\d+)/, minimum: '11.0' } }],
    questions: [
      {
        key: 'devPort',
        header: `The dev server's port, from ${DEV_PORTS.from} to ${DEV_PORTS.to}`,
        placeholder: String(DEV_PORTS.from),
        default: async (_, { name }) => String(await freeDevPortFor(name)),
        check: devPortProblem,
        // Every project made before the question is on Vite's own port.
        before: String(VITE_PORT),
      },
    ],
    steps: ({ name, api, styleNonce, devPort }) => createSteps(name, api, styleNonce, devPort),
    // Beside a backend that commits an OpenAPI document, the client generates once setup has applied,
    // when the backend's own settled step has written the document (ADR 0040).
    // Last, the whole root is formatted with its own Prettier config, as Nx's generators end with
    // formatFiles (https://nx.dev/docs/reference/devkit/formatFiles): what the scaffolders wrote, the
    // files the steps edited and the ones setup copied in, so an agent's first edit to any of them is
    // a diff of its change alone, whatever shape a later Vite or shadcn gives its files (#369). The
    // starters are written formatted already and come through unchanged, as setup's comparison of them
    // with the wizard's plan needs (ADR 0047); the scaffold check holds both.
    settled: ({ api }) => [...(api?.document ? [{ name: 'Generate the API client from the OpenAPI document', run: ['pnpm', GENERATE_SCRIPT] }] : []), { name: 'Format the frontend with its own Prettier config', run: [...prettier, '.'] }],
    // Every exact version the scaffold installs, by registry, for the weekly check for new majors (#46).
    get pins() {
      return { npm: { shadcn: SHADCN_VERSION, ...CREATE_VERSIONS, ...HEY_API_VERSIONS, typescript: TYPESCRIPT_VERSION, 'get-nonce': GET_NONCE_VERSION } }
    },
  },
  container: {
    dockerfile: (read, needs, toolchain = {}) => renderDockerfile(read, toolchain),
    declines: declineRoot,
    // Read when setup asks, so loading the pack for its rules never needs the template.
    get dockerignore() {
      return template('dockerignore')
    },
    // The nginx config serves the image, so an app that runs in no container gets none.
    files: ({ apis = [] }) => [{ path: 'nginx.conf', content: renderNginx(apis[0]), image: true }],
    service: {
      name: 'frontend',
      port: 8080,
      upstream: 'api',
      // The production overlay's ceiling: nginx serving static files needs little.
      limits: { cpus: '0.5', memory: '128m' },
      healthcheck: { test: ['CMD-SHELL', 'wget -q --spider http://127.0.0.1:8080/ || exit 1'], interval: '10s', timeout: '5s', retries: 6, start_period: '5s' },
    },
    build: /(?:^|\/)package\.json$/,
  },
  architectures: [
    {
      name: 'feature-folders',
      default: true,
      title: 'React frontend: feature folders, each behind a public index',
      doc: 'skills/frontend-dev/references/architectures/feature-folders.md',
      template: 'skills/frontend-dev/references/architectures/feature-folders.dependency-cruiser.mjs',
      tested: ["A feature's internals are its own.", "Features don't import each other's internals, and rarely each other.", 'Dependencies point down.'],
      fits: 'A web client of any profile on one backend: a form-and-table admin app (a feature per resource), a rich interactive client, a dashboard.',
      doesNotFit: 'Several independently deployed frontends (micro-frontends), which are out of scope.',
    },
  ],
  architectureTest: {
    path: '.dependency-cruiser.mjs',
    // Any config dependency-cruiser discovers in the root, edited or not.
    present: { files: /^\.dependency-cruiser\.(?:json|[cm]?[jt]s)$/ },
  },
  userFacing: true,
  detect: { files: ['package.json'], contains: /"(?:dependencies|devDependencies)"\s*:\s*\{[^}]*"react"\s*:/ },
  lsp: [{ plugin: 'typescript-lsp@claude-plugins-official', command: 'typescript-language-server', install: 'npm install -g typescript-language-server typescript' }],
  toolchain: 'node',
  // A web app has end-to-end tests (ADR 0016): web-e2e is enabled beside react, and a project with no Playwright config is drift.
  requires: [
    {
      pack: 'web-e2e',
      marker: 'playwright.config.ts',
      todo: 'add Playwright and its config: a web app has end-to-end tests (ADR 0016), so web-e2e runs beside react. The config may sit in an e2e package beside the root instead.',
    },
  ],
  // What setup can't add but the project's check and mutation sweep need, named by hand until the
  // root has it, and only while they run the command that needs it; the API client a root beside
  // a backend's OpenAPI document ([documents], each from the root) generates from it, with the MSW
  // lint preset's wiring where it generates the handlers too; a theme provider still pausing transitions through the <style> element a strict CSP
  // blocks, which the create step's class form replaces in a new app only. Core hands [reformats],
  // whether Prettier would rewrite a file setup keeps in the root; an older core hands none.
  // Setup reports these, never edits them (ADR 0021).
  hand: ({ read, files, check, mutation, documents = [], verify, reformats = () => false }) => [
    ...(check.some(runsTestScript) ? testScriptSteps(read) : []),
    ...(mutation?.engine === 'stryker' ? [...(namedStrykerConfig(mutation.run) ? [] : strykerSteps(read, files)), ...strykerTempSteps(read, mutation.run)] : []),
    ...apiClientSteps(read, documents, reformats),
    ...(apiClient(read)?.handlers !== true && lintsMswTests(read) ? mswPresetSteps(read, reformats) : []),
    ...devPortSteps(read, verify),
    ...themeRulesSteps(read, reformats),
    ...testRulesSteps(read, reformats),
    ...testSetupSteps(read),
    ...themeSwitchingSteps(read),
  ],
  // Where the root's dev server listens, for a pack whose shell loads the page from it.
  devPort: (read) => devServer(read)?.port,
  // A root whose Hey API config generates the MSW handlers, or that has msw and a flat ESLint config, gets web-e2e's MSW lint preset, which
  // setup copies in and keeps at the release's (ADR 0044); `hand` asks for it in the ESLint config.
  // One that tests with Vitest and lints with a flat ESLint config gets this pack's own test rules the same way, and one on Tailwind its theme rules.
  copies: ({ read, files }) => {
    // A copy setup made before its reason went is retired: named for deleting, never deleted (ADR 0021).
    const copy = (path, from, wanted, retired) => (wanted ? [{ path, from }] : read(path) !== null ? [{ path, from, retired }] : [])
    return [
      ...copy(THEME_RULES, { pack: 'react', path: 'lint/eslint-theme.mjs' }, lintsTailwind(read), 'this root no longer has both Tailwind and a flat ESLint config, which the copy is for'),
      ...copy(MSW_PRESET, { pack: 'web-e2e', path: 'lint/eslint-msw.mjs' }, (packageJson(read) !== null && apiClient(read, files)?.handlers === true) || lintsMswTests(read), 'this root has no msw and flat ESLint config any more, which the copy is for'),
      ...copy(TEST_RULES, { pack: 'react', path: 'lint/eslint-tests.mjs' }, lintsVitestTests(read), 'this root no longer has both Vitest and a flat ESLint config, which the copy is for'),
    ]
  },
  // The skills' Hey API pages are written for its 0.99 line, which breaks below 1.0, TanStack Query v5,
  // and msw 3, whose server options the generated handlers' tests start with. Declared below the fragment, so read when asked.
  get versions() {
    return { '@hey-api/openapi-ts': `^${HEY_API_VERSIONS['@hey-api/openapi-ts'].split('.').slice(0, 2).join('.')}`, '@tanstack/react-query': '^5', msw: `^${CREATE_VERSIONS.msw.split('.')[0]}` }
  },
  upstreamSkills: [{ source: 'shadcn/ui', skill: 'shadcn', when: 'components.json' }],
  test: ['pnpm', 'exec', 'vitest', 'run', '-t', '{testPattern}', '--reporter=default', '--reporter=junit', '--outputFile.junit={report}'],
  // How `-t` names one test, which the acceptance ledger is briefed with: Vitest matches the pattern
  // against the full name, its describe blocks and the test joined by " > ", and skips the rest.
  testName: { form: 'the names of its enclosing describe blocks and the test\'s own name, joined by " > ", on one line, with no file name, as Vitest\'s -t matches a full name: cart > total > handles zero' },
  // The files declaring Vitest's tests, by which red-proof tells one from a test in e2e/, which is Playwright's.
  testFiles: ['*.{test,spec}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}', '!(e2e)/**/*.{test,spec}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
  // A root generating its API client regenerates it first, failing when that changed the client it
  // found, so the lint, the type check and the tests run on the client the document generates (ADR 0040).
  // Core hands the regeneration step, and the command as the root's package manager runs it, as the
  // regeneration runs inside a shell step. A root without the script is checked without it, and setup
  // asks for the script. Core's root listing spares a root without a config the probe for one.
  check: (read, { command = (words) => words, regenerationStep, files } = {}) => [
    ...(regeneratesClient(read, files) ? [clientRegenerated(regenerationStep, clientOutput(read), command(['pnpm', GENERATE_SCRIPT]))] : []),
    ['pnpm', 'lint'],
    ['pnpm', 'build'],
    ['pnpm', 'test'],
    DEPENDENCY_CRUISER,
  ],
  // The OpenAPI document a root regenerating its client reads lies outside the root, so a branch
  // changing only the document still runs the check, whose type check finds the code it breaks. Only a
  // path in the repository is a file a branch changes: a URL or an absolute path is none.
  checkReads: (read) => {
    const input = regeneratesClient(read) && apiClient(read).input
    return isLocalPath(input) ? [input] : []
  },
  // How a root generating its client regenerates it, and the folder it writes there: what the scaffold
  // check runs once a backend's new endpoint changed the document, before the root's check (ADR 0040).
  // A getter, as the fragment is built before the constants it names.
  get openapiClient() {
    return { regenerate: ['pnpm', GENERATE_SCRIPT], output: (read) => clientOutput(read) }
  },
  // The files the wizard writes from the starters, by their path in the root, whichever variant it
  // wrote, and the check form of the format group's ESLint below: the scaffold check holds each starter
  // a fresh root holds to what the wizard's plan writes, so the closing format step changed none, and
  // runs ESLint on them, so none comes off what the format-on-edit hook's `eslint --fix` would rewrite
  // it to on an agent's first edit. A getter, as for openapiClient.
  get starters() {
    return {
      files: [...new Set([...CREATE_FILES, ...API_STARTERS, ...STACK_STARTERS, HEY_API_CONFIG, ...STYLE_NONCE_FILES, DEV_PORT_FILE])],
      // No warning either: --fix applies a fixable one, and the configs it doesn't cover, such as JSON, are ignored.
      check: [['pnpm', 'exec', 'eslint', '--max-warnings', '0', '--no-warn-ignored']],
    }
  },
  // The check form of the wizard's closing format step: the scaffold check runs it in a fresh root, so
  // every file in it, whoever wrote it, is as the format-on-edit hook's Prettier leaves it (#369).
  formatCheck: [['pnpm', 'exec', 'prettier', '--check', '.']],
  // After the check the client is compared with the commit. The pack's check has regenerated it; one
  // the project names may not, so then CI regenerates it first, and that check is guarded too.
  ciAfter: (root, read, { committed, ownCheck } = {}) =>
    regeneratesClient(read)
      ? [
          ...(ownCheck ? [{ name: 'Regenerate the API client from the OpenAPI document', run: ['pnpm', GENERATE_SCRIPT] }] : []),
          committed(clientOutput(read), 'Fail when the committed API client differs from the generated'),
        ]
      : [],
  // The justfile's recipe running the root's dev server (ADR 0026).
  dev: { run: ['pnpm', 'dev'], doc: ({ name }) => `Run ${name}'s dev server` },
  lint: (read) => (usesFlatConfig(read) ? [['pnpm', 'exec', 'eslint', '--no-warn-ignored', '{staged}']] : [['pnpm', 'lint']]),
  tdd: {
    files: SOURCE,
    ignore: (read, { files } = {}) => [
      '**/*.stories.{ts,tsx,js,jsx}',
      '**/*.{gen,generated}.{ts,tsx,js}',
      '**/*.d.ts',
      '**/setupTests.{ts,tsx,js}',
      '**/test-utils.{ts,tsx,js,jsx}',
      '**/test/{setup,utils}.{ts,tsx,js,jsx}',
      '**/__mocks__/**',
      // The API client Hey API generates is no code written by hand, so neither the gates nor the mutation sweep judge it.
      `${clientOutput(read, files)}/**`,
      ...shadcnVendored(read),
    ],
    testCommands: [/\bvitest\b/],
  },
  format: [
    {
      files: ['**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
      run: [prettier, ['pnpm', 'exec', 'eslint', '--fix']],
      report: true,
      unresolved: /\b(?:import\/no-unresolved|n\/no-missing-import|import-x\/no-unresolved)\b/,
    },
    { files: ['**/*.{json,css,md,yml,yaml}'], run: [prettier] },
  ],
  // What sends a small change through the full sign-off (core's change-size.mjs), besides core's own list.
  risky: {
    files: (read, { files }) => [`${clientOutput(read, files)}/**`],
    lines: /dangerouslySetInnerHTML|\binnerHTML\b|document\.cookie|\b(?:local|session)Storage\b|\bcredentials:/,
  },
  mutation: {
    engine: 'stryker',
    source: SOURCE,
    // A sandbox left by a failed run holds a second copy of the root, which its lint then reads.
    run: ['pnpm', 'exec', 'stryker', 'run', '--mutate', '{targets}', '--reporters', 'json,clear-text', '--cleanTempDir', 'always'],
    // Files no unit test loads, such as the app's entry, make Stryker fail with no report. So does a config that finds no test.
    noTestRan: /ConfigError: No tests were executed/,
    report: 'reports/mutation/mutation.json',
    // What a stopped run leaves, cleared before the next: the root's lint and tests would read the copies in it.
    // Only the copies it names sandbox-, as mkdtemp does: with inPlace it keeps the originals in one named backup-.
    scratch: (read, run) => {
      const dir = strykerTempDir(read, run)
      return dir && { dir, entries: /^sandbox-[A-Za-z0-9]{6}$/ }
    },
    memory: '10G',
    notes: 'skills/frontend-dev/references/stryker.md',
  },
  // What the mutation sweep needs before the sign-off spends anything (skrymer-ai ADR 0042): Stryker,
  // resolvable in the root, through the root's package manager as the sweep runs it.
  ready: [
    {
      gate: 'mutation',
      command: 'pnpm',
      args: ['exec', 'stryker', '--version'],
      why: 'the mutation sweep runs Stryker',
      install: "add it to the root (pnpm add -D @stryker-mutator/core @stryker-mutator/vitest-runner) and install the root's dependencies",
      timeout: 15_000,
    },
  ],
  duplication: {
    tests: ['**/*.{test,spec}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
    declaration: /(?<![\w.])(?:it|test)(?:\.\w+(?:\([^)]*\))?)*\s*\(/,
    formats: ['javascript', 'typescript', 'jsx', 'tsx'],
    // A copy between a .ts util and a .tsx component is still a copy. Not jscpd's js-ts preset,
    // which strips every TypeScript file's types and so misses type-heavy copies.
    crossFormats: ['typescript,tsx', 'javascript,jsx'],
    remedy:
      'Use Extract Function: a custom hook in the same file when both copies share one, a shared hook ' +
      'or a component when they do not, and a plain function in src/utils/ for pure code. Slide ' +
      'Statements first when the copies are interleaved with other code. A new src/utils/ export, or a ' +
      'new component or prop, is the exception, since the TDD gate refuses one no test drives: stub it, ' +
      'wrap the copy you will delete in a transient jscpd:ignore pair, drive it red-green from the stub, ' +
      'then replace both copies and drop the pair in the same edit.',
  },
  skills: {
    prompts: [
      {
        id: 'react-test-layer',
        pattern: /\bvitest\b|\btesting library\b|@testing-library\/react\b|\b(react|component|frontend) tests?\b/i,
        skills: ['react:component-testing', 'core:tdd'],
        why: 'a component test queries and drives the UI the way a user does, one red-green cycle at a time.',
      },
      {
        id: 'react-source',
        // A playbook rule matches most prompts of the stack, so it fills the reminder cap last.
        broad: true,
        pattern: /\b(?:react|frontend|ui)\s+(?:components?|hooks?|apps?|pages?|screens?|forms?|features?|views?)\b|\.tsx\b|\btanstack\b|\btailwind\b|\bshadcn\b|\buse[A-Z]\w*\b|\b(?:hooks?|screens?|pages?)\b.*\b(?:form|fetch\w*|button|filter|list|render\w*)\b/i,
        skills: ['react:frontend-dev'],
        why: 'components, hooks and utils follow the playbook’s architecture, styling and data-fetching rules.',
      },
    ],
    files: [
      {
        id: 'react-test',
        path: new RegExp(`(?:${[...DIRS, 'test'].join('|')})/.+\\.(?:test|spec)\\.[cm]?[jt]sx?$`),
        skills: ['react:component-testing'],
        why: 'A Vitest test renders with Testing Library and queries by role, per the testing conventions.',
      },
      {
        id: 'react-source',
        path: new RegExp(`(?:${DIRS.join('|')})/`),
        skills: ['react:frontend-dev'],
        why: 'Components, hooks and utils follow the playbook’s architecture rules.',
      },
    ],
  },
}

/**
 * Where a root commits the API client Hey API generates, unless its config names another output: the
 * bundled fetch client, the SDK and TanStack Query's options (ADR 0040).
 */
export const API_CLIENT = 'src/api/generated'

/** The script that regenerates it, which the check and CI run. */
const GENERATE_SCRIPT = 'generate:api'

/**
 * The API client's generator and its query library, each pinned exactly. Hey API is pre-1.0, and its
 * docs ask for an exact pin "so you can safely upgrade when you're ready"
 * (https://heyapi.dev/openapi-ts/get-started). An upgrade is a deliberate change that reruns the type
 * check and the evals. The fetch client is bundled in it since 0.73, so `@hey-api/client-fetch` is no
 * dependency.
 */
export const HEY_API_VERSIONS = { '@hey-api/openapi-ts': '0.99.0', '@tanstack/react-query': '5.108.7' }

/** The names Hey API reads its config from in the root, which its loader takes in any of these. */
const API_CLIENT_CONFIGS = ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].map((extension) => `openapi-ts.config.${extension}`)

/** Each root's Hey API config, by the [read] that reads the root: worked out once, however many parts ask. */
const apiClients = new WeakMap()

/**
 * The Hey API config the root [read] reads holds, or undefined when it has none: its `file`, the
 * folder its `output` generates into, API_CLIENT when it names none the config spells out, and the
 * document its `input` reads, a path from the root, when it spells one out, and whether it generates
 * MSW `handlers`. [files], the root's own
 * entries when known, spares a root listing no config the probe for each name it may have.
 */
function apiClient(read, files) {
  if (!apiClients.has(read)) apiClients.set(read, files && !API_CLIENT_CONFIGS.some((file) => files.includes(file)) ? undefined : parsedApiClient(read))
  return apiClients.get(read)
}

/** [apiClient], read from the root's files. */
function parsedApiClient(read) {
  for (const file of API_CLIENT_CONFIGS) {
    const text = read(file)
    if (text === null) continue
    const code = withoutComments(text)
    const output = configPath(code, 'output')
    return { file, output: output ? posix.normalize(output).replace(/\/$/, '') : API_CLIENT, input: configPath(code, 'input'), handlers: generatesHandlers(code) }
  }
  return undefined
}

/**
 * The path the config's [code], its comments blanked, gives its own [key], the shallowest one, so not a
 * plugin's: a string, or an object's own `path`, not one in an object nested inside it. Undefined
 * when the value is built in code, which only running the config would tell, a template literal
 * with a `${…}` in it among them.
 */
function configPath(code, key) {
  const keys = new RegExp(`["']?\\b${key}["']?\\s*:\\s*`, 'g')
  let best
  for (let match; (match = keys.exec(code)); ) {
    const before = code.slice(0, match.index)
    const depth = (before.match(/[{[]/g) ?? []).length - (before.match(/[}\]]/g) ?? []).length
    if (!best || depth < best.depth) best = { depth, at: match.index + match[0].length }
  }
  if (!best) return undefined
  const value = code.slice(best.at)
  const string = /^["'`]([^"'`]+)["'`]/.exec(value)
  if (string || !value.startsWith('{')) return string?.[1].includes('${') && value.startsWith('`') ? undefined : string?.[1]
  let depth = 0
  let end = 0
  while (end < value.length && !(value[end] === '}' && --depth === 0)) depth += value[end++] === '{' ? 1 : 0
  let own = value.slice(1, end)
  for (let inner = own.replace(/\{[^{}]*\}/g, ''); inner !== own; inner = own.replace(/\{[^{}]*\}/g, '')) own = inner
  const path = /["']?\bpath["']?\s*:\s*(["'`])([^"'`]+)["'`]/.exec(own)
  return path?.[1] === '`' && path[2].includes('${') ? undefined : path?.[2]
}

/**
 * Whether the Hey API config's [code], its comments blanked, runs the msw plugin: names "msw" in a
 * string, as a plugin or a plugin object's `name`. Undefined when its plugins are built in code, a
 * variable or a spread, which only running the config would tell.
 */
function generatesHandlers(code) {
  if (/["'`]msw["'`]/.test(code)) return true
  const plugins = /["']?\bplugins["']?\s*:\s*(\[[^\]]*\]|[^,}\s]+)/.exec(code)?.[1]
  return plugins && (!plugins.startsWith('[') || plugins.includes('...')) ? undefined : false
}

/** [text], code, with each comment blanked to spaces, its line breaks kept, and its strings, a `//` or `/*` in them included, kept whole. */
const withoutComments = (text) =>
  text.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (match, string) => string ?? match.replace(/[^\n]/g, ' '))

/** Whether [input], a config's input, is a relative path to a file, rather than a URL, an absolute path or nothing spelled out. */
const isLocalPath = (input) => typeof input === 'string' && !/^[a-z][a-z\d+.-]*:/i.test(input) && !posix.isAbsolute(input)

/** The folder the root [read] reads, its entries [files] when known, generates its API client into. */
const clientOutput = (read, files) => apiClient(read, files)?.output ?? API_CLIENT

/**
 * Whether the root [read] reads, its entries [files] when known, generates its API client and has the
 * script that regenerates it. A package.json that doesn't parse has none, and setup names the parse error.
 */
function regeneratesClient(read, files) {
  if (!apiClient(read, files)) return false
  try {
    return Boolean(packageJson(read)?.scripts?.[GENERATE_SCRIPT])
  } catch {
    return false
  }
}

/** Where the wizard writes the starter Hey API config, from the root. */
const HEY_API_CONFIG = 'openapi-ts.config.ts'

/** The starter Hey API config, reading the OpenAPI document at [input], from the root. */
export const openApiTsConfig = (input) => readFileSync(new URL('openapi/openapi-ts.config.ts', import.meta.url), 'utf8').replace('{{input}}', input)

/**
 * The steps by hand for a root, read with [read], with [files] directly in it, beside the backends'
 * OpenAPI [documents], each a path from the root: Hey API's config reading the first, while it has
 * none; then, for a root that generates its client, the script the check runs and the client itself.
 * Setup writes none of it, as it installs nothing (ADR 0021).
 */
function apiClientSteps(read, documents, reformats) {
  const config = apiClient(read)
  if (!config) {
    if (!documents.length) return []
    const [document] = documents
    const pins = Object.entries(HEY_API_VERSIONS).map(([name, version]) => `${name} ${version}`).join(' and ')
    return [
      {
        path: HEY_API_CONFIG,
        todo: `generate the API client from the backend's OpenAPI document, ${document}, rather than writing fetch calls by hand: install ${pins}, each exactly, and msw ${CREATE_VERSIONS.msw} as a dev dependency; add this config reading ${document}, with the "msw" plugin that generates the tests' handlers, a "${GENERATE_SCRIPT}" script running openapi-ts, and ${API_CLIENT} to ESLint's and Prettier's ignores; while the document has no operations, exclude ${API_CLIENT}/msw.gen.ts in tsconfig.app.json; wrap the app in QueryClientProvider and point the tests' client at jsdom's page; then run pnpm ${GENERATE_SCRIPT} and commit ${API_CLIENT} (react's skills/frontend-dev/references/openapi-client.md has each).`,
      },
    ]
  }
  const pkg = packageJson(read)
  // A root without a package.json is no project pnpm runs, so there is no script to ask for there.
  if (pkg === null) return []
  const { output, file, input } = config
  // Before a document beside the root is there, as in the wizard until the backend writes it, there is
  // nothing to generate from. A URL, an absolute path or an input built in code is no file to wait for.
  const waiting = isLocalPath(input) && read(input) === null
  const hasMsw = typeof (pkg.devDependencies?.msw ?? pkg.dependencies?.msw) === 'string'
  return [
    ...(pkg.scripts?.[GENERATE_SCRIPT] ? [] : [{ path: 'package.json', todo: `add a "${GENERATE_SCRIPT}" script running openapi-ts: the react pack's check regenerates the API client ${file} generates with it.` }]),
    ...(config.handlers !== false ? [] : [{ path: file, todo: `add "msw" to its plugins, so Hey API generates ${output}/msw.gen.ts, the MSW handlers typed by the document that the tests answer with, then run pnpm ${GENERATE_SCRIPT} and commit it. For a document without operations yet, 0.99.0 writes that file with unused locals: exclude it in tsconfig.app.json until a test imports it (react's skills/frontend-dev/references/openapi-client.md has the config, the exclude and the tests).` }]),
    ...(hasMsw ? [] : [{ path: 'package.json', todo: `install msw, which the generated handlers and the tests' server run on: pnpm add --save-dev --save-exact msw@${CREATE_VERSIONS.msw}.` }]),
    ...(!waiting && read(`${output}/client.gen.ts`) === null ? [{ path: output, todo: `is missing, though ${file} generates it: run pnpm ${GENERATE_SCRIPT} and commit it.` }] : []),
    ...(config.handlers === true ? mswPresetSteps(read, reformats, config) : []),
  ]
}

/**
 * Where setup copies the web-e2e pack's MSW lint preset into a root whose Hey API config generates
 * the MSW handlers (ADR 0044), as the root's ESLint config imports it.
 */
export const MSW_PRESET = 'eslint/msw-bans.mjs'

/** The MSW preset's spread that bans a hand-written handler for the app's own API, as the wizard writes it. */
const MSW_BANS = '...mswBans({ generatedHandlers: true })'

/** The preset's spread where nothing generates the handlers. */
const PLAIN_MSW_BANS = '...mswBans()'

/** Where the preset is documented, for a step to point at. */
const MSW_PRESET_DOC = "web-e2e's skills/msw/REFERENCE.md, Lint preset"

/** ESLint's legacy config files, which can't spread a flat config such as the MSW preset. */
const LEGACY_ESLINT_CONFIGS = ['.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.yaml', '.eslintrc.yml', '.eslintrc.json']

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** An import from [copy], a preset setup keeps, as the config's code spells it. */
const importsFrom = (copy) => new RegExp(`(?:\\bfrom\\s*|\\b(?:require|import)\\s*\\(\\s*)["']\\./${escapeRegex(copy)}["']`)

/** [code], with each string's and template's contents blanked to spaces, its quotes and length kept, so a word or a bracket in one isn't read as code. */
const withoutStrings = (code) => code.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g, (string) => `${string[0]}${string.slice(1, -1).replace(/[^\n]/g, ' ')}${string.at(-1)}`)

/** Where the bracket at [open] in [code], whose strings and comments are blanked, closes, or the code's end while it doesn't. */
function closing(code, open) {
  const pairs = { '(': ')', '[': ']', '{': '}' }
  const expected = []
  for (let at = open; at < code.length; at++) {
    if (pairs[code[at]]) expected.push(pairs[code[at]])
    else if (code[at] === expected.at(-1) && (expected.pop(), !expected.length)) return at
  }
  return code.length
}

/**
 * Whether [options], the code of a preset call's argument, turns `generatedHandlers` on in [code],
 * the whole config, strings and comments blanked: `generatedHandlers: true`, or a const set to true,
 * named as the value or by shorthand.
 */
function bansGenerated(options, code) {
  const value = /\bgeneratedHandlers\s*:\s*([\w$]+)/.exec(options)?.[1] ?? (/(?:^|[{,])\s*generatedHandlers\s*(?=[,}])/.test(options) ? 'generatedHandlers' : null)
  if (value === 'true') return true
  if (!value || value === 'false') return false
  return new RegExp(`\\bconst\\s+${escapeRegex(value)}\\s*=\\s*true\\b`).test(code)
}

/**
 * Whether [code], an ESLint flat config with its comments blanked, and [bare], the same with its strings
 * blanked too, keeps the MSW preset's ban on hand-written handlers: by `mswBans` with it on, spread
 * after any other `no-restricted-syntax`, which replaces the preset's rather than merging, or by that
 * later rule's own list adding `mswRestrictedSyntax` with it on. Null when no call turns it on. Where
 * the handlers aren't [generated], any call of the preset counts.
 */
function keepsTheBan(code, bare, generated = true) {
  const calls = [...bare.matchAll(/\b(mswBans|mswRestrictedSyntax)\s*\(/g)].map((match) => {
    const open = match.index + match[0].length - 1
    const end = closing(bare, open)
    return { name: match[1], start: match.index, end, banning: !generated || bansGenerated(bare.slice(open + 1, end), bare) }
  })
  const banning = calls.filter((call) => call.banning)
  if (!banning.length) return null
  const spread = Math.max(-1, ...banning.filter(({ name }) => name === 'mswBans').map(({ end }) => end))
  const later = [...code.matchAll(/["']no-restricted-syntax["']\s*:\s*/g)].filter(({ index }) => index > spread).at(-1)
  if (!later) return spread >= 0
  const list = later.index + later[0].length
  if (bare[list] !== '[') return false
  const end = closing(bare, list)
  return banning.some(({ name, start }) => name === 'mswRestrictedSyntax' && start > list && start < end)
}

/**
 * The steps by hand for the root [read] reads, whose Hey API config, [generated], generates the MSW
 * handlers, or that has msw without one, while a mock the MSW preset refuses would still pass lint: its ESLint config is a legacy one, spreads no MSW
 * preset, imports it from another file than the copy setup keeps, turns `generatedHandlers` on in no
 * call of it, or has a later `no-restricted-syntax` replace it. And the step while
 * Prettier [reformats] the copy, so formatting would make it drift. Setup edits none of these (ADR 0021); it names the edit.
 */
function mswPresetSteps(read, reformats, generated = null) {
  const { file, output } = generated ?? {}
  const bans = generated ? MSW_BANS : PLAIN_MSW_BANS
  const why = !generated ? `the tests fake the API with msw, so a mocked HTTP client, a stubbed fetch or a routed API must fail lint (${MSW_PRESET_DOC})` : `${file} generates the MSW handlers, so a hand-written msw http handler for the app's own API must fail lint, as the generated handle<Operation> in ${output}/msw.gen.ts answers it instead (${MSW_PRESET_DOC})`
  const wire = `import { mswBans } from "./${MSW_PRESET}", the web-e2e pack's MSW lint preset setup copies in, and spread ${bans} last in the exported config`
  const eslint = FLAT_CONFIGS.find((name) => read(name) !== null)
  const legacy = !eslint && LEGACY_ESLINT_CONFIGS.find((name) => read(name) !== null)
  const code = eslint ? withoutComments(read(eslint)) : ''
  const bare = withoutStrings(code)
  const banned = keepsTheBan(code, bare, generated !== null)
  const lint = legacy
    ? { path: legacy, todo: `is ESLint's legacy config, and the MSW lint preset is a flat config: move to eslint.config.js (https://eslint.org/docs/latest/use/configure/migration-guide), then ${wire}: ${why}.` }
    : !/\b(?:mswBans|mswRestrictedSyntax)\s*\(/.test(bare)
      ? { path: eslint ?? 'eslint.config.js', todo: `${wire}: ${why}.` }
      : !importsFrom(MSW_PRESET).test(code)
        ? { path: eslint, todo: `imports the MSW lint preset from another file than "./${MSW_PRESET}", the copy setup keeps at the release's: import it from there and delete the other copy, so a release's change to the preset reaches the lint: ${why}.` }
        : banned === null
          ? { path: eslint, todo: `spreads the MSW lint preset without generatedHandlers: true: pass it to mswBans (or mswRestrictedSyntax), as ${why}.` }
          : !banned
            ? { path: eslint, todo: `spreads the MSW lint preset before another no-restricted-syntax, which replaces it rather than merging: spread ${bans} last, or add ...mswRestrictedSyntax(${generated ? '{ generatedHandlers: true }' : ''}) to that rule's own list, as ${why}.` }
            : !generated && !apiClient(read) && keepsTheBan(code, bare) !== null
              ? { path: eslint, todo: `spreads the MSW lint preset with generatedHandlers: true, but nothing here generates the MSW handlers: drop the option, or lint refuses each handler the tests need and points at a handle<Operation> that isn't there (${MSW_PRESET_DOC}).` }
              : null
  return [...(lint ? [lint] : []), ...unformattedCopySteps(reformats, MSW_PRESET, 'the MSW lint preset')]
}

/** The step by hand while Prettier [reformats] [copy], [what] setup copies in, so formatting would make it drift. */
const unformattedCopySteps = (reformats, copy, what) =>
  reformats(copy) ? [{ path: '.prettierignore', todo: `leaves out ${copy}, ${what} setup copies in and keeps at the release's: add it, so Prettier never reformats the copy into drift.` }] : []

/** Whether the root [read] reads has msw and a flat ESLint config, which the MSW preset is for whoever writes the handlers. */
function lintsMswTests(read) {
  const pkg = packageJson(read)
  return typeof (pkg?.devDependencies?.msw ?? pkg?.dependencies?.msw) === 'string' && FLAT_CONFIGS.some((name) => read(name) !== null)
}

/** The configs Vitest reads, its own before Vite's (https://vitest.dev/config/). */
const VITEST_CONFIGS = ['vitest', 'vite'].flatMap((name) => ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].map((extension) => `${name}.config.${extension}`))

/**
 * The `test` block of the config Vitest reads in the root [read] reads: the `config` file, and the
 * block's `code` with its comments blanked and `bare`, its strings blanked too. Null when the root
 * tests with no Vitest, or its config can't be read from here, such as one merged from another module.
 */
function vitestTests(read) {
  const pkg = packageJson(read)
  if (typeof (pkg?.devDependencies?.vitest ?? pkg?.dependencies?.vitest) !== 'string') return null
  const config = VITEST_CONFIGS.find((name) => read(name) !== null)
  // A config named on the command line, or a workspace file, decides in its place.
  if (!config || Object.values(pkg.scripts ?? {}).some((script) => /\bvitest\b.*\s(?:--config|-c)\b/.test(script)) || ['ts', 'js', 'mts', 'mjs', 'json'].some((extension) => read(`vitest.workspace.${extension}`) !== null)) return null
  const code = withoutComments(read(config))
  const bare = withoutStrings(code)
  const at = bare.search(/\btest\s*:\s*\{/)
  if (at < 0 || /\bmergeConfig\b|\bprojects\s*:|\bextends\s*:/.test(bare)) return null
  const open = bare.indexOf('{', at)
  const end = closing(bare, open)
  return { config, code: code.slice(open, end), bare: bare.slice(open, end) }
}

/**
 * The steps by hand for a root testing React components with Vitest whose config leaves `globals`
 * off, or whose setup files leave StrictMode off: Testing Library then neither unmounts between tests
 * nor turns React's act warnings on, and no test catches an effect that doesn't clean up. A config
 * or setup file that can't be read from here, such as one merged from another module, is left alone.
 */
function testSetupSteps(read) {
  const pkg = packageJson(read)
  const has = (name) => typeof (pkg?.devDependencies?.[name] ?? pkg?.dependencies?.[name]) === 'string'
  if (!has('vitest') || !has('@testing-library/react')) return []
  const tests = vitestTests(read)
  if (!tests || /\.\.\.(?!\s*(?:configDefaults\.exclude|defaultExclude)\b)/.test(tests.bare)) return []
  const { config, bare: block } = tests
  const scripts = Object.values(pkg.scripts ?? {})
  const source = (path) => (read(path) === null ? null : withoutComments(read(path)))
  const listed = /\bsetupFiles\s*:\s*(\[[^\]]*\]|["'][^"']+["'])/.exec(tests.code)?.[1]
  // Built in code, such as resolve(…), it names no file to read here.
  if (listed === undefined && /\bsetupFiles\b/.test(block)) return []
  // A bare name is a package, such as jest-dom's own setup, and sets neither.
  const setups = [...(listed ?? '').matchAll(/["']([^"']+)["']/g)].map(([, path]) => path).filter((path) => /^\.{0,2}\//.test(path) || source(path) !== null).map((path) => ({ path: posix.normalize(path.replace(/^\//, '')), text: source(posix.normalize(path.replace(/^\//, ''))) }))
  // What a setup file imports from beside it may do the setting up, one file down.
  const texts = setups.flatMap(({ path, text }) => [
    text,
    ...[...(text ?? '').matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g)].map(([, name]) => {
      const target = posix.join(posix.dirname(path), name)
      return ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'].map((extension) => source(`${target}${extension}`)).find((found) => found !== null) ?? null
    }),
  ])
  const unread = texts.includes(null)
  const byHand = texts.some((text) => /\bcleanup\b/.test(text ?? '')) && texts.some((text) => /\bIS_REACT_ACT_ENVIRONMENT\b/.test(text ?? ''))
  const off = !byHand && !unread && (/\bglobals\s*:\s*false\b/.test(block) || !/\bglobals\b/.test(block)) && !scripts.some((script) => /--globals\b/.test(script))
  // The one render helper may hold StrictMode instead, under any of its usual names.
  const helpers = ['test', 'src/test', 'tests', 'src/tests', 'src', 'src/testing'].flatMap((folder) => ['utils', 'test-utils', 'render'].flatMap((name) => ['tsx', 'jsx', 'ts', 'js'].map((extension) => source(`${folder}/${name}.${extension}`))))
  const strict = unread || [...texts, ...helpers].some((text) => /\breactStrictMode\s*:(?!\s*false\b)|<(?:React\.)?StrictMode\b/.test(text ?? ''))
  return [
    ...(off ? [{ path: config, todo: "turn on Vitest's globals (test: { globals: true }): Testing Library unmounts after each test and turns React's act warnings on through the global afterEach and beforeAll, so without them a rendered tree leaks into the next test (https://testing-library.com/docs/react-testing-library/setup/)." }] : []),
    ...(strict ? [] : [{ path: setups[0]?.path ?? config, todo: "render every test under StrictMode in Vitest's setup file, so one catches an effect that doesn't clean up after itself: import { configure } from '@testing-library/react' and call configure({ reactStrictMode: true })." }]),
  ]
}

/** Where setup copies this pack's test lint preset, `lint/eslint-tests.mjs`, as the root's ESLint config imports it. */
export const TEST_RULES = 'eslint/test-rules.mjs'

/** The ESLint plugins the test preset takes rules from: the option each is passed as, and the package whose tests it reads. */
const TEST_LINTERS = [
  { option: 'testingLibrary', plugin: 'eslint-plugin-testing-library', reads: '@testing-library/react' },
  { option: 'vitest', plugin: '@vitest/eslint-plugin', reads: 'vitest' },
  { option: 'playwright', plugin: 'eslint-plugin-playwright', reads: '@playwright/test' },
]

/** The test preset's spread with [linters] passed in, and [options] before them. */
const testRulesSpread = (linters, options = []) => {
  const given = [...options, ...linters.map(({ option }) => option)]
  return `...testRules(${given.length ? `{ ${given.join(', ')} }` : ''})`
}

/** The imports of [linters] in an ESLint config, each by the name the test preset takes it as. */
const linterImports = (linters) => linters.map(({ option, plugin }) => `import ${option} from "${plugin}"`)

/** Where the test preset is documented, for a step to point at. */
const TEST_RULES_DOC = "react's skills/component-testing/SKILL.md, Lint preset"

/** Whether the root [read] reads tests with Vitest and lints with a flat ESLint config, which the test preset is for. */
function lintsVitestTests(read) {
  const pkg = packageJson(read)
  return typeof (pkg?.devDependencies?.vitest ?? pkg?.dependencies?.vitest) === 'string' && FLAT_CONFIGS.some((name) => read(name) !== null)
}

/**
 * The steps by hand for the root [read] reads, while its ESLint config doesn't spread the test preset,
 * or imports it from another file than the copy setup keeps, or Prettier [reformats] the copy. Setup edits none of these (ADR 0021).
 */
function testRulesSteps(read, reformats) {
  if (!lintsVitestTests(read)) return []
  const eslint = FLAT_CONFIGS.find((name) => read(name) !== null)
  const code = withoutComments(read(eslint))
  const bare = withoutStrings(code)
  const pkg = packageJson(read)
  const has = (name) => typeof (pkg.devDependencies?.[name] ?? pkg.dependencies?.[name]) === 'string'
  const linters = TEST_LINTERS.filter(({ reads }) => has(reads))
  const call = /\btestRules\s*\(/.exec(bare)
  const given = call && bare.slice(call.index + call[0].length, closing(bare, call.index + call[0].length - 1))
  // Options built elsewhere, a variable or a spread, can't be read here.
  const missing = given === null ? linters : /^\s*(?:$|\{(?![^]*\.\.\.))/.test(given) ? linters.filter(({ option }) => !new RegExp(`\\b${option}\\b`).test(given)) : []
  const uninstalled = missing.filter(({ plugin }) => !has(plugin))
  const install = uninstalled.length ? `run pnpm add --save-dev --save-exact ${pinned(...uninstalled.map(({ plugin }) => plugin)).join(' ')}, then ` : ''
  const importing = missing.length ? linterImports(missing).join(', ') : ''
  const lint = !call
    ? `${install}import { testRules } from "./${TEST_RULES}", the react pack's lint preset for tests setup copies in${importing && `, and the plugins it takes rules from (${importing})`}, and spread ${testRulesSpread(linters)} in the exported config, so lint refuses a test the testing skills' rules forbid (${TEST_RULES_DOC}).`
    : !importsFrom(TEST_RULES).test(code)
      ? `imports the test lint preset from another file than "./${TEST_RULES}", the copy setup keeps at the release's: import it from there and delete the other copy, so a release's change to the preset reaches the lint (${TEST_RULES_DOC}).`
      : missing.length
        ? `the test lint preset leaves out the rules of ${missing.map(({ plugin }) => plugin).join(' and ')}, such as no test ids, no CSS locators and no test without an assertion: ${install}add ${importing} and pass ${missing.map(({ option }) => option).join(', ')} to testRules({ … }) (${TEST_RULES_DOC}).`
        : null
  return [...(lint ? [{ path: eslint, todo: lint }] : []), ...unformattedCopySteps(reformats, TEST_RULES, 'the test lint preset')]
}

/** The module that alone names the root's dev port, which its Vite and Playwright configs import. */
const DEV_PORT_FILE = 'dev-port.ts'
const devPortModule = (port) => `// The dev server's port, this project's own, so another project's dev server never stands in for it.\nexport const DEV_PORT = ${Number(port)}\n`

/** Vite's config names, in the order it looks for them (https://vite.dev/config/). */
const VITE_CONFIGS = ['js', 'mjs', 'ts', 'cjs', 'mts', 'cts'].map((extension) => `vite.config.${extension}`)

/** The number [value], code, is: one spelled out, or a constant [code] declares or imports from a file beside it, which [read] reads; undefined when it can't tell. */
function numberOf(value, code, read) {
  if (/^\d+$/.test(value)) return Number(value)
  if (!/^[A-Za-z_$][\w$]*$/.test(value)) return undefined
  const declared = (text) => {
    const found = new RegExp(`\\bconst\\s+${escapeRegex(value)}\\s*(?::\\s*number\\s*)?=\\s*(\\d+)\\s*(?:$|[;\\n])`).exec(text ?? '')
    return found ? Number(found[1]) : undefined
  }
  const from = new RegExp(`\\bimport\\s*\\{[^}]*\\b${escapeRegex(value)}\\b[^}]*\\}\\s*from\\s*["']\\./([^"']+)["']`).exec(code)?.[1]
  if (!from) return declared(code)
  // A bare name may be a folder's, which isn't read.
  const paths = /\.[cm]?[jt]s$/.test(from) ? [from] : ['ts', 'js', 'mjs'].map((extension) => `${from}.${extension}`)
  return declared(paths.map((path) => read(path)).find((text) => text !== null))
}

/**
 * The entries of [object], an object literal's `code` and `bare`, its strings blanked, each key with its
 * value's own two, or with null when it is a shorthand or a method, which this can't read. Null when a
 * spread or a computed key may hold any of them.
 */
function entriesOf({ code, bare }) {
  const entries = new Map()
  if (closing(bare, 0) !== bare.length - 1) return null
  for (let from = 1, at = 1; at < bare.length; at++) {
    if ('([{'.includes(bare[at])) at = closing(bare, at)
    if (bare[at] !== ',' && at < bare.length - 1) continue
    const [text, blank] = [code.slice(from, at), bare.slice(from, at)]
    from = at + 1
    if (!text.trim()) continue
    const key = /^\s*(?:([\w$]+)|"([^"]+)"|'([^']+)')\s*(:?)\s*/.exec(text)
    if (!key) return null
    const start = key[0].length
    const value = text.slice(start).trimEnd()
    entries.set(key[1] ?? key[2] ?? key[3], key[4] ? { code: value, bare: blank.slice(start, start + value.length) } : null)
  }
  return entries
}

/** The entries of the object an [entry] of another holds, none for one that isn't there; null when it is no object spelled out. */
const within = (entry) => (entry === undefined ? new Map() : entry?.bare.startsWith('{') && closing(entry.bare, 0) === entry.bare.length - 1 ? entriesOf(entry) : null)

/**
 * The entries of the object the config [text] exports, spelled out in the export itself, in `defineConfig`'s
 * call or in a function given to it that returns nothing else; null for any other, such as one merged from
 * others, wrapped or built up, which only running it would tell.
 */
function exportedEntries(text) {
  const code = withoutComments(text)
  const bare = withoutStrings(code)
  const start = /(?:\bexport\s+default|\bmodule\.exports\s*=)\s*(?:defineConfig\s*\(\s*(?:(?:async\s*)?\([^()]*\)\s*=>\s*\(\s*)?)?(?=\{)/.exec(bare)
  if (!start) return null
  const open = start.index + start[0].length
  const end = closing(bare, open) + 1
  return entriesOf({ code: code.slice(open, end), bare: bare.slice(open, end) })
}

/** What [entry]'s value says of a switch: false when there is none, undefined when it is built in code. */
const switched = (entry) => (entry === undefined ? false : { true: true, false: false }[entry?.code])

/**
 * Where the root [read] reads serves its dev server, from its dev script and Vite config: `{ config,
 * port, strict }`, each of the last two undefined when it can't tell; null when the dev script isn't one
 * Vite on the root's own config, or that config's server options aren't spelled out.
 */
function devServer(read) {
  const script = packageJson(read)?.scripts?.dev ?? ''
  const runs = [...script.matchAll(/(?<![\w./-])vite(?![\w./-])(?:\s+(?:dev|serve)\b)?([^&|;"']*)/g)].map(([, args]) => args.trim()).filter((args) => !/^(?:build|preview|optimize)\b/.test(args))
  const config = VITE_CONFIGS.find((name) => read(name) !== null)
  if (!config || runs.length !== 1) return null
  const [args] = runs
  // A folder given to Vite, or a config, is another root's.
  if (/^[^-]/.test(args) || /(?:^|\s)(?:-c|--config)\b/.test(args)) return null
  const text = read(config)
  const entries = exportedEntries(text)
  const server = entries && within(entries.get('server'))
  if (!server) return null
  const flag = /(?:^|\s)--port(?:[ =](\S+))?/.exec(args)
  const strictFlag = /(?:^|\s)--(no-)?strictPort(?:[ =](true|false)\b)?/.exec(args)
  const port = flag ? (flag[1] ?? '') : server.has('port') ? (server.get('port')?.code ?? '') : String(VITE_PORT)
  return { config, port: numberOf(port, withoutComments(text), read), strict: strictFlag ? !strictFlag[1] && strictFlag[2] !== 'false' : switched(server.get('strictPort')) }
}

/** A command that runs the root's dev script as it stands, through any package manager. */
const DEV_SCRIPT = /^(?:pnpm|npm|yarn|bun)(?: run)? dev$/

/**
 * The port the Playwright config [text] waits on before it runs, when the one server it starts is the
 * root's dev script; undefined when that, or the port, can't be told. Only that URL is Vite's for sure:
 * a `baseURL` may be an API's, or a proxy's.
 */
function awaitedPort(text, read) {
  const server = within(exportedEntries(text)?.get('webServer') ?? null)
  const string = (entry) => /^(["'`])([^"'`]*)\1$/.exec(entry?.code ?? '')?.[2]
  if (!server || server.has('cwd') || !DEV_SCRIPT.test(string(server.get('command')) ?? '')) return undefined
  const url = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(?:(\d+)|\$\{\s*([\w$]+)\s*\})(?:\/|$)/.exec(string(server.get('url')) ?? '')
  const port = url ? (url[1] ?? url[2]) : server.has('url') ? undefined : server.get('port')?.code
  return port === undefined ? undefined : numberOf(port, withoutComments(text), read)
}

/**
 * The steps by hand for the root [read] reads while its Vite may move off its port, or is on the one every
 * Vite project shares, or its Playwright config waits on another: each has an e2e run test whichever app
 * holds the port Playwright names (#302). [verify], its walk-through's dev command (`{ path, run, port }`),
 * is named while a strict Vite would stop it: verify-stack follows a server that moves. Setup edits none
 * (ADR 0021), and says nothing where it can't tell, since its check fails on each.
 */
function devPortSteps(read, verify) {
  const server = devServer(read)
  if (!server) return []
  const { config, port, strict } = server
  const playwright = ['ts', 'js', 'mjs'].map((extension) => `playwright.config.${extension}`).find((name) => read(name) !== null)
  const own = `take a port of this project's own, such as ${devPortFor(packageJson(read)?.name ?? '')}, here, in Playwright's config and wherever else it is named, such as a desktop shell's settings and its backend's allowed origins`
  const steps = []
  if (strict === false) steps.push({ path: config, todo: `add strictPort: true to server: while something else holds the port, Vite moves to the next one, and Playwright, which reuses what answers on its URL, tests the wrong app (https://vite.dev/config/server-options#server-strictport).${port === VITE_PORT ? ` ${VITE_PORT} is every Vite project's default too: ${own}.` : ''}` })
  else if (strict && port === VITE_PORT && playwright) steps.push({ path: config, todo: `serves on ${VITE_PORT}, every Vite project's default, so while another project's dev server is up Playwright, which reuses what answers on its URL, tests that one: ${own}.` })
  const awaited = playwright && port !== undefined ? awaitedPort(read(playwright), read) : undefined
  if (awaited !== undefined && awaited !== port) steps.push({ path: playwright, todo: `waits on port ${awaited}, but Vite serves on ${port} (${config}), so the e2e tests wait on, or run against, whatever holds ${awaited}: name ${port} in webServer and use.baseURL.` })
  // A port of its own in the walk's config asks for that one, and verify-stack stops on it when it is held.
  if (strict && verify && verify.port === undefined && DEV_SCRIPT.test(verify.run.join(' '))) {
    const moving = [...verify.run, ...(verify.run[0] === 'npm' ? ['--'] : []), '--strictPort', 'false']
    steps.push({ path: verify.path, todo: `runs the walk-through's dev server with ${verify.run.join(' ')}, which fails while the port is held, as Vite's strictPort is on (${config}): set verify.dev.run to [${moving.map((word) => `'${word}'`).join(', ')}], as the walk follows a server that moves.` })
  }
  return steps
}

/** Where setup copies this pack's styling preset, `lint/eslint-theme.mjs`, as the root's ESLint config imports it. */
export const THEME_RULES = 'eslint/theme-rules.mjs'
/** Where setup copies the desktop pack's lint preset for the SPA, whose own pack this one can't import. */
const DESKTOP_RULES = 'eslint/desktop-rules.mjs'

/** The plugin the styling preset reads class names with. */
const TAILWIND_LINTER = 'eslint-plugin-better-tailwindcss'
const THEME_RULES_IMPORT = `import tailwind from "${TAILWIND_LINTER}"`
const THEME_RULES_SPREAD = '...themeRules({ tailwind })'

/** Where the styling preset is documented, for a step to point at. */
const THEME_RULES_DOC = "react's skills/frontend-dev/references/theme-tokens.md, Lint preset"

/** Whether the root [read] reads styles with Tailwind and lints with a flat ESLint config, which the styling preset is for. */
function lintsTailwind(read) {
  const pkg = packageJson(read)
  return typeof (pkg?.devDependencies?.tailwindcss ?? pkg?.dependencies?.tailwindcss) === 'string' && FLAT_CONFIGS.some((name) => read(name) !== null)
}

/**
 * The steps by hand for the root [read] reads, while its ESLint config doesn't spread the styling
 * preset, or imports it from another file than the copy setup keeps, or Prettier [reformats] the copy.
 * Setup edits none of these (ADR 0021).
 */
function themeRulesSteps(read, reformats) {
  if (!lintsTailwind(read)) return []
  const eslint = FLAT_CONFIGS.find((name) => read(name) !== null)
  const code = withoutComments(read(eslint))
  const pkg = packageJson(read)
  const install = pkg.devDependencies?.[TAILWIND_LINTER] ?? pkg.dependencies?.[TAILWIND_LINTER] ? '' : `run pnpm add --save-dev --save-exact ${pinned(TAILWIND_LINTER)[0]}, then `
  const lint = !/\bthemeRules\s*\(/.test(withoutStrings(code))
    ? `${install}import { themeRules } from "./${THEME_RULES}", the react pack's lint preset for styling setup copies in, and the plugin it reads classes with (${THEME_RULES_IMPORT}), and spread ${THEME_RULES_SPREAD} in the exported config, so lint refuses a stock Tailwind class or an arbitrary value where the app's theme should name one (${THEME_RULES_DOC}).`
    : !importsFrom(THEME_RULES).test(code)
      ? `imports the styling lint preset from another file than "./${THEME_RULES}", the copy setup keeps at the release's: import it from there and delete the other copy, so a release's change to the preset reaches the lint (${THEME_RULES_DOC}).`
      : null
  return [...(lint ? [{ path: eslint, todo: lint }] : []), ...unformattedCopySteps(reformats, THEME_RULES, 'the styling lint preset')]
}

/** [text], shadcn's eslint.config.js, importing the styling preset setup copies in and spreading it last in the exported array. */
export const withThemeRules = (text) => withPreset(text, { name: 'themeRules', copy: THEME_RULES, spread: THEME_RULES_SPREAD, imports: [THEME_RULES_IMPORT], what: 'the styling lint preset', doc: THEME_RULES_DOC })

/**
 * [text], shadcn's App.tsx, without the classes the styling preset refuses: its screen is a placeholder
 * in Tailwind's stock type, and the app's own type scale comes with its first screen.
 */
export function withoutStockClasses(text) {
  const refused = restrictions().map(({ pattern }) => new RegExp(pattern))
  return text.replace(/ className="([^"]*)"/g, (_, classes) => {
    const kept = classes.split(/\s+/).filter((name) => name && !refused.some((pattern) => pattern.test(name)))
    return kept.length ? ` className="${kept.join(' ')}"` : ''
  })
}

/**
 * [text], shadcn's eslint.config.js, importing the MSW preset setup copies in and spreading it last
 * in the exported array with `generatedHandlers: true`: last, as a later `no-restricted-syntax`
 * replaces an earlier one rather than merging.
 */
export const withMswBans = (text) => withPreset(text, { name: 'mswBans', copy: MSW_PRESET, spread: MSW_BANS, what: 'the MSW lint preset', doc: MSW_PRESET_DOC })

/** The same for a frontend that generates no handlers: the preset without the ban on hand-written ones. */
export const withPlainMswBans = (text) => withPreset(text, { name: 'mswBans', copy: MSW_PRESET, spread: PLAIN_MSW_BANS, what: 'the MSW lint preset', doc: MSW_PRESET_DOC })

/** The same for a frontend whose starter has renderWithProviders, which its tests render through. */
export const withProviderTestRules = (text) => withPreset(text, { name: 'testRules', copy: TEST_RULES, spread: testRulesSpread(TEST_LINTERS, ['providers: true']), imports: linterImports(TEST_LINTERS), what: 'the test lint preset', doc: TEST_RULES_DOC })

/** [text], shadcn's eslint.config.js, importing the test preset setup copies in and spreading it last in the exported array. */
export const withTestRules = (text) => withPreset(text, { name: 'testRules', copy: TEST_RULES, spread: testRulesSpread(TEST_LINTERS), imports: linterImports(TEST_LINTERS), what: 'the test lint preset', doc: TEST_RULES_DOC })

/**
 * [text], an ESLint flat config, importing [name] from [copy], [what] setup copies in, and adding
 * [spread] as the exported array's last entry, with [imports], the lines importing what it is passed. A config calling [name] already is left as it is. It
 * reads code, not comments or strings, and keeps CRLF line ends.
 */
function withPreset(text, { name, copy, spread, imports: passed = [], what, doc }) {
  const crlf = text.includes('\r\n')
  const lf = crlf ? text.replace(/\r\n/g, '\n') : text
  const bare = withoutStrings(withoutComments(lf))
  if (new RegExp(`\\b${name}\\s*\\(`).test(bare)) return text
  const close = bare.lastIndexOf(']')
  if (!/^\s*export default\b/m.test(bare) || close < 0 || !/^\s*\)?\s*;?\s*$/.test(bare.slice(close + 1))) {
    throw new Error(`eslint.config.js's default export ends in no array setup can add ${what} to: add ${[...passed, `import { ${name} } from "./${copy}"`].join(', ')} and spread ${spread} last in the exported config by hand (${doc})`)
  }
  const cut = bare.slice(0, close).trimEnd().length
  const added = `${lf.slice(0, cut)}${/[,[]$/.test(bare.slice(0, cut)) ? '' : ','}\n  ${spread},${lf.slice(cut)}`
  // An import ends at its module's string, so one spanning lines is passed whole.
  const imports = [...withoutStrings(withoutComments(added)).matchAll(/^import\b[^"']*["'][^"'\n]+["'];?[ \t]*\n/gm)].at(-1)
  const at = imports ? imports.index + imports[0].length : 0
  const wired = `${added.slice(0, at)}${[...passed, `import { ${name} } from "./${copy}"`].join('\n')}\n${added.slice(at)}`
  return crlf ? wired.replace(/\n/g, '\r\n') : wired
}

/** The flat-config entry that turns React's rules of hooks off for the Playwright specs, whose fixtures hand their value to `use()`, which the rule takes for React's hook. */
const E2E_HOOKS_OFF = "{ files: ['e2e/**'], rules: { 'react-hooks/rules-of-hooks': 'off' } }"

/**
 * [text], shadcn's eslint.config.js, with E2E_HOOKS_OFF as its array's last entry, so a fixture
 * written as Playwright's docs write it (`async ({ request }, use) => { await use(...) }`) lints.
 * The MSW preset, spread later, stays last.
 */
export function withE2eHooksOff(text) {
  if (text.includes(E2E_HOOKS_OFF)) return text
  const bare = withoutStrings(withoutComments(text))
  const close = bare.lastIndexOf(']')
  if (!/^\s*export default\b/m.test(bare) || close < 0 || !/^\s*\)?\s*;?\s*$/.test(bare.slice(close + 1))) {
    throw new Error(`eslint.config.js's default export ends in no array to add ${E2E_HOOKS_OFF} to`)
  }
  const cut = bare.slice(0, close).trimEnd().length
  return `${text.slice(0, cut)}${/[,[]$/.test(bare.slice(0, cut)) ? '' : ','}\n  ${E2E_HOOKS_OFF},${text.slice(cut)}`
}

/** The check's step regenerating the API client at [path] with [regenerate], compared as any regeneration is (ADR 0040), by core's [regenerationStep]. */
const clientRegenerated = (regenerationStep, path, regenerate) =>
  regenerationStep({
    path,
    regenerate,
    source: 'the OpenAPI document generates',
    pending: 'these generated API client files differ from HEAD or are untracked',
  })

const FLAT_CONFIGS = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts']

/**
 * Whether the root [read] reads from is on ESLint flat config. A legacy `.eslintrc` ESLint has no
 * `--no-warn-ignored` and would lint every staged file, package.json included, so it runs the
 * root's own lint script instead.
 */
function usesFlatConfig(read) {
  return FLAT_CONFIGS.some((file) => read(file) !== null)
}

/**
 * The files shadcn's registry ships outside `aliases.ui`, by the alias the CLI writes each to and
 * their names without the extension. Sidebar pulls in the `use-mobile` hook in every style
 * (https://ui.shadcn.com/r/styles/new-york-v4/sidebar.json). The radix-* and base-* styles'
 * code-block pulls in `use-highlighted-code`, whose item ships the `highlighter` lib too, and the
 * legacy default and new-york styles' toast ships `use-toast` (each style's
 * https://ui.shadcn.com/r/styles/{style}/registry.json). A named list, not the whole folder: the
 * project's own hooks and libs sit beside these and stay gated. `lib/utils` is the registry's
 * `utils` item, which `shadcn init` writes, so the one file `aliases.utils` names is ungated too.
 * To refresh the list, fetch each style's registry.json (the styles are new-york-v4, the legacy
 * default and new-york, and radix-* and base-* × nova, vega, maia, lyra, mira) and collect every
 * file of type `registry:hook` or `registry:lib` in its items.
 */
const SHADCN_VENDORED = {
  hooks: ['use-mobile', 'use-highlighted-code', 'use-toast'],
  lib: ['highlighter'],
}

const SOURCE_EXTENSIONS = '{ts,tsx,js,jsx}'

/**
 * What shadcn/ui copies in, for a root on it (one with a `components.json`): the folder of its
 * `aliases.ui`, the file of its `aliases.utils`, and the registry's named files (SHADCN_VENDORED)
 * under `aliases.hooks` and `aliases.lib`. Each glob is anchored where the alias resolves (see
 * aliasDirs), so a `hooks/` or `ui/` folder deeper in stays gated. An alias left out falls back as
 * the CLI's does (packages/registry/src/get-config.ts in shadcn-ui/ui): ui to `{components}/ui`,
 * hooks to `hooks` beside the components folder, lib to the folder of the utils file. That code is
 * the upstream's, restyled in place, so no test drives it.
 */
function shadcnVendored(read) {
  const json = read('components.json')
  if (json === null) return []
  let aliases
  try {
    aliases = JSON.parse(json).aliases
  } catch {}
  const resolve = aliasDirs(read)
  const alias = (key) => (typeof aliases?.[key] === 'string' ? resolve(aliases[key]) : null)
  const components = alias('components') ?? resolve('@/components')
  const utils = alias('utils') ?? resolve('@/lib/utils')
  const dirs = {
    hooks: alias('hooks') ?? components.map((dir) => posix.join(posix.dirname(dir), 'hooks')),
    lib: alias('lib') ?? utils.map((dir) => posix.dirname(dir)),
  }
  const ui = alias('ui') ?? components.map((dir) => posix.join(dir, 'ui'))
  const vendored = Object.entries(SHADCN_VENDORED).flatMap(([key, names]) => {
    if (!dirs[key]) throw new Error(`SHADCN_VENDORED.${key}: no alias resolves this key`)
    return dirs[key].flatMap((dir) => names.map((name) => `${posix.join(dir, name)}.${SOURCE_EXTENSIONS}`))
  })
  return [...ui.map((dir) => posix.join(dir, '**')), ...utils.map((file) => `${file}.${SOURCE_EXTENSIONS}`), ...vendored]
}

/**
 * A resolver of an import alias to the root-relative paths it may name, for the root [read] reads
 * from. Through the first `compilerOptions.paths` in tsconfig.json or tsconfig.app.json (Vite's
 * split config) that matches the alias, relative to its `baseUrl`, the one path it maps to.
 * Otherwise the alias without its prefix, under `src/` or the root itself, both, since a file
 * reader can't tell which folder exists. `extends` is not followed.
 */
function aliasDirs(read) {
  const tsconfig = ['tsconfig.json', 'tsconfig.app.json'].map((file) => parseJsonc(read(file))?.compilerOptions).find((options) => options?.paths)
  const paths = Object.entries(tsconfig?.paths ?? {})
  return (alias) => {
    for (const [pattern, [target] = []] of paths) {
      if (typeof target !== 'string') continue
      const [prefix, suffix] = pattern.split('*')
      const exact = suffix === undefined
      if (exact ? alias !== pattern : !(alias.startsWith(prefix) && alias.endsWith(suffix) && alias.length >= prefix.length + suffix.length)) continue
      const path = exact ? target : target.replace('*', alias.slice(prefix.length, alias.length - suffix.length))
      return [posix.normalize(posix.join(tsconfig.baseUrl ?? '.', path))]
    }
    const rest = alias.replace(/^[@~#][^/]*\//, '')
    return [posix.join('src', rest), posix.normalize(rest)]
  }
}

/** [text], JSON with comments and trailing commas as tsconfig allows, parsed, or null when absent or unreadable. */
function parseJsonc(text) {
  if (text === null) return null
  try {
    return JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match, string) => string ?? '').replace(/,(\s*[}\]])/g, '$1'))
  } catch {
    return null
  }
}

/** The pack's container template [name]. */
const template = (name) => readFileSync(new URL(`container/${name}`, import.meta.url), 'utf8')

/** The lockfile each package manager reads. */
const LOCKFILES = { pnpm: 'pnpm-lock.yaml', npm: 'package-lock.json', yarn: 'yarn.lock', bun: 'bun.lock' }

/**
 * How each package manager gets into the build image. pnpm is copied from its own image, as pnpm's
 * Docker docs do (https://pnpm.io/docker), at PNPM_MAJOR whatever the root pins: `12-alpine` is the
 * only major the image is tagged with, and the copied pnpm switches itself to the root's pin,
 * downloading it (`pmOnFail`, https://pnpm.io/settings/cli). Yarn runs through Corepack, which
 * Node 25 on no longer bundles (https://github.com/nodejs/corepack), so it comes from npm.
 */
const MANAGER_SETUP = {
  pnpm: `COPY --from=ghcr.io/pnpm/pnpm:${PNPM_MAJOR}-alpine /opt/pnpm /opt/pnpm\nRUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/$bin" "/usr/local/bin/$bin"; done\n`,
  yarn: 'RUN npm install -g corepack@0.37.0 && corepack enable\n',
}

/** The files each package manager reads at install, copied in with the manifest when the root has them. */
const INSTALL_CONFIG = { pnpm: ['pnpm-workspace.yaml', '.npmrc'], npm: ['.npmrc'], yarn: ['.yarnrc.yml', '.yarnrc', '.npmrc'], bun: ['bunfig.toml', '.npmrc'] }

/** Where each framework's static build lands, the first whose dependency the root names; else Vite's `dist`. */
const OUTPUT = [
  ['@react-router/dev', 'build/client'],
  ['@remix-run/dev', 'build/client'],
  ['react-scripts', 'build'],
]

/**
 * The root's Dockerfile, read with [read], for its [manager] at the [major] its pin names, as core's
 * toolchain reads it from `devEngines.packageManager` or the legacy field: Node of the [node] major the root
 * pins, else the current LTS, 26; the manifest, lockfile and install config ([files] names them)
 * copied before an install frozen to the lockfile; and the build output where its framework
 * writes it. A package.json that doesn't parse is a SyntaxError naming it.
 */
function renderDockerfile(read, { manager = 'pnpm', major = 0, node, files = [] }) {
  const pkg = packageJson(read) ?? {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const lock = [LOCKFILES[manager], ...(manager === 'bun' ? ['bun.lockb'] : [])].find((file) => read(file) !== null)
  const berry = major >= 2
  const install = {
    pnpm: `--mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store pnpm install${lock ? ' --frozen-lockfile' : ''}`,
    npm: `--mount=type=cache,target=/root/.npm ${lock ? 'npm ci' : 'npm install'}`,
    yarn: berry
      ? `--mount=type=cache,target=/root/.yarn/berry/cache yarn install${lock ? ' --immutable' : ''}`
      : `--mount=type=cache,target=/usr/local/share/.cache/yarn yarn install${lock ? ' --frozen-lockfile' : ''}`,
    bun: `--mount=type=cache,target=/root/.bun/install/cache bun install${lock ? ' --frozen-lockfile' : ''}`,
  }[manager]
  const config = INSTALL_CONFIG[manager].filter((file) => read(file) !== null)
  // Folders an install reads: pnpm's patches, and the Yarn release a .yarnrc.yml points at.
  const yarnPath = /^yarnPath:\s*["']?([^"'\s]+)/m.exec(read('.yarnrc.yml') ?? '')?.[1]
  const folders = [...(files.some((file) => file.startsWith('patches/')) ? ['patches'] : []), ...(yarnPath ? [yarnPath] : [])]
  return template('Dockerfile')
    .replace('{{base}}', manager === 'bun' ? 'oven/bun:1-alpine' : `node:${node ?? '26'}-alpine`)
    .replace('{{setup}}', MANAGER_SETUP[manager] ?? '')
    .replace('{{manifests}}', [['package.json', lock, ...config].filter(Boolean).join(' ') + ' ./', ...folders.map((folder) => `${folder} ./${folder}`)].join('\nCOPY '))
    .replace('{{install}}', install)
    .replace('{{build}}', `${manager} run build`)
    .replace('{{out}}', OUTPUT.find(([dep]) => deps[dep])?.[1] ?? 'dist')
}

/** The nginx config, proxying `/api/` to [api] (`{ name, port }`) when there is one. */
function renderNginx(api) {
  const proxy = api
    ? `
    # API calls go to the backend service, so the browser talks to one origin and needs no CORS setup.
    # The name resolves through compose's DNS at request time, so nginx starts while the backend is
    # down and follows it to a new address (https://nginx.org/en/docs/http/ngx_http_core_module.html#resolver).
    location /api/ {
        set $api http://${api.name}:${api.port};
        proxy_pass $api;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
`
    : ''
  return template('nginx.conf').replace('{{api}}', proxy)
}

/**
 * Why the image can't serve the root at [root] (from the repo's top), read with [read], or null:
 * a Next.js app serves itself from Node; a package naming scripts but no build has nothing to serve;
 * and a workspace package's [lockfile] and siblings lie outside the root, its build context.
 */
function declineRoot(read, { root, lockfile }) {
  let pkg = {}
  try {
    pkg = JSON.parse(read('package.json') ?? '{}')
  } catch {
    return null
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const why = deps.next
    ? 'is a Next.js app, which serves itself from Node, not from the static nginx image setup writes, so setup wrote no Dockerfile. Write its Dockerfile by hand, from Next.js\'s own deployment guide.'
    : pkg.scripts && !pkg.scripts.build
      ? 'has no build script, so there is no build output for nginx to serve, and setup wrote no Dockerfile. Add a build script, then run /core:setup again.'
      : lockfile && !(root ? lockfile.startsWith(`${root}/`) : !lockfile.includes('/'))
        ? `is a package in a workspace whose lockfile is ${lockfile}, outside the root an image builds from, so setup wrote no Dockerfile. Write one by hand that builds from the workspace's top.`
        : null
  return why && { path: 'package.json', todo: why }
}

/** The shadcn CLI the wizard scaffolds with. */
const SHADCN_VERSION = '4.24.1'

/** The test tooling the wizard installs as devDependencies, at the versions the walk-through last passed with. */
const CREATE_VERSIONS = {
  vitest: '5.1.2',
  jsdom: '31.0.1',
  '@testing-library/react': '16.3.3',
  '@testing-library/jest-dom': '8.0.0',
  '@testing-library/user-event': '14.6.14',
  msw: '3.0.10',
  '@msw/playwright': '0.7.0',
  '@playwright/test': '1.65.2',
  '@stryker-mutator/core': '10.1.1',
  '@stryker-mutator/vitest-runner': '10.1.1',
  'eslint-plugin-testing-library': '7.16.3',
  '@vitest/eslint-plugin': '1.6.28',
  'eslint-plugin-playwright': '2.12.3',
  'eslint-plugin-better-tailwindcss': '4.12.0',
}

/** The starter files under `create/`, written as they are. */
const CREATE_FILES = [
  'vite.config.ts',
  'tsconfig.test.json',
  'src/App.test.tsx',
  'test/setup.ts',
  'test/mocks/node.ts',
  'test/mocks/handlers/index.ts',
  'playwright.config.ts',
  'e2e/support/network.ts',
  'e2e/home.spec.ts',
  'stryker.config.json',
]

/** The names Stryker reads its config from in the folder it runs in (https://stryker-mutator.io/docs/stryker-js/config-file/). */
const STRYKER_CONFIG = /^\.?stryker\.conf(?:ig)?\.(?:json|js|mjs|cjs)$/
/** A config that runs Stryker's Vitest runner, in JSON or JavaScript. */
const VITEST_RUNNER = /["']?testRunner["']?\s*:\s*["']vitest["']/
const TEST_SCRIPT_TODO = 'add a "test" script that runs the unit tests once, such as "vitest run": the react pack\'s check runs it, so without one CI fails.'
const STRYKER_TODO = 'add Stryker\'s config with its Vitest runner (testRunner "vitest") and cleanTempDir "always": without one, Stryker runs the whole suite per mutant in one process per core, and the mutation sweep can run out of memory. See the frontend-dev skill\'s Stryker reference.'

/** Whether [command] runs the root's `test` script, through any package manager the toolchain may run the check with. */
const runsTestScript = ([manager, ...rest]) => ['pnpm', 'npm', 'yarn', 'bun'].includes(manager) && ['test', 'run test'].includes(rest.join(' '))

/** The config file the Stryker command [run] names, the positional argument of `stryker run`, so the root's own needn't exist, or undefined. */
function namedStrykerConfig(run) {
  const at = run.indexOf('stryker')
  const next = at >= 0 && run[at + 1] === 'run' ? run[at + 2] : undefined
  return next?.startsWith('-') ? undefined : next
}

/** Every name [STRYKER_CONFIG] matches, for a [read] that can't list the root. */
const STRYKER_CONFIGS = ['', '.'].flatMap((dot) => ['conf', 'config'].flatMap((name) => ['json', 'js', 'mjs', 'cjs'].map((extension) => `${dot}stryker.${name}.${extension}`)))

/**
 * The folder in the root [read] reads that Stryker, run by [run], copies the root into for each worker:
 * its config's `tempDirName`, else its default (https://stryker-mutator.io/docs/stryker-js/configuration/#tempdirname-string).
 * Null when the config builds the name in code, or puts the folder outside the root.
 */
function strykerTempDir(read, run) {
  const config = namedStrykerConfig(run) ?? STRYKER_CONFIGS.find((name) => read(name) !== null)
  const code = withoutComments((config && read(config)) ?? '')
  // A config spreading another may take the name from it.
  if (!/\btempDirName\b/.test(code)) return code.includes('...') ? null : '.stryker-tmp'
  const name = /\btempDirName["']?\s*:\s*(["'])([^"'\n]+)\1/.exec(code)?.[2]
  const dir = name && posix.normalize(name).replace(/\/$/, '')
  return dir && dir !== '.' && !dir.startsWith('..') && !posix.isAbsolute(dir) ? dir : null
}

/** Whether [globs], a config's own ignores in order, leave out the folder [dir]: itself, one it is in, or everything in it. The last to match decides, a `!` one keeping it. */
function leavesOut(globs, dir) {
  const parts = dir.split('/')
  const paths = [...parts.map((_, at) => parts.slice(0, at + 1).join('/')), `${dir}/sandbox`]
  const matches = (glob) => paths.some((path) => matchesGlob(path, glob.replace(/^!/, '').replace(/^\.?\//, '').replace(/\/$/, '')))
  return globs.findLast(matches)?.startsWith('!') === false
}

/** Whether the lines of the .gitignore [text] leave out the folder [dir]: a pattern with no slash inside it matches at any depth (https://git-scm.com/docs/gitignore). */
const gitLeavesOut = (text, dir) =>
  leavesOut(text.split(/\r?\n/).map((line) => line.trim().replace(/^(!?)(?=[^!/]+\/?$)/, '$1**/')), dir)

/** ESLint's options that take a value of their own and don't change which files it lints. */
const ESLINT_VALUES = /^(?:--max-warnings|--cache-location|--cache-strategy|--format|-f|--output-file|-o|--concurrency)$/

/** Whether the root's lint script runs ESLint over the whole root: on it by name or on no path, with nothing on the command line that may narrow it. */
function lintsWholeRoot(read) {
  const runs = [...(packageJson(read)?.scripts?.lint ?? '').matchAll(/(?<![\w./-])eslint(?![\w./:-])([^&|;]*)/g)]
  return runs.some(([, args]) => {
    const words = args.trim().split(/\s+/).filter((word, at, all) => word && !ESLINT_VALUES.test(all[at - 1] ?? ''))
    const paths = words.filter((word) => !word.startsWith('-'))
    return !words.some((word) => /^(?:-c$|--(?:config|ignore-pattern|no-ignore|ext)\b)/.test(word)) && (!paths.length || paths.some((path) => /^["']?\.\/?["']?$/.test(path)))
  })
}

/** Where the value of [block]'s own [key] starts, an object's code with its strings blanked, or -1; a key of an object nested in it is not its own. */
const ownValue = (block, key) => {
  const depth = (code) => (code.match(/[[{(]/g) ?? []).length - (code.match(/[\]})]/g) ?? []).length
  const own = [...block.matchAll(new RegExp(`\\b${key}\\s*:\\s*`, 'g'))].find(({ index }) => depth(block.slice(0, index)) === 1)
  return own ? own.index + own[0].length : -1
}

/** The strings in [list], the code of an array literal, or null when it holds anything else but a spread of the tool's own defaults, which only running the config would tell. */
function stringsIn(list) {
  const strings = [...list.matchAll(/"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'|`([^`$]*)`/g)].map((match) => match[1] ?? match[2] ?? match[3])
  const rest = list.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`$]*`/g, '').replace(/\.\.\.\s*(?:configDefaults\.exclude|defaultExclude)\b/g, '')
  return /^\s*\[[\s,]*\]?\s*$/.test(rest) ? strings : null
}

/**
 * The patterns the flat ESLint config [code], comments blanked, ignores in every file it lints: those
 * passed to `globalIgnores`, and those of an object holding nothing else, but for its `name`
 * (https://eslint.org/docs/latest/use/configure/ignore). Null when a list is built in code.
 */
function globalIgnoresIn(code) {
  const bare = withoutStrings(code)
  const lists = [...bare.matchAll(/\bglobalIgnores\s*\(\s*|\{\s*(?:name\s*:\s*["'`][^"'`]*["'`]\s*,\s*)?ignores\s*:\s*/g)].flatMap((match) => {
    const start = match.index + match[0].length
    const end = bare[start] === '[' ? closing(bare, start) + 1 : start + /^[^,)}]*/.exec(bare.slice(start))[0].length
    const alone = match[0].startsWith('globalIgnores') || /^\s*,?\s*(?:name\s*:\s*["'`][^"'`]*["'`]\s*,?\s*)?\}/.test(bare.slice(end))
    return alone ? [stringsIn(code.slice(start, end))] : []
  })
  return lists.includes(null) ? null : lists.flat()
}

/**
 * The steps by hand for a root, read by [read], whose Stryker, run by [run], makes copies of it in a
 * folder its flat ESLint config or its Vitest config doesn't leave out: ESLint reads no .gitignore, and
 * Vitest excludes only node_modules and .git (https://vitest.dev/config/exclude), so what a stopped run
 * leaves fails the lint and runs the tests twice. A config whose patterns are built in code is left alone.
 */
function strykerTempSteps(read, run) {
  const dir = strykerTempDir(read, run)
  if (dir === null) return []
  const left = `${dir}, where Stryker copies the root for each worker and a stopped run leaves the copies`
  const eslint = FLAT_CONFIGS.find((name) => read(name) !== null)
  const vitest = collectsAnywhere(read, dir)
  return [
    ...(eslint && lintsCopies(withoutComments(read(eslint)), read, dir) ? [{ path: eslint, todo: `doesn't ignore ${left}, which lint then fails on: add '${dir}' to its globalIgnores([...]).` }] : []),
    ...(vitest ? [{ path: vitest, todo: `doesn't exclude ${left}, whose tests Vitest then runs too: import { configDefaults } from 'vitest/config' and set test.exclude to [...configDefaults.exclude, '${dir}/**'], or add '${dir}/**' to the exclude it has.` }] : []),
  ]
}

/** Whether the lint script lints the copies in [dir], under the flat ESLint config [code]; false when that can't be told, as when its ignores are another module's. */
function lintsCopies(code, read, dir) {
  const ignored = globalIgnoresIn(code)
  if (!ignored || !lintsWholeRoot(read) || leavesOut(ignored, dir)) return false
  // An ignores by shorthand, or a config of the project's own beside this one but a preset setup copies in.
  if (/[{,]\s*ignores\s*[,}]/.test(withoutStrings(code))) return false
  if ([...code.matchAll(/(?:\bfrom\s*|\b(?:require|import)\s*\(\s*)["'](\.[^"']*)["']/g)].some(([, from]) => ![THEME_RULES, TEST_RULES, MSW_PRESET, DESKTOP_RULES].includes(posix.normalize(from)))) return false
  if (!/\bincludeIgnoreFile\s*\(/.test(code)) return true
  // It may include another's .gitignore than the root's own.
  const own = read('.gitignore')
  return own !== null && /["'](?:\.\/)?\.gitignore["']/.test(code) && !gitLeavesOut(own, dir)
}

/** The Vitest config of the root [read] reads when its tests are collected from [dir] too, by its test script; undefined when they aren't, or that can't be told. */
function collectsAnywhere(read, dir) {
  const vitest = vitestTests(read)
  const config = vitest && exportedEntries(read(vitest.config))
  const tests = config && within(config.get('test'))
  // A folder to look in, or a filter on the command line, may leave it out.
  if (!tests || config.has('root') || tests.has('dir') || tests.has('root')) return undefined
  if (/\bvitest\b.*\s--(?:dir|root|exclude|project)\b/.test(packageJson(read).scripts?.test ?? '')) return undefined
  const [include, exclude] = ['include', 'exclude'].map((key) => (tests.has(key) ? tests.get(key) && stringsIn(tests.get(key).code) : []))
  if (!include || !exclude) return undefined
  return (!include.length || include.some((glob) => /^!?(?:\.\/)?\*/.test(glob))) && !leavesOut(exclude, dir) ? vitest.config : undefined
}

/** The root's package.json, read by [read], or null when it has none; one that doesn't parse is a SyntaxError naming it. */
function packageJson(read) {
  const text = read('package.json')
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new SyntaxError(`package.json is not valid JSON (${error.message}).`)
  }
}

/** The step by hand for the root's package.json, read by [read], when its `test` script is missing or npm's failing placeholder. */
function testScriptSteps(read) {
  const pkg = packageJson(read)
  if (pkg === null) return []
  const script = pkg.scripts?.test
  return !script || /no test specified/.test(script) ? [{ path: 'package.json', todo: TEST_SCRIPT_TODO }] : []
}

/** The step by hand for the root's Stryker config, among its [files], read by [read], when it is missing or doesn't run the Vitest runner. */
function strykerSteps(read, files) {
  const config = files.find((file) => STRYKER_CONFIG.test(file))
  if (!config) return [{ path: 'stryker.config.json', todo: STRYKER_TODO }]
  return VITEST_RUNNER.test(read(config) ?? '') ? [] : [{ path: config, todo: `doesn't set testRunner "vitest", so Stryker runs the whole suite per mutant in one process per core, and the mutation sweep can run out of memory. Set it, with the @stryker-mutator/vitest-runner plugin; see the frontend-dev skill's Stryker reference.` }]
}

/** The starter file at [path] under `create/`. */
const starter = (path) => readFileSync(new URL(`create/${path}`, import.meta.url), 'utf8')

/** Every file under [dir], at any depth, by its path in it, sorted. */
export const apiStarterFiles = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort()

/**
 * The starter files a frontend beside a REST backend's OpenAPI document gets: every file under
 * `create/api/`, each in place of the base starter at the same path, where there is one. They add
 * the starter screen's `greeting` feature, asking for the greeting through the query options Hey API
 * generates, its tests answering through the MSW handlers it generates, the test setup pointing the
 * generated client at jsdom's page, and the baseline answering the greeting. They call kotlin-spring's
 * example endpoint, `GET /api/greetings`, by its operation `greet`, which every backend the wizard
 * builds serves; a backend without it fails the scaffold check's type check on the `greetOptions`
 * and `handleGreet` they import.
 */
const API_STARTERS = apiStarterFiles(fileURLToPath(new URL('create/api/', import.meta.url)))

/**
 * The starter files a frontend beside a backend that compose runs gets on top of the API ones: every
 * file under `create/stack/`, each in place of the starter at the same path. They add Playwright's
 * `stack` project beside the mocked one, for happy paths and smoke tests against the real backend: a
 * setup project that builds the roots' images and brings the app up under the production overlay, in
 * a compose project of the checkout's own whose volumes the teardown project removes after keeping
 * its logs, so each run starts on a fresh database; fixtures that reach the API through `request`, typed by the generated types; and a
 * smoke test and a journey through the starter screen. A backend given its own host, as a desktop
 * app's is, runs in no compose stack, so its frontend gets none of them.
 */
const STACK_STARTERS = apiStarterFiles(fileURLToPath(new URL('create/stack/', import.meta.url)))

/** Whether a frontend given [api] sits beside a backend compose runs, which commits its document: one given no host of its own. */
const besideStack = (api) => Boolean(api?.document && !api.host)

/** The starter file at [path] for a frontend given [api]: the stack variant beside a backend compose runs, else the API variant beside a backend's document, else the base one. */
const starterFor = (path, api) =>
  starter(besideStack(api) && STACK_STARTERS.includes(path) ? `stack/${path}` : api?.document && API_STARTERS.includes(path) ? `api/${path}` : path)

/** The API starters with no base starter at their path, written besides. */
const apiOnlyFiles = () => API_STARTERS.filter((path) => !CREATE_FILES.includes(path))

/** The stack starters with no base or API starter at their path, written besides. */
const stackOnlyFiles = () => STACK_STARTERS.filter((path) => !CREATE_FILES.includes(path) && !API_STARTERS.includes(path))

/** [text], shadcn's App.tsx, showing the starter screen's greeting under the heading, imported from the feature's index. */
export function withStarterScreen(text) {
  if (text.includes('<Greeting />')) return text
  const heading = /^( *)<h1[^>]*>Project ready!<\/h1>$/m
  if (!heading.test(text)) throw new Error('src/App.tsx has no "Project ready!" heading to show the starter screen under; shadcn reshaped its App')
  return `import { Greeting } from "@/features/greeting"\n${text}`.replace(heading, (line, indent) => `${line}\n${indent}<Greeting />`)
}

/** [text], shadcn's main.tsx, with one QueryClient made at module level and the app wrapped in its provider, which the generated query options need. */
export function withQueryClient(text) {
  if (text.includes('QueryClientProvider')) return text
  const app = /^( *)<App \/>$/gm
  const render = /^createRoot\(/m
  if (text.match(app)?.length !== 1 || !render.test(text)) throw new Error('src/main.tsx does not render <App /> once through createRoot, to wrap it in QueryClientProvider; shadcn reshaped its main.tsx')
  return `import { QueryClient, QueryClientProvider } from "@tanstack/react-query"\n${text}`
    .replace(render, 'const queryClient = new QueryClient()\n\n$&')
    .replace(app, (_, indent) => `${indent}<QueryClientProvider client={queryClient}>\n${indent}  <App />\n${indent}</QueryClientProvider>`)
}

const pinned = (...names) => names.map((name) => `${name}@${CREATE_VERSIONS[name]}`)

/** get-nonce, which Radix's react-style-singleton reads the nonce of the style elements it injects from. */
const GET_NONCE_VERSION = '1.0.1'

/** The starter module that hands the page's style nonce to get-nonce, and its test. */
const STYLE_NONCE_FILES = ['src/style-nonce.ts', 'src/style-nonce.test.ts']

/**
 * The steps that scaffold the React SPA [name] in an empty root, its dev server proxying `/api/`
 * to [api] (`{ host?, port, document? }`), the backend run locally, when it is built beside one,
 * and Hey API set up to generate the client from the backend's OpenAPI `document` when it commits one.
 * With [styleNonce], as a desktop shell serves it, the app hands the page's style nonce to get-nonce
 * before it renders (skrymer-ai ADR 0053).
 */
function createSteps(name, api, styleNonce = false, devPort = VITE_PORT) {
  return [
    {
      name: 'Scaffold the app with shadcn',
      run: ['pnpm', 'dlx', `shadcn@${SHADCN_VERSION}`, 'init', '--template', 'vite', '--name', name, '--base', 'radix', '--preset', 'nova', '--no-monorepo', '--no-rtl', '--yes'],
    },
    // shadcn installed into its own folder; pnpm records that path, so the install below redoes node_modules.
    // Its lockfile goes too, resolved by whatever pnpm the machine has, so the install below resolves under the release age.
    { name: 'Move the app into the root', hoist: name, drop: ['node_modules', 'pnpm-lock.yaml'] },
    { name: 'Hold back releases under a day old', edit: 'pnpm-workspace.yaml', change: withReleaseAge, absent: '' },
    // Before the first install, so the lockfile it writes records the pnpm release that resolved.
    { name: `Pin pnpm ${PNPM_MAJOR} in devEngines`, edit: 'package.json', change: withPnpmPin },
    { name: 'Have pnpm switch itself to the pin', edit: 'pnpm-workspace.yaml', change: withPmOnFail, absent: '' },
    {
      name: 'Install the test tooling',
      run: ['pnpm', 'add', '--save-dev', '--save-exact', ...pinned(...Object.keys(CREATE_VERSIONS))],
    },
    { name: 'Install Playwright’s browser', run: ['pnpm', 'exec', 'playwright', 'install', 'chromium'] },
    { name: `Write ${DEV_PORT_FILE}`, write: DEV_PORT_FILE, content: () => devPortModule(devPort) },
    ...CREATE_FILES.map((path) => ({ name: `Write ${path}`, write: path, content: () => (path === 'vite.config.ts' && api ? withApiProxy(starter(path), api) : starterFor(path, api)) })),
    ...(api?.document ? apiOnlyFiles().map((path) => ({ name: `Write ${path}`, write: path, content: () => starterFor(path, api) })) : []),
    ...(besideStack(api) ? stackOnlyFiles().map((path) => ({ name: `Write ${path}`, write: path, content: () => starter(`stack/${path}`) })) : []),
    { name: 'Give the app’s tests their types', edit: 'tsconfig.app.json', change: withTestTypes },
    { name: 'Typecheck the tests in the build', edit: 'tsconfig.json', change: withTestProject },
    { name: 'Add the test scripts', edit: 'package.json', change: withTestScripts },
    ...(besideStack(api) ? [{ name: 'Add the script that runs the stack specs', edit: 'package.json', change: withStackScript }] : []),
    { name: 'Ignore the test reports', edit: '.gitignore', change: (text) => `${text.trimEnd()}\n${CREATE_IGNORED.join('\n')}\n` },
    { name: 'Leave Stryker’s copies of the root out of ESLint', edit: 'eslint.config.js', change: withStrykerTempLintIgnored },
    { name: 'Let the Playwright fixtures under e2e/ call use()', edit: 'eslint.config.js', change: withE2eHooksOff },
    // Setup's planner, which runs after these steps, copies the presets in (ADR 0044).
    { name: 'Hold the app’s styling to its own theme', edit: 'eslint.config.js', change: withThemeRules },
    { name: 'Take Tailwind’s stock type off the starter screen', edit: 'src/App.tsx', change: withoutStockClasses },
    { name: 'Hold the tests to the testing skills’ rules', edit: 'eslint.config.js', change: api?.document ? withProviderTestRules : withTestRules },
    ...(api?.document ? [] : [{ name: 'Refuse a mocked HTTP client or a routed API in the tests', edit: 'eslint.config.js', change: withPlainMswBans }]),
    { name: 'Leave the lint presets’ copies out of Prettier', edit: '.prettierignore', change: withPresetsFormatIgnored, absent: '' },
    { name: 'Pause theme transitions through a class the CSP allows', edit: 'src/components/theme-provider.tsx', change: withThemeSwitchingClass },
    { name: 'Style the class that pauses theme transitions', edit: 'src/index.css', change: withThemeSwitchingRule },
    // Only a root at the project's top holds them: a frontend beside a backend sits in a folder of its own.
    ...(api ? [] : [{ name: 'Leave the workflow’s own files out of Prettier', edit: '.prettierignore', change: withWorkflowFormatIgnored, absent: '' }]),
    ...(api?.document ? apiClientCreateSteps(api.document) : []),
    ...(styleNonce ? styleNonceCreateSteps() : []),
  ]
}

/** The steps that hand the page's style nonce to get-nonce before the app renders: the package, the module and its test, and the call in main.tsx. */
function styleNonceCreateSteps() {
  return [
    { name: 'Install get-nonce, which Radix reads its style elements’ nonce from', run: ['pnpm', 'add', '--save-exact', `get-nonce@${GET_NONCE_VERSION}`] },
    ...STYLE_NONCE_FILES.map((path) => ({ name: `Write ${path}`, write: path, content: () => starter(path) })),
    { name: 'Hand the page’s style nonce to get-nonce before the app renders', edit: 'src/main.tsx', change: withStyleNonceApplied },
  ]
}

/**
 * [text], shadcn's main.tsx, calling applyStyleNonce before createRoot, so the style elements Radix
 * injects from the first render carry the nonce the desktop shell's policy allows (skrymer-ai ADR 0053).
 */
export function withStyleNonceApplied(text) {
  if (text.includes('applyStyleNonce()')) return text
  const render = /^createRoot\(/m
  if (!render.test(text)) throw new Error('src/main.tsx does not render through createRoot, to hand the page\'s style nonce to get-nonce before it; shadcn reshaped its main.tsx')
  return `import { applyStyleNonce } from "./style-nonce.ts"\n${text}`.replace(render, 'applyStyleNonce()\n\n$&')
}

/** The class on <html> that turns transitions off while the theme changes. */
const THEME_SWITCHING = 'theme-switching'

/** The rule in index.css that the class turns transitions off by, a selector or declaration a line. */
const THEME_SWITCHING_RULE = [`.${THEME_SWITCHING},`, `.${THEME_SWITCHING} *,`, `.${THEME_SWITCHING} *::before,`, `.${THEME_SWITCHING} *::after {`, '  -webkit-transition: none !important;', '  transition: none !important;', '}']

/** Where shadcn's vite template writes the theme provider, its stylesheet and the entry that loads it, from the root. */
const THEME_PROVIDER = 'src/components/theme-provider.tsx'
const STYLESHEET = 'src/index.css'
const ENTRIES = ['src/main.tsx', 'src/main.ts', 'src/main.jsx', 'src/main.js']

/**
 * shadcn's disableTransitionsTemporarily in [text], whole, as `{ start, end, text }`, however it is
 * written: a function or an arrow const, with a return type or none, anywhere in the file. Its body
 * runs from the first brace after its name to the one balancing it, braces in strings and comments
 * not counted. Null when the file has no such function.
 */
function pausingIn(text) {
  const declared = /(?:^|\n)(?:export )?(?:function\s+disableTransitionsTemporarily\b|(?:const|let)\s+disableTransitionsTemporarily\s*=)/.exec(text ?? '')
  if (!declared) return null
  const start = declared.index + (declared[0].startsWith('\n') ? 1 : 0)
  const open = text.indexOf('{', start)
  if (open < 0) return null
  let depth = 0
  for (let at = open; at < text.length; at++) {
    const char = text[at]
    if (char === '"' || char === "'" || char === '`') {
      for (at++; at < text.length && text[at] !== char; at++) if (text[at] === '\\') at++
    } else if (text.startsWith('//', at)) {
      at = text.indexOf('\n', at) < 0 ? text.length : text.indexOf('\n', at)
    } else if (text.startsWith('/*', at)) {
      at = text.indexOf('*/', at) < 0 ? text.length : text.indexOf('*/', at) + 1
    } else if (char === '{') depth++
    else if (char === '}' && --depth === 0) return { start, end: at + 1, text: text.slice(start, at + 1) }
  }
  return null
}

/**
 * The stylesheets the root at [read] loads: index.css, those the entry imports, and those each
 * @imports in turn, relative ones only, from the root.
 */
function stylesheetsOf(read) {
  const imported = (from, text, pattern) => [...(text ?? '').matchAll(pattern)].map(([, path]) => posix.join(posix.dirname(from), path))
  const queue = [STYLESHEET, ...ENTRIES.flatMap((entry) => imported(entry, read(entry), /^import\s+["'](\.\.?\/[^"']+\.css)["']/gm))]
  const seen = []
  while (queue.length) {
    const path = queue.shift()
    if (seen.includes(path)) continue
    seen.push(path)
    queue.push(...imported(path, read(path), /@import\s+(?:url\()?["'](\.\.?\/[^"']+)["']/g))
  }
  return seen
}

/**
 * What blocks an injected <style> element in the root at [read]: its index.html's own policy when
 * the directive governing style elements (style-src-elem, else style-src, else default-src) lacks
 * 'unsafe-inline' or carries a nonce or hash, which disables it; a desktop shell beside the root, at
 * ../desktop where the desktop pack writes it, which serves its renderer under such a policy; or none.
 */
function policyOver(read) {
  const meta = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(read('index.html') ?? '')?.[0]
  const policy = meta && /\bcontent=(["'])([\s\S]*?)\1/i.exec(meta)?.[2]
  if (policy) {
    const directives = new Map(policy.split(';').map((directive) => directive.trim().split(/\s+/)).filter(([name]) => name).map(([name, ...sources]) => [name.toLowerCase(), sources]))
    const sources = directives.get('style-src-elem') ?? directives.get('style-src') ?? directives.get('default-src')
    if (sources && (!sources.includes("'unsafe-inline'") || sources.some((source) => /^'(?:nonce|sha256|sha384|sha512)-/.test(source)))) return 'page'
  }
  try {
    const shell = JSON.parse(read('../desktop/package.json') ?? 'null')
    if (shell && ['dependencies', 'devDependencies'].some((field) => shell[field]?.electron)) return 'desktop'
  } catch {
    // A shell whose package.json doesn't parse is the desktop pack's to report.
  }
  return 'none'
}

/** What the provider step says blocks the element, for each policy [policyOver] finds. */
const UNDER = {
  none: 'no policy this root sets is one, so nothing blocks it yet; change it before the app is served under such a policy, as a desktop shell serves its renderer.',
  page: "this root's index.html sets such a policy, so the browser blocks it on every theme change.",
  desktop: 'the desktop shell beside this root, ../desktop, serves it under such a policy: its CSP reports a violation on startup, so the desktop verify fails every walk.',
}

/** Whether [pausing], shadcn's function, pauses transitions through a created <style> element, in either quote style. */
const injectsStyle = (pausing) => /document\.createElement\((["'])style\1\)/.test(pausing ?? '')

/** Whether [pausing], shadcn's function, pauses transitions by the class on <html>, in either quote style. */
const togglesClass = (pausing) => new RegExp(`classList\\.add\\((["'])${THEME_SWITCHING}\\1\\)`).test(pausing ?? '')

/**
 * The steps by hand for a root, read with [read], whose shadcn theme provider pauses transitions
 * during a theme change: through an injected <style> element, as one created before the react pack
 * wrote the class form does, the change to the provider, saying what policy blocks it; and in either
 * form, the rule no stylesheet it loads has. Only shadcn's own function is judged, so another
 * library's is never reported.
 */
function themeSwitchingSteps(read) {
  const pausing = pausingIn(read(THEME_PROVIDER))?.text
  const injects = injectsStyle(pausing)
  if (!injects && !togglesClass(pausing)) return []
  const rule = THEME_SWITCHING_RULE.map((line) => line.trim()).join(' ')
  return [
    ...(injects ? [{
      path: THEME_PROVIDER,
      todo: `injects a <style> element in disableTransitionsTemporarily to pause transitions while the theme changes, which a Content Security Policy without 'unsafe-inline' in style-src blocks: ${UNDER[policyOver(read)]} Toggle a class on <html> instead, the form the react pack writes into a new app: replace the lines that create the <style> element and append it to document.head with \`document.documentElement.classList.add("${THEME_SWITCHING}")\`, and the call that removes the element with \`document.documentElement.classList.remove("${THEME_SWITCHING}")\`, keeping the requestAnimationFrame calls around it.`,
    }] : []),
    ...(stylesheetsOf(read).some((path) => (read(path) ?? '').includes(`.${THEME_SWITCHING}`)) ? [] : [{ path: STYLESHEET, todo: `lacks the rule the theme provider's "${THEME_SWITCHING}" class turns transitions off by. Add it: \`${rule}\`.` }]),
  ]
}

/**
 * [text], shadcn's theme-provider.tsx, pausing transitions during a theme change by a class on <html>
 * that index.css styles, instead of the <style> element it injects. A Content Security Policy without
 * 'unsafe-inline' in style-src blocks an inserted <style> element and a style attribute (CSP Level 3,
 * https://www.w3.org/TR/CSP3/#should-block-inline, run when a style block updates and for style
 * attributes), though not a property set on an element's style through the CSSOM
 * (https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src).
 * The desktop shell's CSP is such a policy, so the injected element is a violation on every theme
 * change, the first on startup. A class needs no CSP allowance at all.
 */
export function withThemeSwitchingClass(text) {
  if (text.includes(`classList.add("${THEME_SWITCHING}")`)) return text
  const found = pausingIn(text)?.text
  if (!injectsStyle(found)) {
    throw new Error('src/components/theme-provider.tsx has no disableTransitionsTemporarily creating a <style> element, which the wizard replaces so the app passes a CSP without unsafe-inline; shadcn reshaped its theme provider')
  }
  return text.replace(
    found,
    `/**
 * Turns transitions off until the next frames have painted, so the theme flips at once: through a
 * class index.css styles, not an injected <style> element, which a Content Security Policy without
 * 'unsafe-inline' blocks.
 */
function disableTransitionsTemporarily() {
  document.documentElement.classList.add("${THEME_SWITCHING}")

  return () => {
    window.getComputedStyle(document.body)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.documentElement.classList.remove("${THEME_SWITCHING}")
      })
    })
  }
}`,
  )
}

/** [text], shadcn's index.css, with the rule the theme provider's class turns transitions off by, the one its <style> element held. */
export function withThemeSwitchingRule(text) {
  if (text.includes(`.${THEME_SWITCHING}`)) return text
  return `${text.trimEnd()}\n\n/* While the theme changes, nothing transitions (theme-provider.tsx). */\n${THEME_SWITCHING_RULE.join('\n')}\n`
}

/** The steps that set Hey API up to generate the client from the OpenAPI [document], a path from the root; the settled step generates it. */
function apiClientCreateSteps(document) {
  const exact = (name) => `${name}@${HEY_API_VERSIONS[name]}`
  return [
    { name: 'Install TanStack Query, which the generated options feed', run: ['pnpm', 'add', '--save-exact', exact('@tanstack/react-query')] },
    // shadcn's template writes TypeScript ~6.0.2, below 7 only until a range is widened; the exact pin, listed with the others, keeps it there.
    { name: 'Install Hey API, which generates the API client, and the TypeScript 6 it runs on', run: ['pnpm', 'add', '--save-dev', '--save-exact', exact('@hey-api/openapi-ts'), `typescript@${TYPESCRIPT_VERSION}`] },
    { name: `Write ${HEY_API_CONFIG}`, write: HEY_API_CONFIG, content: () => openApiTsConfig(document) },
    { name: 'Add the script that generates the API client', edit: 'package.json', change: withGenerateScript },
    { name: 'Leave the generated API client out of ESLint', edit: 'eslint.config.js', change: withClientLintIgnored },
    // Setup's planner, which runs after these steps, copies the preset in (ADR 0044).
    { name: 'Refuse a hand-written MSW handler for the app’s own API in the tests', edit: 'eslint.config.js', change: withMswBans },
    { name: 'Leave the generated API client and the MSW preset’s copy out of Prettier', edit: '.prettierignore', change: withClientFormatIgnored, absent: '' },
    { name: 'Ask for the example endpoint’s greeting through the generated options, under the app’s heading', edit: 'src/App.tsx', change: withStarterScreen },
    { name: 'Wrap the app in one QueryClientProvider', edit: 'src/main.tsx', change: withQueryClient },
  ]
}

/** [text], package.json, with the script that generates the API client. */
export function withGenerateScript(text) {
  const pkg = JSON.parse(text)
  pkg.scripts = { ...pkg.scripts, [GENERATE_SCRIPT]: 'openapi-ts' }
  return `${JSON.stringify(pkg, null, 2)}\n`
}

/** [text], shadcn's eslint.config.js, with the generated client among its global ignores: the generated code uses `any`, and Hey API says to ignore its output (https://heyapi.dev/openapi-ts/configuration/output). */
export const withClientLintIgnored = (text) => withLintIgnored(text, API_CLIENT)

/** [text], shadcn's eslint.config.js, with Stryker's temp dir among its global ignores: ESLint reads no .gitignore, so it lints the copies of the root a stopped run leaves there. */
export const withStrykerTempLintIgnored = (text) => withLintIgnored(text, '.stryker-tmp')

/** [text], an ESLint flat config, with [path] among its global ignores. */
function withLintIgnored(text, path) {
  if (text.includes(`'${path}'`) || text.includes(`"${path}"`)) return text
  const ignores = /globalIgnores\(\[([^\]]*)\]\)/
  if (!ignores.test(text)) throw new Error(`eslint.config.js has no globalIgnores([...]) to add ${path} to`)
  return text.replace(ignores, (_, names) => `globalIgnores([${names.trim() ? `${names.trim()}, ` : ''}'${path}'])`)
}

/**
 * What a frontend's Prettier leaves to the workflow, in a root at the project's top: what setup writes
 * and keeps under .claude/, CLAUDE.md and the CI workflows, whose blocks setup keeps as it writes them.
 * Core's prettier-ignore.mjs names the same lines in a project setup adopts; a pack can't import core,
 * so a test holds the two equal.
 */
export const WORKFLOW_FILES = ['.claude/', 'CLAUDE.md', '.github/workflows/skrymer-ai*.yml']

/**
 * [text], .prettierignore, with the workflow's own files, so neither the wizard's closing format step
 * nor the format-on-edit hook reformats them: setup would report the CLAUDE.md block and the workflow
 * it keeps as drift, and .claude/ holds its config and the skills installed as their sources ship them.
 */
export function withWorkflowFormatIgnored(text) {
  const lines = text.split('\n')
  const missing = WORKFLOW_FILES.filter((line) => !lines.includes(line))
  if (!missing.length) return text
  const block = ['# The skrymer-ai workflow keeps these as it writes them.', ...missing].join('\n')
  return `${text.trimEnd() ? `${text.trimEnd()}\n\n` : ''}${block}\n`
}

/**
 * [text], .prettierignore, with the generated client and the MSW preset setup copies in, so Prettier
 * leaves the client as generated and the copy at the release's (ADR 0044).
 */
export const withClientFormatIgnored = (text) => withIgnored(text, [`${API_CLIENT}/`, MSW_PRESET])

/** [text], .prettierignore, with the lint presets setup copies in, so Prettier leaves the copies at the release's (ADR 0044). */
export const withPresetsFormatIgnored = (text) => withIgnored(text, [THEME_RULES, TEST_RULES, MSW_PRESET])

/** [text], an ignore file, with each of [paths] it lacks added at its end. */
function withIgnored(text, paths) {
  const lines = text.split('\n')
  const missing = paths.filter((line) => !lines.includes(line))
  return missing.length ? `${text.trimEnd() ? `${text.trimEnd()}\n` : ''}${missing.join('\n')}\n` : text
}

/**
 * [text], the starter vite.config.ts, with its dev server proxying `/api/` to the backend on [api]'s
 * `host` (localhost unless given, such as the 127.0.0.1 a desktop app's backend binds, an IPv6 one
 * bracketed) and `port`,
 * path and all, as nginx does in compose, so `pnpm dev` against `bootRun` needs no CORS setup.
 * Given `headers`, such as the bearer token a desktop backend's dev profile expects of its UI, the
 * proxy adds them to each call, and sends the backend's own host as Host, which such a backend checks.
 */
export function withApiProxy(text, { host, port, headers }) {
  // A URL takes an IPv6 address in brackets (RFC 3986, section 3.2.2).
  const hostOf = (name = 'localhost') => (name.includes(':') ? `[${name}]` : name)
  const strict = '    strictPort: true,\n'
  if (!text.includes(strict)) throw new Error('vite.config.ts has no strictPort line to add the proxy after')
  // A backend given its own host isn't the one nginx proxies to in compose.
  const target = `"http://${hostOf(host)}:${port}"`
  const route = headers
    ? `{\n        target: ${target},\n        changeOrigin: true,\n        headers: { ${Object.entries(headers).map(([name, value]) => `${/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)}: ${JSON.stringify(value)}`).join(', ')} },\n      }`
    : target
  const proxy = `    // API calls go to the backend run locally (./gradlew bootRun)${host ? '' : ', as nginx sends them in compose'}.\n    proxy: {\n      "/api/": ${route},\n    },\n`
  return text.replace(strict, `${strict}${proxy}`)
}

/**
 * [text], pnpm-workspace.yaml, holding back versions published under a day ago. It is pnpm's own
 * default since 11, which also checks each lockfile entry against it
 * (https://pnpm.io/settings/dependency-resolution#minimumreleaseage), so set here an older pnpm
 * resolves a lockfile the image's current one accepts.
 */
export function withReleaseAge(text) {
  if (/^minimumReleaseAge:/m.test(text)) return text
  return `${text.trimEnd() ? `${text.trimEnd()}\n\n` : ''}# Versions published under a day ago aren't installed: pnpm's default since 11, set so every pnpm resolves alike.\nminimumReleaseAge: 1440\n`
}

/**
 * [text], package.json, pinning pnpm's PNPM_MAJOR line in `devEngines.packageManager`, and without
 * the legacy `packageManager` field, which pnpm ignores beside it with a warning
 * (https://github.com/pnpm/pnpm/issues/11388). The lockfile records the exact release that resolved
 * (https://pnpm.io/package_json). Its `onFail` is `ignore`: npm 11 enforces the field too, checking
 * the name first, so `download` or `error` fails every npm and npx command in the project, and
 * `warn` prints a warning on each; npm takes only `ignore`, `warn` and `error`
 * (https://docs.npmjs.com/cli/v11/configuring-npm/package-json#devengines). pnpm still switches to
 * the pin through the workspace file's `pmOnFail` ([withPmOnFail]).
 */
export function withPnpmPin(text) {
  const pkg = JSON.parse(text)
  delete pkg.packageManager
  pkg.devEngines = { ...pkg.devEngines, packageManager: { name: 'pnpm', version: `^${PNPM_MAJOR}`, onFail: 'ignore' } }
  return `${JSON.stringify(pkg, null, 2)}\n`
}

/**
 * [text], pnpm-workspace.yaml, with `pmOnFail: download`, which "overrides the onFail behavior of
 * both the packageManager field and devEngines.packageManager" (https://pnpm.io/settings/cli), so
 * another pnpm downloads the pinned one while npm, reading the pin's own `ignore`, stays quiet.
 */
export function withPmOnFail(text) {
  if (/^pmOnFail:/m.test(text)) return text
  return `${text.trimEnd() ? `${text.trimEnd()}\n\n` : ''}# Another pnpm downloads and runs the one package.json pins; npm reads the pin's own onFail, ignore.\npmOnFail: download\n`
}

const CREATE_IGNORED = ['test-results/', 'playwright-report/', 'reports/', '.stryker-tmp/']

/** [text], shadcn's tsconfig.app.json, with Vitest's globals and jest-dom's matchers among its types. */
export function withTestTypes(text) {
  const types = /"types":\s*\["vite\/client"\]/
  if (!types.test(text)) throw new Error('tsconfig.app.json has no "types": ["vite/client"] to add the test types to')
  return text.replace(types, '"types": ["vite/client", "vitest/globals", "@testing-library/jest-dom/vitest"]')
}

/** [text], the root tsconfig.json, referencing tsconfig.test.json. */
export function withTestProject(text) {
  const config = JSON.parse(text)
  config.references = [...(config.references ?? []), { path: './tsconfig.test.json' }]
  return `${JSON.stringify(config, null, 2)}\n`
}

/** [text], package.json, with `test:e2e:stack`, which runs the stack project and its setup and teardown alone; the config leaves them out of a run without STACK, CI or the sign-off. */
export function withStackScript(text) {
  const pkg = JSON.parse(text)
  pkg.scripts = { ...pkg.scripts, 'test:e2e:stack': 'STACK=1 playwright test --project=stack' }
  return `${JSON.stringify(pkg, null, 2)}\n`
}

/** [text], package.json, with the `test` script the pack's check runs and `test:e2e`. */
export function withTestScripts(text) {
  const pkg = JSON.parse(text)
  pkg.scripts = { ...pkg.scripts, test: 'vitest run', 'test:e2e': 'playwright test' }
  return `${JSON.stringify(pkg, null, 2)}\n`
}
