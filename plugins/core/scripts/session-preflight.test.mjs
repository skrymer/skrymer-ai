import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readEvents } from './events.mjs'
import { writeFiles } from './git-fixture.mjs'
import { pathWith } from './server-stubs.mjs'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'session-preflight.mjs')
const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const VERSION = JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version

const configOf = (body) => `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig(${body})\n`

/**
 * A project with a kotlin-spring root, whose settings enable its plugins and, with [ref], pin
 * skrymer-ai to that release, and a Claude config dir whose plugin cache holds [cached].
 */
function fixture({ ref, settings = {} } = {}) {
  const project = tempDir('session-preflight-project-')
  const marketplaces = ref ? { extraKnownMarketplaces: { 'skrymer-ai': { source: { source: 'github', repo: 'skrymer/skrymer-ai', ref } } } } : {}
  const enabledPlugins = { 'kotlin-lsp@claude-plugins-official': true, 'spring-tools@spring-tools-marketplace': true }
  writeFiles(project, {
    '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { 'kotlin-spring': { roots: ['api'] } } }`),
    '.claude/settings.json': JSON.stringify({ ...marketplaces, enabledPlugins, ...settings }),
    'api/build.gradle.kts': 'plugins { id("org.springframework.boot") }\n',
  })
  const configDir = tempDir('session-preflight-claude-')
  const data = tempDir('session-preflight-data-')
  return { project, configDir, data }
}

/** Runs the hook in [project] with [path] as the PATH, the Claude config at [configDir] and its data in [data]. */
function runHook({ project, configDir, data }, path, { input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }), env = {} } = {}) {
  const started = Date.now()
  const result = spawnSync('node', [HOOK], {
    input,
    encoding: 'utf8',
    env: { ...process.env, PATH: path, CLAUDE_PROJECT_DIR: project, CLAUDE_CONFIG_DIR: configDir, CLAUDE_PLUGIN_DATA: data, ...env },
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, ms: Date.now() - started }
}

/** A PATH holding kotlin-lsp and a `claude` whose plugin list is [plugins], each `[name, version, scope, enabled, projectPath]` of the skrymer-ai marketplace unless its name says another; none when [plugins] is null. */
function machineWith(plugins) {
  const path = pathWith(['kotlin-lsp'], { isolated: true })
  if (!plugins) return path
  const list = plugins.map(([name, version, scope = 'project', enabled = true, projectPath]) => ({ id: name.includes('@') ? name : `${name}@skrymer-ai`, version, scope, enabled, projectPath }))
  writeFileSync(join(path, 'claude'), `#!/bin/sh\n[ "$*" = "plugin list --json" ] || exit 1\necho '${JSON.stringify(list)}'\n`, { mode: 0o755 })
  return path
}

/** Core at [version] in [box]'s plugin cache, as the env names it for the hook. */
function coreInCache(box, version = VERSION) {
  const cached = join(box.configDir, 'plugins', 'cache', 'skrymer-ai', 'core', version)
  writeFiles(cached, { '.claude-plugin/plugin.json': JSON.stringify({ name: 'core', version }) })
  return { CLAUDE_PLUGIN_ROOT: cached }
}

const HEAD = "skrymer-ai: this machine isn't ready for the workflow, so a gate or plugin will fail later:\n- "

/** The one warning the hook printed, or null when it printed none. */
const warningOf = (stdout) => (stdout ? JSON.parse(stdout).systemMessage : null)

test('a missing language server prints one warning naming the fix, and the session goes on', () => {
  // Given a kotlin-spring project, and a PATH without kotlin-lsp
  const box = fixture()

  // When the session starts
  const { status, stdout } = runHook(box, pathWith([], { isolated: true }))

  // Then one warning names kotlin-lsp and its install, for the user and for Claude alike
  assert.equal(status, 0)
  const output = JSON.parse(stdout)
  assert.equal(output.systemMessage, `skrymer-ai: this machine isn't ready for the workflow, so a gate or plugin will fail later:\n- kotlin-lsp is not on the PATH, so the kotlin-lsp plugin does nothing: brew install JetBrains/utils/kotlin-lsp, or unzip a release from https://github.com/Kotlin/kotlin-lsp/releases onto the PATH (it needs Java 17 or newer).`)
  assert.deepEqual(output.hookSpecificOutput, { hookEventName: 'SessionStart', additionalContext: output.systemMessage })
})

test('a machine with everything prints nothing', () => {
  // Given the project and kotlin-lsp on the PATH
  const box = fixture()

  // When the session starts
  const { status, stdout } = runHook(box, pathWith(['kotlin-lsp'], { isolated: true }))

  // Then nothing is printed
  assert.equal(status, 0)
  assert.equal(stdout, '')
})

test('a language server whose plugin isn’t enabled is named with setup as the fix', () => {
  // Given settings that enable no plugin
  const box = fixture({ settings: { enabledPlugins: {} } })

  // When the session starts with every server there
  const { stdout } = runHook(box, pathWith(['kotlin-lsp'], { isolated: true }))

  // Then both of the pack's plugins are named
  assert.match(warningOf(stdout), /- kotlin-lsp@claude-plugins-official isn't enabled, so the kotlin-spring pack goes without it: run \/core:setup, which enables it\.\n- spring-tools@spring-tools-marketplace isn't enabled/)
})

test('an optional plugin turned off on purpose stays off, unwarned, while a language server’s plugin turned off is still named', () => {
  // Given settings that turn Spring Tools off, which ADR 0024 makes optional, and leave kotlin-lsp on
  const off = fixture({ settings: { enabledPlugins: { 'kotlin-lsp@claude-plugins-official': true, 'spring-tools@spring-tools-marketplace': false } } })
  // and settings that leave Spring Tools out altogether
  const missing = fixture({ settings: { enabledPlugins: { 'kotlin-lsp@claude-plugins-official': true } } })

  // When a session starts on each
  const [quiet, named] = [off, missing].map((box) => runHook(box, pathWith(['kotlin-lsp'], { isolated: true })).stdout)

  // Then the one turned off is left be, and the one left out is named
  assert.equal(quiet, '')
  assert.match(warningOf(named), /- spring-tools@spring-tools-marketplace isn't enabled/)
})

test("the project's own kotlin-lsp plugin stands in for the official one, unless it is turned off", () => {
  // Given a project whose settings turn the official plugin off, with setup's plugin for its roots, and with that turned off too
  const manifest = { '.claude/skills/kotlin-lsp-roots/.claude-plugin/plugin.json': '{ "name": "kotlin-lsp-roots" }' }
  const boxWith = (more) => {
    const box = fixture({ settings: { enabledPlugins: { 'kotlin-lsp@claude-plugins-official': false, 'spring-tools@spring-tools-marketplace': true, ...more } } })
    writeFiles(box.project, manifest)
    return box
  }
  const [on, off] = [boxWith({}), boxWith({ 'kotlin-lsp-roots@skills-dir': false })]

  // When a session starts on each
  const [quiet, named] = [on, off].map((box) => runHook(box, pathWith(['kotlin-lsp'], { isolated: true })).stdout)

  // Then only the project with neither is warned
  assert.equal(quiet, '')
  assert.match(warningOf(named), /kotlin-lsp@claude-plugins-official isn't enabled/)
})

test('a plugin the local settings turn off counts as off, though the project enables it', () => {
  // Given project settings that enable kotlin-lsp and local settings that turn it off
  const box = fixture()
  writeFiles(box.project, { '.claude/settings.local.json': JSON.stringify({ enabledPlugins: { 'kotlin-lsp@claude-plugins-official': false } }) })

  // When the session starts
  const { stdout } = runHook(box, pathWith(['kotlin-lsp'], { isolated: true }))

  // Then kotlin-lsp is named as not enabled
  assert.match(warningOf(stdout), /kotlin-lsp@claude-plugins-official isn't enabled/)
})

test('a core loaded from outside the plugin cache, under a project pin, is named with the pin and the steps that load it, none of which removes the marketplace', () => {
  // Given a project pinned to this release, while core loads from this checkout, which the user's own marketplace entry names
  const box = fixture({ ref: `v${VERSION}` })
  writeFiles(box.configDir, { 'settings.json': JSON.stringify({ extraKnownMarketplaces: { 'skrymer-ai': { source: { source: 'directory', path: PLUGIN_ROOT } } } }) })

  // When the session starts
  const { stdout } = runHook(box, machineWith([['core', VERSION]]))

  // Then the warning names where core loads from, the pin, and how to let the pin load, and warns off the removal
  assert.equal(
    warningOf(stdout),
    `${HEAD}core ${VERSION} loads from ${PLUGIN_ROOT}, outside Claude Code's plugin cache (${join(box.configDir, 'plugins', 'cache')}), so the project's pin, skrymer-ai v${VERSION} in .claude/settings.json, is shadowed, most likely by a skrymer-ai marketplace added from a local directory. Removing that marketplace would uninstall its plugins and, run in this project, take the pin out of its settings. Instead:
  1. In ${join(box.configDir, 'settings.json')}, set the source of extraKnownMarketplaces.skrymer-ai to {"source":"github","repo":"skrymer/skrymer-ai","ref":"v${VERSION}"}
  2. claude plugin marketplace add skrymer/skrymer-ai#v${VERSION} --scope user
  3. claude plugin update core@skrymer-ai --scope project
  4. Restart Claude Code`
  )
})

test('plugins behind the pin are named with the commands that load it, one for each, and no other plugin', () => {
  // Given a project pinned to a newer release than the plugins installed for it, one plugin turned off, and one of another marketplace
  const box = fixture({ ref: 'v99.0.0' })

  // When the session starts with core loaded from the cache
  const { stdout } = runHook(box, machineWith([['core', VERSION], ['react', VERSION], ['web-e2e', VERSION], ['desktop', VERSION, 'project', false], ['spring-tools@spring-tools-marketplace', '1.0.0']]), { env: coreInCache(box) })

  // Then the warning gives the marketplace at the pin and an update of the three alone
  assert.equal(
    warningOf(stdout),
    `${HEAD}core ${VERSION}, react ${VERSION}, and web-e2e ${VERSION} are installed, but the project pins skrymer-ai v99.0.0 in .claude/settings.json. To load it:
  1. claude plugin marketplace add skrymer/skrymer-ai#v99.0.0 --scope project
  2. claude plugin update core@skrymer-ai --scope project
  3. claude plugin update react@skrymer-ai --scope project
  4. claude plugin update web-e2e@skrymer-ai --scope project
  5. Restart Claude Code`
  )
})

test('with core at the pin, a plugin behind it is still named, and one at the pin isn’t', () => {
  // Given a project pinned to this release, with core at it and react behind
  const box = fixture({ ref: `v${VERSION}` })

  // When the session starts, and when react is there too
  const [behind, there] = ['0.0.1', VERSION].map((react) => runHook(box, machineWith([['core', VERSION], ['react', react]]), { env: coreInCache(box) }).stdout)

  // Then react alone is named, with its command, and nothing once it is at the pin
  assert.match(warningOf(behind), /- react 0\.0\.1 is installed, but the project pins .*\n {2}1\. claude plugin marketplace add .*\n {2}2\. claude plugin update react@skrymer-ai --scope project\n {2}3\. Restart Claude Code$/)
  assert.equal(there, '')
})

test('another project’s installs are left out, and in a worktree the main checkout’s count', () => {
  // Given a project at its pin with a git worktree, and another project on the machine at an older release
  const box = fixture({ ref: `v${VERSION}` })
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=a@b.c', '-c', 'user.name=a', 'commit', '-qm', 'start'], ['worktree', 'add', '-q', '../' + basename(box.project) + '-tree']]) spawnSync('git', args, { cwd: box.project })
  const tree = `${box.project}-tree`
  const other = ['core', '0.0.1', 'project', true, tempDir('session-preflight-other-')]
  const path = machineWith([['core', VERSION, 'project', true, box.project], other])
  const behind = machineWith([['core', VERSION, 'project', true, box.project], ['react', '0.0.2', 'project', true, box.project], other])

  // When a session starts in the project and in its worktree, and in the worktree once the project's react is behind
  const [main, worktree, late] = [[box, path], [{ ...box, project: tree }, path], [{ ...box, project: tree }, behind]].map(([each, on]) => runHook(each, on, { env: coreInCache(box) }).stdout)
  rmSync(tree, { recursive: true })

  // Then the first two print nothing, and the third names react alone
  assert.equal(main, '')
  assert.equal(worktree, '')
  assert.match(warningOf(late), /- react 0\.0\.2 is installed, but/)
})

test('a pin on a branch or a commit has no version to compare, so nothing is printed', () => {
  // Given projects that pin a branch and a commit, with core installed
  const boxes = ['main', 'f5c9a8b0e0c1976c98e1ae3c5d4cdcf43410cbc5'].map((ref) => fixture({ ref }))

  // When a session starts on each
  const printed = boxes.map((box) => runHook(box, machineWith([['core', VERSION]]), { env: coreInCache(box) }).stdout)

  // Then neither warns
  assert.deepEqual(printed, ['', ''])
})

test('a plugin list that hangs is given up in time for the hook to give both ways', () => {
  // Given a project behind its pin, and a `claude` that answers nothing and ignores being asked to stop
  const box = fixture({ ref: 'v99.0.0' })
  const path = machineWith([])
  writeFileSync(join(path, 'claude'), "#!/bin/sh\ntrap '' TERM\nexec /bin/sleep 20\n", { mode: 0o755 })

  // When the session starts
  const { stdout, ms } = runHook(box, path, { env: coreInCache(box) })

  // Then it ends inside the hook's five seconds with both ways
  assert.ok(ms < 4500, `took ${ms} ms`)
  assert.match(warningOf(stdout), /Installed for this project:[\s\S]*Installed for the user:/)
})

test('a marketplace the user’s settings declare is moved there, and each plugin at the scope it is installed at', () => {
  // Given the marketplace and core at user scope, and core at project scope too
  const box = fixture({ ref: 'v99.0.0' })
  writeFiles(box.configDir, { 'settings.json': JSON.stringify({ extraKnownMarketplaces: { 'skrymer-ai': { source: { source: 'github', repo: 'skrymer/skrymer-ai', ref: `v${VERSION}` } } } }) })

  // When the session starts
  const { stdout } = runHook(box, machineWith([['core', VERSION, 'user'], ['core', VERSION, 'project']]), { env: coreInCache(box) })

  // Then the user's entry comes first, which the add refuses to differ from, and core is updated at both scopes
  assert.ok(
    warningOf(stdout).endsWith(`To load it:
  1. In ${join(box.configDir, 'settings.json')}, set the source of extraKnownMarketplaces.skrymer-ai to {"source":"github","repo":"skrymer/skrymer-ai","ref":"v99.0.0"}
  2. claude plugin marketplace add skrymer/skrymer-ai#v99.0.0 --scope user
  3. claude plugin update core@skrymer-ai --scope user
  4. claude plugin update core@skrymer-ai --scope project
  5. Restart Claude Code`),
    warningOf(stdout)
  )
})

test('plugins updated since this core was loaded need the restart alone', () => {
  // Given a project pinned to a release that is installed, while the session still loads this core
  const box = fixture({ ref: 'v99.0.0' })

  // When the session starts
  const { stdout } = runHook(box, machineWith([['core', '99.0.0']]), { env: coreInCache(box) })

  // Then the warning asks for the restart and no command
  assert.match(warningOf(stdout), /- core \S+ is loaded, but the project pins skrymer-ai v99\.0\.0 in \.claude\/settings\.json, and it is installed: restart Claude Code\.$/)
})

test('where the scope can’t be told, both ways are given, each with its scope named', () => {
  // Given a project behind its pin, on a machine whose plugin list can't be read, and on one whose user settings can't
  const ref = 'v99.0.0'
  const settings = { enabledPlugins: { 'kotlin-lsp@claude-plugins-official': true, 'spring-tools@spring-tools-marketplace': true, 'core@skrymer-ai': true, 'react@skrymer-ai': false } }
  const [unlisted, unreadable] = [fixture({ ref, settings }), fixture({ ref })]
  writeFiles(unreadable.configDir, { 'settings.json': '{ not json' })

  // When a session starts on each
  const noList = warningOf(runHook(unlisted, machineWith(null), { env: coreInCache(unlisted) }).stdout)
  const noSettings = warningOf(runHook(unreadable, machineWith([['core', VERSION]]), { env: coreInCache(unreadable) }).stdout)

  // Then each gives the project's way and the user's, and the second names the file it couldn't read
  for (const warning of [noList, noSettings]) {
    assert.match(warning, /\n {2}Installed for this project:\n {2}1\. claude plugin marketplace add skrymer\/skrymer-ai#v99\.0\.0 --scope project\n {2}2\. claude plugin update core@skrymer-ai --scope project\n {2}3\. Restart Claude Code\n {2}Installed for the user:\n {2}1\. In .*settings\.json, set the source .*\n {2}2\. claude plugin marketplace add skrymer\/skrymer-ai#v99\.0\.0 --scope user\n {2}3\. claude plugin update core@skrymer-ai --scope user\n {2}4\. Restart Claude Code$/)
    assert.doesNotMatch(warning, /react@/)
  }
  assert.ok(noSettings.includes(`${join(unreadable.configDir, 'settings.json')} can't be read as JSON`), noSettings)
})

test('project settings that aren’t JSON are named, since they hold the pin', () => {
  // Given a project whose settings hold a stray comma
  const box = fixture()
  writeFiles(box.project, { '.claude/settings.json': '{ "enabledPlugins": {}, }' })

  // When the session starts
  const { stdout } = runHook(box, machineWith([]))

  // Then the file is named
  assert.match(warningOf(stdout), /- \.claude\/settings\.json can't be read as JSON, so the release it pins isn't known: fix it and restart Claude Code\./)
})

test('a config dir reached through a symlink still holds the cache core loads from', () => {
  // Given a project pinned to this release, a Claude config dir named through a symlink, and core loading from the cache by its real path
  const box = fixture({ ref: `v${VERSION}` })
  const cached = join(box.configDir, 'plugins', 'cache', 'skrymer-ai', 'core', VERSION)
  writeFiles(cached, { '.claude-plugin/plugin.json': JSON.stringify({ name: 'core', version: VERSION }) })
  const linked = join(tempDir('session-preflight-link-'), 'claude')
  symlinkSync(box.configDir, linked)

  // When the session starts with CLAUDE_CONFIG_DIR naming the symlink
  const { stdout } = runHook({ ...box, configDir: linked }, pathWith(['kotlin-lsp'], { isolated: true }), { env: { CLAUDE_PLUGIN_ROOT: realpathSync(cached) } })

  // Then core counts as loaded from the cache at the pinned version: nothing is printed
  assert.equal(stdout, '')
})

test('a project with no pin gets no pin warning', () => {
  // Given a project that pins no release, and core loading from this checkout
  const box = fixture()

  // When the session starts
  const { stdout } = runHook(box, pathWith(['kotlin-lsp'], { isolated: true }))

  // Then nothing is printed
  assert.equal(stdout, '')
})

/** The cache file the hook wrote under [data]. */
const cacheFile = (data) => {
  const dir = join(data, 'preflight')
  const [file] = readdirSync(dir)
  return join(dir, file)
}

test('a command found once is cached for the PATH, so a second session doesn’t look again', () => {
  // Given a first session that finds kotlin-lsp
  const box = fixture()
  const path = pathWith(['kotlin-lsp'], { isolated: true })
  runHook(box, path)

  // When kotlin-lsp leaves that PATH and a second session starts
  rmSync(join(path, 'kotlin-lsp'))
  const { stdout } = runHook(box, path)

  // Then the cached answer stands: nothing is printed
  assert.equal(stdout, '')
  assert.deepEqual(JSON.parse(readFileSync(cacheFile(box.data), 'utf8')).found.includes('kotlin-lsp'), true)
})

test('a cached answer older than a day is looked up again', () => {
  // Given a cache that found kotlin-lsp two days ago, which has since left the PATH
  const box = fixture()
  const path = pathWith(['kotlin-lsp'], { isolated: true })
  runHook(box, path)
  const file = cacheFile(box.data)
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), at: Date.now() - 2 * 24 * 3600 * 1000 }))
  rmSync(join(path, 'kotlin-lsp'))

  // When a session starts
  const { stdout } = runHook(box, path)

  // Then kotlin-lsp is looked up again, and named
  assert.match(warningOf(stdout), /kotlin-lsp is not on the PATH/)
})

test('a missing command is never cached, so installing it clears the warning at the next session', () => {
  // Given a session that warned about kotlin-lsp
  const box = fixture()
  const path = pathWith([], { isolated: true })
  assert.match(warningOf(runHook(box, path).stdout), /kotlin-lsp/)

  // When kotlin-lsp is installed on that PATH and a session starts
  writeFileSync(join(path, 'kotlin-lsp'), '#!/bin/sh\n', { mode: 0o755 })
  const { stdout } = runHook(box, path)

  // Then nothing is printed
  assert.equal(stdout, '')
})

test('another PATH gets its own cache', () => {
  // Given a session that found kotlin-lsp on one PATH
  const box = fixture()
  runHook(box, pathWith(['kotlin-lsp'], { isolated: true }))

  // When a session starts on a PATH without it
  const { stdout } = runHook(box, pathWith([], { isolated: true }))

  // Then that PATH is looked up afresh
  assert.match(warningOf(stdout), /kotlin-lsp is not on the PATH/)
})

test('a cache it can’t write or read fails open: the warning still prints and the session goes on', () => {
  // Given a plugin data dir that is a file, so no cache can be kept there, and a corrupt cache elsewhere
  const box = fixture()
  const blocked = join(tempDir('session-preflight-blocked-'), 'data')
  writeFileSync(blocked, 'not a dir')

  // When the session starts
  const { status, stdout } = runHook({ ...box, data: blocked }, pathWith([], { isolated: true }))

  // Then it still warns, and exits 0
  assert.equal(status, 0)
  assert.match(warningOf(stdout), /kotlin-lsp is not on the PATH/)
})

test('a corrupt cache file is read as empty', () => {
  // Given a cache file that holds no JSON
  const box = fixture()
  const path = pathWith(['kotlin-lsp'], { isolated: true })
  runHook(box, path)
  writeFileSync(cacheFile(box.data), '{ not json')

  // When a session starts
  const { status, stdout } = runHook(box, path)

  // Then it looks again and finds everything
  assert.equal(status, 0)
  assert.equal(stdout, '')
})

test('a project config that doesn’t load fails open, silently: the context hook names its errors', () => {
  // Given a project config that throws
  const box = fixture()
  writeFiles(box.project, { '.claude/skrymer-ai.config.mjs': 'throw new Error("broken")\n' })

  // When the session starts
  const { status, stdout, stderr } = runHook(box, pathWith([], { isolated: true }))

  // Then it prints nothing and exits 0
  assert.equal(status, 0)
  assert.equal(stdout, '')
  assert.equal(stderr, '')
})

test('input that is no JSON, and no project dir, fail open', () => {
  // Given a hook input that isn't JSON, and no CLAUDE_PROJECT_DIR
  const box = fixture()

  // When the session starts
  const { status, stdout } = runHook(box, pathWith([], { isolated: true }), { input: 'garbage', env: { CLAUDE_PROJECT_DIR: '' } })

  // Then it exits 0 having printed nothing
  assert.equal(status, 0)
  assert.equal(stdout, '')
})

test('the check stays well inside the hook’s timeout', () => {
  // Given the project on a PATH lacking everything, with no cache yet
  const box = fixture()

  // When the session starts
  const { ms } = runHook(box, pathWith([], { isolated: true }))

  // Then it ends in under two seconds of its five
  assert.ok(ms < 2000, `took ${ms} ms`)
})

test('the session’s preflight logs whether it warned and what was lacking to the issue’s event log, with the session it ran in', () => {
  // Given a kotlin-spring project on the branch of issue 7, and a PATH without kotlin-lsp
  const box = fixture()
  for (const args of [['init', '-q', '-b', '7-spring-tools'], ['-c', 'user.email=a@b.c', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m', 'start']]) spawnSync('git', args, { cwd: box.project })

  // When a session starts
  const { status } = runHook(box, pathWith([], { isolated: true }), { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'sess-7' }) })

  // Then the log holds one warning event naming kotlin-lsp by its command alone, in that session
  assert.equal(status, 0)
  const events = readEvents(join(box.project, '.git', 'skrymer-ai', 'events', '7.jsonl'))
  assert.deepEqual(
    events.map(({ type, by, session, mode, outcome, lacking }) => [type, by, session, mode, outcome, lacking]),
    [['preflight', 'session-preflight', 'sess-7', 'session', 'warn', ['kotlin-lsp']]]
  )
})

test('the hook runs at session start in a group of its own with a 5 s timeout, beside the context and the session ledger', () => {
  // Given core's hooks.json
  const { hooks } = JSON.parse(readFileSync(join(dirname(HOOK), '..', 'hooks', 'hooks.json'), 'utf8'))

  // When its SessionStart groups are read
  const groups = hooks.SessionStart.map((group) => group.hooks.map(({ command, timeout }) => [command.split('/').at(-1).replace(/"$/, ''), timeout]))

  // Then this hook has its own group, so its timeout is its own, and the context and ledger hooks still run, and no other event runs it
  assert.ok(groups.some((group) => group.length === 1 && group[0][0] === 'session-preflight.mjs' && group[0][1] === 5), JSON.stringify(groups))
  assert.ok(groups.flat().some(([script]) => script === 'session-context.mjs'))
  assert.ok(groups.flat().some(([script]) => script === 'session-ledger.mjs'))
  const elsewhere = Object.entries(hooks).filter(([event, list]) => event !== 'SessionStart' && JSON.stringify(list).includes('session-preflight.mjs')).map(([event]) => event)
  assert.deepEqual(elsewhere, [])
})
