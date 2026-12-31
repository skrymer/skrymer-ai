import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import kotlinSpring from '../plugins/kotlin-spring/skrymer-ai.pack.mjs'
import { releaseStarters } from '../plugins/core/scripts/starters.mjs'
import { tempDir } from '../plugins/core/scripts/temp-dir.mjs'
import { declares } from '../plugins/core/scripts/test-runners.mjs'
import { annotation, buttonRef, failedStep, generationSteps, imageBuilds, migrationDir, nextMigration, setupProblems, tabIndex, walkApp } from './check-scaffold.mjs'

const SCRIPT = fileURLToPath(new URL('./check-scaffold.mjs', import.meta.url))
const PLUGIN_ROOT = fileURLToPath(new URL('../plugins/core', import.meta.url))

/**
 * Runs the script on answers naming [stacks], expecting [checks], with [wizard], a shell script
 * standing in for skrymer-ai, under CI when [ci], adding [migration] and [endpoint] when given, with [setup],
 * a module standing in for setup.mjs, when given, [refused], the breaches the project must refuse, when given, [proof], the red to prove, when given, [variants], the other answers whose starters are checked too, when given, and [bin], a folder of stand-in commands, first on the PATH
 * when given, else one whose pnpm passes Prettier's and ESLint's checks, which the fake roots have no
 * install to run; the answers carry what each stack's questions ask, as the plan the check compares the
 * starters with needs them, unless [asked] gives others. The result carries the project's folder.
 */
function checkWith(stacks, wizard, checks = [], { ci = false, migration, endpoint, refused, proof, variants, setup, bin, asked = Object.assign({}, ...stacks.map((stack) => ASKED[stack])) } = {}) {
  const dir = tempDir('check-scaffold-')
  const fake = join(dir, 'wizard')
  writeFileSync(fake, `#!/bin/sh\n${wizard}\n`)
  chmodSync(fake, 0o755)
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ answers: { name: 'shop', stacks, ...asked }, checks, ...(migration && { migration }), ...(endpoint && { endpoint }), ...(refused && { refused }), ...(proof && { proof }), ...(variants && { variants }) }))
  const project = join(dir, 'project')
  spawnSync('mkdir', [project])
  // No global or system git config, as on a runner that set no identity.
  writeFileSync(join(dir, 'gitconfig'), '')
  const env = { ...process.env, SKRYMER_AI_WIZARD: fake, GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', PATH: `${bin ?? passingFormatter()}:${process.env.PATH}` }
  delete env.CI
  if (ci) env.CI = 'true'
  if (setup) {
    writeFileSync(join(dir, 'setup.mjs'), setup)
    env.SKRYMER_AI_SETUP = join(dir, 'setup.mjs')
  }
  return { ...spawnSync('node', [SCRIPT, join(dir, 'a.json'), project], { encoding: 'utf8', env }), project }
}

/** What each stack's questions ask, answered as the scaffold files answer them. */
const ASKED = { react: { devPort: '24321' }, 'kotlin-spring': { group: 'dev.skrymer', database: 'postgres' }, desktop: { group: 'dev.skrymer', database: 'sqlite', port: '47321', devPort: '24321', mcp: 'yes' } }

/** A folder holding a pnpm that passes Prettier's and ESLint's checks and runs the real pnpm for anything else. */
function passingFormatter() {
  const bin = tempDir('check-scaffold-pnpm-')
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\ncase "$1 $2" in "exec prettier"|"exec eslint") exit 0;; esac\nPATH=${JSON.stringify(process.env.PATH)} exec pnpm "$@"\n`, { mode: 0o755 })
  return bin
}

test('a scaffold step that fails fails the job, the annotation naming the stacks and the wizard\'s step', () => {
  // Given a wizard that fails at its third step
  const wizard = `echo 'skrymer-ai: step 3, Scaffold the app with shadcn, failed (exit 1). The project is left as it stood.' >&2; exit 1`

  // When React with Spring is checked
  const result = checkWith(['react', 'kotlin-spring'], wizard)

  // Then the job fails, naming both stacks and the step
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react \+ kotlin-spring: the wizard::step 3, Scaffold the app with shadcn$/m)
})

test('a root\'s check that fails fails the job, the annotation naming the pack, the root and the command', () => {
  // Given a wizard that leaves a project whose own config gives React a failing check
  const config = `export default { stacks: { react: { roots: ['web'], check: [['sh', '-c', 'exit 3']] } } }`
  const wizard = `mkdir -p .claude web && echo '{"name":"shop"}' > web/package.json && echo "${config}" > .claude/skrymer-ai.config.mjs`

  // When React is checked
  const result = checkWith(['react'], wizard)

  // Then the job fails at that check
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react: react in web::sh -c exit 3 failed$/m)
})

test('only the architecture left to choose and its diagrams left to draw are expected from setup\'s check, and a check that crashed is not a pass', () => {
  // Given setup's check reporting the architecture, the placeholder diagrams, a diagram missing and a missing file, then crashing with no finding
  const drift = [
    'skrymer-ai: the project has drifted from the workflow. Run /core:setup to fix what it can.',
    '- docs/adr/0001-architecture.md: the app profile and quality attributes are not recorded, so the architecture was not chosen.',
    '- docs/architecture.md: the System Context and Container diagrams are placeholders. Run /core:architecture to draw them.',
    '- docs/architecture.md: draws no Container diagram. Add one as a Mermaid block under its "## Containers" heading.',
    '- CLAUDE.md is missing.',
  ].join('\n')

  // When each is judged
  const problems = setupProblems(1, drift)
  const crashed = setupProblems(1, 'TypeError: x is undefined\n    at plan (setup.mjs:10:3)')

  // Then the missing diagram and file are problems, the crash is one, and a clean or architecture-only check is none
  assert.deepEqual(problems, ['docs/architecture.md: draws no Container diagram. Add one as a Mermaid block under its "## Containers" heading.', 'CLAUDE.md is missing.'])
  assert.match(crashed[0], /^exit 1: TypeError/)
  assert.deepEqual(setupProblems(0, 'skrymer-ai: no drift.'), [])
  assert.deepEqual(setupProblems(1, drift.split('\n').slice(0, 3).join('\n')), [])
})

test('what the runner lacks, which setup\'s check names after its drift, is no problem', () => {
  // Given a check reporting only the architecture, then naming a language server and mise the runner lacks
  const drift = [
    'skrymer-ai: the project has drifted from the workflow. Run /core:setup to fix what it can.',
    '- docs/adr/0001-architecture.md: the app profile and quality attributes are not recorded, so the architecture was not chosen.',
    'This machine lacks what the project runs:',
    '- kotlin-lsp is not on the PATH, so the kotlin-lsp plugin does nothing: brew install JetBrains/utils/kotlin-lsp.',
    "- mise is not on the PATH, so mise.toml's tools aren't installed: curl https://mise.run | sh (https://mise.jdx.dev/installing-mise.html).",
  ].join('\n')

  // When it is judged
  const problems = setupProblems(1, drift)

  // Then nothing is wrong
  assert.deepEqual(problems, [])
})

test('the wizard\'s failing step is read from its message, or its last refusal with what it lists', () => {
  // Given a failed step after setup's own line, then a refusal listing what is missing
  const step = 'skrymer-ai: kotlin-spring lint in backend\nskrymer-ai: step 12, Commit, failed (exit 1). The project is left as it stood.'
  const refusal = 'skrymer-ai: this machine lacks what the wizard needs:\n  - pnpm: mise use -g pnpm@12\n  - java 25 or newer (found 21): get a JDK'

  // When each is read
  // Then the step is named, and else the refusal with each thing it lists
  assert.equal(failedStep(step), 'step 12, Commit')
  assert.equal(failedStep(refusal), 'this machine lacks what the wizard needs: pnpm: mise use -g pnpm@12 java 25 or newer (found 21): get a JDK')
  assert.equal(failedStep('Error: boom'), null)
})

test('an annotation keeps a multi-line message on one line, as GitHub reads it', () => {
  // Given a message over two lines with a percent sign
  // When it is annotated
  const line = annotation(['react'], 'setup check', 'first\n100% second')

  // Then the newline and the percent are escaped
  assert.equal(line, '::error title=react: setup check::first%0A100%25 second')
})

test('a pack whose checks the project doesn\'t run fails the job, so Playwright can\'t silently drop out', () => {
  // Given a wizard leaving a project that runs React's checks but not web-e2e's
  const config = `export default { stacks: { react: { roots: ['web'], check: [['true']] } } }`
  const wizard = `mkdir -p .claude web && echo '{"name":"shop"}' > web/package.json && echo "${config}" > .claude/skrymer-ai.config.mjs`

  // When React is checked expecting both
  const result = checkWith(['react'], wizard, ['react', 'web-e2e'])

  // Then the job fails naming the missing pack
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react: the config::no check runs for web-e2e$/m)
})

test('a wizard that leaves no config fails the job with an annotation, not a stack trace', () => {
  // Given a wizard that exits 0 having written nothing
  // When React is checked
  const result = checkWith(['react'], 'true')

  // Then the job fails naming the missing config
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react: the config::the wizard wrote no \.claude\/skrymer-ai\.config\.mjs$/m)
})

test('the image builds are the ones the project’s workflow runs, each in its job’s working directory', () => {
  // Given a workflow with a job at the top building one image, a job in api building another with a build argument, and a step working elsewhere
  const workflow = [
    'jobs:',
    '  kotlin-spring:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: ./gradlew build',
    '      - name: Build the image',
    '        run: docker build --file Dockerfile .',
    '  react-web:',
    '    defaults:',
    '      run:',
    '        working-directory: web',
    '    steps:',
    '      - run: pnpm install',
    '        working-directory: .',
    '      - name: Build the image',
    '        run: "docker build --build-arg GIT_COMMIT=\\"$GITHUB_SHA\\" --file Dockerfile ."',
    '',
  ].join('\n')

  // When its image builds are read
  const builds = imageBuilds(workflow)

  // Then each is the command as the shell runs it, in its job's directory
  assert.deepEqual(builds, [
    { dir: '', command: 'docker build --file Dockerfile .' },
    { dir: 'web', command: 'docker build --build-arg GIT_COMMIT="$GITHUB_SHA" --file Dockerfile .' },
  ])
})

test('under CI, a pack\'s run steps after its check run once its checks pass, the annotation naming the one that failed', () => {
  // Given a wizard leaving a desktop shell whose checks pass, though it has no script to build the installers its steps after the check run, nor any starter to compare with the plan
  const config = `export default { stacks: { desktop: { roots: ['app'], check: [['true']] } } }`
  const wizard = `mkdir -p .claude app && touch app/pnpm-lock.yaml && echo "${config}" > .claude/skrymer-ai.config.mjs`

  // When the desktop stack is checked under CI, and without
  const [ci, local] = [true, false].map((under) => checkWith(['desktop'], wizard, [], { ci: under }))

  // Then under CI the job fails at the shell's first step after its check, and without CI that step never runs
  assert.equal(ci.status, 1)
  assert.match(ci.stdout, /^::error title=desktop: desktop in app::pnpm package --prepackaged failed$/m)
  assert.doesNotMatch(local.stdout, /pnpm package/)
})

/** A setup.mjs whose check finds nothing, for a project the wizard set up: the fakes here aren't. */
const SETUP_CLEAN = 'process.exitCode = 0\n'

/**
 * A folder holding a pnpm standing in for Prettier and ESLint: it logs each call, fails on a file it
 * is given that holds [off], OFF unless given, as a formatter does, or isn't there, and, given `.` or
 * another folder, on any file under it holding [off], printing each.
 */
function formatterBin(off = 'OFF') {
  const bin = tempDir('check-scaffold-bin-')
  const log = join(bin, 'calls')
  const marker = `'${off.replaceAll("'", "'\\''")}'`
  const script = `#!/bin/sh
echo "$*" >> ${JSON.stringify(log)}
for a; do
  case "$a" in
    .) found=$(grep -rlF --exclude-dir=.claude -- ${marker} . | sed 's|^\\./||'); [ -z "$found" ] || { echo "$found"; exit 1; };;
    */*|*.ts|*.json) [ -e "$a" ] || exit 2; if grep -qF -- ${marker} "$a"; then echo "$a"; exit 1; fi;;
    -*|exec|prettier|eslint|0) ;;
    *) if [ -d "$a" ]; then found=$(grep -rlF -- ${marker} "$a"); [ -z "$found" ] || { echo "$found"; exit 1; }; fi;;
  esac
done
`
  writeFileSync(join(bin, 'pnpm'), script)
  chmodSync(join(bin, 'pnpm'), 0o755)
  return { bin, calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) }
}

/** A wizard leaving a React root in [root] whose checks pass, with [files], each path and its content, copied from a folder of them. */
const reactWizard = (files, root = 'web') => {
  const source = tempDir('check-scaffold-files-')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(source, dirname(path)), { recursive: true })
    writeFileSync(join(source, path), content)
  }
  const config = `export default { stacks: { react: { roots: ['${root}'], check: [['true']] } } }`
  return `mkdir -p .claude ${root} && cp -R ${JSON.stringify(source)}/. ${root}/ && echo '{"name":"shop"}' > ${root}/package.json && echo "${config}" > .claude/skrymer-ai.config.mjs`
}

/** The starters the wizard's plan writes for a React app alone, by path, as the check compares them. */
const plannedStarters = () => releaseStarters(PLUGIN_ROOT, { name: 'shop', stacks: ['react'], ...ASKED.react })

test('a starter off ESLint\'s rules fails the job, naming the root, before its checks run', async () => {
  // Given a wizard writing a starter as the plan writes it and the stack's helper off the rules, which the plan for a React app alone doesn't write, and a linter that finds it
  const planned = await plannedStarters()
  const wizard = reactWizard({ 'vite.config.ts': planned.get('vite.config.ts'), 'e2e/stack/support/stack.ts': 'OFF' }, '.')
  const { bin } = formatterBin()

  // When React is checked
  const result = checkWith(['react'], wizard, [], { bin })

  // Then the job fails at the starters' format, naming the root, the command and the file
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react: react in \., its starters' format::pnpm exec eslint --max-warnings 0 --no-warn-ignored failed on the starter files$/m)
  assert.match(result.stdout, /^e2e\/stack\/support\/stack\.ts$/m)
})

test('a file of the scaffolder\'s own off the frontend\'s Prettier config fails the job, as the whole root is held to it', async () => {
  // Given a wizard leaving shadcn's stylesheet off the format, its starters as the plan writes them
  const planned = await plannedStarters()
  const wizard = reactWizard({ 'vite.config.ts': planned.get('vite.config.ts'), 'src/index.css': 'OFF' }, '.')
  const { bin } = formatterBin()

  // When React is checked
  const result = checkWith(['react'], wizard, [], { setup: SETUP_CLEAN, bin })

  // Then the job fails at the root's format, naming the command and the file
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react: react in \., its format::pnpm exec prettier --check \. failed$/m)
  assert.match(result.stdout, /^src\/index\.css$/m)
})

test('a starter a later step rewrote fails the job, as setup would read it as edited rather than as the wizard wrote it', async () => {
  // Given a wizard leaving one starter as the plan writes it and another reformatted after it was written
  const planned = await plannedStarters()
  const wizard = reactWizard({ 'e2e/home.spec.ts': planned.get('e2e/home.spec.ts'), 'vite.config.ts': `${planned.get('vite.config.ts')}\n` }, '.')
  const { bin, calls } = formatterBin()

  // When React is checked
  const result = checkWith(['react'], wizard, [], { setup: SETUP_CLEAN, bin })

  // Then the job fails at the starters, naming only the rewritten one, before any check runs
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react: react in \., its starters::vite\.config\.ts differ from what the wizard's plan writes: a step after the plan's, .*ADR 0047.*$/m)
  assert.deepEqual(calls(), [])
})

test('a root holding starters the plan writes none of fails the job, as the plan places that root elsewhere and nothing would be compared', () => {
  // Given a wizard leaving the React app's starters in web, where the plan for a React app alone writes them at the top
  const wizard = reactWizard({ 'vite.config.ts': 'formatted', 'e2e/home.spec.ts': 'formatted' })
  const { bin, calls } = formatterBin()

  // When React is checked
  const result = checkWith(['react'], wizard, [], { setup: SETUP_CLEAN, bin })

  // Then the job fails at the starters, naming the root and what it holds, before any check runs
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react: react in web, its starters::the wizard's plan writes none of the starters web holds \(vite\.config\.ts, e2e\/home\.spec\.ts\), so none could be compared with it: .*$/m)
  assert.deepEqual(calls(), [])
})

test('answers the wizard\'s plan refuses fail the job at the starters, naming why, rather than crash it', () => {
  // Given a frontend beside a Spring backend, its answers lacking the backend's group, and a wizard leaving a starter in the frontend
  const wizard = reactWizard({ 'vite.config.ts': 'formatted' })

  // When they are checked
  const result = checkWith(['react', 'kotlin-spring'], wizard, [], { asked: ASKED.react })

  // Then the job fails at the starters with the plan's reason
  assert.equal(result.status, 1)
  assert.match(result.stdout, /^::error title=react \+ kotlin-spring: react in web, its starters::the wizard's plan, which the starters are compared with, failed: .*"group".*$/m)
})

test('starters as the plan writes them pass, ESLint checking just them and Prettier the whole root', async () => {
  // Given a wizard leaving two starters as the plan writes them, and a formatted file of the scaffolder's own
  const planned = await plannedStarters()
  const wizard = reactWizard({ 'e2e/home.spec.ts': planned.get('e2e/home.spec.ts'), 'vite.config.ts': planned.get('vite.config.ts'), 'src/index.css': 'formatted' }, '.')
  const { bin, calls } = formatterBin()

  // When React is checked
  const result = checkWith(['react'], wizard, [], { setup: SETUP_CLEAN, bin })

  // Then it passes, ESLint with no warning on the two starters, then Prettier on the whole root
  assert.equal(result.status, 0, result.stdout)
  assert.deepEqual(calls(), ['exec eslint --max-warnings 0 --no-warn-ignored vite.config.ts e2e/home.spec.ts', 'exec prettier --check .'])
})

/** A wizard leaving a desktop shell in desktop/ that holds no starter, so only its whole-root format and its other answers' starters are checked. */
const desktopWizard = () => {
  const config = `export default { stacks: { desktop: { roots: ['desktop'], check: [['true']] } } }`
  return `mkdir -p .claude desktop && touch desktop/pnpm-lock.yaml && echo "${config}" > .claude/skrymer-ai.config.mjs`
}

test('the starters of the answers a scaffold names besides its own are held to the root\'s ESLint and Prettier too, so an answer CI never builds can\'t drift', async () => {
  // Given a desktop scaffold on SQLite that names the answer on PostgreSQL too, and a linter finding a line only the shell on PostgreSQL holds
  const [sqlite, postgres] = await Promise.all(['sqlite', 'embedded-postgres'].map((database) => releaseStarters(PLUGIN_ROOT, { name: 'shop', stacks: ['desktop'], ...ASKED.desktop, database })))
  const only = postgres.get('desktop/scripts/bundle.ts').split('\n').find((line) => line.trim().length > 8 && !sqlite.get('desktop/scripts/bundle.ts').includes(line))
  assert.ok(only, 'no line only the shell on PostgreSQL holds')
  const { bin, calls } = formatterBin(only)

  // When the scaffold is checked
  const result = checkWith(['desktop'], desktopWizard(), [], { setup: SETUP_CLEAN, bin, variants: [{ database: 'embedded-postgres' }] })

  // Then the job fails at that answer's starters, naming the answer, the command and a file holding that line, after the shell's own format passed
  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stdout, /^::error title=desktop: desktop in desktop, its starters for \{"database":"embedded-postgres"\}::pnpm exec eslint --max-warnings 0 --no-warn-ignored failed on the starter files$/m)
  assert.match(result.stdout, /^skrymer-ai-variant\/scripts\/[\w-]+\.ts$/m)
  assert.equal(calls()[0], 'exec prettier --check .')
  assert.ok(!existsSync(join(result.project, 'desktop', 'skrymer-ai-variant')))
})

test('the other answers\' starters that pass leave nothing behind in the root, and a scaffold naming none checks only its own', () => {
  // Given a desktop scaffold naming the answer without MCP, and one naming none
  const named = formatterBin()
  const none = formatterBin()

  // When each is checked
  const [namedResult, noneResult] = [
    checkWith(['desktop'], desktopWizard(), [], { setup: SETUP_CLEAN, bin: named.bin, variants: [{ mcp: 'no' }] }),
    checkWith(['desktop'], desktopWizard(), [], { setup: SETUP_CLEAN, bin: none.bin }),
  ]

  // Then the named answer's starters are linted, then formatted, in a folder of their own, removed after; the other scaffold runs only the root's own format check
  assert.equal(namedResult.status, 0, namedResult.stdout)
  assert.equal(noneResult.status, 0, noneResult.stdout)
  const calls = named.calls()
  assert.deepEqual(calls.map((call) => call.split(' ').slice(0, 2).join(' ')), ['exec prettier', 'exec eslint', 'exec prettier'])
  assert.match(calls[1], / skrymer-ai-variant\/src\/main\/index\.ts /)
  assert.equal(calls[2], 'exec prettier --check skrymer-ai-variant')
  assert.ok(!existsSync(join(namedResult.project, 'desktop', 'skrymer-ai-variant')))
  assert.deepEqual(none.calls(), ['exec prettier --check .'])
})

test('another answer\'s starters are linted by the root\'s own ESLint config, which their identical copy would shadow away from the presets beside it', async () => {
  // Given a desktop scaffold whose root holds the ESLint config the wizard writes
  const planned = await releaseStarters(PLUGIN_ROOT, { name: 'shop', stacks: ['desktop'], ...ASKED.desktop, mcp: 'no' })
  const { bin, calls } = formatterBin()
  const wizard = `${desktopWizard()} && cat > desktop/eslint.config.js <<'CONFIG'\n${planned.get('desktop/eslint.config.js').trimEnd()}\nCONFIG`

  // When the scaffold is checked for another answer
  const result = checkWith(['desktop'], wizard, [], { setup: SETUP_CLEAN, bin, variants: [{ mcp: 'no' }] })

  // Then its starters are linted without a config of their own
  assert.equal(result.status, 0, result.stdout)
  const lint = calls().find((call) => call.startsWith('exec eslint') && call.includes('skrymer-ai-variant'))
  assert.match(lint, / skrymer-ai-variant\/src\/main\/index\.ts /)
  assert.doesNotMatch(lint, /eslint\.config\.js/)
})

/** The scaffold file's migration: one table, generated with the jOOQ task into its committed folder. */
const MIGRATION = { sql: 'create table note (id bigint primary key)', generate: ['./gradlew', 'generateJooqClasses'], generated: 'src/generated/jooq' }

/**
 * A wizard leaving a committed kotlin-spring root in api whose build generates jOOQ, with a V1
 * migration of its own, as the desktop stack's API key table is, generated from as the wizard does,
 * and a gradlew standing in for Gradle: its generateJooqClasses writes a class naming the migrations it finds, and
 * the class carries [stamp], a shell word, as jOOQ's configuration hash did. Its build passes.
 * [others] adds a kotlin-spring root per name with that build text.
 */
const jooqWizard = (stamp, { others = {} } = {}) => {
  const gradlew = `#!/bin/sh
[ "$1" = generateJooqClasses ] || exit 0
rm -rf src/generated/jooq
ls src/main/resources/db/migration/V* >/dev/null 2>&1 || exit 0
mkdir -p src/generated/jooq && { echo "class Note // ${stamp}"; ls src/main/resources/db/migration; } > src/generated/jooq/Note.kt`
  const config = `export default { stacks: { 'kotlin-spring': { roots: [${['api', ...Object.keys(others)].map((root) => `'${root}'`).join(', ')}] } } }`
  // Each other root holds its build, a migration folder and a gradlew that passes.
  const otherRoots = Object.entries(others).flatMap(([root, build]) => [
    `mkdir -p ${root}/src/main/resources/db/migration`,
    `printf '%s\\n' '${build}' > ${root}/build.gradle.kts`,
    `printf '#!/bin/sh\\nexit 0\\n' > ${root}/gradlew && chmod +x ${root}/gradlew`,
  ])
  return [
    `mkdir -p .claude api/src/main/resources/db/migration`,
    ...otherRoots,
    `echo 'create table api_key (id bigint primary key);' > api/src/main/resources/db/migration/V1__api_key.sql`,
    `echo "${config}" > .claude/skrymer-ai.config.mjs`,
    `printf 'plugins {\\n\\tid("org.springframework.boot")\\n\\tid("dev.monosoul.jooq-docker")\\n}\\n' > api/build.gradle.kts`,
    `cat > api/gradlew <<'EOF'\n${gradlew}\nEOF`,
    `chmod +x api/gradlew`,
    `(cd api && ./gradlew generateJooqClasses)`,
    `git init --quiet && git add --all && git -c user.name=t -c user.email=t@example.com commit --quiet --message start`,
  ].join('\n')
}

test('the generation steps are the ones regenerating with the task or naming the folder it writes', () => {
  // Given a root's commands: a build, the regeneration, a comparison of the folder, and a test run
  const commands = [['./gradlew', 'build'], ['./gradlew', 'generateJooqClasses'], ['sh', '-c', 'git diff --exit-code -- "$0"', 'src/generated/jooq'], ['./gradlew', 'test']]

  // When the generation steps are picked out
  const steps = generationSteps(commands, MIGRATION)

  // Then they are the regeneration and the comparison, in order
  assert.deepEqual(steps, [commands[1], commands[2]])
})

test('the OpenAPI document\'s generation steps are the test run itself and those naming the document, not every command with test in it', () => {
  // Given a root's commands: a build, the test run writing the document, one test class, the check's regeneration naming the document, the comparison, and the test run as a toolchain wraps it
  const commands = [['./gradlew', 'build'], ['./gradlew', 'test'], ['./gradlew', 'test', '--tests', '*.NoteTest'], ['sh', '-c', './gradlew test || exit', 'openapi.json'], ['sh', '-c', 'git diff --exit-code -- "$0"', 'openapi.json'], ['mise', 'exec', '--', './gradlew', 'test']]

  // When the generation steps for the document are picked out
  const steps = generationSteps(commands, { generate: ['./gradlew', 'test'], generated: 'openapi.json' })

  // Then they are the full test run, the regeneration, the comparison and the wrapped run, in order
  assert.deepEqual(steps, [commands[1], commands[3], commands[4], commands[5]])
})

test('a versioned migration goes in the folder before the first wildcard of the pack\'s migration glob', () => {
  // Given packs keeping migrations under a glob, and one keeping none
  // When each one's migration folder is read
  // Then it is the glob's literal folder, and none for the pack without
  assert.equal(migrationDir({ migrations: { files: ['src/main/resources/db/migration/**/V*'] } }), 'src/main/resources/db/migration')
  assert.equal(migrationDir({}), null)
})

test('the scaffold\'s migration takes the version after the newest one the root has, in a subfolder too', () => {
  // Given kotlin-spring's migration versions, and folders with no migration, with V1 and V1_1, with V2 beside a repeatable one, and with V4 in a subfolder
  const pack = { migrations: { version: (name) => /^V(\d+(?:[._]\d+)*)__/.exec(name)?.[1].replace(/_/g, '.') ?? null } }
  const folders = [[], ['V1__api_key.sql', 'V1_1__index.sql'], ['R__seed.sql', 'V2__x.sql', 'README.md'], ['V1__a.sql', 'billing/V4__invoice.sql']].map((files) => {
    const dir = tempDir('migrations-')
    for (const file of files) {
      mkdirSync(join(dir, file, '..'), { recursive: true })
      writeFileSync(join(dir, file), '')
    }
    return dir
  })

  // When the next migration is named for each
  const names = folders.map((dir) => nextMigration(pack, dir))

  // Then it is one past the newest's first part wherever it sits, never reusing a version
  assert.deepEqual(names, ['V1__note.sql', 'V2__note.sql', 'V3__note.sql', 'V5__note.sql'])
})

test('a migration whose classes regenerate differently in a fresh clone fails the job at the step that compares them', () => {
  // Given a root whose generated class carries its folder's path, as jOOQ's configuration hash did on SQLite: the same in one checkout, not in another
  const wizard = jooqWizard('$(pwd)')

  // When it is checked with a first migration
  const result = checkWith(['kotlin-spring'], wizard, [], { migration: MIGRATION, setup: SETUP_CLEAN })

  // Then the job fails in the clone, at a step comparing the generated folder
  assert.match(result.stdout, /^::error title=kotlin-spring: kotlin-spring in api, cloned::.*src\/generated\/jooq failed$/m, result.stdout + result.stderr)
})

test('a migration whose classes regenerate the same in a fresh clone passes the clone\'s steps, and the migration and its classes are committed', () => {
  // Given a root whose generated class is the same on every run
  const wizard = jooqWizard('stable')

  // When it is checked with a first migration
  const result = checkWith(['kotlin-spring'], wizard, [], { migration: MIGRATION, setup: SETUP_CLEAN })

  // Then the migration is committed with no git identity configured, no step in the clone fails, and the clone ran the regeneration
  assert.doesNotMatch(result.stdout, /::error title=kotlin-spring: (?:the migration|the clone|kotlin-spring in api)/, result.stdout + result.stderr)
  assert.match(result.stdout, /▶ kotlin-spring in api, cloned: .*generateJooqClasses/)
})

test('a root whose steps generate nothing gets no migration: kotlin-spring on MongoDB, or with no database', () => {
  // Given the jOOQ root in api beside a kotlin-spring root on MongoDB and one with no database, each with a migration folder
  const wizard = jooqWizard('stable', {
    others: { mongo: 'dependencies { implementation("org.springframework.boot:spring-boot-starter-data-mongodb") }', plain: 'plugins { id("org.springframework.boot") }' },
  })

  // When it is checked with a migration
  const result = checkWith(['kotlin-spring'], wizard, [], { migration: MIGRATION, setup: SETUP_CLEAN })

  // Then only api gets the migration and regenerates, and neither other root does
  assert.doesNotMatch(result.stdout, /::error title=kotlin-spring: (?:the migration|the clone|kotlin-spring in)/, result.stdout + result.stderr)
  assert.match(result.stdout, /▶ kotlin-spring in api: \.\/gradlew generateJooqClasses/)
  for (const root of ['mongo', 'plain']) {
    assert.doesNotMatch(result.stdout, new RegExp(`▶ kotlin-spring in ${root}(?:, cloned)?: .*generateJooqClasses`))
    assert.deepEqual(readdirSync(join(result.project, root, 'src/main/resources/db/migration')), [])
  }
})

test('a breach the project\'s own check refuses passes the job and is taken back, and one it lets through, or refuses for another reason, fails it', () => {
  // Given a root whose check refuses a breach.txt, naming the rule, with a file of its own, and a wizard-made commit
  const wizard = `${jooqWizard('stable')}\ncat > api/check <<'EOF'\n#!/bin/sh\n[ -n "$(git rev-parse origin/main)" ] && [ -f kept.txt ] && [ ! -f breach.txt ] || { echo 'the rule'; exit 1; }\nEOF\nchmod +x api/check\necho mine > api/kept.txt`
  const breach = { pack: 'kotlin-spring', what: 'a breach', files: { 'breach.txt': 'x' }, run: ['./check'], expect: ['the rule'] }
  const cases = [[breach, { ...breach, files: { 'kept.txt': null } }], [{ ...breach, files: { 'fine.txt': 'x' } }], [{ ...breach, expect: ['another rule'] }], [{ ...breach, pack: 'react' }]]

  // When each is checked
  const [refused, passed, other, noRoot] = cases.map((each) => checkWith(['kotlin-spring'], wizard, [], { refused: each, setup: SETUP_CLEAN }))

  // Then the refused ones pass, leaving the root as it was, and the rest fail the job, each saying why
  assert.equal(refused.status, 0, refused.stdout + refused.stderr)
  assert.ok(!existsSync(join(refused.project, 'api/breach.txt')))
  assert.equal(readFileSync(join(refused.project, 'api/kept.txt'), 'utf8'), 'mine\n')
  assert.match(passed.stdout, /^::error .*given a breach::\.\/check passed, so nothing refuses it$/m)
  assert.match(other.stdout, /^::error .*given a breach::\.\/check failed without naming another rule$/m)
  assert.match(noRoot.stdout, /^::error .*::no react root to try it in$/m)
})

test('a proof whose test fails without the line it pins passes the job while the app\'s port is held, and one that proves nothing fails it with the run\'s log', () => {
  // Given a root whose one-test command needs the port something else's, and passes while the total is 3
  const port = 23987
  const runner = `import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
const free = await new Promise((done) => { const server = createServer().once('error', () => done(false)).listen(${port}, '127.0.0.1', () => server.close(() => done(true))) })
const failed = free || !readFileSync('total.mjs', 'utf8').includes('= 3')
console.log(free ? 'nothing holds the port' : 'the port is held')
writeFileSync(process.argv[3], '<testsuite name="cart"><testcase name="adds up">' + (failed ? '<failure/>' : '') + '</testcase></testsuite>')
process.exit(failed ? 1 : 0)`
  const config = "export default { stacks: { react: { roots: ['web'], check: [['true']], test: ['node', 'runner.mjs', '{test}', '{report}'] } } }"
  const wizard = [
    `mkdir -p .claude web && echo '{"name":"shop"}' > web/package.json`,
    `printf 'export const total = 3\\nexport const other = 1\\n' > web/total.mjs`,
    `cat > web/runner.mjs <<'EOF'\n${runner}\nEOF`,
    `echo "${config}" > .claude/skrymer-ai.config.mjs`,
    `git init --quiet && git add --all && git -c user.name=t -c user.email=t@example.com commit --quiet --message start`,
  ].join('\n')
  const proof = { file: 'web/total.mjs', find: 'total = 3', replace: 'total = 4', test: 'adds up' }

  // When a line the test pins is proved, and one it doesn't
  const [pinned, blind] = [proof, { ...proof, find: 'other = 1', replace: 'other = 2' }].map((each) => checkWith(['react'], wizard, [], { proof: each, setup: SETUP_CLEAN, asked: { ...ASKED.react, port: String(port) } }))

  // Then the first passes, and the second fails the job, naming the test, its run's log printed
  assert.equal(pinned.status, 0, pinned.stdout + pinned.stderr)
  assert.match(pinned.stdout, /^red: "adds up" fails against the mutant\.$/m)
  assert.equal(blind.status, 1)
  assert.match(blind.stdout, /^::error title=react: the proof of "adds up"::STOP: "adds up" passes with the mutation applied/m)
  assert.match(blind.stdout, /^the port is held$/m)
})

test('setup\'s check runs on the scaffold as the wizard left it, before the migration is added', () => {
  // Given a root generating jOOQ
  const wizard = jooqWizard('stable')

  // When it is checked with a migration
  const result = checkWith(['kotlin-spring'], wizard, [], { migration: MIGRATION, setup: SETUP_CLEAN })

  // Then setup's check runs before the migration's generation, and again once it is committed
  const lines = result.stdout.split('\n')
  const setup = lines.flatMap((line, i) => (line.startsWith('▶ setup.mjs check') ? [i] : []))
  const generation = lines.findIndex((line) => line.startsWith('▶ kotlin-spring in api: ./gradlew generateJooqClasses'))
  assert.equal(setup.length, 2, result.stdout)
  assert.ok(setup[0] < generation && generation < setup[1], result.stdout)
})

test('the migration\'s commit holds only the migration and the generated classes, not what else the tree holds', () => {
  // Given a root generating jOOQ, and a file the wizard left uncommitted beside it
  const wizard = `${jooqWizard('stable')}\necho stray > api/stray.txt`

  // When it is checked with a migration
  const result = checkWith(['kotlin-spring'], wizard, [], { migration: MIGRATION, setup: SETUP_CLEAN })

  // Then the commit holds the migration and the class, and the stray file stays untracked
  const shown = spawnSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: result.project, encoding: 'utf8' }).stdout.trim().split('\n')
  assert.deepEqual(shown.sort(), ['api/src/generated/jooq/Note.kt', 'api/src/main/resources/db/migration/V2__note.sql'], result.stdout + result.stderr)
  assert.ok(existsSync(join(result.project, 'api/stray.txt')))
})

test('a fresh scaffold setup\'s check finds drift in fails the job before any migration is added', () => {
  // Given a root generating jOOQ, and setup's check reporting a file setup would create
  const setup = "console.log('- CLAUDE.md: setup would create it.')\nprocess.exitCode = 1\n"

  // When it is checked with a migration
  const result = checkWith(['kotlin-spring'], jooqWizard('stable'), [], { migration: MIGRATION, setup })

  // Then the job fails at setup's check, and no migration is generated
  assert.match(result.stdout, /^::error title=kotlin-spring: setup check::CLAUDE\.md: setup would create it\.$/m, result.stdout)
  assert.doesNotMatch(result.stdout, /▶ kotlin-spring in api: \.\/gradlew generateJooqClasses/)
})

/** The scaffold file's endpoint: a controller serving one path, which the regenerated OpenAPI document must describe. */
const ENDPOINT = {
  file: 'src/main/kotlin/dev/skrymer/shop/note/NoteController.kt',
  content: '@RestController\nclass NoteController {\n    @GetMapping("/api/notes")\n    fun notes() = listOf<String>()\n}',
  expect: '/api/notes',
}

/**
 * A wizard leaving a committed kotlin-spring root in api whose build writes the OpenAPI document, and a
 * gradlew standing in for Gradle: its test run, and its build, which runs the tests, write openapi.json naming each path a main source
 * maps, unless [ignores] it, with [stamp], a shell word. Its build passes.
 */
const openApiWizard = (stamp, { ignores = false } = {}) => {
  const paths = ignores ? 'true' : `grep -rhoE 'Mapping\\("[^"]+"' src/main 2>/dev/null | sed -E 's/.*"(.*)"/\\1/' | sort`
  const gradlew = `#!/bin/sh
[ "$1" = test ] || [ "$1" = build ] || exit 0
{ echo "stamp ${stamp}"; ${paths}; } > openapi.json`
  const config = `export default { stacks: { 'kotlin-spring': { roots: ['api'] } } }`
  return [
    `mkdir -p .claude api/src/main/kotlin`,
    `echo "${config}" > .claude/skrymer-ai.config.mjs`,
    `printf 'tasks.test {\\n\\tsystemProperty("openapi.document", "openapi.json")\\n}\\n' > api/build.gradle.kts`,
    `cat > api/gradlew <<'EOF'\n${gradlew}\nEOF`,
    `chmod +x api/gradlew`,
    `(cd api && ./gradlew test)`,
    `git init --quiet && git add --all && git -c user.name=t -c user.email=t@example.com commit --quiet --message start`,
  ].join('\n')
}

test('a new endpoint regenerates the OpenAPI document, which describes it, and the controller and the document are committed and pass in a fresh clone', () => {
  // Given a root whose document is the same on every run
  const wizard = openApiWizard('stable')

  // When it is checked with an endpoint
  const result = checkWith(['kotlin-spring'], wizard, [], { endpoint: ENDPOINT, setup: SETUP_CLEAN })

  // Then nothing fails, the commit holds the controller and the document alone, the document names the path, and the clone ran the comparison
  assert.doesNotMatch(result.stdout, /::error title=/, result.stdout + result.stderr)
  const shown = spawnSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: result.project, encoding: 'utf8' }).stdout.trim().split('\n')
  assert.deepEqual(shown.sort(), ['api/openapi.json', `api/${ENDPOINT.file}`])
  assert.match(readFileSync(join(result.project, 'api/openapi.json'), 'utf8'), /\/api\/notes/)
  assert.match(result.stdout, /▶ kotlin-spring in api, cloned: .*openapi\.json/)
})

test('a document that regenerates differently in a fresh clone fails the job at the step comparing it', () => {
  // Given a root whose document carries its folder's path
  const wizard = openApiWizard('$(pwd)')

  // When it is checked with an endpoint
  const result = checkWith(['kotlin-spring'], wizard, [], { endpoint: ENDPOINT, setup: SETUP_CLEAN })

  // Then the job fails in the clone, at a step naming the document
  assert.match(result.stdout, /^::error title=kotlin-spring: kotlin-spring in api, cloned::.*openapi\.json failed$/m, result.stdout + result.stderr)
})

test('a document the regeneration leaves without the new endpoint fails the job, naming the path it lacks', () => {
  // Given a root whose document never describes the controllers
  const wizard = openApiWizard('stable', { ignores: true })

  // When it is checked with an endpoint
  const result = checkWith(['kotlin-spring'], wizard, [], { endpoint: ENDPOINT, setup: SETUP_CLEAN })

  // Then the job fails at the endpoint, naming the path missing from the document
  assert.match(result.stdout, /^::error title=kotlin-spring: kotlin-spring in api::openapi\.json does not describe \/api\/notes$/m, result.stdout + result.stderr)
})

test('an endpoint with no root documenting its API fails the job rather than passing untested', () => {
  // Given a root generating jOOQ, whose build writes no OpenAPI document
  const wizard = jooqWizard('stable')

  // When it is checked with an endpoint
  const result = checkWith(['kotlin-spring'], wizard, [], { endpoint: ENDPOINT, setup: SETUP_CLEAN })

  // Then the job fails, saying no root documents a REST API
  assert.match(result.stdout, /^::error title=kotlin-spring: the endpoint::no root writes an OpenAPI document$/m, result.stdout + result.stderr)
})

/**
 * A folder holding a pnpm standing in for the frontend's: its `generate:api` writes the client as the
 * document beside it, at api/openapi.json, says, or `broken` when [breaks].
 */
function clientGenerator({ breaks = false } = {}) {
  const bin = tempDir('pnpm-')
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh
[ "$1" = generate:api ] || exit 0
mkdir -p src/api/generated
${breaks ? 'echo broken > src/api/generated/client.gen.ts' : 'cp ../api/openapi.json src/api/generated/client.gen.ts'}
`, { mode: 0o755 })
  return bin
}

/**
 * openApiWizard's, with a react root in web generating its API client from api/openapi.json, generated
 * once, whose check passes only while the client is the one the document generates, as a type check
 * and tests fail on a client the code doesn't match.
 */
const clientWizard = ({ output = 'src/api/generated' } = {}) => {
  const config = `export default { stacks: { 'kotlin-spring': { roots: ['api'] }, react: { roots: ['web'], check: [['sh', '-c', 'cmp src/api/generated/client.gen.ts ../api/openapi.json']] } } }`
  const web = [
    `mkdir -p web`,
    `printf '%s\\n' 'export default { input: "../api/openapi.json", output: "${output}" }' > web/openapi-ts.config.mjs`,
    `printf '%s\\n' '{ "packageManager": "pnpm@11.0.0", "scripts": { "generate:api": "openapi-ts" }, "dependencies": { "react": "^19.0.0" } }' > web/package.json`,
    `(cd web && pnpm generate:api)`,
  ]
  return openApiWizard('stable')
    .replace(/^echo ".*" > \.claude\/skrymer-ai\.config\.mjs$/m, `echo "${config}" > .claude/skrymer-ai.config.mjs`)
    .replace(/^git init/m, `${web.join('\n')}\ngit init`)
}

test('a new endpoint regenerates the frontend\'s client from the new document, which the frontend\'s check then runs on, and the client is committed with it', () => {
  // Given a backend writing the OpenAPI document and a frontend generating its client from it
  const wizard = clientWizard()

  // When it is checked with an endpoint
  const result = checkWith(['react', 'kotlin-spring'], wizard, [], { endpoint: ENDPOINT, setup: SETUP_CLEAN, bin: clientGenerator() })

  // Then nothing fails, the frontend's check ran after the client was regenerated from the new document, and the commit holds the client too
  assert.doesNotMatch(result.stdout, /::error title=/, result.stdout + result.stderr)
  const after = result.stdout.slice(result.stdout.indexOf('▶ kotlin-spring in api: ./gradlew'))
  assert.match(after, /▶ react in web: pnpm generate:api\n[^]*▶ react in web: sh -c cmp src\/api\/generated\/client\.gen\.ts \.\.\/api\/openapi\.json\n/)
  const shown = spawnSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: result.project, encoding: 'utf8' }).stdout.trim().split('\n')
  assert.deepEqual(shown.sort(), ['api/openapi.json', `api/${ENDPOINT.file}`, 'web/src/api/generated/client.gen.ts'])
  assert.match(readFileSync(join(result.project, 'web/src/api/generated/client.gen.ts'), 'utf8'), /\/api\/notes/)
  // And the fresh clone installs the frontend through a shell, its CI step's line as given, then regenerates its client from the committed document, comparing it with the commit, as CI does
  const cloned = result.stdout.split('\n').filter((line) => line.startsWith('▶ react in web, cloned: '))
  assert.equal(cloned[0], '▶ react in web, cloned: sh -c pnpm install')
  assert.ok(cloned.includes('▶ react in web, cloned: pnpm generate:api'), result.stdout)
  assert.ok(cloned.some((line) => /git diff --exit-code[^]*src\/api\/generated$/.test(line)), result.stdout)
})

for (const [output, named] of [['../shared/api', '../shared/api'], ['..', '..'], ['src/../..', '..'], ['.', '.']]) {
  test(`a frontend whose client config writes to ${output}, outside or onto its root, fails the job rather than commit a path beside it`, () => {
    // Given a frontend generating its client outside its root
    const wizard = clientWizard({ output })

    // When it is checked with an endpoint
    const result = checkWith(['react', 'kotlin-spring'], wizard, [], { endpoint: ENDPOINT, setup: SETUP_CLEAN, bin: clientGenerator() })

    // Then the job fails at the frontend, naming the output, as the config reader resolves it, that isn't a folder inside its root
    assert.ok(result.stdout.split('\n').includes(`::error title=react + kotlin-spring: react in web::the API client's output, ${named}, is no folder inside the root`), result.stdout + result.stderr)
  })
}

test('a frontend whose check fails on the client the new document generates fails the job, naming its root', () => {
  // Given a frontend whose client the new document's regeneration breaks
  const wizard = clientWizard()

  // When it is checked with an endpoint, the generator breaking only once the wizard is done
  const result = checkWith(['react', 'kotlin-spring'], `PATH="${clientGenerator()}:$PATH"\n${wizard}`, [], { endpoint: ENDPOINT, setup: SETUP_CLEAN, bin: clientGenerator({ breaks: true }) })

  // Then the job fails at the frontend's check, after the endpoint's regeneration
  assert.match(result.stdout, /^::error title=react \+ kotlin-spring: react in web::sh -c cmp src\/api\/generated\/client\.gen\.ts \.\.\/api\/openapi\.json failed$/m, result.stdout + result.stderr)
})

/**
 * A wizard leaving a committed kotlin-spring root in api whose build generates jOOQ and writes the
 * OpenAPI document, as the wizard's on PostgreSQL does, with a gradlew standing in for Gradle that
 * does what jooqWizard's and openApiWizard's do, each the same on every run.
 */
const bothWizard = () => {
  const gradlew = `#!/bin/sh
case "$1" in
generateJooqClasses)
  rm -rf src/generated/jooq
  ls src/main/resources/db/migration/V* >/dev/null 2>&1 || exit 0
  mkdir -p src/generated/jooq && ls src/main/resources/db/migration > src/generated/jooq/Note.kt ;;
test|build) grep -rhoE 'Mapping\\("[^"]+"' src/main 2>/dev/null | sed -E 's/.*"(.*)"/\\1/' | sort > openapi.json ;;
esac`
  return [
    `mkdir -p .claude api/src/main/resources/db/migration api/src/main/kotlin`,
    `echo "export default { stacks: { 'kotlin-spring': { roots: ['api'] } } }" > .claude/skrymer-ai.config.mjs`,
    `printf 'plugins {\\n\\tid("dev.monosoul.jooq-docker")\\n}\\ntasks.test {\\n\\tsystemProperty("openapi.document", "openapi.json")\\n}\\n' > api/build.gradle.kts`,
    `cat > api/gradlew <<'EOF'\n${gradlew}\nEOF`,
    `chmod +x api/gradlew`,
    `(cd api && ./gradlew test)`,
    `git init --quiet && git add --all && git -c user.name=t -c user.email=t@example.com commit --quiet --message start`,
  ].join('\n')
}

test('a migration and an endpoint are committed together and pass one fresh clone, each regeneration run there once', () => {
  // Given a root that generates jOOQ and writes the OpenAPI document
  const wizard = bothWizard()

  // When it is checked with a migration and an endpoint
  const result = checkWith(['kotlin-spring'], wizard, [], { migration: MIGRATION, endpoint: ENDPOINT, setup: SETUP_CLEAN })

  // Then nothing fails, one commit holds the migration, its classes, the controller and the document, and the clone ran the check's jOOQ step then its build, once each
  assert.doesNotMatch(result.stdout, /::error title=/, result.stdout + result.stderr)
  const log = spawnSync('git', ['log', '--format=%s'], { cwd: result.project, encoding: 'utf8' }).stdout.trim().split('\n')
  assert.equal(log.length, 2, log.join('\n'))
  const shown = spawnSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: result.project, encoding: 'utf8' }).stdout.trim().split('\n')
  assert.deepEqual(shown.sort(), ['api/openapi.json', 'api/src/generated/jooq/Note.kt', `api/${ENDPOINT.file}`, 'api/src/main/resources/db/migration/V1__note.sql'].sort())
  const cloned = result.stdout.split('\n').filter((line) => line.startsWith('▶ kotlin-spring in api, cloned: '))
  assert.equal(cloned.length, 4, result.stdout)
  assert.match(cloned[0], /generateJooqClasses[^\n]*src\/generated\/jooq$/)
  assert.match(cloned[1], /\.\/gradlew build[^\n]*openapi\.json$/)
  // And then CI's steps after the pack's check, which regenerated both, comparing each output with the commit and regenerating neither again
  assert.deepEqual(cloned.slice(2).map((line) => line.split(': ').at(-1).split(' ').at(-1)), ['src/generated/jooq', 'openapi.json'])
})

test('the walk finds a button by its name in a snapshot, and a window by its URL in the tab list', () => {
  // Given a snapshot with a disabled button beside another, and two tabs
  const snapshot = '- generic [ref=e8]:\n  - button "Generate" [ref=e9]\n  - button "Copy" [disabled] [ref=e10]'
  const tabs = '- 0: [vite-app](app://app/)\n- 1: (current) [shop: API key](app://api-key/)'

  // When each is looked up
  // Then the refs and the index are found, and what isn't there is null
  assert.deepEqual([buttonRef(snapshot, 'Generate'), buttonRef(snapshot, 'Copy'), buttonRef(snapshot, 'Regenerate')], ['e9', 'e10', null])
  assert.deepEqual([tabIndex(tabs, 'app://api-key/'), tabIndex(tabs, 'app://failure/')], ['1', null])
})

/**
 * Stand-ins for the desktop verify engine and playwright-cli in a fresh folder, each logging its
 * arguments to `walk.log`: open prints the command that drives the app (or fails under OPEN_FAIL),
 * csp fails under CSP_FAIL, result check prints what gh says; playwright-cli prints two tabs and a
 * snapshot with the main window's greeting, unless under NO_GREETING, and both buttons, and writes the
 * screenshot it is asked for. Under SLOW, as a real window
 * opens and a key generates, the first tab list lacks the API key window and Regenerate shows only on
 * the second snapshot after Generate's click.
 */
function walkStandIns() {
  const dir = tempDir('walk-')
  const log = join(dir, 'walk.log')
  writeFileSync(join(dir, 'cli.mjs'), `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(log)}, 'cli ' + args.join(' ') + '\\n')
const count = (name) => { const file = ${JSON.stringify(dir)} + '/' + name; const n = existsSync(file) ? Number(readFileSync(file, 'utf8')) + 1 : 1; writeFileSync(file, String(n)); return n }
const slow = !!process.env.SLOW
if (args.includes('tab-list')) console.log(slow && count('tabs') === 1 ? '- 0: [vite-app](app://app/)' : '- 0: [vite-app](app://app/)\\n- 1: [shop: API key](app://api-key/)')
const greeting = process.env.NO_GREETING ? '' : '- status [ref=e4]: Hello, world!\\n'
if (args.includes('snapshot')) console.log(greeting + (slow && count('snapshots') < 3 ? '- button "Generate" [ref=e9]' : '- button "Generate" [ref=e9]\\n- button "Regenerate" [ref=e11]'))
const shot = args.find((arg) => arg.startsWith('--filename='))
if (shot) writeFileSync(shot.slice(11), 'png')
`)
  writeFileSync(join(dir, 'verify.mjs'), `
import { appendFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(log)}, 'verify ' + args.join(' ') + '\\n')
if (args.join(' ') === 'app open' && process.env.OPEN_FAIL) { console.log('STOP: building the app failed'); process.exit(1) }
if (args.join(' ') === 'app open') console.log('window 1280x800: NO_UPDATE_NOTIFIER=1 node ${join(dir, 'cli.mjs')} -s=verify-abc-app <command>')
if (args.join(' ') === 'app csp' && process.env.CSP_FAIL) { console.log("1 Content Security Policy violation since launch:\\n  app://app/: Refused to apply inline style"); process.exit(1) }
if (args[1] === 'check') appendFileSync(${JSON.stringify(log)}, 'gh ' + spawnSync('gh', [], { encoding: 'utf8' }).stdout)
`)
  return { dir, log }
}

test('the walk opens the app, clicks the menu item and each button in its window, screenshots it, checks CSP, records and checks the AC, and closes', async () => {
  // Given the stand-ins
  const { dir, log } = walkStandIns()
  process.env.SKRYMER_AI_DESKTOP_VERIFY = join(dir, 'verify.mjs')

  // When the API key window is walked
  const failures = await walkApp({ issue: 1, menu: 'api-key', window: 'app://api-key/', clicks: ['Generate', 'Regenerate'] }, dir, ['desktop'])
  delete process.env.SKRYMER_AI_DESKTOP_VERIFY

  // Then it passed, each step in order, the AC recorded with the screenshot and checked against gh's one AC
  assert.deepEqual(failures, [])
  const steps = readFileSync(log, 'utf8').trim().split('\n').map((line) => line.replace(/(--filename=|--screenshot )\S*walk\.png/, '$1<shot>'))
  assert.deepEqual(steps, [
    'verify app open',
    'verify app menu api-key',
    'cli -s=verify-abc-app tab-list',
    'cli -s=verify-abc-app tab-select 1',
    'cli -s=verify-abc-app snapshot',
    'cli -s=verify-abc-app click e9',
    'cli -s=verify-abc-app snapshot',
    'cli -s=verify-abc-app click e11',
    'cli -s=verify-abc-app screenshot --filename=<shot>',
    'verify app csp',
    'verify result head 1',
    'verify result record AC-1.1 window pass --screenshot <shot>',
    'verify result check 1',
    'gh ## Acceptance criteria',
    '- [ ] Generate, then Regenerate in app://api-key/',
    'verify app close',
  ])
})

test('the walk first sees each text it is given in its window, as the starter screen shows the backend\'s greeting', async () => {
  // Given the stand-ins, whose main window shows the greeting
  const { dir, log } = walkStandIns()
  process.env.SKRYMER_AI_DESKTOP_VERIFY = join(dir, 'verify.mjs')

  // When the walk is asked to see the greeting in the main window before the API key window
  const failures = await walkApp({ issue: 1, sees: [{ window: 'app://app/', text: 'Hello, world!' }], menu: 'api-key', window: 'app://api-key/', clicks: ['Generate'] }, dir, ['desktop'])
  delete process.env.SKRYMER_AI_DESKTOP_VERIFY

  // Then it passed, having selected the main window and snapshotted it before the menu
  assert.deepEqual(failures, [])
  const steps = readFileSync(log, 'utf8').trim().split('\n')
  assert.deepEqual(steps.slice(0, 5), ['verify app open', 'cli -s=verify-abc-app tab-list', 'cli -s=verify-abc-app tab-select 0', 'cli -s=verify-abc-app snapshot', 'verify app menu api-key'])
})

test('a text the walk never sees in its window fails the walk, naming both, and the app is still closed', async () => {
  // Given the stand-ins, whose main window never shows the greeting, and a short wait
  const { dir, log } = walkStandIns()
  Object.assign(process.env, { SKRYMER_AI_DESKTOP_VERIFY: join(dir, 'verify.mjs'), NO_GREETING: '1', SKRYMER_AI_WALK_WAIT_MS: '600' })

  // When the walk is asked to see the greeting
  const failures = await walkApp({ issue: 1, sees: [{ window: 'app://app/', text: 'Hello, world!' }], menu: 'api-key', window: 'app://api-key/', clicks: ['Generate'] }, dir, ['desktop'])
  for (const name of ['SKRYMER_AI_DESKTOP_VERIFY', 'NO_GREETING', 'SKRYMER_AI_WALK_WAIT_MS']) delete process.env[name]

  // Then it failed at the snapshot, naming the text and the window, opened no menu, and closed the app
  assert.deepEqual(failures, ['::error title=desktop: the walk: snapshot::"Hello, world!" never showed in app://app/'])
  const steps = readFileSync(log, 'utf8').trim().split('\n')
  assert.ok(!steps.some((line) => line.startsWith('verify app menu')))
  assert.equal(steps.at(-1), 'verify app close')
})

test('a Content Security Policy violation fails the walk, naming it, and the app is still closed', async () => {
  // Given the stand-ins, with a violation since launch
  const { dir, log } = walkStandIns()
  process.env.SKRYMER_AI_DESKTOP_VERIFY = join(dir, 'verify.mjs')
  process.env.CSP_FAIL = '1'

  // When the walk runs
  const failures = await walkApp({ issue: 1, menu: 'api-key', window: 'app://api-key/', clicks: ['Generate'] }, dir, ['desktop'])
  delete process.env.SKRYMER_AI_DESKTOP_VERIFY
  delete process.env.CSP_FAIL

  // Then it failed at csp with the violation, recorded nothing, and closed the app
  assert.equal(failures.length, 1)
  assert.match(failures[0], /^::error title=desktop: the walk: csp::1 Content Security Policy violation since launch: {3}app:\/\/app\/: Refused to apply inline style$/)
  const steps = readFileSync(log, 'utf8').trim().split('\n')
  assert.ok(!steps.some((line) => line.startsWith('verify result')))
  assert.equal(steps.at(-1), 'verify app close')
})

test('the walk waits for a window to open and a button to show, as the app takes its time', async () => {
  // Given the stand-ins, slow to show the API key window and its Regenerate button
  const { dir, log } = walkStandIns()
  process.env.SKRYMER_AI_DESKTOP_VERIFY = join(dir, 'verify.mjs')
  process.env.SLOW = '1'

  // When the walk runs
  const failures = await walkApp({ issue: 1, menu: 'api-key', window: 'app://api-key/', clicks: ['Generate', 'Regenerate'] }, dir, ['desktop'])
  delete process.env.SKRYMER_AI_DESKTOP_VERIFY
  delete process.env.SLOW

  // Then it passed, having asked again for the tabs and the snapshot
  assert.deepEqual(failures, [])
  const steps = readFileSync(log, 'utf8').trim().split('\n')
  assert.equal(steps.filter((line) => line.endsWith('tab-list')).length, 2)
  assert.ok(steps.includes('cli -s=verify-abc-app click e11'))
})

test('a walk whose app does not open fails at open and leaves no scratch folder behind', async () => {
  // Given the stand-ins, whose open fails, and a temp folder of the test's own
  const { dir } = walkStandIns()
  const tmp = tempDir('walk-tmp-')
  const before = process.env.TMPDIR
  process.env.SKRYMER_AI_DESKTOP_VERIFY = join(dir, 'verify.mjs')
  process.env.OPEN_FAIL = '1'
  process.env.TMPDIR = tmp

  // When the walk runs
  const failures = await walkApp({ issue: 1, menu: 'api-key', window: 'app://api-key/', clicks: ['Generate'] }, dir, ['desktop'])
  delete process.env.SKRYMER_AI_DESKTOP_VERIFY
  delete process.env.OPEN_FAIL
  if (before === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = before

  // Then it failed at open, and the temp folder is as empty as it began
  assert.match(failures[0], /^::error title=desktop: the walk: open::STOP: building the app failed$/)
  assert.deepEqual(readdirSync(tmp), [])
})

test('a scaffold whose check reaches Vite\'s default port fails, naming it, since another project\'s dev server may hold it', () => {
  // Given a wizard that leaves a project whose React check fetches a port of localhost: Vite's default, and one of its own
  const wizardOn = (port) => {
    const script = `await fetch('http://localhost:${port}').catch(() => {})`
    return `mkdir -p .claude web && echo '{"name":"shop"}' > web/package.json && printf '%s' ${JSON.stringify(script)} > web/check.mjs && echo "export default { stacks: { react: { roots: ['web'], check: [['node', 'check.mjs']] } } }" > .claude/skrymer-ai.config.mjs`
  }
  const setup = 'process.exit(0)\n'

  // When each is checked
  const [shared, own] = [5173, 24321].map((port) => checkWith(['react'], wizardOn(port), ['react'], { setup }))

  // Then only the one that reached the shared port fails for it
  assert.match(shared.stdout, /^::error title=react: the dev port::something connected to localhost:5173.*GET \/ from node$/m)
  assert.equal(shared.status, 1)
  assert.doesNotMatch(own.stdout, /the dev port/)
})

test("the scaffold's named latency test is run with the pack's own test command", () => {
  // Given the breach that runs one performance-tagged test by its name
  const { refused } = JSON.parse(readFileSync(join(import.meta.dirname, 'scaffolds', 'spring-postgres.json'), 'utf8'))
  const { files, run } = refused.find(({ what }) => what.includes('run by its name'))

  // When the pack's command is filled with that name
  const command = kotlinSpring.test.map((word) => word.replace('{test}', run.at(-1)))

  // Then it is the command the scaffold runs, on a test that carries the tag
  assert.deepEqual(run, command)
  assert.match(Object.values(files).join(''), /@Tag\("performance"\)/)
})

test("the desktop scaffold's proof changes a line the wizard writes once, and names a test of its end-to-end specs", async () => {
  // Given the desktop scaffold's answers and its proof
  const { answers, proof } = JSON.parse(readFileSync(join(import.meta.dirname, 'scaffolds', 'desktop.json'), 'utf8'))

  // When the app the wizard writes for them is read
  const starters = await releaseStarters(PLUGIN_ROOT, answers)

  // Then the line is there once, and the test is in the shell's specs
  assert.equal(starters.get(proof.file).split(proof.find).length, 2)
  assert.ok(declares(starters.get('desktop/e2e/app.spec.ts'), proof.test))
})
