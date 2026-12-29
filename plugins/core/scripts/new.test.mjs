import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withPart } from './parts.mjs'
import { tempDir } from './temp-dir.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Cancelled, NewError, apply, askAnswers, buildable, command, creators, githubLogin, gumIsNew, handOff, identity, lacking, missingOnMachine, needsOf, plan, pluginInstalls, readAnswers, requireFreeRepo, summary } from './new.mjs'
import { pathWith } from './server-stubs.mjs'

const emptyDir = () => tempDir('skrymer-new-')
/** The release this core ships in, which the wizard records beside the answers, for setup to name the starters a later release changes. */
const RELEASE = `v${JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version}`
/** A stand-in pack that builds the stack `web` from two steps. */
const fake = { web: { title: 'Web', steps: ({ name }) => [{ name: 'Scaffold', run: ['true', name] }] } }
/** A stand-in pack that asks which database, as Spring will. */
const asking = { api: { title: 'API', why: 'a backend', questions: [{ key: 'database', header: 'Which database?', options: [{ label: 'PostgreSQL', value: 'postgres', why: 'the default' }, { label: 'MySQL', value: 'mysql' }] }], steps: () => [] } }
/** A gum stand-in that answers from [replies] in turn, recording each call. */
const scripted = (...replies) => {
  const calls = []
  const ask = (args) => {
    calls.push(args)
    return replies.shift()
  }
  return Object.assign(ask, { calls })
}

/** The planner, run as the bin runs it. */
const planner = fileURLToPath(new URL('./new.mjs', import.meta.url))
/** Answers for a Spring Boot backend on PostgreSQL, as the scaffold check gives them. */
const springAnswers = { name: 'shop', stacks: ['kotlin-spring'], database: 'postgres', group: 'dev.skrymer' }
/** A machine with every command, its java the [major] given, with mise or without. */
const javaAt = (major, { mise = true } = {}) => ({ has: (command) => mise || command !== 'mise', readVersion: () => `openjdk version "${major}.0.1" 2025-10-21` })
/** What a step whose root mise supplies Java to runs with: the JDK mise installed, as JAVA_HOME. */
const miseJava = [{ tool: 'java@temurin-25', home: 'JAVA_HOME' }]

test('every file the wizard writes ends in a newline, for each stack the scaffold check builds', async () => {
  // Given the installed packs and the scaffold check's answers, one file per stack and variant
  const packs = await creators()
  const scaffolds = join(import.meta.dirname, '..', '..', '..', 'scripts', 'scaffolds')
  const answers = readdirSync(scaffolds).map((file) => [file, JSON.parse(readFileSync(join(scaffolds, file), 'utf8')).answers])

  // When the wizard plans each, and each file a step writes is read
  const unended = answers.flatMap(([file, given]) => {
    const steps = plan(emptyDir(), readAnswers(JSON.stringify(given), file, packs), packs, '', javaAt(25))
    return steps.filter(({ write }) => write).filter(({ content }) => !content().endsWith('\n')).map(({ root, write }) => `${file}: ${[root, write].filter(Boolean).join('/')}`)
  })

  // Then none lacks its final newline, which formatters add and a heredoc copy can't keep (#336)
  assert.ok(answers.length >= 5, `only ${answers.length} scaffolds`)
  assert.deepEqual(unended, [])
})

test('the installed packs offer React as a stack to build', async () => {
  // Given the plugins beside core

  // When the packs that can start a stack are found
  const found = await creators()

  // Then react is among them, titled for the wizard's list
  assert.equal(found.react.title, 'React SPA')
})

test('an answers file naming React plans its scaffold, then setup, the settings and a commit', async () => {
  // Given an empty folder and answers naming a React SPA called shop
  const dir = emptyDir()
  const answers = readAnswers('{ "name": "shop", "stacks": ["react"], "devPort": "24321" }', 'shop.json', await creators())

  // When the wizard plans
  const steps = plan(dir, answers, await creators())

  // Then shadcn scaffolds first, and the workflow is set up, its settings written, its plugins installed, the answers recorded, the app formatted and the result committed last
  assert.ok(steps[0].run.some((arg) => arg.startsWith('shadcn@')))
  assert.deepEqual(steps.slice(-9).map(({ name }) => name), ['Make the git repository', 'Set up the workflow', 'Write .claude/settings.json', 'Install the plugins the settings enable', 'Record the answers', 'Format the frontend with its own Prettier config', 'Stage the project', 'Commit', 'Name the branch main'])
  assert.deepEqual(JSON.parse(steps.at(-5).content()), { name: 'shop', stacks: ['react'], devPort: '24321', github: 'no', release: RELEASE })
  assert.match(steps.at(-2).run.join(' '), /Start shop on the skrymer-ai workflow/)
  assert.deepEqual(steps.at(-1).run, ['git', 'branch', '--move', '--force', 'main'])
})

test('a folder that is not empty is refused, naming what is in it', () => {
  // Given a folder holding a file
  const dir = emptyDir()
  writeFileSync(join(dir, 'notes.md'), 'mine')

  // When the wizard plans there
  const planning = () => plan(dir, { name: 'shop', stacks: ['web'] }, fake)

  // Then it refuses and names the file, so nothing is overwritten
  assert.throws(planning, (error) => error instanceof NewError && /not empty \(notes\.md\)/.test(error.message))
})

test('the answers file itself may sit in the folder', () => {
  // Given an otherwise empty folder holding the answers file
  const dir = emptyDir()
  const file = join(dir, 'answers.json')
  writeFileSync(file, '{}')

  // When the wizard plans there
  const steps = plan(dir, { name: 'shop', stacks: ['web'] }, fake, file)

  // Then the folder counts as empty
  assert.equal(steps[0].name, 'Scaffold')
})

test("each pack's steps get core's withPart beside the login, since a pack can't import another's helpers", () => {
  // Given a pack whose steps record the context they get
  const given = []
  const recording = { web: { title: 'Web', steps: (_answers, context) => given.push(context) && [] } }

  // When the wizard plans it for the login octo
  plan(emptyDir(), { name: 'shop', stacks: ['web'] }, recording, '', {}, { login: 'octo' })

  // Then its steps get the login and core's withPart
  assert.equal(given[0].login, 'octo')
  assert.equal(given[0].withPart, withPart)
})

test('answers that are not JSON, lack a valid name, or name no known stack are refused with the reason', () => {
  // Given three broken answers files
  const cases = [
    ['{ name: shop }', /not valid JSON/],
    ['{ "name": "My Shop", "stacks": ["web"] }', /"name" must be lowercase/],
    ['{ "name": "shop", "stacks": ["vue"] }', /no pack builds vue; the stacks are web/],
  ]

  // When each is read
  // Then each refusal names the file and what is wrong
  for (const [text, reason] of cases) assert.throws(() => readAnswers(text, 'a.json', fake), (error) => error instanceof NewError && error.message.startsWith('a.json') && reason.test(error.message))
})

test('apply writes, edits and moves files up, and skips a step whose `unless` path exists', () => {
  // Given an empty folder and steps that make a folder, move it up, write, edit, and init git unless present
  const dir = emptyDir()
  mkdirSync(join(dir, '.git'))
  const steps = [
    { name: 'Scaffold', run: ['sh', '-c', 'mkdir -p shop && echo hi > shop/a.txt && echo x > shop/.hidden'] },
    { name: 'Move', hoist: 'shop' },
    { name: 'Write', write: 'src/b.txt', content: () => 'b' },
    { name: 'Edit', edit: 'a.txt', change: (text) => text.toUpperCase() },
    { name: 'Git', run: ['false'], unless: '.git' },
  ]

  // When they are applied
  apply(dir, steps)

  // Then the scaffold sits in the root, dotfiles too, the write and edit landed, and the failing step never ran
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'HI\n')
  assert.ok(existsSync(join(dir, '.hidden')) && !existsSync(join(dir, 'shop')))
  assert.equal(readFileSync(join(dir, 'src/b.txt'), 'utf8'), 'b')
})

test('a failing step stops the wizard, naming the step', () => {
  // Given a step whose command fails
  const steps = [{ name: 'Scaffold the app', run: ['false'] }]

  // When it is applied
  const applying = () => apply(emptyDir(), steps)

  // Then the error names the step and its exit
  assert.throws(applying, (error) => error instanceof NewError && /step 1, Scaffold the app, failed \(exit 1\)/.test(error.message))
})

test('a file step that fails is named too, not left as a stack trace', () => {
  // Given an edit of a file that isn't there
  const steps = [{ name: 'Add the test scripts', edit: 'package.json', change: (text) => text }]

  // When it is applied
  const applying = () => apply(emptyDir(), steps)

  // Then the error names the step and the cause
  assert.throws(applying, (error) => error instanceof NewError && /step 1, Add the test scripts, failed \(ENOENT/.test(error.message))
})

test('an app named like a folder inside its own scaffold moves up whole, leaving out what the step drops', () => {
  // Given a scaffold in src/ that holds src/ and node_modules/
  const dir = emptyDir()
  mkdirSync(join(dir, 'src/src'), { recursive: true })
  mkdirSync(join(dir, 'src/node_modules/x'), { recursive: true })
  writeFileSync(join(dir, 'src/src/main.ts'), 'main')

  // When it is moved up, dropping node_modules
  apply(dir, [{ name: 'Move', hoist: 'src', drop: ['node_modules'] }])

  // Then the inner src is the root's src, and node_modules is gone
  assert.equal(readFileSync(join(dir, 'src/main.ts'), 'utf8'), 'main')
  assert.ok(!existsSync(join(dir, 'node_modules')))
})

test('an answers file in the folder is left out of the first commit', () => {
  // Given an otherwise empty folder holding app.json
  const dir = emptyDir()
  const file = join(dir, 'app.json')
  writeFileSync(file, '{}')

  // When the wizard plans there
  const stage = plan(dir, { name: 'shop', stacks: ['web'] }, fake, file).find(({ name }) => name === 'Stage the project')

  // Then staging excludes it by pathspec
  assert.deepEqual(stage.run, ['git', 'add', '--all', '--', '.', ':!app.json'])
})

test('the questions offer each stack with its reason, then the name, guessed from the folder', async () => {
  // Given a folder called shop and a user who picks the API and accepts the name
  const ask = scripted('api', 'shop', 'mysql', 'private')

  // When the wizard asks
  const answers = await askAnswers('/work/shop', { ...fake, ...asking }, ask)

  // Then the stack list shows each title and reason against its value, by title, the name starts as the folder's, and the pack's own question follows
  assert.deepEqual(ask.calls[0].slice(-2), ['API — a backend\tapi', 'Web\tweb'])
  assert.deepEqual(ask.calls[1].slice(-2), ['--value', 'shop'])
  assert.deepEqual(ask.calls[2].slice(-2), ['PostgreSQL — the default\tpostgres', 'MySQL\tmysql'])
  assert.deepEqual(ask.calls[3].slice(2, 3), ['Create a GitHub repository?'])
  assert.deepEqual(answers, { name: 'shop', stacks: ['api'], database: 'mysql', github: 'private' })
})

test('a name that will not do is asked again, and a folder name that will not do is not guessed', async () => {
  // Given a folder called My App and a user who types a bad name, then a good one
  const ask = scripted('web', 'My App', 'my-app', 'no')

  // When the wizard asks
  const answers = await askAnswers('/work/My App', fake, ask)

  // Then the name starts blank, is asked twice, and the good one is kept
  assert.deepEqual(ask.calls[1].slice(-2), ['--value', ''])
  assert.equal(ask.calls.filter(([kind]) => kind === 'input').length, 2)
  assert.equal(answers.name, 'my-app')
})

test('backing out of a question cancels the wizard', async () => {
  // Given a user who presses Esc at the name
  const ask = scripted('web', null)

  // When the wizard asks
  const asking = () => askAnswers('/work/shop', fake, ask)

  // Then it is cancelled, before anything is planned
  await assert.rejects(asking, Cancelled)
})

test('an answers file must answer the stack’s own questions', () => {
  // Given answers for the API with no database
  const text = '{ "name": "svc", "stacks": ["api"] }'

  // When they are read
  const reading = () => readAnswers(text, 'svc.json', asking)

  // Then they are refused, naming the choices
  assert.throws(reading, (error) => error instanceof NewError && /"database" must be one of postgres, mysql/.test(error.message))
})

test('what the machine lacks is named with how to install it, gum only when asking', async () => {
  // Given a machine with git but no gum, and no git identity
  const options = { has: (command) => command === 'git', gitEmail: () => '' }
  const needs = [{ command: 'git', install: 'apt install git' }, { command: 'gum', install: 'brew install gum', asking: true }, { command: 'pnpm', install: 'mise use -g pnpm@12' }]

  // When it is checked, asking and then not
  const asked = await lacking(needs, options)
  const answered = await lacking(needs, { ...options, asking: false })

  // Then gum is named only when the wizard would ask, pnpm and the missing identity always
  assert.deepEqual(asked, ['gum: brew install gum', 'pnpm: mise use -g pnpm@12', 'git has no user.email to commit with: git config --global user.email you@example.com'])
  assert.deepEqual(answered, ['pnpm: mise use -g pnpm@12', 'git has no user.email to commit with: git config --global user.email you@example.com'])
})

test('with a spinner a command runs under gum, titled with its step, its output shown only on failure', () => {
  // Given a step that installs
  const step = { name: 'Install the test tools', run: ['pnpm', 'add', 'vitest'] }

  // When its command is built with and without a spinner
  const spun = command(step, true)
  const plain = command(step, false)

  // Then the spinner wraps it, and without one it runs as is
  assert.deepEqual(spun, ['gum', 'spin', '--show-error', '--title', 'Install the test tools…', '--', 'pnpm', 'add', 'vitest'])
  assert.deepEqual(plain, step.run)
})

test('setup runs in view, not under the spinner, so what it could not do is seen', async () => {
  // Given the planned setup step
  const setup = plan(emptyDir(), { name: 'shop', stacks: ['web'] }, fake).find(({ name }) => name === 'Set up the workflow')

  // When its command is built with a spinner
  const built = command(setup, true)

  // Then it runs as is
  assert.equal(built, setup.run)
})

test('git can commit with an identity from the environment, as git reads it', () => {
  // Given the author and committer emails in the environment, and then only EMAIL
  const both = { GIT_AUTHOR_EMAIL: 'a@x', GIT_COMMITTER_EMAIL: 'a@x' }

  // When the identity is read
  const found = [identity(both), identity({ EMAIL: 'e@x' })]

  // Then each counts
  assert.deepEqual(found, ['a@x', 'e@x'])
})

test('a gum older than the one the wizard was walked with is named, to upgrade', async () => {
  // Given gum on the PATH at an old version, then at the walked one
  const options = { has: () => true, gitEmail: () => 'a@x' }
  const needs = [{ command: 'gum', install: 'brew install gum', asking: true }]

  // When the machine is checked
  const old = await lacking(needs, { ...options, gumVersion: () => 'gum version v0.14.5' })
  const current = await lacking(needs, { ...options, gumVersion: () => 'gum version v2.0.2 (879f048)' })

  // Then only the old one is named
  assert.deepEqual(old, ['gum 2.0 or newer: upgrade it (brew upgrade gum, or your package manager)'])
  assert.deepEqual(current, [])
  assert.ok(gumIsNew('v3.1.0') && !gumIsNew('v1.9.0'))
})

test('a mistyped flag is refused, not dropped', () => {
  // Given the wizard run with --answer for --answers

  // When it starts
  const result = spawnSync('node', [planner, 'new', '--answer', 'app.json', '--yes'], { cwd: emptyDir(), encoding: 'utf8' })

  // Then it names the flag and does nothing
  assert.equal(result.status, 1)
  assert.match(result.stderr, /unknown --answer app\.json/)
})

test('the bin offers only new, not the planner\'s apply that asks nothing', () => {
  // Given the bin
  const bin = fileURLToPath(new URL('../../../bin/skrymer-ai', import.meta.url))

  // When it is asked to apply
  const result = spawnSync(bin, ['apply', '--answers', 'app.json'], { cwd: emptyDir(), encoding: 'utf8' })

  // Then it prints the usage and stops
  assert.equal(result.status, 2)
  assert.match(result.stderr, /usage: skrymer-ai new/)
})

test('the confirmation lists the steps by name, starter files folded into one line, no commands', () => {
  // Given a scaffold, three starter files, and a file written under another name
  const steps = [
    { name: 'Scaffold', run: ['pnpm', 'dlx', 'shadcn@4.24.1', 'init'] },
    ...['a.ts', 'b.ts', 'c.ts'].map((path) => ({ name: `Write ${path}`, write: path, content: () => '' })),
    { name: 'Record the answers', write: 'answers.json', content: () => '' },
  ]

  // When they are summarised
  const shown = summary(steps)

  // Then each line is short enough for any terminal
  assert.equal(shown, '  • Scaffold\n  • Write 3 starter files\n  • Record the answers')
})

test('a command older than a stack needs is named, with the version found', async () => {
  // Given a machine whose java is 21, then 25
  const needs = [{ command: 'java', install: 'install a JDK 25', version: { args: ['-version'], pattern: /version "(\d+)/, minimum: 25 } }]
  const at = (major) => lacking(needs, { has: () => true, gitEmail: () => 'a@x', readVersion: () => `openjdk version "${major}.0.1" 2025-10-21` })

  // When the machine is checked
  const [old, current] = await Promise.all([at(21), at(25)])

  // Then only the old one is named
  assert.deepEqual(old, ['java 25 or newer (found 21): install a JDK 25'])
  assert.deepEqual(current, [])
})

/** The settings setup writes for a React root and for a Spring root. */
const SETTINGS = {
  react: { extraKnownMarketplaces: { 'skrymer-ai': { source: { source: 'github', repo: 'skrymer/skrymer-ai' } } }, enabledPlugins: { 'core@skrymer-ai': true, 'react@skrymer-ai': true, 'web-e2e@skrymer-ai': true, 'typescript-lsp@claude-plugins-official': true } },
  spring: { extraKnownMarketplaces: { 'skrymer-ai': { source: { source: 'github', repo: 'skrymer/skrymer-ai' } } }, enabledPlugins: { 'core@skrymer-ai': true, 'kotlin-spring@skrymer-ai': true, 'kotlin-lsp@claude-plugins-official': true } },
}

for (const [stack, settings] of Object.entries(SETTINGS)) {
  test(`the plugins a ${stack} root's settings enable are installed at project scope, after their marketplace`, () => {
    // Given the settings setup wrote, on a machine that knows only the official marketplace
    const known = ['claude-plugins-official']

    // When the installs are planned
    const commands = pluginInstalls(settings, known)

    // Then skrymer-ai's marketplace is declared in the project first, then each enabled plugin installed into the project
    assert.deepEqual(commands[0], ['claude', 'plugin', 'marketplace', 'add', 'skrymer/skrymer-ai', '--scope', 'project'])
    assert.deepEqual(commands.slice(1), Object.keys(settings.enabledPlugins).map((id) => ['claude', 'plugin', 'install', id, '--scope', 'project']))
  })
}

test('a marketplace the user already has, such as a local checkout, is left as it is', () => {
  // Given a machine whose skrymer-ai marketplace is a local directory
  const known = ['claude-plugins-official', 'skrymer-ai']

  // When the installs are planned
  const commands = pluginInstalls(SETTINGS.spring, known)

  // Then no marketplace is added, so the checkout isn't replaced
  assert.ok(commands.every((each) => each[2] === 'install'))
})

test('picking a GitHub repository plans it after the commit; picking no plans none', () => {
  // Given answers with a private repository, and with none
  const planned = (github) => plan(emptyDir(), { name: 'shop', stacks: ['web'], github }, fake).at(-1)

  // When each is planned
  const [privately, none] = [planned('private'), planned('no')]

  // Then gh creates and pushes the private one, and without one naming the branch ends the plan
  assert.deepEqual(privately.run, ['gh', 'repo', 'create', 'shop', '--private', '--source', '.', '--push'])
  assert.equal(none.name, 'Name the branch main')
})

test('gh is needed signed in, and named with how to sign in when it is not', async () => {
  // Given gh on the PATH but signed out
  const needs = [{ command: 'gh', install: 'install gh', ready: { args: ['auth', 'status'], todo: 'sign in with gh auth login' } }]

  // When the machine is checked
  const missing = await lacking(needs, { has: () => true, gitEmail: () => 'a@x', isReady: () => false })

  // Then the sign-in is named
  assert.deepEqual(missing, ['gh: sign in with gh auth login'])
})

test('an answers file may leave out github, staying local, but not give a bad one', () => {
  // Given answers without github, then with a bad one
  const read = (extra) => () => readAnswers(JSON.stringify({ name: 'shop', stacks: ['web'], ...extra }), 'a.json', fake)

  // When each is read
  const local = read({})()

  // Then the first stays local and the second is refused
  assert.equal(local.github, 'no')
  assert.throws(read({ github: 'yes' }), /"github" must be one of private, public, no/)
})

test('the hand-off opens Claude Code on the architecture grill when the user says yes, else names the command', () => {
  // Given a finished project, a user who says yes, then one who says no
  const opened = []
  const open = (dir) => (opened.push(dir), { status: 0 })

  // When the wizard hands off each time
  const yes = handOff('/work/shop', { ask: () => '', open })
  const no = handOff('/work/shop', { ask: () => null, open })

  // Then the yes opens it there, and the no ends naming the command left
  assert.deepEqual(opened, ['/work/shop'])
  assert.equal(yes, '')
  assert.match(no, /Left to do: in \/work\/shop, run claude "\/core:architecture"/)
})

test('on a machine where Claude Code never ran, Anthropic\'s marketplace is added before its plugins install', () => {
  // Given a machine that knows no marketplace
  const known = []

  // When the installs are planned
  const commands = pluginInstalls(SETTINGS.react, known)

  // Then both marketplaces come before any install, Anthropic's added for the user as Claude Code would
  assert.deepEqual(commands.slice(0, 2), [
    ['claude', 'plugin', 'marketplace', 'add', 'skrymer/skrymer-ai', '--scope', 'project'],
    ['claude', 'plugin', 'marketplace', 'add', 'anthropics/claude-plugins-official'],
  ])
})

test('a marketplace pinned to a ref is added at that ref, and one the wizard cannot add is named', () => {
  // Given settings pinning skrymer-ai to a tag, then ones declaring an npm marketplace
  const pinned = { extraKnownMarketplaces: { 'skrymer-ai': { source: { source: 'github', repo: 'skrymer/skrymer-ai', ref: 'v1.2.0' } } }, enabledPlugins: { 'core@skrymer-ai': true } }
  const npm = { extraKnownMarketplaces: { odd: { source: { source: 'npm', package: 'odd' } } }, enabledPlugins: { 'x@odd': true } }

  // When the installs are planned
  const commands = pluginInstalls(pinned, [])

  // Then the tag is kept, and the npm one is refused by name
  assert.equal(commands[0][4], 'skrymer/skrymer-ai#v1.2.0')
  assert.throws(() => pluginInstalls(npm, []), /marketplace odd has a npm source/)
})

test("a marketplace a pack declares by its file's URL is added at that URL, before its plugin installs", () => {
  // Given a Spring root's settings declaring Spring's marketplace by URL, on a machine that knows only skrymer-ai and Anthropic's
  const url = 'https://cdn.spring.io/spring-tools/release/claude-plugins/marketplace.json'
  const settings = {
    extraKnownMarketplaces: { ...SETTINGS.spring.extraKnownMarketplaces, 'spring-tools-marketplace': { source: { source: 'url', url } } },
    enabledPlugins: { ...SETTINGS.spring.enabledPlugins, 'spring-tools@spring-tools-marketplace': true },
  }

  // When the installs are planned
  const commands = pluginInstalls(settings, ['claude-plugins-official', 'skrymer-ai'])

  // Then Spring's marketplace is added in the project first, and Spring Tools installed with the rest
  assert.deepEqual(commands[0], ['claude', 'plugin', 'marketplace', 'add', url, '--scope', 'project'])
  assert.deepEqual(commands.at(-1), ['claude', 'plugin', 'install', 'spring-tools@spring-tools-marketplace', '--scope', 'project'])
})

test('a GitHub repository name already taken is refused before any step, and the repository step\'s failure says how to finish', () => {
  // Given answers asking for a repository whose name is taken
  const answers = { name: 'shop', stacks: ['web'], github: 'private' }

  // When the name is checked, and the plan's last step looked at
  const taken = () => requireFreeRepo(answers, () => true)
  const last = plan(emptyDir(), answers, fake).at(-1)

  // Then the run is refused, and a failed create says to run gh by hand rather than start over
  assert.throws(taken, /a GitHub repository named shop exists already/)
  assert.doesNotThrow(() => requireFreeRepo({ ...answers, github: 'no' }, () => true))
  assert.match(last.hint, /built and committed; .*gh repo create shop --private --source \. --push/)
})

test('Claude Code that fails to start leaves the command named', () => {
  // Given a user who says yes, and claude exiting non-zero
  const open = () => ({ status: 1 })

  // When the wizard hands off
  const left = handOff('/work/shop', { ask: () => '', open })

  // Then the command is still named
  assert.match(left, /Left to do/)
})

/** A stand-in frontend calling an api, and a backend providing it that asks which database. */
const paired = {
  ui: { title: 'UI', withBackend: 'the app calls the backend at /api/', service: { name: 'frontend', port: 8080, upstream: 'api' }, steps: ({ name, api }) => [{ name: 'Scaffold', run: ['true', name, String(api?.port)] }, { name: 'Write a.ts', write: 'a.ts', content: () => '' }, { name: 'Write b.ts', write: 'b.ts', content: () => '' }] },
  api: { ...asking.api, service: { name: 'backend', port: 8081, provides: 'api' }, steps: () => [{ name: 'Scaffold', run: ['true'] }] },
}

test('a frontend is offered alone, and with the backend that provides the API it calls', () => {
  // Given a frontend calling an api and a backend providing it
  // When the buildable stacks are listed
  const stacks = buildable(paired)

  // Then each is offered alone, and the pair with the frontend first
  assert.deepEqual(stacks, [['ui'], ['api'], ['ui', 'api']])
})

test('a frontend with a backend builds each in its service\'s folder, the frontend told the backend\'s port', () => {
  // Given answers naming both, from a file that names the backend first
  const answers = readAnswers(JSON.stringify({ name: 'shop', stacks: ['api', 'ui'], database: 'postgres' }), 'a.json', paired)

  // When they are planned
  const steps = plan(emptyDir(), answers, paired)

  // Then the frontend is built in frontend/ against the backend's port, then the backend in backend/, neither keeping a repository of its own
  assert.deepEqual(answers.stacks, ['ui', 'api'])
  assert.deepEqual(steps.slice(0, 5).map(({ name, root }) => [name, root]), [['frontend: Scaffold', 'frontend'], ['frontend: Write a.ts', 'frontend'], ['frontend: Write b.ts', 'frontend'], ["frontend: Leave version control to the project's repository", 'frontend'], ['backend: Scaffold', 'backend']])
  assert.deepEqual(steps[0].run, ['true', 'shop', '8081'])
  assert.deepEqual(steps.filter(({ run }) => run?.[0] === 'rm').map(({ root, run }) => [root, ...run]), [['frontend', 'rm', '-rf', '.git'], ['backend', 'rm', '-rf', '.git']])
  assert.match(summary(steps), /frontend: Write 2 starter files/)
})

test('a frontend beside a backend that commits an OpenAPI document is told the path to it from its own folder', () => {
  // Given a frontend and a backend whose pack records the document it commits, and one recording none
  const documented = { ...paired, api: { ...paired.api, openapi: { document: 'openapi.json' } }, ui: { ...paired.ui, steps: ({ api }) => [{ name: 'Scaffold', run: ['true', JSON.stringify(api)] }] } }
  const undocumented = { ...documented, api: paired.api }
  const answers = { name: 'shop', stacks: ['ui', 'api'], database: 'postgres' }

  // When each pair is planned
  const told = (packs) => JSON.parse(plan(emptyDir(), answers, packs)[0].run[1])

  // Then the frontend's api names the backend's port and its document beside the frontend's folder, and no document when the backend records none
  assert.deepEqual(told(documented), { port: 8081, document: '../backend/openapi.json' })
  assert.deepEqual(told(undocumented), { port: 8081 })
})

test('once setup has applied, the settled steps of a part that generates from another part\'s OpenAPI document run after that part\'s, in whatever order the parts are listed', () => {
  // Given a backend that writes its OpenAPI document once the workflow is set up and a frontend that generates from it, paired, and used by shells listing either first
  const settledUi = { ...paired.ui, settled: () => [{ name: 'Generate the client', run: ['true', 'client'] }] }
  const settledApi = { ...paired.api, openapi: { document: 'openapi.json' }, settled: () => [{ name: 'Write the document', run: ['true', 'document'] }] }
  const consuming = { pack: 'ui', dir: 'frontend', with: ({ port }) => ({ api: { port, document: '../backend/openapi.json' } }) }
  const frontendFirst = { ...shell, uses: [consuming, { pack: 'api', dir: 'backend' }] }
  const backendFirst = { ...shell, uses: [{ pack: 'api', dir: 'backend' }, consuming] }
  const packs = { ...paired, ui: settledUi, api: settledApi, frontendFirst, backendFirst }

  // When the pair and each shell are planned
  const order = (stacks) => plan(emptyDir(), readAnswers(JSON.stringify({ name: 'shop', stacks, database: 'postgres', port: '47001' }), 'a.json', packs), packs).map(({ name }) => name)
  const [pair, first, last] = [order(['ui', 'api']), order(['frontendFirst']), order(['backendFirst'])]

  // Then each part is built in the order listed, and the backend's document is written before the frontend generates from it
  for (const names of [pair, first]) assert.ok(names.indexOf('frontend: Scaffold') < names.indexOf('backend: Scaffold'), names.join('\n'))
  assert.ok(last.indexOf('backend: Scaffold') < last.indexOf('frontend: Scaffold'), last.join('\n'))
  for (const names of [pair, first, last]) assert.ok(names.indexOf('backend: Write the document') < names.indexOf('frontend: Generate the client'), names.join('\n'))
})

test('two stacks that don\'t pair are refused, and the pair asks the backend\'s questions', async () => {
  // Given two frontends, then the pair asked in the terminal
  const two = { ...paired, other: paired.ui }
  const ask = scripted('ui+api', 'shop', 'mysql', 'no')

  // When each is read
  const refused = () => readAnswers(JSON.stringify({ name: 'shop', stacks: ['ui', 'other'] }), 'a.json', two)
  const answers = await askAnswers('/work/shop', paired, ask)

  // Then the two frontends are refused, and the pair is offered with its reason and asked the database
  assert.throws(refused, /doesn't build ui with other/)
  assert.ok(ask.calls[0].some((option) => option.startsWith('UI + API — the app calls the backend at /api/\t')))
  assert.deepEqual(answers, { name: 'shop', stacks: ['ui', 'api'], database: 'mysql', github: 'no' })
})

test('a step with a root runs, writes and edits in that folder', () => {
  // Given a step in frontend/ that writes a file, and one that runs there
  const dir = emptyDir()
  const steps = [{ name: 'w', root: 'frontend', write: 'a.txt', content: () => 'x' }, { name: 'r', root: 'frontend', run: ['sh', '-c', 'pwd > where'] }]

  // When they are taken
  apply(dir, steps)

  // Then both acted in frontend/
  assert.equal(readFileSync(join(dir, 'frontend/a.txt'), 'utf8'), 'x')
  assert.match(readFileSync(join(dir, 'frontend/where'), 'utf8'), /frontend\n$/)
})

test('the shipped packs pair the React SPA with the Spring Boot backend, in frontend/ and backend/', async () => {
  // Given the packs this repo ships
  const packs = await creators()

  // When a React app beside a Spring backend is planned
  const steps = plan(emptyDir(), { name: 'shop', stacks: ['react', 'kotlin-spring'], database: 'postgres', group: 'dev.skrymer', github: 'no' }, packs, '', javaAt(25))

  // Then React is offered with Spring, each built in its own folder, and Vite proxies to Spring's port, not its own
  const moved = { ...packs, 'kotlin-spring': { ...packs['kotlin-spring'], service: { ...packs['kotlin-spring'].service, port: 9123 } } }
  const proxied = plan(emptyDir(), { name: 'shop', stacks: ['react', 'kotlin-spring'], database: 'postgres', group: 'dev.skrymer', github: 'no' }, moved, '', javaAt(25))
  assert.ok(buildable(packs).some((stacks) => stacks.join() === 'react,kotlin-spring'))
  assert.deepEqual([...new Set(steps.filter(({ root }) => root).map(({ root }) => root))], ['frontend', 'backend'])
  assert.match(proxied.find(({ write }) => write === 'vite.config.ts').content(), /"\/api\/": "http:\/\/localhost:9123"/)
})

test('the shipped Spring backend asks for its group, once beside React, and a React app alone is never asked for one', async () => {
  // Given the packs this repo ships, and a user building React with Spring on dev port 24321, in the group dev.skrymer
  const packs = await creators()
  const ask = scripted('react+kotlin-spring', 'shop', '24321', 'dev.skrymer', 'postgres', 'no')

  // When the pair is asked, and answers files for React alone and for Spring without a group are read
  const answers = await askAnswers('/work/shop', packs, ask, { login: async () => '', say: () => {} })
  const react = readAnswers('{ "name": "shop", "stacks": ["react"], "devPort": "24321" }', 'a.json', packs)
  const groupless = () => readAnswers('{ "name": "shop", "stacks": ["kotlin-spring"], "database": "postgres" }', 'a.json', packs)

  // Then the port and the group are typed in once each, after the name, React alone takes no group, and Spring's answers must give one
  assert.equal(ask.calls.filter(([kind]) => kind === 'input').length, 3)
  assert.equal(answers.group, 'dev.skrymer')
  assert.equal(react.group, undefined)
  assert.throws(groupless, /"group" must be text/)
})

test('a recorded project made before a question was asked is read with the value it then had, and a new project must answer it', () => {
  // Given a stack that has since asked for a port, every project before it on 5173
  const port = { key: 'port', header: 'The port', check: (value) => (value === '5173' ? 'the port is taken from 24000' : undefined), before: '5173' }
  const packs = { web: { title: 'Web', questions: [port], steps: () => [] } }
  const file = (more) => readAnswers(JSON.stringify({ name: 'shop', stacks: ['web'], ...more }), 'a.json', packs)

  // When the wizard's record of an older project is read, one of a newer, and a file a user wrote without the port
  const older = file({ release: 'v0.10.6' })
  const newer = file({ release: 'v0.11.0', port: '24321' })
  const written = () => file({})

  // Then the older project keeps the port it was made on, the newer its own, and the user is asked for one
  assert.equal(older.port, '5173')
  assert.equal(newer.port, '24321')
  assert.throws(written, /"port" must be text/)
})

test('a pack never pairs with itself, and a backend with no port is refused rather than proxied to localhost:undefined', () => {
  // Given a pack that both calls and provides the api, and a backend with no port
  const both = { bff: { title: 'BFF', service: { name: 'bff', upstream: 'api', provides: 'api' }, steps: () => [] } }
  const portless = { ...paired, api: { ...paired.api, service: { name: 'backend', provides: 'api' } } }

  // When the stacks are listed and the portless pair planned
  const stacks = buildable(both)

  // Then the first is offered alone only, and the second is refused naming the backend
  assert.deepEqual(stacks, [['bff']])
  assert.throws(() => plan(emptyDir(), { name: 'shop', stacks: ['ui', 'api'], github: 'no' }, portless), /api's service names no port/)
})

test('a key two paired packs both ask is asked once, as the first asks it', async () => {
  // Given a frontend and a backend that both ask "database", with different options
  const front = { ...paired.ui, questions: [{ key: 'database', header: 'Front?', options: [{ label: 'Lite', value: 'sqlite' }] }] }
  const ask = scripted('ui+api', 'shop', 'sqlite', 'no')

  // When the pair is asked
  const answers = await askAnswers('/work/shop', { ...paired, ui: front }, ask)

  // Then the frontend's question is the one asked, once
  assert.equal(ask.calls.filter((call) => call.includes('Which database?') || call.includes('Front?')).length, 1)
  assert.equal(answers.database, 'sqlite')
})

test('two packs needing one command keep both checks, each line said once', async () => {
  // Given java needed by two packs, one checking the version
  const needs = [{ command: 'java', install: 'get a JDK' }, { command: 'java', install: 'get a JDK', version: { args: [], pattern: /(\d+)/, minimum: 25 } }]

  // When the machine has java 21
  const missing = await lacking(needs, { has: () => true, gitEmail: () => 'a@x', readVersion: () => '21' })

  // Then the version check is not dropped
  assert.deepEqual(missing, ['java 25 or newer (found 21): get a JDK'])
})

test('a minimum with a minor version is checked part by part', async () => {
  // Given pnpm needed at 10.16 or newer
  const needs = [{ command: 'pnpm', install: 'upgrade pnpm', version: { args: [], pattern: /^(\d+)\.(\d+)/, minimum: '10.16' } }]
  const found = (version) => lacking(needs, { has: () => true, gitEmail: () => 'a@x', readVersion: () => version })

  // When the machine has 10.9, 10.30 and 11.0
  // Then only 10.9 falls short
  assert.deepEqual(await found('10.9.1'), ['pnpm 10.16 or newer (found 10.9): upgrade pnpm'])
  assert.deepEqual(await found('10.30.3'), [])
  assert.deepEqual(await found('11.0.0'), [])
})

test('a step built in a folder looks for its skip marker there, and an edit may start from a file not yet written', () => {
  // Given a frontend/ holding a marker, a step there that skips on it, and an edit of a file nothing wrote
  const dir = emptyDir()
  mkdirSync(join(dir, 'frontend'))
  writeFileSync(join(dir, 'frontend/done'), '')
  const steps = [{ name: 'skip', root: 'frontend', unless: 'done', write: 'ran', content: () => '' }, { name: 'edit', root: 'frontend', edit: 'w.yaml', absent: '', change: (text) => `${text}a: 1\n` }]

  // When they are taken
  apply(dir, steps)

  // Then the first is skipped and the edit starts from empty
  assert.equal(existsSync(join(dir, 'frontend/ran')), false)
  assert.equal(readFileSync(join(dir, 'frontend/w.yaml'), 'utf8'), 'a: 1\n')
})

test('what a full-stack project runs is named when missing, once each, with its install', () => {
  // Given a React app beside a Spring Boot API, on a machine with typescript-language-server but neither kotlin-lsp nor mise
  const dir = emptyDir()
  mkdirSync(join(dir, 'web'))
  mkdirSync(join(dir, 'api'))
  writeFileSync(join(dir, 'web', 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' } }))
  writeFileSync(join(dir, 'api', 'build.gradle.kts'), 'plugins { id("org.springframework.boot") version "4.0.0" }\n')
  const env = { ...process.env, PATH: pathWith(['typescript-language-server'], { isolated: true }) }

  // When the wizard names what the machine lacks
  const missing = missingOnMachine(dir, env)

  // Then kotlin-lsp and mise are named, with how to install each
  assert.deepEqual(missing, [
    'kotlin-lsp is not on the PATH, so the kotlin-lsp plugin does nothing: brew install JetBrains/utils/kotlin-lsp, or unzip a release from https://github.com/Kotlin/kotlin-lsp/releases onto the PATH (it needs Java 17 or newer).',
    "mise is not on the PATH, so mise.toml's tools aren't installed: curl https://mise.run | sh (https://mise.jdx.dev/installing-mise.html).",
  ])
})

/** A stand-in pack that asks a typed question, as Spring asks for the group: lowercase words joined by dots, its default from the GitHub login, echoing where the code goes. */
const typing = {
  lib: {
    title: 'Lib',
    questions: [
      {
        key: 'group',
        header: 'Which group?',
        placeholder: 'com.example',
        default: ({ login }) => (login ? `io.github.${login}` : 'com.example'),
        check: (value) => (/^[a-z]+(\.[a-z]+)*$/.test(value) ? undefined : 'use lowercase words joined by dots'),
        echo: (value, { name }) => `The code goes in ${value}.${name}.`,
      },
    ],
    steps: () => [],
  },
}

/** A recorder of what the wizard says between its questions. */
const saying = () => {
  const lines = []
  return Object.assign((line) => lines.push(line), { lines })
}

test('a typed question is asked with its default from the GitHub login, an answer that will not do is asked again saying why, and the good one is echoed', async () => {
  // Given a signed-in user called octo who types a bad group, then a good one
  const ask = scripted('lib', 'shop', 'Dev.X', 'dev.x', 'no')
  const say = saying()

  // When the wizard asks
  const answers = await askAnswers('/work/shop', typing, ask, { login: async () => 'octo', say })

  // Then the group is typed in, starting from the login's, asked twice, the refusal and the good one's echo said, and the good one kept
  const typed = ask.calls.filter((call) => call.includes('Which group?'))
  assert.equal(typed.length, 2)
  assert.deepEqual(typed[0].slice(0, 1), ['input'])
  assert.deepEqual(typed[0].slice(-4), ['--placeholder', 'com.example', '--value', 'io.github.octo'])
  assert.deepEqual(say.lines, ['"Dev.X" won\'t do: use lowercase words joined by dots.', 'The code goes in dev.x.shop.'])
  assert.deepEqual(answers, { name: 'shop', stacks: ['lib'], group: 'dev.x', github: 'no' })
})

test('a typed question\'s check is told an answer comes from a file, where an earlier release may have recorded it, and not one typed in', async () => {
  // Given a pack that takes the value "old" from a file alone
  const check = (value, { recorded = false } = {}) => (value === 'old' && !recorded ? 'old is no longer offered' : undefined)
  const packs = { lib: { title: 'Lib', questions: [{ key: 'group', header: 'Which group?', check }], steps: () => [] } }
  const say = saying()

  // When it is read from a file, and typed in before another
  const read = readAnswers(JSON.stringify({ name: 'shop', stacks: ['lib'], group: 'old' }), 'a.json', packs)
  const typed = await askAnswers('/work/shop', packs, scripted('lib', 'shop', 'old', 'new', 'no'), { login: async () => '', say })

  // Then the file's is kept, and the typed one is refused and asked again
  assert.equal(read.group, 'old')
  assert.equal(typed.group, 'new')
  assert.deepEqual(say.lines, ['"old" won\'t do: old is no longer offered.'])
})

test('the GitHub login is looked up before the first question, and a pack set with no typed default never looks it up', async () => {
  // Given a user gh can't name, a lookup that records how many questions were asked when it started, and packs asking nothing typed
  const ask = scripted('lib', 'shop', 'com.example', 'no')
  const started = []
  const login = async () => {
    started.push(ask.calls.length)
    return ''
  }

  // When the wizard asks with each
  await askAnswers('/work/shop', typing, ask, { login, say: () => {} })
  await askAnswers('/work/shop', fake, scripted('web', 'shop', 'no'), { login, say: () => {} })

  // Then the group starts as com.example, and the login was looked up once, before any question, for the typed default only
  assert.deepEqual(ask.calls[2].slice(-2), ['--value', 'com.example'])
  assert.deepEqual(started, [0])
})

test('a typed question without a check takes any text, asked or from a file', async () => {
  // Given a pack whose typed question has no check
  const free = { lib: { title: 'Lib', questions: [{ key: 'motto', header: 'Motto?' }], steps: () => [] } }

  // When it is asked, and read from a file
  const asked = await askAnswers('/work/shop', free, scripted('lib', 'shop', 'Anything Goes!', 'no'), { say: () => {} })
  const read = readAnswers('{ "name": "shop", "stacks": ["lib"], "motto": "Anything Goes!" }', 'a.json', free)

  // Then both keep the text
  assert.equal(asked.motto, 'Anything Goes!')
  assert.equal(read.motto, 'Anything Goes!')
})

test('an answers file must give a typed answer the pack accepts, and is refused with its reason', () => {
  // Given answers with a bad group, and with none
  const bad = '{ "name": "shop", "stacks": ["lib"], "group": "Dev.X" }'
  const none = '{ "name": "shop", "stacks": ["lib"] }'

  // When each is read, and a good one
  const answers = readAnswers('{ "name": "shop", "stacks": ["lib"], "group": "dev.x" }', 'a.json', typing)

  // Then the bad and missing ones are refused saying why, and the good one is kept
  assert.throws(() => readAnswers(bad, 'a.json', typing), (error) => error instanceof NewError && error.message === 'a.json: "group" won\'t do: use lowercase words joined by dots.')
  assert.throws(() => readAnswers(none, 'a.json', typing), (error) => error instanceof NewError && /a\.json: "group" must be text/.test(error.message))
  assert.equal(answers.group, 'dev.x')
})

/** A PATH holding only a gh that runs [script], and sh to run it. */
const ghRunning = (script) => {
  const bin = pathWith([], { isolated: true })
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\n${script}\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  return { ...process.env, PATH: bin }
}

test('the GitHub login is looked up with gh, as gh gives it, and is empty when gh fails, hangs or is missing', async () => {
  // Given a gh that names Octo, one that fails, one that hangs, and none
  const named = ghRunning('[ "$*" = "api user -q .login" ] && echo Octo')
  const failing = ghRunning('exit 1')
  const hanging = ghRunning('exec sleep 5')
  const missing = { ...process.env, PATH: pathWith([], { isolated: true }) }

  // When the login is looked up with each
  const logins = await Promise.all([named, failing, hanging, missing].map((env) => githubLogin({ env, timeout: 300 })))

  // Then only the first names one, its case left to the pack
  assert.deepEqual(logins, ['Octo', '', '', ''])
})


test('on a machine with mise but no java, the Spring plan installs Java 25 with mise first, and every later step and the commit run with it', () => {
  // Given an empty folder, the Spring answers in a file beside it, and a PATH with mise but no java
  const dir = emptyDir()
  const file = join(emptyDir(), 'shop.json')
  writeFileSync(file, JSON.stringify(springAnswers))
  const env = { ...process.env, PATH: pathWith(['mise', 'curl', 'docker'], { isolated: true }) }

  // When the planner prints the plan, as data and as text
  const json = spawnSync('node', [planner, 'plan', '--answers', file, '--json'], { cwd: dir, encoding: 'utf8', env })
  const text = spawnSync('node', [planner, 'plan', '--answers', file], { cwd: dir, encoding: 'utf8', env })

  // Then mise installs the JDK first, writing no config, each later step in the root and the commit run with it, Gradle as it is, and the text says so
  assert.equal(json.status, 0, json.stderr)
  const steps = JSON.parse(json.stdout)
  const commit = steps.findIndex(({ name }) => name === 'Commit')
  assert.deepEqual(steps[0].run, ['mise', 'install', 'java@temurin-25'])
  assert.match(summary(steps), /^ {2}• Install java@temurin-25 with mise, for this project$/m)
  assert.ok(steps.slice(1, steps.findIndex(({ name }) => name === 'Make the git repository')).every((step) => assert.deepEqual(step.mise, miseJava) ?? true))
  assert.deepEqual(steps[commit].mise, miseJava)
  assert.deepEqual(steps.find(({ name }) => name === 'Download Gradle and generate jOOQ’s classes from the migrations').run, ['./gradlew', '--quiet', 'generateJooqClasses'])
  assert.ok(steps.every(({ run }) => !run?.includes('mise.toml')))
  assert.match(text.stdout, /\. Download Gradle and generate jOOQ’s classes from the migrations: \.\/gradlew --quiet generateJooqClasses, with java@temurin-25 from mise$/m)
  assert.match(text.stdout, /\. Run detekt once: \.\/gradlew --quiet detekt, with java@temurin-25 from mise$/m)
  assert.match(text.stdout, /\. Commit: git commit .*, with java@temurin-25 from mise$/m)
})

test('beside React, mise installs Java 25 for backend/ only, and only the backend\'s steps run with it', async () => {
  // Given the shipped packs, and a machine with mise whose java is 21
  const packs = await creators()
  const answers = { ...springAnswers, stacks: ['react', 'kotlin-spring'], github: 'no' }

  // When the pair is planned
  const steps = plan(emptyDir(), answers, packs, '', javaAt(21))

  // Then the backend's first step is mise's install, in backend/, every later backend step runs with the JDK, and no frontend step does
  const backend = steps.filter(({ root }) => root === 'backend')
  assert.deepEqual(backend[0], { name: 'backend: Install java@temurin-25 with mise, for this project', root: 'backend', run: ['mise', 'install', 'java@temurin-25'] })
  assert.ok(backend.slice(1).every(({ mise }) => mise === miseJava || assert.deepEqual(mise, miseJava) === undefined))
  assert.ok(steps.filter(({ root }) => root === 'frontend').every(({ mise, run }) => !mise && run?.[0] !== 'mise'))
})

test('on a machine with Java 25 the Spring plan leaves mise out', async () => {
  // Given the shipped packs, and a machine with mise whose java is 25
  const packs = await creators()

  // When Spring alone is planned
  const steps = plan(emptyDir(), { ...springAnswers, github: 'no' }, packs, '', javaAt(25))

  // Then no step runs mise or runs with it
  assert.ok(steps.every(({ run, mise }) => run?.[0] !== 'mise' && !mise))
})

test('a java other than 25 is one mise supplies; without mise it is refused, saying the build needs 25 and naming mise first', async () => {
  // Given the shipped Spring pack's needs
  const { needs } = (await creators())['kotlin-spring']
  const machine = (major, options) => ({ ...javaAt(major, options), gitEmail: () => 'a@x' })

  // When the machine's java is 21 or 26, with mise and without
  const withMise = await Promise.all([21, 26].map((major) => lacking(needs, machine(major))))
  const without = await Promise.all([21, 26].map((major) => lacking(needs, machine(major, { mise: false }))))

  // Then mise supplies both, and without it each is refused, the toolchain's 25 named exactly, then mise, sdkman or any JDK 25
  assert.deepEqual(withMise, [[], []])
  const hint = 'mise use -g java@temurin-25 (https://mise.jdx.dev), or sdk install java 25-tem (https://sdkman.io), or any JDK 25'
  assert.deepEqual(without, [[`java 25 exactly (found 21): ${hint}`], [`java 25 exactly (found 26): ${hint}`]])
})

test('the Spring plan asks the machine for java once, however many steps it plans', async () => {
  // Given the shipped packs, and a machine with mise whose java is 21, counting each look
  const packs = await creators()
  const looks = { has: 0, version: 0 }
  const machine = { has: (command) => looks.has++ >= 0, readVersion: () => (looks.version++, 'openjdk version "21.0.1"') }

  // When Spring alone is planned
  plan(emptyDir(), { ...springAnswers, github: 'no' }, packs, '', machine)

  // Then its version is read once, and the PATH looked at only for mise and java
  assert.deepEqual(looks, { has: 2, version: 1 })
})

test('a step that runs with a tool from mise gets its home and its bin on the PATH, asked of mise once the install before it ran', () => {
  // Given a mise that knows where java is only once it is installed, an install step, and two steps running with it
  const dir = emptyDir()
  const home = join(dir, 'jdk')
  const bin = pathWith([], { isolated: true })
  writeFileSync(join(bin, 'mise'), `#!/bin/sh\necho "$*" >> ${join(dir, 'mise.log')}\ncase "$1" in install) : > ${join(dir, 'installed')};; where) [ -e ${join(dir, 'installed')} ] && echo ${home};; esac\n`)
  chmodSync(join(bin, 'mise'), 0o755)
  const env = { ...process.env, PATH: bin }
  const steps = [
    { name: 'Install', run: ['mise', 'install', 'java@temurin-25'] },
    { name: 'First', run: ['sh', '-c', 'echo "$JAVA_HOME $PATH" > first'], mise: miseJava },
    { name: 'Second', run: ['sh', '-c', 'echo "$JAVA_HOME" > second'], mise: miseJava },
  ]

  // When they are taken
  apply(dir, steps, { env })

  // Then each later step ran with the JDK's home and its bin first on the PATH, mise asked where it is once
  assert.equal(readFileSync(join(dir, 'first'), 'utf8'), `${home} ${home}/bin:${bin}\n`)
  assert.equal(readFileSync(join(dir, 'second'), 'utf8'), `${home}\n`)
  assert.equal(readFileSync(join(dir, 'mise.log'), 'utf8'), 'install java@temurin-25\nwhere java@temurin-25\n')
})

test('with neither mise nor java the wizard refuses before any step, naming mise first', () => {
  // Given an empty folder, the Spring answers in a file beside it, and a PATH with neither mise nor java
  const dir = emptyDir()
  const file = join(emptyDir(), 'shop.json')
  writeFileSync(file, JSON.stringify(springAnswers))
  const env = { ...process.env, PATH: pathWith(['claude', 'curl', 'docker'], { isolated: true }), GIT_AUTHOR_EMAIL: 'a@x', GIT_COMMITTER_EMAIL: 'a@x' }

  // When the planner is asked to apply
  const result = spawnSync('node', [planner, 'apply', '--answers', file], { cwd: dir, encoding: 'utf8', env })

  // Then it refuses, naming java and mise's install, and the folder stays empty
  assert.equal(result.status, 1)
  assert.match(result.stderr, /- java: mise use -g java@temurin-25 \(https:\/\/mise\.jdx\.dev\), or sdk install java 25-tem/)
  assert.deepEqual(readdirSync(dir), [])
})

test('a typed default may be a promise, worked out from the answers so far', async () => {
  // Given a pack whose port question suggests a port from the app's name, after probing for a free one
  const probing = { app: { title: 'App', questions: [{ key: 'port', header: 'Which port?', default: async (_, { name }) => String(47000 + name.length) }], steps: () => [] } }
  const ask = scripted('app', 'shop', '47004', 'no')

  // When the wizard asks
  const answers = await askAnswers('/work/shop', probing, ask, { login: async () => '', say: () => {} })

  // Then the port starts as the default the promise gave, and is kept
  assert.deepEqual(ask.calls[2].slice(-2), ['--value', '47004'])
  assert.equal(answers.port, '47004')
})

/** A stand-in stack that builds a shell around the paired UI and API, in frontend/ and backend/, the UI proxying to the port answered, then writes its own file. */
const shell = {
  title: 'Shell',
  uses: [{ pack: 'ui', dir: 'frontend', with: ({ port }) => ({ api: { port } }) }, { pack: 'api', dir: 'backend' }],
  questions: [{ key: 'port', header: 'Port?' }],
  steps: () => [{ name: 'Write shell/main.ts', write: 'shell/main.ts', content: () => '' }],
}

test('a stack that uses other packs builds each in its folder, given what the stack adds, then takes its own steps', () => {
  // Given a shell using the UI and the API, and answers naming it
  const packs = { ...paired, shell }
  const answers = readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], database: 'postgres', port: '47001' }), 'a.json', packs)

  // When it is planned, and answers leaving out the API's question are read
  const steps = plan(emptyDir(), answers, packs)
  const unanswered = () => readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], port: '47001' }), 'a.json', packs)

  // Then the UI is built in frontend/ against the port answered, the API in backend/, neither keeping a repository, then the shell's own step in the root, and the API's question is asked of the shell
  assert.deepEqual(steps.slice(0, 7).map(({ name, root }) => [name, root]), [
    ['frontend: Scaffold', 'frontend'],
    ['frontend: Write a.ts', 'frontend'],
    ['frontend: Write b.ts', 'frontend'],
    ["frontend: Leave version control to the project's repository", 'frontend'],
    ['backend: Scaffold', 'backend'],
    ["backend: Leave version control to the project's repository", 'backend'],
    ['Write shell/main.ts', undefined],
  ])
  assert.deepEqual(steps[0].run, ['true', 'shop', '47001'])
  assert.throws(unanswered, /"database" must be one of postgres, mysql/)
})

test('a pack\'s settled steps run once setup has applied and the answers are recorded, before the commit, each in its pack\'s folder', () => {
  // Given a shell whose API, in backend/, writes a document only once the workflow is set up, and a lone web stack with the same step
  const api = { ...paired.api, settled: () => [{ name: 'Write the document', run: ['true', 'document'] }] }
  const packs = { ...paired, shell, api }
  const answers = readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], database: 'postgres', port: '47001' }), 'a.json', packs)
  const lone = { web: { ...fake.web, settled: () => [{ name: 'Write the document', run: ['true', 'document'] }] } }

  // When each is planned
  const names = plan(emptyDir(), answers, packs).map(({ name, root }) => [name, root])
  const alone = plan(emptyDir(), { name: 'shop', stacks: ['web'] }, lone).map(({ name }) => name)

  // Then the step follows setup and the recorded answers and comes before the commit, in backend/ for the shell and the root alone
  const step = names.findIndex(([name]) => name === 'backend: Write the document')
  assert.deepEqual(names[step], ['backend: Write the document', 'backend'])
  assert.ok(step > names.findIndex(([name]) => name === 'Install the plugins the settings enable'), names.join('\n'))
  assert.ok(step > names.findIndex(([name]) => name === 'Record the answers'), names.join('\n'))
  assert.ok(step < names.findIndex(([name]) => name === 'Stage the project'), names.join('\n'))
  assert.ok(alone.indexOf('Write the document') > alone.indexOf('Record the answers') && alone.indexOf('Write the document') < alone.indexOf('Stage the project'), alone.join('\n'))
})

test('a settled step that fails says the project is set up but not committed, and how to finish it by hand', () => {
  // Given a shell whose API, in backend/, writes a document once the workflow is set up, with a GitHub repository asked for
  const api = { ...paired.api, settled: () => [{ name: 'Write the document', run: ['true', 'document'] }] }
  const packs = { ...paired, shell, api }
  const answers = readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], database: 'postgres', port: '47001', github: 'private' }), 'a.json', packs)

  // When it is planned
  const step = plan(emptyDir(), answers, packs).find(({ name }) => name === 'backend: Write the document')

  // Then its hint runs it again in its folder through sh, leaving the shell where it was, with no parentheses, which fish reads as a command substitution, and no CDPATH lookup, then stages, commits, names the branch and creates the repository, never the whole wizard again
  assert.equal(
    step.hint,
    "the project is set up but not committed; once the cause is fixed, finish it in the project folder: sh -c 'cd \"$0\" && exec \"$@\"' ./backend true document && git add --all -- . && git commit --quiet --message 'Start shop on the skrymer-ai workflow' && git branch --move --force main && gh repo create shop --private --source . --push",
  )
})

test('the hint of a settled step quotes each word a shell would expand, and runs with the tools from mise as the wizard did', async () => {
  // Given the shipped Spring pack, whose settled step names its test with a glob, on a machine where mise supplies Java, and the answers file in the folder
  const packs = await creators()
  const dir = emptyDir()
  const file = join(dir, 'a.json')
  writeFileSync(file, '{}')

  // When it is planned with a GitHub repository asked for
  const step = plan(dir, { ...springAnswers, github: 'private' }, packs, file, javaAt(21)).find(({ hint }) => hint?.startsWith('the project is set up'))

  // Then the hint pastes into bash, zsh and fish alike: the glob and the pathspec held in single quotes, and each step mise ran with Java run under mise exec
  assert.equal(
    step.hint,
    "the project is set up but not committed; once the cause is fixed, finish it in the project folder: mise exec java@temurin-25 -- ./gradlew --quiet test --tests '*.OpenApiDocumentTest' && git add --all -- . ':!a.json' && mise exec java@temurin-25 -- git commit --quiet --message 'Start shop on the skrymer-ai workflow' && git branch --move --force main && gh repo create shop --private --source . --push",
  )
})

test('the hint holds a quote and a backslash as every shell reads them, and names a settled step no command repeats', () => {
  // Given an API whose settled steps write a file, then run a command whose words hold a quote, a backslash, a dollar and a bang, and ones starting with =, which zsh expands, and %, which fish does
  const api = { ...paired.api, settled: () => [{ name: 'Write notes.md', write: 'notes.md', content: () => '' }, { name: 'Say it', run: ['echo', "it's", 'a\\b', '$HOME!', '', '=value', '%self', 'a=b'] }] }
  const packs = { ...paired, shell, api }
  const answers = readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], database: 'postgres', port: '47001', github: 'no' }), 'a.json', packs)

  // When it is planned
  const step = plan(emptyDir(), answers, packs).find(({ name }) => name === 'backend: Write notes.md')

  // Then the written file is named as left to do by hand, the quote and the backslash leave the single quotes, which fish reads differently, the rest stays inside them, and so do the words starting with = and %
  assert.equal(
    step.hint,
    `the project is set up but not committed; once the cause is fixed, finish it in the project folder: by hand, what "backend: Write notes.md" does, which no command repeats; then sh -c 'cd "$0" && exec "$@"' ./backend echo 'it'"'"'s' 'a'"\\\\"'b' '$HOME!' '' '=value' '%self' a=b && git add --all -- . && git commit --quiet --message 'Start shop on the skrymer-ai workflow' && git branch --move --force main`,
  )
})

test('an answer the stack fixes for a pack it uses is not asked, and an answers file may leave it out but not change it', async () => {
  // Given a shell that fixes the API's database to MySQL
  const packs = { ...paired, shell: { ...shell, answers: { database: 'mysql' } } }
  const ask = scripted('shell', 'shop', '47001', 'no')

  // When it is asked, and read from files without the database and with another
  const asked = await askAnswers('/work/shop', packs, ask, { say: () => {} })
  const read = readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], port: '47001' }), 'a.json', packs)
  const changed = () => readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], database: 'postgres', port: '47001' }), 'a.json', packs)

  // Then the database is never asked, both answers hold MySQL, and the other database is refused
  assert.equal(ask.calls.filter((call) => call.includes('Which database?')).length, 0)
  assert.equal(asked.database, 'mysql')
  assert.equal(read.database, 'mysql')
  assert.throws(changed, (error) => error instanceof NewError && error.message === 'a.json: "database" is mysql for Shell, so it can\'t be postgres.')
})

test('an answer the stack restricts for a pack it uses offers only the choices it allows', async () => {
  // Given a shell that allows the API only MySQL
  const packs = { ...paired, shell: { ...shell, answers: { database: ['mysql'] } } }
  const ask = scripted('shell', 'shop', 'mysql', '47001', 'no')

  // When it is asked, and read from a file naming a database it doesn't allow
  const answers = await askAnswers('/work/shop', packs, ask, { say: () => {} })
  const refused = () => readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], database: 'postgres', port: '47001' }), 'a.json', packs)

  // Then the database question offers MySQL alone, and PostgreSQL is refused
  assert.deepEqual(ask.calls.find((call) => call.includes('Which database?')).slice(-1), ['MySQL\tmysql'])
  assert.equal(answers.database, 'mysql')
  assert.throws(refused, /"database" must be one of mysql\./)
})

test('a restricted option is offered only to a stack whose restriction allows it, in the question\'s order', async () => {
  // Given an API offering SQLite and an embedded PostgreSQL only where a stack allows them, and a shell allowing both, listed in the other order
  const options = [...asking.api.questions[0].options, { label: 'SQLite', value: 'sqlite', restricted: true }, { label: 'Embedded PostgreSQL', value: 'embedded-postgres', restricted: true }]
  const api = { ...paired.api, questions: [{ ...asking.api.questions[0], options }] }
  const packs = { ...paired, api, shell: { ...shell, answers: { database: ['embedded-postgres', 'sqlite'] } } }
  const ask = scripted('shell', 'shop', 'sqlite', '47001', 'no')

  // When the shell is asked, and the API alone read from a file naming SQLite
  const answers = await askAnswers('/work/shop', packs, ask, { say: () => {} })
  const alone = () => readAnswers(JSON.stringify({ name: 'shop', stacks: ['api'], database: 'sqlite' }), 'a.json', packs)

  // Then the shell is offered SQLite then the embedded PostgreSQL, and the API alone refuses SQLite, offering only its own choices
  assert.deepEqual(ask.calls.find((call) => call.includes('Which database?')).slice(-2), ['SQLite\tsqlite', 'Embedded PostgreSQL\tembedded-postgres'])
  assert.equal(answers.database, 'sqlite')
  assert.throws(alone, /"database" must be one of postgres, mysql\./)
})

test('a need applies only when the answers match its `when`, in a pack a stack uses too', () => {
  // Given an API needing docker unless its database is SQLite, and a shell using it with SQLite fixed
  const api = { ...paired.api, needs: [{ command: 'curl', install: 'get curl' }, { command: 'docker', install: 'get docker', when: ({ database }) => database !== 'sqlite' }] }
  const packs = { ...paired, api, shell: { ...shell, answers: { database: 'sqlite' } } }

  // When the needs of the API on PostgreSQL, and of the shell, are listed
  const [postgres, shelled] = [{ stacks: ['api'], database: 'postgres' }, { stacks: ['shell'], database: 'sqlite' }].map((answers) => needsOf(answers, packs).map(({ command }) => command))

  // Then docker is needed on PostgreSQL, and not by the shell on SQLite, which still needs curl
  assert.deepEqual(postgres, ['curl', 'docker'])
  assert.deepEqual(shelled, ['curl'])
})

test('mise installs what a used pack needs in that pack\'s folder, and the commit runs with it', () => {
  // Given an API needing Java 25, which mise supplies, used by a shell, on a machine with mise and Java 21
  const java = { command: 'java', install: 'get a JDK', version: { args: ['-version'], pattern: /version "(\d+)/, exact: 25 }, mise: miseJava[0] }
  const packs = { ...paired, api: { ...paired.api, needs: [java] }, shell }

  // When the shell is planned
  const steps = plan(emptyDir(), { name: 'shop', stacks: ['shell'], database: 'postgres', port: '47001', github: 'no' }, packs, '', javaAt(21))

  // Then backend/ installs Java first and its steps run with it, the frontend's don't, and the commit does
  assert.deepEqual(steps.find(({ run }) => run?.[0] === 'mise').root, 'backend')
  assert.deepEqual(steps.find(({ name }) => name === 'backend: Scaffold').mise, miseJava)
  assert.equal(steps.find(({ name }) => name === 'frontend: Scaffold').mise, undefined)
  assert.deepEqual(steps.find(({ name }) => name === 'Commit').mise, miseJava)
})

test('a paired stack that uses another pack builds it in a folder inside its own', () => {
  // Given the UI paired with an API that uses a schema pack, built in its schema/ folder
  const schema = { title: 'Schema', steps: () => [{ name: 'Write schema.sql', write: 'schema.sql', content: () => '' }] }
  const packs = { ...paired, schema, api: { ...paired.api, uses: [{ pack: 'schema', dir: 'schema' }] } }

  // When the pair is planned
  const steps = plan(emptyDir(), { name: 'shop', stacks: ['ui', 'api'], database: 'postgres', github: 'no' }, packs)

  // Then the schema is built in backend/schema/, keeping no repository, before the API's own steps in backend/
  assert.deepEqual(steps.filter(({ root }) => root?.startsWith('backend')).map(({ name, root }) => [name, root]), [
    ['backend/schema: Write schema.sql', 'backend/schema'],
    ["backend/schema: Leave version control to the project's repository", 'backend/schema'],
    ['backend: Scaffold', 'backend'],
    ["backend: Leave version control to the project's repository", 'backend'],
  ])
})

test('a used pack that uses others builds them in folders inside its own, its questions and needs joining, and a stack built around itself is refused', () => {
  // Given a desk stack using the shell in app/, the API needing curl, and a UI that uses the desk, closing a loop
  const api = { ...paired.api, needs: [{ command: 'curl', install: 'get curl' }] }
  const desk = { title: 'Desk', uses: [{ pack: 'shell', dir: 'app' }], steps: () => [] }
  const packs = { ...paired, api, shell, desk }
  const looped = { ...packs, ui: { ...paired.ui, uses: [{ pack: 'desk', dir: 'desk' }] } }
  const file = (answers) => JSON.stringify({ name: 'shop', stacks: ['desk'], database: 'postgres', ...answers })

  // When the desk is read without the shell's port, then with it and planned, its needs listed, and the loop read
  const unanswered = () => readAnswers(file({}), 'a.json', packs)
  const answers = readAnswers(file({ port: '47001' }), 'a.json', packs)
  const steps = plan(emptyDir(), answers, packs)
  const loop = () => readAnswers(file({ port: '47001' }), 'a.json', looped)

  // Then the shell's port is asked of the desk, the UI and API are built in app/frontend/ and app/backend/ before the shell in app/, the UI given the port, the API's need joins, and the loop is refused
  assert.throws(unanswered, /"port" must be text/)
  assert.deepEqual([...new Set(steps.map(({ root }) => root))].slice(0, 3), ['app/frontend', 'app/backend', 'app'])
  assert.deepEqual(steps.find(({ name }) => name === 'app: Write shell/main.ts').root, 'app')
  assert.deepEqual(steps[0].run, ['true', 'shop', '47001'])
  assert.deepEqual(needsOf(answers, packs).map(({ command }) => command), ['curl'])
  assert.throws(loop, (error) => error instanceof NewError && error.message === 'desk uses shell uses ui uses desk, so it would be built inside itself.')
})

/** A desk stack around the shell in app/, the desk fixing [deskAnswers] and the shell [shellAnswers]. */
const deskWith = (deskAnswers, shellAnswers) => ({ ...paired, shell: { ...shell, answers: shellAnswers }, desk: { title: 'Desk', uses: [{ pack: 'shell', dir: 'app' }], answers: deskAnswers, steps: () => [] } })

test('two stacks fixing one answer differently are refused, and two restrictions offer only the choices both allow', async () => {
  // Given a desk and its shell fixing the database apart, restricting it apart, one fixing it outside the other's restriction, and both restricting it to MySQL among others
  const read = (packs) => () => readAnswers(JSON.stringify({ name: 'shop', stacks: ['desk'], database: 'mysql', port: '47001' }), 'a.json', packs)
  const ask = scripted('desk', 'shop', 'mysql', '47001', 'no')

  // When each is read, and the overlapping restrictions asked
  const [clash, disjoint, outside] = [deskWith({ database: 'postgres' }, { database: 'mysql' }), deskWith({ database: ['postgres'] }, { database: ['mysql'] }), deskWith({ database: 'postgres' }, { database: ['mysql'] })].map(read)
  const answers = await askAnswers('/work/shop', deskWith({ database: ['postgres', 'mysql'] }, { database: ['mysql', 'sqlite'] }), ask, { say: () => {} })

  // Then each clash is refused naming both stacks and what they fix, and the overlap offers MySQL alone
  assert.throws(clash, (error) => error instanceof NewError && error.message === 'Shell and Desk fix "database" as mysql and postgres, which no answer satisfies.')
  assert.throws(disjoint, (error) => error instanceof NewError && error.message === 'Shell and Desk fix "database" as one of mysql and one of postgres, which no answer satisfies.')
  assert.throws(outside, (error) => error instanceof NewError && error.message === 'Shell and Desk fix "database" as one of mysql and postgres, which no answer satisfies.')
  assert.deepEqual(ask.calls.find((call) => call.includes('Which database?')).slice(-1), ['MySQL\tmysql'])
  assert.equal(answers.database, 'mysql')
})

test('a restriction on a typed question, or one leaving a choice no option, is refused as the stack\'s mistake', () => {
  // Given a shell restricting its typed port to a list, and one restricting the API's database to a value it doesn't offer
  const read = (answers) => () => readAnswers(JSON.stringify({ name: 'shop', stacks: ['shell'], database: 'postgres', port: '47001' }), 'a.json', { ...paired, shell: { ...shell, answers } })

  // When each is read
  const [typed, none] = [read({ port: ['47001'] }), read({ database: ['sqlite'] })]

  // Then each is refused, naming the stack and the key
  assert.throws(typed, (error) => error instanceof NewError && error.message === 'Shell restricts "port" to one of 47001, but it is typed in, not chosen.')
  assert.throws(none, (error) => error instanceof NewError && error.message === 'Shell restricts "database" to one of sqlite, which none of its options is.')
})

test('a typed default that fails starts from nothing, and one that never reads the login never waits on it', async () => {
  // Given a port default that rejects, a label default from the name alone, and a login lookup that never ends
  const fail = async () => {
    throw new Error('no free port')
  }
  const probing = { app: { title: 'App', questions: [{ key: 'port', header: 'Which port?', default: fail }, { key: 'label', header: 'Label?', default: (_, { name }) => name.toUpperCase() }], steps: () => [] } }
  const ask = scripted('app', 'shop', '47004', 'SHOP', 'no')

  // When the wizard asks
  const answers = await askAnswers('/work/shop', probing, ask, { login: () => new Promise(() => {}), say: () => {} })

  // Then the port starts empty, the label from the name, and both answers are kept
  assert.deepEqual(ask.calls[2].slice(-2), ['--value', ''])
  assert.deepEqual(ask.calls[3].slice(-2), ['--value', 'SHOP'])
  assert.deepEqual([answers.port, answers.label], ['47004', 'SHOP'])
})
