import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../plugins/core/scripts/temp-dir.mjs'
import { annotation, failedStep, generationSteps, imageBuilds, migrationDir, nextMigration, setupProblems } from './check-scaffold.mjs'

const SCRIPT = fileURLToPath(new URL('./check-scaffold.mjs', import.meta.url))

/**
 * Runs the script on answers naming [stacks], expecting [checks], with [wizard], a shell script
 * standing in for skrymer-ai, under CI when [ci], adding [migration] and [endpoint] when given, and with [setup],
 * a module standing in for setup.mjs, when given; the result carries the project's folder.
 */
function checkWith(stacks, wizard, checks = [], { ci = false, migration, endpoint, setup } = {}) {
  const dir = tempDir('check-scaffold-')
  const fake = join(dir, 'wizard')
  writeFileSync(fake, `#!/bin/sh\n${wizard}\n`)
  chmodSync(fake, 0o755)
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ answers: { name: 'shop', stacks }, checks, ...(migration && { migration }), ...(endpoint && { endpoint }) }))
  const project = join(dir, 'project')
  spawnSync('mkdir', [project])
  // No global or system git config, as on a runner that set no identity.
  writeFileSync(join(dir, 'gitconfig'), '')
  const env = { ...process.env, SKRYMER_AI_WIZARD: fake, GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }
  delete env.CI
  if (ci) env.CI = 'true'
  if (setup) {
    writeFileSync(join(dir, 'setup.mjs'), setup)
    env.SKRYMER_AI_SETUP = join(dir, 'setup.mjs')
  }
  return { ...spawnSync('node', [SCRIPT, join(dir, 'a.json'), project], { encoding: 'utf8', env }), project }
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
  // Given a wizard leaving a desktop shell whose checks pass, though it has no script to build the installers its steps after the check run
  const config = `export default { stacks: { desktop: { roots: ['app'], check: [['true']] } } }`
  const wizard = `mkdir -p .claude app && echo '{"name":"shop"}' > app/package.json && echo "${config}" > .claude/skrymer-ai.config.mjs`

  // When the desktop stack is checked under CI, and without
  const [ci, local] = [true, false].map((under) => checkWith(['desktop'], wizard, [], { ci: under }))

  // Then under CI the job fails at the shell's first step after its check, and without CI that step never runs
  assert.equal(ci.status, 1)
  assert.match(ci.stdout, /^::error title=desktop: desktop in app::pnpm package --prepackaged failed$/m)
  assert.doesNotMatch(local.stdout, /pnpm package/)
})

/** A setup.mjs whose check finds nothing, for a project the wizard set up: the fakes here aren't. */
const SETUP_CLEAN = 'process.exitCode = 0\n'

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
