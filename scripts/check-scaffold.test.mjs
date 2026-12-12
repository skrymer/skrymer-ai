import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../plugins/core/scripts/temp-dir.mjs'
import { annotation, failedStep, imageBuilds, setupProblems } from './check-scaffold.mjs'

const SCRIPT = fileURLToPath(new URL('./check-scaffold.mjs', import.meta.url))

/** Runs the script on answers naming [stacks], expecting [checks], with [wizard], a shell script standing in for skrymer-ai, under CI when [ci]. */
function checkWith(stacks, wizard, checks = [], { ci = false } = {}) {
  const dir = tempDir('check-scaffold-')
  const fake = join(dir, 'wizard')
  writeFileSync(fake, `#!/bin/sh\n${wizard}\n`)
  chmodSync(fake, 0o755)
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ answers: { name: 'shop', stacks }, checks }))
  const project = join(dir, 'project')
  spawnSync('mkdir', [project])
  const env = { ...process.env, SKRYMER_AI_WIZARD: fake }
  delete env.CI
  if (ci) env.CI = 'true'
  return spawnSync('node', [SCRIPT, join(dir, 'a.json'), project], { encoding: 'utf8', env })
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
