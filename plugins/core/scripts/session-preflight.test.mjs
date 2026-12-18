import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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

test('a plugin the local settings turn off counts as off, though the project enables it', () => {
  // Given project settings that enable kotlin-lsp and local settings that turn it off
  const box = fixture()
  writeFiles(box.project, { '.claude/settings.local.json': JSON.stringify({ enabledPlugins: { 'kotlin-lsp@claude-plugins-official': false } }) })

  // When the session starts
  const { stdout } = runHook(box, pathWith(['kotlin-lsp'], { isolated: true }))

  // Then kotlin-lsp is named as not enabled
  assert.match(warningOf(stdout), /kotlin-lsp@claude-plugins-official isn't enabled/)
})

test('a core loaded from outside the plugin cache, under a project pin, is named with the loaded source and the pin', () => {
  // Given a project pinned to this release, while core loads from this checkout, outside the cache
  const box = fixture({ ref: `v${VERSION}` })

  // When the session starts
  const { stdout } = runHook(box, pathWith(['kotlin-lsp'], { isolated: true }))

  // Then the warning names where core loads from, the pin, and how to let the pin load
  assert.equal(
    warningOf(stdout),
    `skrymer-ai: this machine isn't ready for the workflow, so a gate or plugin will fail later:\n- core ${VERSION} loads from ${PLUGIN_ROOT}, outside Claude Code's plugin cache (${join(box.configDir, 'plugins', 'cache')}), so the project's pin, skrymer-ai v${VERSION} in .claude/settings.json, is shadowed, most likely by a skrymer-ai marketplace added from a local directory: remove it (claude plugin marketplace remove skrymer-ai) and restart, so the pinned release installs.`
  )
})

test('a cached core at another version than the pin is named with the update', () => {
  // Given a project pinned to an older release, and core loading from inside the plugin cache
  const box = fixture({ ref: 'v0.0.1' })
  const cached = join(box.configDir, 'plugins', 'cache', 'skrymer-ai', 'core', VERSION)
  writeFiles(cached, { '.claude-plugin/plugin.json': JSON.stringify({ name: 'core', version: VERSION }) })

  // When the session starts with core loaded from the cache
  const { stdout } = runHook(box, pathWith(['kotlin-lsp'], { isolated: true }), { env: { CLAUDE_PLUGIN_ROOT: cached } })

  // Then the warning names the loaded version and source, and the pin
  assert.equal(
    warningOf(stdout),
    `skrymer-ai: this machine isn't ready for the workflow, so a gate or plugin will fail later:\n- core ${VERSION} loads from ${cached}, but the project pins skrymer-ai v0.0.1 in .claude/settings.json: run claude plugin marketplace update skrymer-ai and restart, so the pinned release loads.`
  )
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
