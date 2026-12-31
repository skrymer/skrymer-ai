/**
 * Loads a project's `.claude/skrymer-ai.config.mjs` and merges it over the default rule
 * fragments of the packs it enables. Every hook engine reads only the merged view.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { basename, dirname, isAbsolute, join, matchesGlob, posix, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ENGINES } from './engines.mjs'
import { regenerationStep } from './regeneration.mjs'
import { TOOLCHAINS } from './toolchains.mjs'

export const CONFIG_PATH = join('.claude', 'skrymer-ai.config.mjs')
export const PACK_FILE = 'skrymer-ai.pack.mjs'

/** The roles the process skills speak of, each mapped by default to a label of the same name. */
const ROLES = ['bug', 'enhancement', 'needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix']
const TRACKERS = ['github', 'local']
const DEFAULT_LABELS = Object.fromEntries(ROLES.map((role) => [role, role]))

/** Lets a project config `import { defineConfig } from 'skrymer-ai'` without installing anything. */
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'skrymer-ai') return { url: import.meta.url, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})

export function defineConfig(config) {
  return config
}

/** Whether [file], an absolute path, is inside [projectDir], matches one of the TDD [globs] and none of the [ignore] globs. */
export function isTddGated(projectDir, file, globs, ignore = []) {
  const inProject = inside(projectDir, file)
  if (inProject === null) return false
  return globs.some((glob) => matchesGlob(inProject, glob)) && !ignores(inProject, ignore)
}

/** The `config.test` entry whose root holds [file], a path from the project, the innermost under nested roots, or undefined. */
export const stackHolding = (config, file) => (config?.test ?? []).filter(({ root }) => !root || file.startsWith(`${root}/`)).sort((a, b) => b.root.length - a.root.length)[0]

/** Whether [path], a POSIX path relative to a root, stays in that root, the root itself included: it neither climbs out nor is absolute. */
export function insideRoot(path) {
  const normal = posix.normalize(path)
  return normal !== '..' && !normal.startsWith('../') && !posix.isAbsolute(normal)
}

/** [path] with every symlink in the part of it that exists resolved. */
function realPath(path) {
  let there = resolve(path)
  while (!existsSync(there) && dirname(there) !== there) there = dirname(there)
  return join(realpathSync(there), relative(there, resolve(path)))
}

/** [file] relative to [dir], or null when it lies outside it, whichever of the two is spelled through a symlink. */
export function inside(dir, file) {
  const within = (path) => (path.startsWith('..') || isAbsolute(path) ? null : path)
  return within(relative(dir, file)) ?? within(relative(realPath(dir), realPath(file)))
}

/**
 * [path] and each path it ends in (`a/b/c.kt`, `b/c.kt`, `c.kt`): a root-relative glob matched
 * at any depth, where `**\/glob` would skip a root inside a dot-directory.
 */
export const tails = (path) => path.split('/').map((_, i, parts) => parts.slice(i).join('/'))

/**
 * What [pick] takes from each installed pack's fragment, for a gate whose project config has
 * errors: its roots can't be known, so a gate matches these at any depth. A pack that doesn't
 * import, or gives nothing, is left out; its own error is what the session start names.
 */
export async function fromEveryPack(pluginRoot, pick) {
  const packs = await Promise.allSettled(availablePacks(pluginRoot).map((pack) => loadPack(packDir(pluginRoot, pack))))
  return packs.flatMap((pack) => (pack.value ? [pick(pack.value)] : [])).filter(Boolean)
}

/**
 * The prototype convention `/core:prototype` names its throwaway code by: a file named
 * `<name>.prototype.<ext>`, or anything in a `prototype/` folder, either capitalised or not.
 * The TDD gate, the mutation gate and the duplication scan leave it alone, and the sign-off
 * refuses a project that still holds it, so the exemption ends where the prototype has to. A
 * project's `tdd.prototypes` replaces the list; an empty one turns the convention off, for a
 * project with a real `prototype` package.
 */
export const PROTOTYPE = ['**/*.[Pp]rototype.*', '**/[Pp]rototype/**']

/**
 * Whether [file], project-relative, is one the TDD [ignore] list names: by a glob, or by its
 * exact path, brackets and all. A `**\/` glob also matches through a dot-directory.
 */
export function ignores(file, ignore) {
  return ignore.some((glob) => glob === file || matchesGlob(file, glob) || (glob.startsWith('**/') && tails(file).some((tail) => matchesGlob(tail, glob.slice(3)))))
}

/**
 * [reason], a refusal from core's [hook], with a paragraph after it naming the hook and
 * `/core:report`, so a refusal the user believes is wrong is reported rather than worked around.
 * The skill is the user's to run, so the line is for Claude to pass on.
 */
export const withReportHint = (reason, hook) =>
  `${reason.trimEnd()}\n\nIf this refusal from core's ${hook} is wrong, the user can run /core:report to send it to skrymer-ai as an issue.`

/** A PreToolUse deny from core's [hook] for [reason], ending with the /core:report line. Every gate refuses through it. */
export const denyAs = (hook, reason) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: withReportHint(reason, hook) },
})

/**
 * The block of the project config a context error is about: `tracker` or `domain`, which only
 * describe the project to the session, else null. Errors name their field first, `tracker.kind:`.
 */
export const contextPartOf = (error) => ['tracker', 'domain'].find((part) => error.startsWith(`${part}.`)) ?? null

/** The output of git with [args] in [dir], trimmed, or null when it fails. */
export function gitIn(dir, args) {
  const run = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  return run.status === 0 ? run.stdout.trim() : null
}

/** [fn] remembering its answer for each argument, since a hook asks git about the same directories again. */
const remembered = (fn) => {
  const answers = new Map()
  return (arg) => {
    if (!answers.has(arg)) answers.set(arg, fn(arg))
    return answers.get(arg)
  }
}

/** `{ top, common }` for the repo holding [dir], both resolved: its work tree's top and its git common dir. Null outside a repo. */
const repoOf = remembered((dir) => {
  const [top, common] = gitIn(dir, ['rev-parse', '--show-toplevel', '--path-format=absolute', '--git-common-dir'])?.split('\n') ?? []
  return top && common ? { top: realpathSync(top), common: realpathSync(common) } : null
})

/**
 * The checkout of [projectDir]'s repo that holds [file]: the project itself, or the same folder in
 * a worktree of it (one under `.claude/worktrees/` or anywhere else), found from the nearest
 * directory of [file] that exists and spelled as [file] spells it. A file in a repo of its own,
 * a submodule or a nested repo, or outside any repo, belongs to [projectDir], as it always has.
 */
export function projectFor(projectDir, file) {
  let dir = dirname(resolve(projectDir, file))
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir)
  const project = existsSync(projectDir) ? repoOf(projectDir) : null
  const holder = repoOf(dir)
  if (!project || !holder || holder.top === project.top || holder.common !== project.common) return projectDir
  // The worktree's top as [file] spells it, then the project's own folder within it.
  let top = dir
  while (realpathSync(top) !== holder.top && dirname(top) !== top) top = dirname(top)
  const checkout = join(top, relative(project.top, realpathSync(projectDir)))
  return existsSync(checkout) ? checkout : projectDir
}

/**
 * `{ dir, config }` or `{ dir, errors }` for a hook acting on [file]: [dir] is the checkout that
 * holds it ([projectFor]), and the config is its own, or [projectDir]'s when the checkout has
 * none, with every root and path taken relative to the checkout. A root of the project's config
 * that the checkout lacks, such as one an older branch doesn't have yet, is left out there rather
 * than turning the gates off.
 */
export async function loadConfigFor(projectDir, file, pluginRoot) {
  const dir = projectFor(projectDir, file)
  const own = dir === projectDir || existsSync(join(dir, CONFIG_PATH))
  return { dir, ...(await loadConfig(dir, pluginRoot, own ? dir : projectDir)) }
}

/**
 * `{ config }` with the merged view, `{ config: null }` when the project has no config, or
 * `{ errors }` naming each problem in words a person can act on. A bad `tracker` or `domain`
 * block only describes the project to the session, and a `signOff.diagrams` doc that doesn't
 * exist matters only to the sign-off, so each lands in `config.contextErrors` instead and leaves
 * every gate and rule in force. A pack's file rule with a malformed `beside` is the pack's bug, which
 * the project can't fix, so it is dropped alone and named in `config.packErrors`.
 */
export async function loadConfig(projectDir, pluginRoot, configDir = projectDir) {
  const borrowed = configDir !== projectDir
  const file = join(configDir, CONFIG_PATH)
  if (!existsSync(file)) return { config: null }
  let project
  try {
    project = (await import(pathToFileURL(file).href)).default
  } catch (error) {
    return { errors: [`${CONFIG_PATH} does not load: ${reason(error)}`] }
  }
  if (typeof project !== 'object' || project === null) {
    return { errors: [`${CONFIG_PATH}: expected \`export default defineConfig({ … })\`.`] }
  }
  try {
    return await mergeConfig(projectDir, pluginRoot, project, { missingRoots: borrowed })
  } catch (error) {
    // A shape no check catches must still come back as an error, so no hook goes silently off.
    return { errors: [`${CONFIG_PATH} does not load: ${reason(error)}`] }
  }
}

/** What [error] says, whatever was thrown. */
const reason = (error) => String(error?.message ?? error)

/**
 * [project], a config as its module exports it, merged over the packs it enables: `{ config }`
 * or `{ errors }`, as `loadConfig` gives them. With [missingRoots], a root that doesn't exist is
 * left out rather than an error, for a checkout using another's config. Setup merges the config it is about to write.
 */
export async function mergeConfig(projectDir, pluginRoot, project, { missingRoots = false } = {}) {
  const errors = []
  const files = []
  const prompts = []
  const tdd = []
  const tddIgnore = []
  const testCommands = []
  const format = []
  const duplication = []
  const migrations = []
  const mutation = []
  const verify = []
  const check = []
  const lint = []
  const test = []
  const runners = []
  const stacks = []
  const ready = []
  const risky = []
  const besides = []
  const packErrors = []
  for (const [pack, stack] of Object.entries(project.stacks ?? {})) {
    const roots = stack?.roots
    if (!listOf(roots, (root) => typeof root === 'string')) {
      errors.push(`stacks.${pack}.roots: expected a list of directories.`)
      continue
    }
    const dir = packDir(pluginRoot, pack)
    if (!dir) {
      const available = availablePacks(pluginRoot)
      const where = available.length ? `Packs available: ${available.join(', ')}.` : 'No packs are installed beside core.'
      errors.push(`stacks: there is no pack "${pack}". ${where}`)
      continue
    }
    const fragment = await loadPack(dir)
    const toolchain = TOOLCHAINS[fragment.toolchain]
    testCommands.push(...(fragment.tdd?.testCommands ?? []), ...(toolchain?.testCommands ?? []))
    const fileRules = validBesides(fragment.skills?.files ?? [], pack, availablePacks(pluginRoot), packErrors)
    prompts.push(...(fragment.skills?.prompts ?? []))
    const engine = fragment.mutation && { ...ENGINES[fragment.mutation.engine], ...fragment.mutation, ...validMutation(stack.mutation, `stacks.${pack}.mutation`, errors) }
    const checks = fragment.verify && { ...fragment.verify, ...validVerify(stack.verify, `stacks.${pack}.verify`, errors) }
    const build = stack.check === undefined ? fragment.check : validCommands(stack.check, `stacks.${pack}.check`, CHECK_EXAMPLE, errors)
    const linted = stack.lint === undefined ? fragment.lint : validLint(stack.lint, `stacks.${pack}.lint`, errors)
    const one = stack.test === undefined ? fragment.test : validTest(stack.test, `stacks.${pack}.test`, errors)
    // How the command names one test: the pack's for its own command or one running the same program, such
    // as a module's `./gradlew :api:test`, less each key the stack gives; the stack's alone for any other program.
    const ownName = stack.testName === undefined ? undefined : validTestName(stack.testName, `stacks.${pack}.testName`, errors)
    const sameProgram = stack.test === undefined || (fragment.test && stack.test?.[0] === fragment.test[0])
    const testName = sameProgram && fragment.testName ? { ...fragment.testName, ...ownName } : ownName
    const further = validRunners({ ...fragment.testRunners, ...(isObject(stack.testRunners) ? stack.testRunners : undefined) }, `stacks.${pack}.testRunners`, { program: one?.[0], testName }, errors)
    if (stack.testRunners !== undefined && !isObject(stack.testRunners)) errors.push(`stacks.${pack}.testRunners: expected ${RUNNERS_SHAPE}.`)
    if (stack.testReports !== undefined && !isStrings([stack.testReports])) errors.push(`stacks.${pack}.testReports: expected the folder, relative to the root, a test command writes its JUnit reports to, such as 'build/test-results/test'.`)
    const groups = stack.format === undefined ? fragment.format : validFormat(stack.format, `stacks.${pack}.format`, errors)
    const readiness = validReady(fragment.ready, pack, errors)
    for (const root of roots) {
      if (!isDirectory(join(projectDir, root))) {
        if (missingRoots) continue
        errors.push(`stacks.${pack}.roots: "${root}" does not exist in the project.`)
        continue
      }
      const rel = trimRoot(root)
      stacks.push({ pack, root: rel })
      const under = (globs = []) => globs.map((glob) => `${globPrefix(root)}${glob}`)
      // A pack's own commands go through its toolchain; a stack's own run as the project wrote them.
      const chain = toolchain?.at(rel, join(projectDir, root), projectDir)
      const ours = (command, own) => (chain && own === undefined && command ? chain.command(command) : command)
      for (const { beside, ...rule } of fileRules) {
        // A rule beside another stack gates that stack's root, relative to this one's, as a desktop app's
        // local API rules gate its backend's guards: only where that stack is, so another backend is left alone.
        if (beside) besides.push({ pack: beside.pack, root: trimRoot(posix.join(rel || '.', beside.root)), rule })
        else files.push({ ...rule, path: new RegExp(`^${rootPrefix(root)}(?:${rule.path.source})`) })
      }
      tdd.push(...under(fragment.tdd?.files))
      // What a pack's root-dependent parts read: the root's own files, and its entries, listed when first asked for.
      const read = readIn(join(projectDir, root))
      const at = rootEntries(join(projectDir, root))
      // A pack's ignores that depend on the root are worked out when the gate first reads them.
      const ignore = fragment.tdd?.ignore
      tddIgnore.push(typeof ignore === 'function' ? () => under(ignore(read, at)) : under(ignore))
      if (groups?.length) {
        const run = (group) => ({ ...group, run: group.run.map((command) => ours(command, stack.format)) })
        format.push({ root: rel, tests: fragment.duplication?.tests ?? [], groups: groups.map(run) })
      }
      if (Array.isArray(fragment.duplication?.tests)) {
        const { tests, ...rest } = fragment.duplication
        duplication.push({ ...rest, pack, root: rel, tests: under(tests) })
      }
      if (Array.isArray(fragment.migrations?.files)) {
        // The scaffold is setup's, so the gate's config leaves it out.
        const { files: globs, scaffold, ...rest } = fragment.migrations
        migrations.push({ ...rest, pack, root: rel, files: under(globs) })
      }
      if (engine) {
        const notes = engine.notes && join(dir, engine.notes)
        mutation.push({ ...engine, run: ours(engine.run, stack.mutation?.run), pack, root: rel, notes, source: under(engine.source), tests: under(fragment.duplication?.tests) })
      }
      if (checks) verify.push({ pack, root: rel, ...checks })
      if (fragment.risky) {
        // Files that depend on the root are worked out when the plan reads them.
        const { files: globs, lines } = fragment.risky
        risky.push({ pack, root: rel, lines, get files() { return under(typeof globs === 'function' ? globs(read, at) : globs) } })
      }
      // A pack's check may depend on the root, such as kotlin-spring's regenerating jOOQ where the build
      // generates it. It is worked out when first read, so the hooks loading the config read no build file.
      // It gets the root's toolchain too, for a command it runs inside a shell step, which the toolchain can't see.
      // It gets core's regeneration step, the one copy, as packs load apart. It names the files outside the
      // root it reads, such as the OpenAPI document a frontend's client generates from, so the sign-off runs
      // it when only they changed: each from the project's top, and none outside the repository. A check the
      // project names is marked its own, so CI regenerates what a pack's check would before comparing it.
      // The command a pack marks as its end-to-end one runs for the related tests alone in the sign-off (related-tests.mjs);
      // null where the project's own check stands in its place, which nothing marks.
      const marked = fragment.endToEnd
      check.push(() => {
        const commands = typeof build === 'function' ? build(read, { command: (command) => ours(command), regenerationStep, get files() { return at.files } }) : build
        const reads = (fragment.checkReads?.(read) ?? []).map((path) => posix.normalize(posix.join(rel || '.', path))).filter(insideRoot)
        return commands?.length ? [{ pack, root: rel, run: commands.map((command) => ours(command, stack.check)), ...(reads.length && { reads }), ...(stack.check !== undefined && { own: true }), ...(marked && { endToEnd: stack.check === undefined ? { command: ours(marked.command), related: ours([...marked.command, ...marked.pick]), files: under(further.find(({ runner }) => runner === marked.runner)?.files), shared: under(marked.shared) } : null }) }] : []
      })
      const hook = typeof linted === 'function' ? linted(read) : linted
      if (hook?.length) {
        // Only the pre-commit hook reads a root's lint, so whether it runs lint-staged is looked up then.
        const run = chain && stack.lint === undefined ? () => chain.lint(hook) : () => hook
        const isolates = () => Boolean(chain && stack.lint === undefined && chain.lintsStaged())
        lint.push({ pack, root: rel, get run() { return run() }, get isolates() { return isolates() } })
      }
      // The folder a runner writes its JUnit reports to: the pack's for its own command, the stack's for one it names.
      const reports = stack.test === undefined ? fragment.testReports : stack.testReports
      if (one) test.push({ pack, root: rel, run: ours(one, stack.test), ...(reports && { reports }), ...(testName && { name: testName }), ...(fragment.testFiles && { files: under(fragment.testFiles) }) })
      for (const { runner, test: command, ...rest } of further) runners.push({ pack, root: rel, runner, run: ours(command, stack.testRunners?.[runner]), ...rest, files: under(rest.files), declared: stack.testRunners?.[runner] !== undefined })
      // A pack's readiness checks may read the root, so they are worked out when the preflight first reads them.
      if (readiness.length) ready.push({ pack, root: rel, read, entries: readiness, chain })
    }
  }
  for (const { pack, root, rule } of besides) {
    if (stacks.some((stack) => stack.pack === pack && stack.root === root)) files.push({ ...rule, path: new RegExp(`^${rootPrefix(root)}(?:${rule.path.source})`) })
  }
  // A pack whose verify drives the same app another pack's walks in a lesser way supersedes it, as a
  // desktop app's walk in the Electron app supersedes its SPA's in a browser (ADR 0041): one walk, at
  // the superseding pack's targets. Each entry names the pack and its root, relative to the superseding
  // stack's, so a separate web app beside the shell keeps its own walk. Each superseded stack is named,
  // and whether the project wrote it a verify block of its own, which then does nothing.
  const superseding = new Map(verify.flatMap((stack) => (stack.supersedes ?? []).map(({ pack, root }) => [`${pack}:${trimRoot(posix.join(stack.root || '.', root))}`, stack.pack])))
  const supersededBy = ({ pack, root }) => superseding.get(`${pack}:${trimRoot(root)}`)
  // A stack's verify block does nothing only when every root of the stack is superseded.
  const wholly = (pack) => verify.filter((stack) => stack.pack === pack).every(supersededBy)
  const superseded = verify.filter(supersededBy).map((stack) => ({ pack: stack.pack, root: stack.root, by: supersededBy(stack), own: project.stacks[stack.pack]?.verify !== undefined && wholly(stack.pack) }))
  verify.splice(0, verify.length, ...verify.filter((stack) => !supersededBy(stack)))
  tdd.push(...projectGlobs(project.tdd?.files, 'tdd.files', errors))
  tddIgnore.push(...projectGlobs(project.tdd?.ignore, 'tdd.ignore', errors))
  const prototypes = project.tdd?.prototypes === undefined ? PROTOTYPE : projectGlobs(project.tdd.prototypes, 'tdd.prototypes', errors)
  tddIgnore.push(...prototypes)
  for (const rule of rules(project.skills?.files, 'skills.files', errors)) {
    const path = toRegex(rule.path, '', `skills.files "${rule.id}": path`, errors)
    if (path) files.push({ ...rule, path })
  }
  for (const rule of rules(project.skills?.prompts, 'skills.prompts', errors)) {
    const label = `skills.prompts "${rule.id}"`
    const pattern = toRegex(rule.pattern, 'i', `${label}: pattern`, errors)
    const skills = rule.skills?.length && listOf(rule.skills, (skill) => typeof skill === 'string')
    if (!skills) errors.push(`${label}: skills must be a list of skill names.`)
    if (typeof rule.why !== 'string' || !rule.why.trim()) errors.push(`${label}: why must say in one line why the skills apply.`)
    if (pattern && skills) prompts.push({ ...rule, pattern })
  }
  prompts.push(...((await loadPack(pluginRoot)).skills?.prompts ?? []))
  const contextErrors = []
  const tracker = { kind: typeof project.tracker === 'string' ? undefined : (project.tracker?.kind ?? 'github'), labels: { ...DEFAULT_LABELS, ...project.tracker?.labels } }
  if (typeof project.tracker === 'string') contextErrors.push(`tracker.kind: expected an object, tracker: { kind: 'local' }, not the string "${project.tracker}".`)
  else if (!TRACKERS.includes(tracker.kind)) contextErrors.push(`tracker.kind: expected "github" or "local", not "${String(tracker.kind)}".`)
  for (const [role, label] of Object.entries(project.tracker?.labels ?? {})) {
    if (!ROLES.includes(role)) contextErrors.push(`tracker.labels: there is no role "${role}". Roles: ${ROLES.join(', ')}.`)
    else if (typeof label !== 'string' || !label) contextErrors.push(`tracker.labels.${role}: expected a label name.`)
  }
  const domain = { contexts: project.domain?.contexts ?? ['.'] }
  if (!domain.contexts?.length || !listOf(domain.contexts, (c) => typeof c === 'string')) {
    contextErrors.push("domain.contexts: expected a list of directories, such as ['.'].")
  } else {
    for (const context of domain.contexts) {
      if (!isDirectory(join(projectDir, context))) contextErrors.push(`domain.contexts: "${context}" does not exist in the project.`)
    }
  }
  const report = { redact: project.report?.redact ?? [] }
  if (project.report !== undefined && (!isObject(project.report) || Object.keys(project.report).some((field) => field !== 'redact'))) {
    contextErrors.push("report: expected { redact }, the terms to take out of an upstream report, such as { redact: ['Globex'] }.")
    report.redact = []
  } else if (!listOf(report.redact, (term) => typeof term === 'string' && term.trim())) {
    contextErrors.push("report.redact: expected a list of terms to take out of an upstream report, such as ['Globex'].")
    report.redact = []
  }
  // A runner two roots declare is told apart by its root.
  for (const each of runners) each.label = runners.some((other) => other !== each && other.runner === each.runner) ? `${each.root || '.'}:${each.runner}` : each.runner
  const signOff = validSignOff(project.signOff, { mutation, verify }, projectDir, errors, contextErrors)
  if (errors.length) return { errors, ...(packErrors.length && { packErrors }) }
  // Two packs on one toolchain bring the same pattern; one copy of each is enough.
  const uniqueCommands = testCommands.filter((pattern, i) => testCommands.findIndex((other) => String(other) === String(pattern)) === i)
  // Each root's check is worked out once, when first read.
  let checks
  let ignored
  const config = { stacks, skills: { files, prompts }, tdd: { files: tdd, get ignore() { return (ignored ??= tddIgnore.flatMap((part) => (typeof part === 'function' ? part() : part))) }, prototypes, testCommands: uniqueCommands }, format, duplication, migrations, mutation, verify, superseded, lint, test, runners, risky, signOff, tracker, domain, report, contextErrors, packErrors }
  Object.defineProperty(config, 'check', { enumerable: true, get: () => (checks ??= check.flatMap((root) => root())) })
  let readied
  Object.defineProperty(config, 'ready', { enumerable: true, get: () => (readied ??= ready.flatMap((root) => readyAt(root, { verify, mutation }))) })
  return { config }
}

/** How long a readiness check may run, in ms, unless it names its own `timeout`. */
export const READY_TIMEOUT_MS = 5000
const READY_TIMEOUT_MAX_MS = 60_000

/**
 * The readiness checks of [pack]'s fragment, `[{ gate, command, args?, why, install, when?, timeout? }]`:
 * the wizard's `ready` shape, with the gate whose engine it checks (`check` for the build step every
 * sign-off runs). `args` and `when` may be functions of the root. None when there are none; an error
 * per bad field, under the pack's name.
 */
function validReady(entries, pack, errors) {
  if (entries === undefined) return []
  const label = `the ${pack} pack's ready`
  if (!Array.isArray(entries)) {
    errors.push(`${label}: expected a list of checks, each { gate, command, args?, why, install, when?, timeout? }.`)
    return []
  }
  const before = errors.length
  const gates = ['check', ...GATES]
  const text = (value) => typeof value === 'string' && value.trim() !== ''
  entries.forEach((entry, i) => {
    const at = `${label}[${i}]`
    if (!gates.includes(entry?.gate)) errors.push(`${at}.gate: expected one of ${gates.join(', ')}, not "${String(entry?.gate)}".`)
    if (!text(entry?.command)) errors.push(`${at}.command: expected the command the check runs, such as 'docker'.`)
    if (entry?.args !== undefined && typeof entry.args !== 'function' && !listOf(entry.args, text)) errors.push(`${at}.args: expected a list of words, or a function of the root giving one.`)
    if (!text(entry?.why)) errors.push(`${at}.why: expected what fails without it, in a few words.`)
    if (!text(entry?.install)) errors.push(`${at}.install: expected how to fix it, such as the install command.`)
    if (entry?.when !== undefined && typeof entry.when !== 'function') errors.push(`${at}.when: expected a function of the root saying whether the check applies.`)
    if (entry?.timeout !== undefined && !(Number.isInteger(entry.timeout) && entry.timeout >= 1 && entry.timeout <= READY_TIMEOUT_MAX_MS)) errors.push(`${at}.timeout: expected milliseconds from 1 to ${READY_TIMEOUT_MAX_MS}.`)
  })
  return errors.length === before ? entries : []
}

/**
 * The readiness checks that apply at one root, `{ pack, root, read, entries, chain }`, each with its
 * args worked out and its timeout filled in. A `when` and a function `args` get the root's files
 * (`read`), the platform, the environment, and the root's merged `verify` and `mutation` stacks from
 * [engines], when it has them. A pack's pnpm command runs through the root's toolchain, as its other
 * commands do.
 */
function readyAt({ pack, root, read, entries, chain }, engines) {
  const at = (list) => list.find((stack) => stack.pack === pack && stack.root === root)
  const context = { read, platform: process.platform, env: process.env, verify: at(engines.verify), mutation: at(engines.mutation) }
  // A pack's when or args that throws, or args that aren't words, is the pack's fault: it comes back as an `error`, never thrown.
  return entries.flatMap(({ gate, command, args = [], why, install, when, timeout = READY_TIMEOUT_MS }) => {
    try {
      if (when && !when(context)) return []
      const given = typeof args === 'function' ? args(context) : args
      if (!Array.isArray(given) || !given.every((word) => typeof word === 'string')) throw new Error(`its args gave ${JSON.stringify(given)}, not a list of words`)
      const [run, ...rest] = chain && command === 'pnpm' ? chain.command([command, ...given]) : [command, ...given]
      return [{ pack, root, gate, command: run, args: rest, why, install, timeout }]
    } catch (error) {
      return [{ pack, root, gate, command, args: [], why, install, timeout, error: `the ${pack} pack's ready check for ${command} couldn't be worked out (${error.message}): fix the pack's ready entry.` }]
    }
  })
}

/** The skills the file [rules] require before writing any of [files], each named once. */
export function requiredSkills(rules, files) {
  return [...new Set(rules.filter((rule) => files.some((file) => rule.path.test(file))).flatMap((rule) => rule.skills))]
}

/** The sign-off's gates in the order core runs them. A project selects among them and cannot reorder them. */
export const GATES = ['simplify', 'code-review', 'design-review', 'security', 'check-adrs', 'language', 'verify', 'mutation']

/** The gates that run only when `signOff.gates` names them, never by default. */
const OPT_IN = ['security', 'language']

/** The gates that need an engine from an enabled pack, and run once per stack root that has one. */
const ENGINE_GATES = ['mutation', 'verify']

/** The engine gates that run in every sign-off once an enabled pack provides their engine: an app's ACs are walked in the running app, a web app's in a browser (ADR 0016) and a desktop app's in the Electron app (ADR 0041). */
export const FIXED_WITH_ENGINE = ['verify']

const SIGN_OFF_FIELDS = ['gates', 'docs', 'diagrams', 'risky']

/**
 * The sign-off a project selects, `{ gates, docs, diagrams, risky }`: the gates in core's order, the
 * globs of the project's other living docs, which check-adrs greps for drift, the docs whose
 * diagrams the diagram auditor checks still draw the code, and the globs of the files whose every change
 * gets the full sign-off, besides core's and the packs' own (change-size.mjs). With no `gates`, every gate whose
 * engine an enabled pack provides is selected, apart from the opt-in security and language gates;
 * [engines] holds the merged mutation and verify stacks. Verify is selected whenever its engine
 * is there, whatever `gates` lists. An unknown gate, or an engine gate no
 * enabled pack provides, is an error. A diagrams doc that doesn't exist goes to [contextErrors]:
 * only the sign-off reads it, so a renamed doc must not switch the hooks off.
 */
function validSignOff(block = {}, engines, projectDir, errors, contextErrors) {
  const available = (gate) => !ENGINE_GATES.includes(gate) || engines[gate].length > 0
  if (!isObject(block)) {
    errors.push(`signOff: expected { ${SIGN_OFF_FIELDS.join(', ')} }.`)
    return null
  }
  for (const field of Object.keys(block)) {
    if (!SIGN_OFF_FIELDS.includes(field)) errors.push(`signOff: there is no field "${field}". Fields: ${SIGN_OFF_FIELDS.join(', ')}.`)
  }
  const { gates = GATES.filter((gate) => available(gate) && !OPT_IN.includes(gate)), docs = [], diagrams = [], risky = [] } = block
  if (!listOf(gates, (gate) => typeof gate === 'string')) {
    errors.push("signOff.gates: expected a list of gates, such as ['simplify', 'code-review'].")
  } else {
    for (const gate of gates) {
      if (!GATES.includes(gate)) errors.push(`signOff.gates: there is no gate "${gate}". Gates: ${GATES.join(', ')}.`)
      else if (!available(gate)) {
        errors.push(`signOff.gates: no enabled pack provides a ${gate} engine. Enable a stack whose pack has one, or drop "${gate}" from the gates.`)
      }
    }
  }
  if (!listOf(docs, (glob) => typeof glob === 'string' && glob)) {
    errors.push("signOff.docs: expected a list of globs, such as ['docs/**/*.md'].")
  }
  if (!listOf(risky, (glob) => typeof glob === 'string' && glob)) {
    errors.push("signOff.risky: expected a list of globs, such as ['backend/src/main/kotlin/com/acme/billing/**'].")
  }
  if (!listOf(diagrams, (doc) => typeof doc === 'string' && doc)) {
    errors.push("signOff.diagrams: expected a list of docs, such as ['docs/ARCHITECTURE.md'].")
  } else {
    for (const doc of diagrams) if (!existsSync(join(projectDir, doc))) contextErrors.push(`signOff.diagrams: "${doc}" does not exist in the project.`)
  }
  const fixed = (gate) => FIXED_WITH_ENGINE.includes(gate) && available(gate)
  return { gates: GATES.filter((gate) => fixed(gate) || (Array.isArray(gates) && gates.includes(gate))), docs, diagrams, risky: Array.isArray(risky) ? projectGlobs(risky, 'signOff.risky', errors) : [] }
}

/** [command] if it is a list of words with one holding `{test}`, `{testPattern}` or `{testTitle}`, the test to run, else null with an error under [label]. */
function validTest(command, label, errors) {
  if (isStrings(command) && command.some((word) => /\{test(?:Pattern|Title)?\}/.test(word))) return command
  errors.push(`${label}: expected a command as a list of words, one holding {test} (the name), {testPattern} (a regex matching it alone) or {testTitle} (the same, after a project or file name the runner puts first), such as ['pnpm', 'exec', 'vitest', 'run', '-t', '{testPattern}'].`)
  return null
}

/**
 * [name] if it says how a test command names one test, `{ form, unknown, byClass }`, else undefined with an
 * error under [label]: `form` with an example after a colon, which the acceptance ledger is briefed
 * with; `unknown`, text the runner prints when no test has the name, for a runner that fails
 * then rather than passing with nothing run; and `byClass`, true for a runner whose filter selects by
 * class and method while its report names a case as it is displayed (red-proof.mjs).
 */
function validTestName(name, label, errors) {
  if (isObject(name) && name.byClass !== undefined && typeof name.byClass !== 'boolean') {
    errors.push(`${label}.byClass: expected true or false, not ${JSON.stringify(name.byClass)}: whether the runner's filter selects a test by its class and method.`)
    return undefined
  }
  if (isObject(name) && typeof name.form === 'string' && /: \S/.test(name.form) && (name.unknown === undefined || (typeof name.unknown === 'string' && name.unknown.trim()))) return name
  errors.push(`${label}: expected { form, unknown }: form says how the stack's test command names one test, with an example, such as 'the describe blocks and the test joined by " > ": cart > adds an item', and unknown, if given, is text the runner prints when no test has that name.`)
  return undefined
}

/** The name of a stack's `test` command among its runners, which no further runner takes. */
export const DEFAULT_RUNNER = 'test'

const RUNNERS_SHAPE = "{ <name>: { test, testName, testReports, files, env } }, such as { performanceTest: { test: ['./gradlew', 'performanceTest', '--tests', '{test}'], testReports: 'build/test-results/performanceTest', files: ['src/test/**/*PerformanceTest.kt'] } }"

/**
 * The [runners] a pack or stack declares beside its `test` command, by name, each `{ runner, test, name, reports?, files, env? }`,
 * with an error under [label] for each bad field, and none for a runner with one. `test`, `testName` and `testReports` are as the
 * stack's own; `files` are the globs, from the root, of the files declaring the runner's tests, by which red-proof finds the
 * runner of a test; `env` is the environment its command takes, `{report}` standing for the report file there too. A runner of
 * the same [program] as the stack's `test` names a test as that does ([testName]), less each key it gives.
 */
function validRunners(runners, label, { program, testName }, errors) {
  return Object.entries(runners).flatMap(([runner, given]) => {
    const at = `${label}.${runner}`
    const before = errors.length
    if (!/^[\w-]+$/.test(runner) || runner === DEFAULT_RUNNER) errors.push(`${at}: a runner's name is letters, digits and dashes, and not "${DEFAULT_RUNNER}", which is the stack's own test command.`)
    if (!isObject(given)) {
      errors.push(`${at}: expected ${RUNNERS_SHAPE}.`)
      return []
    }
    const { test, testName: own, testReports, files, env } = given
    validTest(test, `${at}.test`, errors)
    const named = own === undefined ? undefined : validTestName(own, `${at}.testName`, errors)
    const name = program !== undefined && test?.[0] === program && testName ? { ...testName, ...named } : named
    if (!name && own === undefined) errors.push(`${at}.testName: expected { form, unknown, byClass }, since the command runs another program than the stack's test: form says how it names one test, with an example.`)
    if (!isStrings(files)) errors.push(`${at}.files: expected a list of globs, from the root, of the files that declare this runner's tests, such as ['e2e/**/*.spec.ts'].`)
    if (env !== undefined && !(isObject(env) && Object.values(env).every((value) => typeof value === 'string'))) errors.push(`${at}.env: expected environment variables as text, such as { CI: '1' }.`)
    if (testReports !== undefined && !isStrings([testReports])) errors.push(`${at}.testReports: expected the folder, relative to the root, the command writes its JUnit reports to.`)
    else if (testReports === undefined && ![...(Array.isArray(test) ? test : []), ...Object.values(env ?? {})].some((word) => String(word).includes('{report}'))) errors.push(`${at}: nothing says where its JUnit report goes, so no red of it could be confirmed. Name the folder as testReports, or put {report}, the file to write, in test or env.`)
    return errors.length === before ? [{ runner, test, name, ...(testReports && { reports: testReports }), files, ...(env && { env }) }] : []
  })
}

const CHECK_EXAMPLE = "[['pnpm', 'lint'], ['pnpm', 'test']]"

/** [commands] if it is a non-empty list of commands, each a list of words, else null with an error under [label]. */
function validCommands(commands, label, example, errors) {
  if (commands?.length && listOf(commands, isStrings)) return commands
  errors.push(`${label}: expected a list of commands, each a list of words, such as ${example}.`)
  return null
}

const LINT_EXAMPLE = "[['pnpm', 'exec', 'eslint', '{staged}']]"

/** [commands] if they are a list of commands with `{staged}`, the staged files, only as a command's last word, else null with an error under [label]. */
function validLint(commands, label, errors) {
  const valid = commands?.length && listOf(commands, (command) => isStrings(command) && !command.slice(0, -1).includes(STAGED))
  if (valid) return commands
  errors.push(`${label}: expected a list of commands, each a list of words, with ${STAGED} only as a command's last word, such as ${LINT_EXAMPLE}.`)
  return null
}

/** The word in a pack's `endToEnd.pick` that stands for the pattern of the tests to run. */
export const TESTS = '{tests}'

/** The word in a lint command that stands for the root's staged files. */
export const STAGED = '{staged}'

/** [globs], the project's list under [label], each without a leading `./`, or none with an error when it isn't a list of globs. */
function projectGlobs(globs, label, errors) {
  globs ??= []
  if (listOf(globs, (glob) => typeof glob === 'string')) return globs.map((glob) => glob.replace(/^(?:\.\/+)+/, ''))
  errors.push(`${label}: expected a list of globs.`)
  return []
}

/** What a pack's root-dependent parts know of the root at [dir] besides its files: its `files`, the names directly in it, listed once when first asked for. */
function rootEntries(dir) {
  let names
  return {
    get files() {
      try {
        return (names ??= readdirSync(dir))
      } catch {
        return (names = [])
      }
    },
  }
}

/** A reader of the files under [dir]: a path relative to it maps to the file's text, or null when it can't be read. */
export function readIn(dir) {
  return (path) => {
    try {
      return readFileSync(join(dir, path), 'utf8')
    } catch {
      return null
    }
  }
}

/**
 * [groups] if each is `{ files: [globs], run: [[words]], report?: true, unresolved?: RegExp }`, else
 * null with an error under [label] per bad group. With `report`, the last command's output is the
 * lint errors it couldn't fix, and `unresolved` matches its report of an import that doesn't resolve.
 */
function validFormat(groups, label, errors) {
  if (!Array.isArray(groups)) {
    errors.push(`${label}: expected a list of groups, each { files: [globs], run: [commands] }.`)
    return null
  }
  const before = errors.length
  groups.forEach((group, i) => {
    if (!isStrings(group?.files)) errors.push(`${label}[${i}].files: expected a list of globs.`)
    if (!group?.run?.length || !listOf(group.run, isStrings)) {
      errors.push(`${label}[${i}].run: expected a list of commands, each a list of words, such as [['prettier', '--write']].`)
    }
    if (group?.report !== undefined && typeof group.report !== 'boolean') errors.push(`${label}[${i}].report: expected true when the last command reports the lint errors it couldn't fix.`)
    if (group?.unresolved !== undefined && !(group.unresolved instanceof RegExp)) errors.push(`${label}[${i}].unresolved: expected a regex matching the lint's report of an import that doesn't resolve.`)
  })
  return errors.length === before ? groups : null
}

/**
 * A stack's mutation override, `{ run?, report?, memory? }`: the engine command as a list of
 * words where `{targets}` stands for the scope, the report path relative to the root, and the
 * memory cap as systemd writes it (`8G`). An empty object when there is none; an error under
 * [label] for each bad field.
 */
function validMutation(override, label, errors) {
  if (override === undefined) return {}
  if (typeof override !== 'object' || override === null) {
    errors.push(`${label}: expected { run, report, memory }.`)
    return {}
  }
  if (override.run !== undefined && !(isStrings(override.run) && override.run.some((word) => word.includes('{targets}')))) {
    errors.push(`${label}.run: expected a command as a list of words, one holding {targets}, such as ['./gradlew', 'mutationTest', '-Ptargets={targets}'].`)
  }
  if (override.report !== undefined && !isStrings([override.report])) errors.push(`${label}.report: expected a path relative to the root.`)
  if (override.memory !== undefined && !/^\d+[KMGT]?$/.test(override.memory)) errors.push(`${label}.memory: expected a size such as '8G'.`)
  return override
}

const VERIFY_FIELDS = ['targets', 'stack', 'dev', 'user', 'api']
const UP = "such as ['docker', 'compose', 'up', '-d']"
const DOWN = "such as ['docker', 'compose', 'down']"

/**
 * A stack's verify block, `{ targets?, stack?, dev?, user?, api? }`: the targets a walk-through
 * runs at, the commands that bring the stack and an optional disposable database up and down
 * (in the project root), the dev server and the pattern whose first group reads its URL from
 * the log, the command that mints a test user for `{email}` and the env file it lands in, and
 * the API the probe drives through the dev proxy. An empty object when there is none; an
 * error under [label] for each bad field. The API's CSRF priming path and its auth header
 * get their defaults here, so the scripts read one shape.
 */
function validVerify(block, label, errors) {
  if (block === undefined) return {}
  if (!isObject(block)) {
    errors.push(`${label}: expected { ${VERIFY_FIELDS.join(', ')} }.`)
    return {}
  }
  for (const field of Object.keys(block)) {
    if (!VERIFY_FIELDS.includes(field)) errors.push(`${label}: there is no field "${field}". Fields: ${VERIFY_FIELDS.join(', ')}.`)
  }
  const { targets, stack, dev, user, api } = block
  const command = (value, field, example) => {
    if (!isStrings(value)) errors.push(`${label}.${field}: expected a command as a list of words, ${example}.`)
  }
  const size = (value) => value?.length === 2 && listOf(value, (n) => Number.isInteger(n) && n > 0)
  if (targets !== undefined && !(isObject(targets) && Object.keys(targets).length && Object.entries(targets).every(([name, value]) => /^[a-z0-9-]+$/.test(name) && size(value)))) {
    errors.push(`${label}.targets: expected { name: [width, height] } with names of lowercase letters, digits and dashes, such as { desktop: [1440, 900] }.`)
  }
  if (stack !== undefined) {
    command(stack?.up, 'stack.up', UP)
    command(stack?.down, 'stack.down', DOWN)
    if (stack?.disposableDb !== undefined) {
      command(stack.disposableDb?.up, 'stack.disposableDb.up', UP)
      command(stack.disposableDb?.down, 'stack.disposableDb.down', DOWN)
    }
  }
  let ready
  if (dev !== undefined) {
    command(dev?.run, 'dev.run', "such as ['pnpm', 'dev', '--strictPort', 'false']")
    if (dev?.port !== undefined && !(Number.isInteger(dev.port) && dev.port > 0 && dev.port < 65536)) errors.push(`${label}.dev.port: expected a port number.`)
    ready = urlPattern(dev?.ready)
    if (!ready) errors.push(`${label}.dev.ready: expected a regex whose first group captures the URL the dev log reports, such as /Local:\\s+(http\\S+)/.`)
  }
  if (user !== undefined) {
    if (!(isStrings(user?.mint) && user.mint.some((word) => word.includes('{email}')))) {
      errors.push(`${label}.user.mint: expected a command as a list of words, one holding {email}, such as ['node', 'scripts/mint-user.mjs', '--email', '{email}'].`)
    }
    if (user?.env !== undefined && !isStrings([user.env?.file, user.env?.key])) {
      errors.push(`${label}.user.env: expected { file, key }, such as { file: '.env', key: 'ACME_DEV_TOKEN' }.`)
    }
  }
  let probe
  if (api !== undefined) {
    if (!(typeof api?.base === 'string' && api.base.startsWith('/'))) errors.push(`${label}.api.base: expected a path starting with /, such as '/api'.`)
    const csrf = api?.csrf && { prime: '', ...api.csrf }
    if (csrf !== undefined && !(isStrings([csrf?.cookie, csrf?.header]) && typeof csrf.prime === 'string')) {
      errors.push(`${label}.api.csrf: expected { cookie, header }, such as { cookie: 'XSRF-TOKEN', header: 'X-XSRF-TOKEN' }.`)
    }
    const auth = api?.auth ?? { header: 'Authorization', value: 'Bearer {token}' }
    if (!(isStrings([auth?.header, auth?.value]) && auth.value.includes('{token}'))) {
      errors.push(`${label}.api.auth: expected { header, value } with {token} in the value, such as { header: 'Authorization', value: 'Bearer {token}' }.`)
    }
    probe = { ...api, ...(csrf && { csrf }), auth }
  }
  return { ...block, ...(dev && { dev: { ...dev, ready } }), ...(probe && { api: probe }) }
}

/** [value], a regex or its source, if it compiles and has a group to capture a URL, else null. */
function urlPattern(value) {
  if (!(value instanceof RegExp) && typeof value !== 'string') return null
  try {
    const pattern = new RegExp(value)
    return new RegExp(`${pattern.source}|`).exec('').length > 1 ? pattern : null
  } catch {
    return null
  }
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether [value] is a list whose every item, holes included, passes [test]. */
const listOf = (value, test) => Array.isArray(value) && Array.from(value).every(test)

/** The rules in [value], none if it is unset, else an error under [label] and none. */
function rules(value, label, errors) {
  if (value == null) return []
  if (listOf(value, isObject)) return value
  errors.push(`${label}: expected a list of rules.`)
  return []
}

/** Whether [value] is a non-empty list of non-empty strings. */
const isStrings = (value) => value?.length > 0 && listOf(value, (item) => typeof item === 'string' && item)

/** [value] as a regex: kept if it is one, compiled with [flags] if it is a string, else an error under [label]. */
function toRegex(value, flags, label, errors) {
  if (value instanceof RegExp) return value
  if (typeof value !== 'string') {
    errors.push(`${label} must be a regex or a string.`)
    return null
  }
  try {
    return new RegExp(value, flags)
  } catch (error) {
    errors.push(`${label} "${value}" is not a valid regex (${error.message.split(': ').pop()}).`)
    return null
  }
}

/**
 * Where [pack] is installed beside `core`, or null. `core`'s own fragment is not a pack. Loaded in place (the source tree, or a
 * marketplace added from a local directory) the plugins are siblings. Copied into Claude
 * Code's plugin cache, each sits under `<marketplace>/<plugin>/<version>/`, and the pack is
 * preferred at core's own version, else the most recently installed.
 */
export function packDir(pluginRoot, pack) {
  if (pack === 'core') return null
  if (inPlace(pluginRoot)) {
    const sibling = join(pluginRoot, '..', pack)
    return isPack(sibling) ? sibling : null
  }
  const versions = join(pluginRoot, '..', '..', pack)
  if (!isDirectory(versions)) return null
  const sameVersion = join(versions, basename(pluginRoot))
  if (isPack(sameVersion)) return sameVersion
  const newest = readdirSync(versions)
    .map((version) => join(versions, version))
    .filter(isPack)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
  return newest ?? null
}

/** The rule fragment the pack or plugin at [dir] exports. */
export const loadPack = async (dir) => (await import(pathToFileURL(join(dir, PACK_FILE)).href)).default

/** The packs installed beside `core`. */
export function availablePacks(pluginRoot) {
  const plugins = inPlace(pluginRoot) ? join(pluginRoot, '..') : join(pluginRoot, '..', '..')
  return readdirSync(plugins)
    .filter((name) => packDir(pluginRoot, name))
    .sort()
}

const inPlace = (pluginRoot) => basename(pluginRoot) === 'core'
const isDirectory = (path) => existsSync(path) && statSync(path).isDirectory()
const isPack = (dir) => existsSync(join(dir, PACK_FILE))

/** A root as one project-relative spelling: `api` for `./api/`, `api/.` or `web/../api`, nothing for `.`. */
export const trimRoot = (root) => posix.normalize(root || '.').replace(/^\.\/+/, '').replace(/\/+$/, '').replace(/^\.$/, '')

/**
 * A pack's file rules, less any whose `beside` names a pack that isn't installed, so its stack can't
 * be in the project, or isn't a `{ pack, root }` at all. A bad shape is the pack's bug, not the
 * project's, so it drops only that rule and is named in [errors], the pack errors, never turning
 * the gates off.
 */
function validBesides(rules, pack, installed, errors) {
  return rules.filter((rule) => {
    if (rule.beside === undefined) return true
    const label = `${pack} skills.files "${rule.id}": beside`
    const { pack: other, root } = rule.beside ?? {}
    if (typeof rule.beside !== 'object' || rule.beside === null || typeof root !== 'string' || typeof other !== 'string') {
      errors.push(`${label} must be { pack, root }, the pack of a stack and its root relative to this one's.`)
      return false
    }
    return installed.includes(other)
  })
}

/** A root as the start of a project-relative path regex. */
const rootPrefix = (root) => (trimRoot(root) ? `${escapeRegex(trimRoot(root))}/` : '')

/** A root as the start of a project-relative glob. */
const globPrefix = (root) => (trimRoot(root) ? `${trimRoot(root)}/` : '')

export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
