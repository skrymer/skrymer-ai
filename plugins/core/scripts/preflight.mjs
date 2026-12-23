#!/usr/bin/env node
/**
 * The workflow's preflight: what the machine and the repo need before the work spends anything
 * (ADR 0042). It never installs anything.
 *
 *   node preflight.mjs                     what every session needs: the enabled packs' language
 *                                          servers and plugins, mise, the packs' tools, and whether
 *                                          the loaded core is the release the project pins. Report
 *                                          only, as setup is (ADR 0021): it always exits 0.
 *   node preflight.mjs --sign-off [--base <ref>] [--issue <n>]... [--ci] [--full]
 *                                          what the sign-off needs: core's own checks (a base for the
 *                                          briefs, a tree git can commit on, gh signed in when the
 *                                          issue is on GitHub, jscpd for the duplication gate) and
 *                                          the union of the enabled packs' readiness checks over the
 *                                          gates the plan selects, plus each build step's. Exits 1
 *                                          naming each fix when any isn't ready. In CI (--ci, or the
 *                                          CI variable set), whose checkout is detached, a detached
 *                                          HEAD is no reason to stop; a half-done merge still is.
 *                                          Each issue the change delivers takes its own --issue, and
 *                                          <n> may be the path of one kept as a local file. An
 *                                          issue with no filled-in States line gets a warning, never
 *                                          a stop (ADR 0060).
 *
 * The session start runs the first through session-preflight.mjs, cached and failing open. The
 * sign-off runs the second before its plan, so a missing engine stops it before any agent is spawned.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { changedOnBranch, defaultBranch } from './branch.mjs'
import { loadConfig, loadPack, packDir } from './config.mjs'
import { logEvent } from './events.mjs'
import { statesOf } from './issue-states.mjs'
import { JSCPD, machineNeeds, missingCommands, onPath, readiness } from './machine.mjs'
import { measure as measureMutation } from './mutation.mjs'
import { SMALL_GATES, sizeOf } from './change-size.mjs'
import { lastPlan, runningPlan } from './sign-off-state.mjs'
import { measure } from './sign-off.mjs'
import { listeners, processName } from './verify-stack.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')
const MARKETPLACE = 'skrymer-ai'
const GIT_TIMEOUT_MS = 5000
const GH_TIMEOUT_MS = 10_000
const JSCPD_TIMEOUT_MS = 8000

class Stop extends Error {}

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
export const claudeConfigDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

/** The fragments of the packs [config] enables, each once, with its name. */
async function enabledFragments(config, pluginRoot) {
  const packs = [...new Set(config.stacks.map(({ pack }) => pack))]
  return Promise.all(packs.map(async (pack) => ({ pack, fragment: await loadPack(packDir(pluginRoot, pack)) })))
}

/**
 * What every session needs on the PATH, as `missingCommands` takes it: the enabled packs' language
 * servers, mise where the project has a mise config, and the command of each readiness check that
 * applies, whatever gate it is for, since only the sign-off runs them.
 */
function sessionNeeds(config, fragments, projectDir) {
  const tools = config.ready.filter(({ error }) => !error).map(({ command, why, install }) => ({ command, why, install }))
  return [...machineNeeds(fragments.map(({ fragment }) => fragment), projectDir), ...tools]
}

/**
 * The plugins Claude Code enables for [projectDir]: its user, project and local settings'
 * `enabledPlugins`, a later one overriding an earlier (https://code.claude.com/docs/en/settings#settings-precedence).
 */
function enabledPlugins(projectDir, env) {
  const layers = [join(claudeConfigDir(env), 'settings.json'), join(projectDir, PROJECT_SETTINGS), join(projectDir, '.claude', 'settings.local.json')]
  return Object.assign({}, ...layers.map((file) => readJson(file)?.enabledPlugins ?? {}))
}

/**
 * A line for each plugin an enabled pack runs with that the settings don't enable: a language server's
 * plugin unless it is on, and one of the pack's own, which are optional (ADR 0024), only when no
 * settings name it, since one turned off is kept off.
 */
function pluginProblems(fragments, projectDir, env) {
  const enabled = enabledPlugins(projectDir, env)
  const wanted = fragments.flatMap(({ pack, fragment }) => [
    ...(fragment.lsp ?? []).map(({ plugin }) => ({ pack, plugin, off: enabled[plugin] !== true })),
    ...(fragment.plugins ?? []).map((plugin) => ({ pack, plugin, off: !(plugin in enabled) })),
  ])
  const unique = wanted.filter((each, i) => wanted.findIndex(({ plugin }) => plugin === each.plugin) === i)
  return unique.filter(({ off }) => off).map(({ pack, plugin }) => `${plugin} isn't enabled, so the ${pack} pack goes without it: run /core:setup, which enables it.`)
}

/**
 * A line when the loaded core isn't the release the project pins in its settings: when it loads from
 * outside Claude Code's plugin cache, as a marketplace added from a local directory makes it, or at
 * another version than the pinned tag. [pluginRoot] is where core loads from, as Claude Code names it.
 * None for a project that pins no release.
 */
export function pinProblems(pluginRoot, projectDir, env = process.env) {
  const ref = readJson(join(projectDir, PROJECT_SETTINGS))?.extraKnownMarketplaces?.[MARKETPLACE]?.source?.ref
  if (typeof ref !== 'string' || !ref) return []
  const version = readJson(join(pluginRoot, '.claude-plugin', 'plugin.json'))?.version ?? 'of no version'
  const pin = `skrymer-ai ${ref} in ${PROJECT_SETTINGS}`
  const cache = join(claudeConfigDir(env), 'plugins', 'cache')
  const fromCache = relative(real(cache), real(pluginRoot))
  if (fromCache.startsWith('..') || isAbsolute(fromCache)) {
    return [`core ${version} loads from ${pluginRoot}, outside Claude Code's plugin cache (${cache}), so the project's pin, ${pin}, is shadowed, most likely by a ${MARKETPLACE} marketplace added from a local directory: remove it (claude plugin marketplace remove ${MARKETPLACE}) and restart, so the pinned release installs.`]
  }
  if (ref.replace(/^v/, '') !== version) return [`core ${version} loads from ${pluginRoot}, but the project pins ${pin}: run claude plugin marketplace update ${MARKETPLACE} and restart, so the pinned release loads.`]
  return []
}

/**
 * Every line the session start warns with for [config] in [projectDir], [has] telling whether a
 * command is on the PATH: what the machine lacks, the plugins left off, and a pin the loaded core
 * doesn't match.
 */
export async function sessionProblems(config, projectDir, { pluginRoot = PLUGIN_ROOT, loadedFrom = pluginRoot, has = onPath, env = process.env } = {}) {
  const fragments = await enabledFragments(config, pluginRoot)
  return [...missingCommands(sessionNeeds(config, fragments, projectDir), has), ...pluginProblems(fragments, projectDir, env), ...pinProblems(loadedFrom, projectDir, env)]
}

/** git in [dir] with [args]: its result, never thrown. */
const gitIn = (dir, args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: GIT_TIMEOUT_MS })

/** Why the briefs have no base in [dir], `--base` naming [base] or else origin's default branch, or null when they do. */
function baseProblem(dir, base) {
  if (base !== undefined) return gitIn(dir, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).status === 0 ? null : `--base ${base} names no commit: pass a branch, tag or commit that exists.`
  try {
    defaultBranch(dir, { timeout: GIT_TIMEOUT_MS })
    return null
  } catch (error) {
    return `no base to diff the change against (${error.message}): add the remote and run git remote set-head origin -a, or pass --base <ref>.`
  }
}

/** The operations git leaves half done, by the file it keeps while one is in progress. */
const IN_PROGRESS = [
  ['MERGE_HEAD', 'a merge'],
  ['rebase-merge', 'a rebase'],
  ['rebase-apply', 'a rebase or am'],
  ['CHERRY_PICK_HEAD', 'a cherry-pick'],
  ['REVERT_HEAD', 'a revert'],
]

/**
 * Why the tree in [dir] is one the sign-off can't commit on, or null: an operation left half done,
 * files unmerged, or a detached HEAD, which [ci] forgives, as a CI checkout is detached. Uncommitted
 * work is no reason: the sign-off commits it.
 */
function treeProblem(dir, { ci = false } = {}) {
  const paths = gitIn(dir, ['rev-parse', '--path-format=absolute', ...IN_PROGRESS.flatMap(([name]) => ['--git-path', name])]).stdout.split('\n')
  const operation = IN_PROGRESS.find((_, i) => paths[i] && existsSync(paths[i]))?.[1]
  const unmerged = [...new Set(gitIn(dir, ['-c', 'core.quotePath=false', 'diff', '--name-only', '--diff-filter=U']).stdout.split('\n').filter(Boolean))]
  if (operation || unmerged.length) {
    const files = unmerged.length ? `, with ${unmerged.join(', ')} unmerged` : ''
    return `${operation ?? 'a merge'} is in progress${files}: resolve it and commit, or abort it, before signing off.`
  }
  if (!ci && gitIn(dir, ['symbolic-ref', '-q', 'HEAD']).status !== 0) return 'HEAD is detached, so the sign-off has no branch to commit and push: switch to the feature branch.'
  return null
}

/** The check that jscpd, which the duplication gate runs, is in npx's cache or downloadable, downloading nothing; or the one SKRYMER_AI_JSCPD names. */
function jscpdCheck(projectDir, env) {
  const override = env.SKRYMER_AI_JSCPD?.trim()
  // The sign-off runs no scan itself, but each fix it pins writes a test, which the gate scans (ADR 0008) and, without jscpd, fails open on.
  const why = "the duplication gate lets through, unscanned, every test the sign-off's fixes write"
  if (override) {
    const [command, ...prefix] = override.split(/\s+/)
    return { label: 'core, duplication', command, args: [...prefix, '--version'], cwd: projectDir, why, install: `fix SKRYMER_AI_JSCPD, or unset it to run the pinned ${JSCPD} through npx`, timeout: JSCPD_TIMEOUT_MS }
  }
  // npm view reads the registry's metadata for the version alone, so a first scan can download it.
  const script = `npx --offline -y ${JSCPD} --version >/dev/null 2>&1 || npm view ${JSCPD} version >/dev/null 2>&1`
  return { label: 'core, duplication', command: 'sh', args: ['-c', script], cwd: projectDir, why, install: `reach the npm registry once, or fetch it ahead with npx -y ${JSCPD} --version`, timeout: JSCPD_TIMEOUT_MS }
}

/**
 * Whether the branch touched a stack, as the sign-off's check decides it: `sign-off.mjs`'s own
 * measure. A branch it can't measure touches every stack, so the base check names why.
 */
function touchedBy(config, projectDir) {
  try {
    return measure(projectDir, config.check, () => {}, { fetch: false }).touches
  } catch {
    return () => true
  }
}

/**
 * Whether the mutation sweep would mutate anything at a stack, as `mutation.mjs` scopes it: a changed
 * file its `source` matches, not a test, not one the TDD gate ignores. Measured from the refs the clone
 * has, fetching nothing. A branch it can't measure mutates everywhere, so the base check names why.
 */
function mutatedBy(config, projectDir) {
  try {
    const { scopeOf } = measureMutation(projectDir, config.tdd.ignore, () => {}, { fetch: false })
    return (stack) => scopeOf(stack).length > 0
  } catch {
    return () => true
  }
}

/**
 * The host gh is asked about: GH_HOST as gh reads it, else origin's host, else github.com
 * (https://cli.github.com/manual/gh_help_environment). Without --hostname, gh auth status passes
 * on any host signed in, though the tracker's is not.
 */
function trackerHost(projectDir, env) {
  if (env.GH_HOST?.trim()) return env.GH_HOST.trim()
  const url = gitIn(projectDir, ['remote', 'get-url', 'origin']).stdout?.trim() ?? ''
  const host = /^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)/i.exec(url)?.[1] ?? /^(?:[^@/]+@)?([^/:]+):(?!\/)/.exec(url)?.[1]
  return host || 'github.com'
}

/** The check that nothing holds the dev port of each verify stack with one, as verify-stack.mjs refuses to start on a held port. */
const portChecks = (stacks) =>
  stacks
    .filter((stack) => stack.dev?.port)
    .map(({ root, dev: { port } }) => ({
      label: `core (${root || '.'}), verify`,
      test: () => {
        const holder = listeners(port)[0]
        return holder === undefined ? null : `port ${port} is already held by ${processName(holder)}, so the walk-through would drive another app: stop that server, or set the stack's verify.dev.port to a free one.`
      },
    }))

/**
 * The checks the sign-off runs before its plan: core's own, then each pack check that applies, each
 * `{ label, command, args, cwd, why, install, timeout }` or `{ label, test }`. A pack check applies
 * at a root its gate runs at: the build step (`check`) and the mutation sweep only at a root the
 * branch touched, as the sign-off runs them; another selected gate wherever it runs, an engine gate
 * only at a root whose pack provides the engine there.
 */
export function signOffChecks(config, projectDir, { base, issues = [], ci = false, env = process.env, gates = config.signOff.gates } = {}) {
  const engines = { mutation: config.mutation, verify: config.verify }
  const touches = touchedBy(config, projectDir)
  const mutates = mutatedBy(config, projectDir)
  const at = (list, { pack, root }) => list.find((stack) => stack.pack === pack && stack.root === root)
  const selected = (entry) => {
    if (entry.gate === 'check') return Boolean(at(config.check, entry)) && touches(at(config.check, entry))
    if (!gates.includes(entry.gate)) return false
    if (engines[entry.gate] && !at(engines[entry.gate], entry)) return false
    return entry.gate !== 'mutation' || mutates(at(config.mutation, entry))
  }
  const verifying = gates.includes('verify') ? portChecks(config.verify) : []
  const tracked = config.tracker.kind === 'github' ? issues.filter((issue) => !isLocal(projectDir, issue, 'github')) : []
  const core = [
    { label: 'core, briefs', test: () => baseProblem(projectDir, base) },
    { label: 'core, tree', test: () => treeProblem(projectDir, { ci }) },
    ...(tracked.length
      ? [signedIn(projectDir, env, `the acceptance ledger and verify can't read issue ${tracked.map((issue) => `#${issue}`).join(' and ')}`)]
      : []),
    ...(config.duplication.length ? [jscpdCheck(projectDir, env)] : []),
    ...verifying,
  ]
  const packs = config.ready.filter(selected).map(({ pack, root, gate, command, args, why, install, timeout, error }) => {
    const label = `${pack} (${root || '.'}), ${gate}`
    return error ? { label, test: () => error } : { label, command, args, cwd: join(projectDir, root), why, install, timeout }
  })
  // The same probe in the same root runs once, though several gates need it; each broken check is its own.
  const key = (check) => (check.test ? check : JSON.stringify([check.command, check.args, check.cwd]))
  return [...core, ...packs.filter((check, i) => packs.findIndex((other) => key(other) === key(check)) === i)]
}

/** The check that gh is signed in to the tracker's host, which is needed for [why]. */
const signedIn = (projectDir, env, why) => ({ label: 'core, tracker', command: 'gh', args: ['auth', 'status', '--hostname', trackerHost(projectDir, env)], cwd: projectDir, why, install: 'install the GitHub CLI (https://cli.github.com), then sign in with gh auth login', timeout: GH_TIMEOUT_MS })

/** What keeps the sign-off from publishing the decisions it takes to a GitHub tracker, as lines to warn with, when no issue there had gh checked already. */
async function unpublishable(config, projectDir, checks) {
  if (config.tracker.kind !== 'github' || checks.some(({ label }) => label === 'core, tracker')) return []
  return runChecks([signedIn(projectDir, process.env, "the sign-off can't publish a decision it takes for the user's review, which its close needs")])
}

const ISSUE_NUMBER = /^\d+$/
const ISSUE_BYTES = 20 * 1024 * 1024

/**
 * Whether [issue] names a file in [projectDir], as an issue on a local tracker does. On GitHub a bare
 * number is always the tracker's, whatever file has that name. A path that can't be looked up is no file.
 */
function isLocal(projectDir, issue, kind) {
  if (kind === 'github' && ISSUE_NUMBER.test(issue)) return false
  try {
    return statSync(resolve(projectDir, issue)).isFile()
  } catch {
    return false
  }
}

/** The text of [issue], a local file's or the body and comments of one on GitHub, or null when it can't be read. */
function issueText(projectDir, issue, { kind }) {
  if (isLocal(projectDir, issue, kind)) {
    try {
      return readFileSync(resolve(projectDir, issue), 'utf8')
    } catch {
      return null
    }
  }
  if (kind !== 'github') return null
  const gh = spawnSync('gh', ['issue', 'view', issue, '--json', 'body,comments', '--jq', '[.body, .comments[].body] | join("\n\n")'], { cwd: projectDir, encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: ISSUE_BYTES })
  return gh.status === 0 ? gh.stdout : null
}

/**
 * The warning that [issue] doesn't say what it settled of its states, that nobody confirmed them, or that
 * it couldn't be read, or null. It never reads the branch: telling a new screen or endpoint from its code goes wrong both ways,
 * and an issue that has no states to settle says so in the line.
 */
export function statesWarning({ tracker }, projectDir, issue) {
  const text = issueText(projectDir, issue, tracker)
  const name = ISSUE_NUMBER.test(issue) ? `issue #${issue}` : `the issue "${issue}"`
  if (text === null) return `${name} could not be read, so whether it settles its states was not checked. Pass a GitHub issue's number, or the path of the file of a local one.`
  const states = statesOf(text)
  if (states === 'settled') return null
  if (states === 'proposed') return `${name} has states that were proposed and that nobody confirmed, so the user should check those criteria when they review the change. Once they have, take "not yet confirmed" off its **States:** line.`
  return `${name} has no filled-in **States:** line, so nothing says its loading, empty, error and boundary behaviour was settled (${join(PLUGIN_ROOT, 'reference', 'states.md')}). What nobody settled comes up in the sign-off one finding at a time.`
}

/**
 * What each of the session's lines [problems] is about, for the event log (ADR 0043): its first word,
 * the command, the plugin or core. Never the line, which can
 * carry a path or a host.
 */
export const lackingOf = (problems) => problems.map((line) => line.split(' ')[0])

/** [args] as a person reads them: a path by its file name. */
const shown = (command, args) => [command, ...args].map((word) => (isAbsolute(word) ? basename(word) : word)).join(' ')

/**
 * A line for each of [checks] that isn't ready, naming why it is needed and its fix: a check whose
 * command isn't on the PATH, whose command fails or runs past its timeout, or whose test finds a problem.
 * The probes run side by side, so the wait is the slowest one's, and the lines keep [checks]' order.
 */
export async function runChecks(checks, { has = onPath, run = readiness } = {}) {
  const lines = await Promise.all(
    checks.map(async (check) => {
      if (check.test) {
        const problem = check.test()
        return problem ? [`${check.label}: ${problem}`] : []
      }
      const { label, command, args = [], cwd, why, install, timeout } = check
      if (!has(command)) return [`${label}: ${command} is not on the PATH, so ${why}: ${install}.`]
      if (!args.length) return []
      const result = await run(command, args, { cwd, timeout })
      if (result === 'ready') return []
      const failed = result === 'timed out' ? `took longer than ${timeout / 1000} s` : 'failed'
      return [`${label}: \`${shown(basename(command), args)}\` ${failed}, so ${why}: ${install}.`]
    })
  )
  return lines.flat()
}

/** The gates the sign-off's plan will run, fewer for a small change. */
function gatesDue(config, projectDir, { base, full }) {
  const { gates } = config.signOff
  if (full || lastPlan(projectDir)?.asked || runningPlan(projectDir)?.size === 'full') return gates
  try {
    return sizeOf(projectDir, changedOnBranch(projectDir, () => {}, { fetch: false, from: base }), config).size === 'small' ? gates.filter((gate) => SMALL_GATES.includes(gate)) : gates
  } catch {
    // What keeps it from being measured is a check's to name.
    return gates
  }
}

async function main(argv, projectDir) {
  const { values } = parseArgs({ args: argv, options: { 'sign-off': { type: 'boolean' }, base: { type: 'string' }, issue: { type: 'string', multiple: true }, ci: { type: 'boolean' }, full: { type: 'boolean' } } })
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config has errors:\n${errors.map((error) => `  ${error}`).join('\n')}`)
  if (!config) throw new Stop('the project has no skrymer-ai config. /core:setup writes one.')
  if (!values['sign-off']) {
    const problems = await sessionProblems(config, projectDir, { loadedFrom: process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT })
    process.stdout.write(problems.length ? `This machine isn't ready for the workflow:\n${problems.map((line) => `- ${line}`).join('\n')}\n` : 'preflight: this machine has what every session needs.\n')
    return
  }
  const issues = [...new Set((values.issue ?? []).map((issue) => issue.replace(/^#/, '')))]
  const ci = Boolean(values.ci) || !['', 'false', '0'].includes(process.env.CI?.trim() ?? '')
  const started = performance.now()
  const due = gatesDue(config, projectDir, values)
  const checks = signOffChecks(config, projectDir, { base: values.base, issues, ci, gates: due })
  const problems = await runChecks(checks)
  const outcome = problems.length ? 'stop' : 'ready'
  logEvent('preflight', { mode: 'sign-off', outcome, lacking: problems.map((line) => line.split(': ')[0]), checks: checks.length, ms: Math.round(performance.now() - started) }, { by: 'preflight', cwd: projectDir })
  const gates = due.join(', ') || 'none'
  if (!problems.length) {
    process.stdout.write(`preflight: ready for the sign-off (gates: ${gates}; ${checks.length} checks).\n`)
    for (const line of await unpublishable(config, projectDir, checks)) process.stdout.write(`warning: ${line} A project with no issues on GitHub sets tracker.kind to "local".\n`)
    for (const issue of issues) {
      const warning = statesWarning(config, projectDir, issue)
      if (warning) process.stdout.write(`warning: ${warning}\n`)
    }
    return
  }
  process.stdout.write(`preflight for the sign-off (gates: ${gates}): not ready\n${problems.map((line) => `- ${line}`).join('\n')}\n`)
  throw new Stop("the machine or the repo isn't ready for the gates the sign-off selects. Fix each line above, then run the sign-off again. No gate has run and no agent was spawned.")
}

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `preflight failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
