/**
 * The web-e2e pack's default rule fragment. Each `path` is relative to a stack root the
 * project config names, the directory holding `playwright.config.*`, so a project states only
 * its roots, and `/core:setup` proposes each such directory and enables the `lsp` plugins. A
 * test command matches within one shell command. A prompt rule matches the words of a prompt,
 * whatever the roots. `versions` are the caret ranges this pack's skills are written for;
 * `/core:setup --check` reports a root whose package.json has moved outside one. `verify.targets`
 * are the viewports a walk-through runs at, unless the project's verify block names its own.
 * `check` runs the whole Playwright suite in CI, so a change that breaks an existing flow outside the
 * issue's criteria is caught (ADR 0016), and in the sign-off the tests related to the change (ADR 0070); CI installs the browsers
 * first and keeps the HTML report of a failed run. Its commands are written for pnpm, and the
 * `node` toolchain runs them through the root's own package manager. A root holding the react pack's
 * `stack` project, which builds and runs the compose app, gets a longer job (`ciTimeoutMinutes`), and
 * the Gradle cache a backend's job saved, which its image builds read.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The walk-through's readiness probes, run from the root. */
const READY = join(dirname(fileURLToPath(import.meta.url)), 'scripts', 'ready.mjs')

/**
 * The minutes of a job whose Playwright run brings up the react pack's `stack` project. Its run may
 * take the config's 30-minute globalTimeout, and the checkout, the install and the browsers come
 * before it, so 30 would let GitHub cancel the job first, which runs no `if: failure()` step and
 * keeps no report (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idtimeout-minutes).
 * 45 leaves the steps around Playwright 15 minutes, as the desktop shell's job has 45.
 */
const STACK_JOB_MINUTES = 45

/** The setup project of the react pack's `stack` Playwright project, which a root running the stack holds. */
const STACK_SETUP = 'e2e/stack/stack.setup.ts'

/**
 * The steps that give the stack's image builds the Gradle module cache a backend's job saved: a job with
 * no cache entry of its own gets the most recent one for the runner's OS, and saves none here
 * (https://github.com/gradle/actions/blob/main/docs/setup-gradle.md). Compose then passes the folder
 * GRADLE_RO_CACHE names to a backend's Dockerfile as its read-only cache; the folder is made when
 * nothing was restored, so compose finds it and the Dockerfile reads it as empty.
 */
const STACK_GRADLE_CACHE = [
  { uses: 'gradle/actions/setup-gradle', with: { 'cache-read-only': true } },
  { name: "Name the Gradle module cache for the stack's image builds", run: 'mkdir -p "$HOME/.gradle/caches/modules-2"\necho "GRADLE_RO_CACHE=$HOME/.gradle/caches/modules-2" >> "$GITHUB_ENV"' },
]

export default {
  detect: { files: ['playwright.config.ts', 'playwright.config.js', 'playwright.config.mjs'] },
  toolchain: 'node',
  check: [['pnpm', 'exec', 'playwright', 'test']],
  // The check's end-to-end command, which the sign-off runs for the tests related to the change alone (ADR 0070): how it picks
  // them, the runner whose files declare them, and the files they share, a change to which runs them all.
  endToEnd: { command: ['pnpm', 'exec', 'playwright', 'test'], pick: ['-g', '{tests}'], runner: 'playwright', shared: ['e2e/**', 'playwright.config.*'] },
  // How the sign-off's red-proof recorder runs one spec's test (ADR 0063). Playwright matches `-g` against the project,
  // the file, the describe blocks and the test, joined by spaces, so the name comes last ({testTitle}). Its JUnit report's
  // file is named by the environment alone (https://playwright.dev/docs/test-reporters#junit-reporter). CI keeps a config from
  // reusing a dev server already running, which would serve the code without the mutation, and turns a `stack` project on.
  testRunners: {
    playwright: {
      test: ['pnpm', 'exec', 'playwright', 'test', '-g', '{testTitle}', '--retries=0', '--reporter=list,junit'],
      testName: { form: 'the names of its enclosing describe blocks and the test\'s own name, joined by " > ", on one line, with no file or project name: checkout > pays by card', unknown: 'No tests found' },
      files: ['e2e/**/*.{spec,test}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
      env: { CI: '1', PLAYWRIGHT_JUNIT_OUTPUT_FILE: '{report}' },
    },
  },
  // A root running the stack gets the minutes its limits need to fire before GitHub's; any other, the default 30.
  ciTimeoutMinutes: (read) => (read(STACK_SETUP) === null ? undefined : STACK_JOB_MINUTES),
  ci: (root, read) => [
    // Browsers downloaded once per lockfile; the install then only adds the system packages.
    { uses: 'actions/cache', with: { path: '~/.cache/ms-playwright', key: "playwright-${{ runner.os }}-${{ hashFiles('**/pnpm-lock.yaml', '**/package-lock.json', '**/yarn.lock', '**/bun.lock*') }}" } },
    { run: ['pnpm', 'exec', 'playwright', 'install', '--with-deps'] },
    // A root running the stack builds its images, a backend's from the Gradle cache.
    ...(read(STACK_SETUP) === null ? [] : STACK_GRADLE_CACHE),
  ],
  // Steps after the check: a failed run's HTML report and its traces in test-results/.
  ciAfter: (root) => [
    {
      uses: 'actions/upload-artifact',
      if: 'failure()',
      with: { name: 'playwright-report-${{ github.job }}', path: ['playwright-report', 'test-results'].map((dir) => [root, dir].filter(Boolean).join('/')).join('\n') },
    },
  ],
  lsp: [{ plugin: 'typescript-lsp@claude-plugins-official', command: 'typescript-language-server', install: 'npm install -g typescript-language-server typescript' }],
  versions: { msw: '^3', '@msw/playwright': '^0.7', '@playwright/test': '^1' },
  userFacing: true,
  verify: { targets: { desktop: [1440, 900], phone: [390, 844] } },
  // What the walk-through needs before the sign-off spends anything (skrymer-ai ADR 0042): the Chromium
  // build Playwright bundles, which verify pins playwright-cli to, at the revision the pinned cli installs.
  // Its install is that cli's, as core's playwright-cli.mjs runs it (a test holds them equal). Core checks
  // the verify dev port itself, for every pack.
  ready: [
    {
      gate: 'verify',
      command: 'node',
      args: [READY],
      why: "the walk-through's browser can't start",
      install: 'npx -y @playwright/cli@0.1.22 install-browser chromium',
      timeout: 60_000,
    },
  ],
  tdd: {
    testCommands: [/\bplaywright\s+test\b|\b(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?(?:test:)?e2e\b/],
  },
  skills: {
    prompts: [
      {
        id: 'playwright',
        pattern: /\bplaywright\b|\be2e\b|\bend[- ]to[- ]end\b|\baria snapshots?\b|\bsmoke tests?\b/i,
        skills: ['web-e2e:e2e-testing'],
        why: 'an e2e spec drives one journey per criterion with role-based locators and web-first assertions, never fixed waits or styling no criterion asks for.',
      },
      {
        id: 'msw',
        pattern: /\bmsw\b|\b(?:mock|fake|stub)(?:s|ed|ing)?\s+(?:the\s+|an?\s+)?(?:\w+\s+)?(?:api|endpoint|server|http|response|request)s?\b|\bvi\.(?:do)?mock\b|\bpage\.route\b/i,
        skills: ['web-e2e:msw'],
        why: 'a test fakes the API with the shared MSW handlers, never vi.mock of a client or page.route.',
      },
    ],
    files: [
      {
        id: 'playwright-spec',
        path: /e2e\/.+\.spec\.[cm]?[jt]s$/,
        skills: ['web-e2e:e2e-testing', 'web-e2e:msw', 'core:tdd'],
        why: 'An e2e spec follows the e2e playbook, one red-green cycle at a time.',
      },
      {
        id: 'e2e-support',
        path: /e2e\//,
        skills: ['web-e2e:e2e-testing'],
        why: 'Fixtures, page objects and setup under e2e/ follow the e2e playbook.',
      },
      {
        id: 'msw-handler',
        path: /(?:.+\/)?mocks\/.+\.[cm]?[jt]s$/,
        skills: ['web-e2e:msw'],
        why: 'A handler is the API contract every test layer shares: typed, strict and overridden per test.',
      },
      {
        id: 'js-test',
        path: /.+\.(?:test|spec)\.[cm]?[jt]sx?$/,
        skills: ['web-e2e:msw'],
        why: 'A test that needs the API answers it from the MSW handlers, never vi.mock of a client.',
      },
    ],
  },
}
