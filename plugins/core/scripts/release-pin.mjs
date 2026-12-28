/**
 * Whether the release a project pins is the one its machine loads, and the commands that load it
 * (ADR 0042). Each plugin is installed at a scope of its own and updated on its own, and
 * `claude plugin marketplace update` leaves the marketplace on the ref it was added with, so the
 * steps depend on what is installed where. `claude plugin list --json` tells it.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

const MARKETPLACE = 'skrymer-ai'
const REPO = 'skrymer/skrymer-ai'
/** Well inside the session hook's five seconds; the list takes about one. */
const LIST_TIMEOUT_MS = 3000

/** The settings file of the project that pins the marketplace, as the warnings name it. */
const PROJECT_SETTINGS = join('.claude', 'settings.json')

/** The JSON in [file], or null when it is missing or isn't JSON. */
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** [path] with its symlinks resolved, as far as it exists, so a symlinked config dir still holds its cache. */
function real(path) {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/** The Claude Code config dir, where user settings and the plugin cache live. */
const claudeConfigDir = (env) => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

/**
 * The plugins Claude Code enables for [projectDir]: its user, project and local settings'
 * `enabledPlugins`, a later one overriding an earlier (https://code.claude.com/docs/en/settings#settings-precedence).
 */
export function enabledPlugins(projectDir, env) {
  const layers = [join(claudeConfigDir(env), 'settings.json'), join(projectDir, PROJECT_SETTINGS), join(projectDir, '.claude', 'settings.local.json')]
  return Object.assign({}, ...layers.map((file) => readJson(file)?.enabledPlugins ?? {}))
}

/** The name of a plugin of this marketplace, from its [id], or null for another marketplace's. */
const ours = (id) => (id.endsWith(`@${MARKETPLACE}`) ? id.slice(0, -MARKETPLACE.length - 1) : null)

/** The folders a plugin installed for the project at [projectDir] is recorded under: its own, and in a git worktree the main checkout's. */
function installFolders(projectDir) {
  const [top, gitDir] = spawnSync('git', ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { cwd: projectDir, encoding: 'utf8' }).stdout?.split('\n') ?? []
  return [real(projectDir), ...(gitDir ? [real(join(dirname(gitDir), relative(real(top), real(projectDir))))] : [])]
}

/**
 * This marketplace's plugins enabled in [projectDir], each `{ name, version, scope }` for every scope it is
 * installed at, or null when Claude Code lists no core for it. The list holds every project's installs, and
 * marks one enabled by its id alone, so another project's is told by its `projectPath`.
 */
function installedPlugins(projectDir, env) {
  const { stdout } = spawnSync('claude', ['plugin', 'list', '--json'], { cwd: projectDir, env, encoding: 'utf8', timeout: LIST_TIMEOUT_MS, killSignal: 'SIGKILL' })
  try {
    const folders = installFolders(projectDir)
    const here = ({ projectPath }) => !projectPath || folders.includes(real(projectPath))
    const plugins = JSON.parse(stdout).flatMap((plugin) => (plugin.enabled && plugin.version && ours(plugin.id) && here(plugin) ? [{ name: ours(plugin.id), version: plugin.version, scope: plugin.scope }] : []))
    return plugins.some(({ name }) => name === 'core') ? plugins : null
  } catch {
    return null
  }
}

/** The steps that load the release [ref] of a marketplace declared at [scope], with [plugins] to update, each `{ name, scope }`; [settings] is the user's settings file. */
export function upgradeSteps(ref, scope, plugins, settings = '~/.claude/settings.json') {
  const source = JSON.stringify({ source: 'github', repo: REPO, ref })
  return [
    ...(scope === 'user' ? [`In ${settings}, set the source of extraKnownMarketplaces.${MARKETPLACE} to ${source}`] : []),
    `claude plugin marketplace add ${REPO}#${ref} --scope ${scope}`,
    ...plugins.map((plugin) => `claude plugin update ${plugin.name}@${MARKETPLACE} --scope ${plugin.scope}`),
    'Restart Claude Code',
  ]
}

const numbered = (steps) => steps.map((step, i) => `\n  ${i + 1}. ${step}`).join('')

/**
 * A line when this machine doesn't load the release the project at [projectDir] pins in its settings,
 * with the steps that load it: when core loads from outside Claude Code's plugin cache, as a marketplace
 * added from a local directory makes it, or when core or another of this marketplace's plugins is at
 * another version than the pinned tag. A pin on a branch or a commit has no version to compare. [pluginRoot] is where core loads from, as Claude Code names it.
 * None for a project that pins no release.
 */
export function pinProblems(pluginRoot, projectDir, env = process.env) {
  const project = readJson(join(projectDir, PROJECT_SETTINGS))
  if (!project && existsSync(join(projectDir, PROJECT_SETTINGS))) return [`${PROJECT_SETTINGS} can't be read as JSON, so the release it pins isn't known: fix it and restart Claude Code.`]
  const ref = project?.extraKnownMarketplaces?.[MARKETPLACE]?.source?.ref
  if (typeof ref !== 'string' || !ref) return []
  const version = readJson(join(pluginRoot, '.claude-plugin', 'plugin.json'))?.version ?? 'of no version'
  const pin = `skrymer-ai ${ref} in ${PROJECT_SETTINGS}`
  const pinned = ref.replace(/^v/, '')
  const cache = join(claudeConfigDir(env), 'plugins', 'cache')
  const fromCache = relative(real(cache), real(pluginRoot))
  const shadowed = fromCache.startsWith('..') || isAbsolute(fromCache)

  if (!shadowed && !/^\d+\.\d+\.\d+$/.test(pinned)) return []

  const installed = installedPlugins(projectDir, env)
  const behind = installed?.filter((plugin) => shadowed || plugin.version !== pinned)
  if (!shadowed && version === pinned && !behind?.length) return []
  if (behind && !behind.length) return [`core ${version} is loaded, but the project pins ${pin}, and it is installed: restart Claude Code.`]

  const settings = join(claudeConfigDir(env), 'settings.json')
  const user = readJson(settings)
  const unreadable = !user && existsSync(settings)
  const enabled = Object.entries(enabledPlugins(projectDir, env)).flatMap(([id, on]) => (on === true && ours(id) ? [ours(id)] : []))
  const names = [...new Set(['core', ...enabled, ...(behind ?? []).map(({ name }) => name)])]
  const way = (scope, plugins = names.map((name) => ({ name, scope }))) => numbered(upgradeSteps(ref, scope, plugins, settings))
  const steps = behind && !unreadable ? way(user?.extraKnownMarketplaces?.[MARKETPLACE] ? 'user' : 'project', behind) : `\n  Installed for this project:${way('project')}\n  Installed for the user:${way('user')}`
  const why = unreadable ? ` ${settings} can't be read as JSON, so where the marketplace is declared isn't known.` : ''
  if (shadowed) {
    return [`core ${version} loads from ${pluginRoot}, outside Claude Code's plugin cache (${cache}), so the project's pin, ${pin}, is shadowed, most likely by a ${MARKETPLACE} marketplace added from a local directory. Removing that marketplace would uninstall its plugins and, run in this project, take the pin out of its settings.${why} Instead:${steps}`]
  }
  const found = [...new Set((behind ?? [{ name: 'core', version }]).map((plugin) => `${plugin.name} ${plugin.version}`))]
  return [`${new Intl.ListFormat('en').format(found)} ${found.length > 1 ? 'are' : 'is'} installed, but the project pins ${pin}.${why} To load it:${steps}`]
}
