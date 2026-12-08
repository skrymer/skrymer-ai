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
 * lint-staged at pre-commit when the root configures it. A stack's own `format`, `check`,
 * `lint` or `test` replaces the pack's and runs as written. A root on shadcn/ui (a `components.json`)
 * gets shadcn's own skill, installed from upstream at its latest (ADR 0015), and the TDD gate leaves
 * the components shadcn copies in alone.
 * `architectures` are the stack's architecture variants, as in the kotlin-spring pack; `/core:setup`
 * writes the default into a project's architecture ADR when it has none. React has one: a
 * form-and-table admin app is feature folders with a feature per resource, under the same import
 * rules, so a variant of its own would add no rule a test could tell apart (ADR 0019).
 * Each variant's `template` is its starter dependency-cruiser config. `architectureTest` says where
 * setup writes the chosen variant's: at `path` in a root holding no config the tool discovers. `check` runs it through a pinned dlx (ADR 0008's
 * precedent), so the project installs nothing.
 */
const prettier = ['pnpm', 'exec', 'prettier', '--write', '--log-level', 'warn']

/** Where React code lives: `src/` in a Vite app, or the top-level folders of a Next.js, Remix or Expo one. */
const DIRS = ['src', 'app', 'pages', 'components', 'hooks', 'lib', 'utils']
const SOURCE = DIRS.map((dir) => `${dir}/**/*.{ts,tsx,js,jsx}`)

/**
 * The architecture check, pinned like the duplication gate's jscpd. TypeScript is pinned beside it
 * because a dlx package can't import the project's own, and without it dependency-cruiser skips
 * every .ts file. `err-long` prints each rule's comment, its remedy, with the failure.
 */
const DEPENDENCY_CRUISER = ['pnpm', 'dlx', '--package', 'dependency-cruiser@18.9.0', '--package', 'typescript@6.0.3', 'depcruise', '--output-type', 'err-long', '.']

export default {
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
  detect: { files: ['package.json'], contains: /"(?:dependencies|devDependencies)"\s*:\s*\{[^}]*"react"\s*:/ },
  lsp: ['typescript-lsp@claude-plugins-official'],
  toolchain: 'node',
  // A web app has end-to-end tests (ADR 0016): web-e2e is enabled beside react, and a project with no Playwright config is drift.
  requires: [
    {
      pack: 'web-e2e',
      marker: 'playwright.config.ts',
      todo: 'add Playwright and its config: a web app has end-to-end tests (ADR 0016), so web-e2e runs beside react. The config may sit in an e2e package beside the root instead.',
    },
  ],
  upstreamSkills: [{ source: 'shadcn/ui', skill: 'shadcn', when: 'components.json' }],
  test: ['pnpm', 'exec', 'vitest', 'run', '-t', '{testPattern}', '--reporter=default', '--reporter=junit', '--outputFile.junit={report}'],
  check: [
    ['pnpm', 'lint'],
    ['pnpm', 'build'],
    ['pnpm', 'test'],
    DEPENDENCY_CRUISER,
  ],
  lint: (read) => (usesFlatConfig(read) ? [['pnpm', 'exec', 'eslint', '--no-warn-ignored', '{staged}']] : [['pnpm', 'lint']]),
  tdd: {
    files: SOURCE,
    ignore: (read) => [
      '**/*.stories.{ts,tsx,js,jsx}',
      '**/*.{gen,generated}.{ts,tsx,js}',
      '**/*.d.ts',
      '**/setupTests.{ts,tsx,js}',
      '**/test-utils.{ts,tsx,js,jsx}',
      '**/test/{setup,utils}.{ts,tsx,js,jsx}',
      '**/__mocks__/**',
      ...shadcnUi(read),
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
  mutation: {
    engine: 'stryker',
    source: SOURCE,
    run: ['pnpm', 'exec', 'stryker', 'run', '--mutate', '{targets}', '--reporters', 'json,clear-text'],
    report: 'reports/mutation/mutation.json',
    memory: '10G',
    notes: 'skills/frontend-dev/references/stryker.md',
  },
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
 * The folder shadcn/ui copies its components into, for a root on it (one with a `components.json`):
 * its `aliases.ui` without the alias prefix, `components/ui` by default. That code is the
 * upstream's, restyled in place, so no test drives it.
 */
function shadcnUi(read) {
  const json = read('components.json')
  if (json === null) return []
  let ui
  try {
    ui = JSON.parse(json).aliases?.ui
  } catch {}
  const dir = typeof ui === 'string' ? ui.replace(/^[@~][^/]*\//, '') : 'components/ui'
  return [`**/${dir}/**`]
}
