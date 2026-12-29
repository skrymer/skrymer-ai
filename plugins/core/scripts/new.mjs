#!/usr/bin/env node
/**
 * The new-project wizard's planner: turns an answers file into a project on the workflow, in the
 * empty folder it runs in. `new` asks its questions in the terminal with gum (or reads them from
 * `--answers <file>`), checks what the machine lacks, shows the plan in a box and asks once, then
 * takes the steps, each under a spinner. `plan` prints the steps, `apply` takes them without asking,
 * and `--json` gives the plan to tools: `new.mjs new [--answers <file>] [--yes]`,
 * `new.mjs plan|apply --answers <file> [--json]`.
 *
 * The answers name the app, the stacks to build (one, or a frontend with the backend it calls) and
 * any answer their packs ask for: `{ "name": "shop", "stacks": ["react"] }`. A pair is built in two
 * folders named for the packs' compose services, setup then wiring them together. Core knows no stack: each pack that can start one
 * declares `create: { title, why?, withBackend?, uses?, answers?, needs?, questions?, steps(answers, { login, withPart }), settled?(answers, { login, withPart }) }` (`withBackend`
 * the reason shown for a frontend built with a backend): the commands it needs on
 * the machine (with how to install each), the questions it adds, and its steps, which run in order
 * in the root; its `settled` steps run in the same folder once setup has applied, the plugins are
 * installed and the answers recorded, before the commit, for what needs the files setup writes, each
 * failing with how to finish the project by hand. A pack whose stack commits an OpenAPI document
 * declares it, `openapi: { document, regenerate }`, the path in its folder and the command writing
 * it; a frontend built beside it is given the path from its own folder as `api.document`, as a
 * stack's `with` may give one, and a part whose answers carry `api.document` runs its settled steps
 * after the other parts', its producer's among them, whatever order the parts are listed in. A stack may be built around other packs' stacks: `uses`, each `{ pack, dir, with? }`,
 * builds that pack's stack in the folder `dir` first, its steps given the answers with what
 * `with(answers)` adds (such as the `api` a frontend's dev server proxies to), the pack's needs and
 * questions joining the stack's; a used pack's own `uses` are built in folders inside its `dir`,
 * and a stack its uses lead back to is refused. Its `answers` fix those packs' answers by key: a
 * value is never asked, and a list of values restricts a choice to them (a list on a typed question,
 * or one no option is in, is refused). Two packs fixing a key must agree: values alike, a value the
 * other's list allows, or lists sharing a value, which only the shared values are offered. A need may apply only `when(answers)` is
 * true, such as Docker for a database that runs in it. A need may name, as `mise: { tool, home }`, the mise tool that supplies it and the
 * variable naming its home, such as `{ tool: 'java@temurin-25', home: 'JAVA_HOME' }`: on a machine
 * with mise that lacks the command, or has it at another version, the wizard doesn't refuse but plans
 * `mise install <tool>`, which writes no config, as the root's first step, and runs each later step
 * in the root, and the commit whose hook builds it, with the tool's home and its bin first on the
 * PATH. A question is a `{ key, header }` that is either a choice, its `options` each a
 * `{ label, value, why?, restricted? }`, the recommended one first, one marked `restricted` offered
 * only to a stack whose `answers` list allows it (as the desktop stack allows the embedded databases), or typed in, with a `placeholder?`, the
 * `default` it starts from (text, or a function of `{ login }`, the signed-in GitHub user's login as
 * gh gives it, or '' when gh can't name one, and the answers so far, which may return a promise, as
 * a default that probes the machine does; one that throws or rejects starts from nothing, and one that
 * never reads the login never waits on it), a `check(value, { recorded })` that returns why an answer
 * won't do, or nothing (none takes any text), `recorded` true for one read from an answers file, which
 * an earlier release may have written, and an `echo(value, answers)` said once it is answered, given
 * the answers so far. A question added to a stack the wizard already built may give `before`, the
 * value every project made before it has, which a recorded answers file lacking the key is read with. A key two stacks ask is asked once, as the first asks it. A step runs a command (`run`), writes a file (`write`,
 * with `content()`), changes one (`edit`, with `change(text)`, and `absent`, the text to start from
 * when the file isn't there), or moves a folder's contents up into
 * the root (`hoist`, leaving out the entries `drop` names, such as a node_modules whose recorded paths
 * the move would break). After the stacks' steps, the planner makes the git repository if no step did,
 * runs setup's own planner, writes the settings file setup leaves (ADR 0009 keeps Claude from
 * writing it, not a program the user runs), records the answers in `.claude/skrymer-ai.answers.json`
 * so the run can be repeated, with the release it ran at, from which setup names the starter files a
 * later release changes (ADR 0047), and commits.
 *
 * Unlike setup, the wizard installs and scaffolds: it acts only in an empty folder, on the project
 * it creates (ADR 0021).
 */

import { execFile, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { availablePacks, loadPack, packDir } from './config.mjs'
import { isReady, onPath } from './machine.mjs'
import { withPart } from './parts.mjs'
import { ANSWERS_PATH, RELEASE } from './starters.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SETUP = join(dirname(fileURLToPath(import.meta.url)), 'setup.mjs')
/** An app name npm and the scaffolders accept: lowercase, starting with a letter or digit. */
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

export class NewError extends Error {}

/**
 * The packs that can start a stack, by name: `{ react: { title, steps, service } }`, each with its
 * compose `service` (`{ name, port, upstream?, provides? }`), which pairs a frontend with a backend
 * and names the folder each is built in when they are built together, and the pack's `openapi`, where
 * a backend commits its OpenAPI document, when it records one.
 */
export async function creators(pluginRoot = PLUGIN_ROOT) {
  const packs = await Promise.all(
    availablePacks(pluginRoot).map(async (name) => {
      const pack = await loadPack(packDir(pluginRoot, name))
      return [name, pack.create && { ...pack.create, service: pack.container?.service ?? {}, ...(pack.openapi && { openapi: pack.openapi }) }]
    }),
  )
  return Object.fromEntries(packs.filter(([, create]) => create))
}

/**
 * The stacks the wizard builds from [creators]: each alone, and each pair of one whose service
 * calls an upstream (a frontend) with one that provides it (a backend), the frontend first.
 */
export function buildable(creators) {
  const pairs = Object.entries(creators).flatMap(([front, { service }]) =>
    service?.upstream ? Object.entries(creators).filter(([back, other]) => back !== front && other.service?.provides === service.upstream).map(([back]) => [front, back]) : [],
  )
  return [...Object.keys(creators).map((stack) => [stack]), ...pairs]
}

/**
 * The packs [stacks] are built from among [creators]: each stack, after each pack it `uses`, and
 * each of theirs before them. A stack the packs it uses lead back to, [path] naming the way there, is refused.
 */
function partsOf(stacks, creators, path = []) {
  return stacks.flatMap((stack) => {
    if (path.includes(stack)) throw new NewError(`${[...path, stack].join(' uses ')}, so it would be built inside itself.`)
    const used = (creators[stack].uses ?? []).map(({ pack }) => pack)
    const unknown = used.find((pack) => !creators[pack])
    if (unknown) throw new NewError(`${stack} uses ${unknown}, which no pack builds.`)
    return [...partsOf(used, creators, [...path, stack]), stack]
  })
}

/** How a fixed answer [value] reads: the value, or the values a choice may take. */
const shownFix = (value) => (Array.isArray(value) ? `one of ${value.join(', ')}` : value)

/**
 * [a] and [b], what two packs fix one answer [key] as, `{ value, by }`, taken together: two values
 * alike, a value the other's values allow, or the values both allow. Anything else is refused,
 * naming both packs.
 */
function bothFix(key, a, b) {
  const lists = [a.value, b.value].filter(Array.isArray)
  const values = [a.value, b.value].filter((value) => !Array.isArray(value))
  const value = values.length ? (values.every((each) => each === values[0]) && lists.every((list) => list.includes(values[0])) ? values[0] : undefined) : a.value.filter((each) => b.value.includes(each))
  if (value === undefined || (Array.isArray(value) && !value.length)) throw new NewError(`${a.by} and ${b.by} fix "${key}" as ${shownFix(a.value)} and ${shownFix(b.value)}, which no answer satisfies.`)
  return { value, by: a.by }
}

/**
 * The answers [stacks] fix among [creators] (`answers`), the packs they use included, by key: each
 * `{ value, by }`, the value never asked or the values a choice may take, and the title of the pack fixing it.
 */
function fixedOf(stacks, creators) {
  const fixed = {}
  for (const pack of new Set(partsOf(stacks, creators))) {
    for (const [key, value] of Object.entries(creators[pack].answers ?? {})) {
      const fix = { value, by: creators[pack].title }
      fixed[key] = fixed[key] ? bothFix(key, fixed[key], fix) : fix
    }
  }
  return fixed
}

/** The answers [stacks] fix to a value among [creators], which the answers hold without asking. */
const fixedValues = (stacks, creators) =>
  Object.fromEntries(Object.entries(fixedOf(stacks, creators)).filter(([, { value }]) => !Array.isArray(value)).map(([key, { value }]) => [key, value]))

/**
 * The questions [stacks] ask among [creators], those of the packs they use first, in the order the
 * stacks name them; a key two ask is asked once, as the first asks it. A key a stack fixes to a
 * value isn't asked, a choice it restricts offers only the values it allows, in the question's
 * order, and a choice no stack restricts offers none of its options marked `restricted`.
 */
function questionsOf(stacks, creators) {
  const fixed = fixedOf(stacks, creators)
  const questions = new Map()
  for (const question of partsOf(stacks, creators).flatMap((pack) => creators[pack].questions ?? [])) if (!questions.has(question.key)) questions.set(question.key, question)
  return [...questions.values()].flatMap((question) => {
    // An option marked `restricted` is offered only where a stack's restriction allows it.
    if (!fixed[question.key]) return [question.options ? { ...question, options: question.options.filter(({ restricted }) => !restricted) } : question]
    const { value: allowed, by } = fixed[question.key]
    if (!Array.isArray(allowed)) return []
    // A restriction the question can't honour is the stack's mistake, not the user's.
    if (!question.options) throw new NewError(`${by} restricts "${question.key}" to ${shownFix(allowed)}, but it is typed in, not chosen.`)
    const options = question.options.filter(({ value }) => allowed.includes(value))
    if (!options.length) throw new NewError(`${by} restricts "${question.key}" to ${shownFix(allowed)}, which none of its options is.`)
    return [{ ...question, options }]
  })
}

/** The title of [stacks] among [creators]: one stack's, or each joined with a +. */
const titleOf = (stacks, creators) => stacks.map((stack) => creators[stack].title).join(' + ')

/**
 * The answers in [text], read from [file], checked: an app name and one known stack among
 * [creators]. A refusal says what is wrong.
 */
export function readAnswers(text, file, creators) {
  let answers
  try {
    answers = JSON.parse(text)
  } catch (error) {
    throw new NewError(`${file} is not valid JSON (${error.message}).`)
  }
  const { name, stacks } = answers ?? {}
  if (typeof name !== 'string' || !NAME.test(name)) throw new NewError(`${file}: "name" must be lowercase letters, digits and dashes, starting with a letter or digit, such as "shop".`)
  const known = Object.keys(creators)
  if (!Array.isArray(stacks) || stacks.length === 0) throw new NewError(`${file}: "stacks" must name what to build, one of: ${known.join(', ')}.`)
  const unknown = stacks.filter((stack) => !known.includes(stack))
  if (unknown.length) throw new NewError(`${file}: no pack builds ${unknown.join(', ')}; the stacks are ${known.join(', ')}.`)
  const combos = buildable(creators)
  const built = combos.find((each) => each.length === stacks.length && each.every((stack) => stacks.includes(stack)))
  if (!built) throw new NewError(`${file}: the wizard doesn't build ${stacks.join(' with ')}; it builds ${combos.map((each) => each.join(' with ')).join(', ')}.`)
  const asked = {}
  for (const { key, options, check, before } of questionsOf(built, creators)) {
    // Only the wizard's own record names a release: a project it made before the question has what every one then had.
    if (before !== undefined && answers[key] === undefined && answers.release !== undefined) {
      asked[key] = before
      continue
    }
    if (options) {
      const values = options.map(({ value }) => value)
      if (!values.includes(answers[key])) throw new NewError(`${file}: "${key}" must be one of ${values.join(', ')}.`)
    } else {
      if (typeof answers[key] !== 'string') throw new NewError(`${file}: "${key}" must be text.`)
      const reason = check?.(answers[key], { recorded: true })
      if (reason) throw new NewError(`${file}: "${key}" won't do: ${reason}.`)
    }
    asked[key] = answers[key]
  }
  const fixed = fixedValues(built, creators)
  for (const [key, value] of Object.entries(fixed)) {
    if (answers[key] !== undefined && answers[key] !== value) throw new NewError(`${file}: "${key}" is ${value} for ${titleOf(built, creators)}, so it can't be ${answers[key]}.`)
  }
  // Optional in a file: a run without it stays local.
  const github = answers.github ?? 'no'
  if (!GITHUB.options.some(({ value }) => value === github)) throw new NewError(`${file}: "github" must be one of ${GITHUB.options.map(({ value }) => value).join(', ')}.`)
  return { name, stacks: built, ...fixed, ...asked, github }
}

/** The user cancelled a question or declined the plan; nothing was written. */
export class Cancelled extends Error {
  /** [declined] when the user said no to the plan, rather than backing out of a question. */
  constructor(declined = false) {
    super(declined ? 'declined' : 'cancelled')
    this.declined = declined
  }
}

/**
 * Runs gum with [args], drawing on the terminal, and returns what it printed: the choice, the text
 * typed, or '' for a yes. Null is a no or a cancel (Ctrl+C, Esc).
 */
export function gum(args) {
  const result = spawnSync('gum', args, { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8' })
  if (result.error) throw new NewError(`gum could not run (${result.error.message}).`)
  return result.status === 0 ? result.stdout.replace(/\n$/, '') : null
}

/** A gum `choose` over [options] (`{ label, value, why? }`), showing each label and its reason, returning the value. */
const choose = (ask, header, options) =>
  ask(['choose', '--header', header, '--label-delimiter', '\t', ...options.map(({ label, value, why }) => `${label}${why ? ` — ${why}` : ''}\t${value}`)])

/**
 * The login of the user gh is signed in as, as gh gives it, or '' when gh is missing, signed out,
 * offline or slower than [timeout] ms: it only fills in a default, so it never stops the wizard.
 * It runs in the background, so the questions before the default don't wait on it.
 */
export const githubLogin = ({ env = process.env, timeout = 3000 } = {}) =>
  new Promise((done) => execFile('gh', ['api', 'user', '-q', '.login'], { env, timeout, encoding: 'utf8' }, (error, stdout) => done(error ? '' : stdout.trim())))

/** [lookup], called at most once, its promise kept for every later call. */
const once = (lookup) => {
  let looked
  return () => (looked ??= lookup())
}

/** Thrown by a default function reading the login before its lookup is done, so it is called again once it is. */
const PENDING = Symbol('the GitHub login is still being looked up')

/**
 * What a default function takes first, from the login [looked] up: `now()`, whose `login` is the
 * login once the lookup is done and throws PENDING before, and `done()`, waiting on the lookup.
 * A default that never reads the login never waits on it.
 */
function loginContext(looked) {
  let login
  looked.then((value) => {
    login = value
  })
  return {
    now: () => ({
      get login() {
        if (login === undefined) throw PENDING
        return login
      },
    }),
    done: async () => ({ login: await looked }),
  }
}

/**
 * The text a typed question starts from: its default [start], or what the function gives for the
 * [context] and the [answers] so far. A function that fails gives none, since a default only
 * saves typing.
 */
async function defaultOf(start, context, answers) {
  if (typeof start !== 'function') return start
  try {
    return (await start(context.now(), answers)) ?? ''
  } catch (error) {
    if (error !== PENDING) return ''
  }
  try {
    return (await start(await context.done(), answers)) ?? ''
  } catch {
    return ''
  }
}

/**
 * A typed [question], asked with [ask] from its default, [context] (loginContext's) giving what a
 * default function takes first and [answers] the answers so far, until its check passes, each
 * refusal said with [say]. Null is a cancel.
 */
async function typeIn(ask, { header, placeholder, default: start = '', check = () => undefined }, context, say, answers) {
  const input = (value) => ask(['input', '--header', header, ...(placeholder ? ['--placeholder', placeholder] : []), '--value', value])
  // A refused answer is offered again to edit, rather than the default.
  for (let answer = input(await defaultOf(start, context, answers)); answer !== null; answer = input(answer)) {
    const reason = check(answer)
    if (!reason) return answer
    say(`"${answer}" won't do: ${reason}.`)
  }
  return null
}

/** Whether any pack among [creators] asks a typed question whose default needs the GitHub login. */
const wantsLogin = (creators) => Object.values(creators).some(({ questions = [] }) => questions.some((question) => !question.options && typeof question.default === 'function'))

/**
 * The answers, asked with [ask] (gum, or a stand-in): the stacks among [creators] (one, or a frontend
 * with a backend), listed by title, the app's name,
 * guessed from [projectDir]'s name when that is a valid one, and the stacks' own questions, a typed
 * one's default given the GitHub [login], looked up as the wizard starts when some pack's default
 * needs it, and what the questions have to say said with [say].
 * Throws Cancelled when the user backs out.
 */
export async function askAnswers(projectDir, creators, ask = gum, { login = githubLogin, say = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const looked = wantsLogin(creators) ? login() : Promise.resolve('')
  // A pair's reason is the frontend pack's, how it reaches a backend; alone, a stack gives its own.
  const options = buildable(creators)
    .map((stacks) => ({ label: titleOf(stacks, creators), value: stacks.join('+'), why: stacks.length > 1 ? creators[stacks[0]].withBackend : creators[stacks[0]].why }))
    .sort((a, b) => a.label.localeCompare(b.label))
  const chosen = choose(ask, 'What are you building?', options)
  if (chosen === null) throw new Cancelled()
  const stacks = chosen.split('+')
  const guess = NAME.test(basename(projectDir)) ? basename(projectDir) : ''
  let name = null
  while (name === null || !NAME.test(name)) {
    if (name !== null) say(`"${name}" won't do: use lowercase letters, digits and dashes, starting with a letter or digit.`)
    name = ask(['input', '--header', 'The app’s name', '--placeholder', 'shop', '--value', guess])
    if (name === null) throw new Cancelled()
  }
  const context = loginContext(looked)
  const asked = fixedValues(stacks, creators)
  for (const question of questionsOf(stacks, creators)) {
    asked[question.key] = question.options ? choose(ask, question.header, question.options) : await typeIn(ask, question, context, say, { name, stacks, ...asked })
    if (asked[question.key] === null) throw new Cancelled()
    if (question.echo) say(question.echo(asked[question.key], { name, stacks, ...asked }))
  }
  const github = choose(ask, GITHUB.header, GITHUB.options)
  if (github === null) throw new Cancelled()
  return { name, stacks, ...asked, github }
}

/** What every run needs, whatever the stack. */
const CORE_NEEDS = [
  { command: 'git', install: 'install git from your package manager' },
  { command: 'gum', install: 'brew install gum, or see https://github.com/charmbracelet/gum#installation', asking: true },
  // It installs the plugins the settings enable, and the hand-off opens it.
  { command: 'claude', install: 'curl -fsSL https://claude.ai/install.sh | bash (https://code.claude.com/docs/en/setup)' },
]

/** What creating the GitHub repository needs: gh, signed in. */
const GITHUB_NEEDS = [{ command: 'gh', install: 'install the GitHub CLI (https://cli.github.com)', ready: { args: ['auth', 'status', '--hostname', 'github.com'], todo: 'sign in with gh auth login' } }]

/** Whether [answers] ask for a GitHub repository; a file may leave the answer out. */
const wantsRepo = (answers) => (answers.github ?? 'no') !== 'no'

/**
 * Throws when [answers] ask for a GitHub repository whose name the signed-in account already uses,
 * before any step: `gh repo create` comes last, and a rerun would fail on the same name.
 */
export function requireFreeRepo(answers, exists = (name) => spawnSync('gh', ['repo', 'view', name], { stdio: 'ignore' }).status === 0) {
  if (wantsRepo(answers) && exists(answers.name)) throw new NewError(`a GitHub repository named ${answers.name} exists already; rename the app, or pick no repository.`)
}

/** The core question every stack gets, after its own: whether to create a GitHub repository. */
const GITHUB = {
  key: 'github',
  header: 'Create a GitHub repository?',
  options: [
    { label: 'Private', value: 'private', why: 'CI runs on the first push, and the code is yours to share' },
    { label: 'Public', value: 'public' },
    { label: 'No', value: 'no', why: 'keep it local for now' },
  ],
}

/** The email git would commit with: from its config, or from the environment, as git itself reads it. */
export const identity = (env = process.env) =>
  (env.GIT_AUTHOR_EMAIL && env.GIT_COMMITTER_EMAIL) || env.EMAIL || spawnSync('git', ['config', 'user.email'], { encoding: 'utf8' }).stdout?.trim()

/** The oldest gum the wizard was walked with; older ones lack flags it passes. */
const GUM_VERSION = [2, 0]

/** Whether gum's `--version` [output] is at least GUM_VERSION. */
export const gumIsNew = (output) => {
  const [major, minor] = (output.match(/v?(\d+)\.(\d+)/) ?? []).slice(1).map(Number)
  return major > GUM_VERSION[0] || (major === GUM_VERSION[0] && minor >= GUM_VERSION[1])
}

/** What [command] prints for its version with [args], on either stream (`java -version` uses stderr). */
const versionOf = (command, args) => {
  const { stdout = '', stderr = '' } = spawnSync(command, args, { encoding: 'utf8' })
  return `${stdout}${stderr}`
}


/** The version parts [command] prints for a need's [version], `{ args, pattern }`: its major, and its minor where the pattern captures one. */
const versionFound = (command, version, readVersion) => version.pattern.exec(readVersion(command, version.args))?.slice(1).filter(Boolean).map(Number) ?? []

/** Whether the version parts [found] are what a need's [version] asks: its `exact` version, part by part, or at least its `minimum`. */
const versionMet = (found, { exact, minimum }) => {
  const parts = (value) => String(value).split('.').map(Number)
  return exact === undefined ? atLeast(found, parts(minimum)) : found.length > 0 && parts(exact).every((part, index) => (found[index] ?? 0) === part)
}

/** How a need's [version] names what it asks: `25 exactly`, or `11.0 or newer`. */
const versionAsked = ({ exact, minimum }) => (exact === undefined ? `${minimum} or newer` : `${exact} exactly`)

/**
 * Whether mise supplies [need] on the machine ([has] and [readVersion] probing it): the need names
 * the `mise` tool that is it, mise is on the PATH, and the command is missing or at a version the
 * need doesn't take.
 */
const byMise = (need, { has = onPath, readVersion = versionOf } = {}) =>
  Boolean(need.mise) && has('mise') && (!has(need.command) || Boolean(need.version && !versionMet(versionFound(need.command, need.version, readVersion), need.version)))

/**
 * What the machine lacks for [needs] (`{ command, install, asking?, version?, ready?, mise? }`, a `ready` being the `args`
 * that succeed once it is set up and the `todo` until then, a `version` being the
 * `args` that print it, the `pattern` whose first group is its major, and the `minimum` it takes or
 * the `exact` version it must be, and `mise` the tool mise installs it as), each with how to install it,
 * skipping gum when nothing is [asking], and a need mise supplies, which the plan installs instead.
 * Git with no identity can't make the first commit, so that counts too.
 */
export async function lacking(needs, { asking = true, has = onPath, gitEmail = identity, gumVersion = () => spawnSync('gum', ['--version'], { encoding: 'utf8' }).stdout ?? '', readVersion = versionOf, isReady: answers = isReady } = {}) {
  const checked = needs.filter((need) => !byMise(need, { has, readVersion }))
  const missing = checked.filter((need) => (asking || !need.asking) && !has(need.command)).map(({ command, install }) => `${command}: ${install}`)
  for (const { command, ready } of checked) {
    if (ready && has(command) && !(await answers(command, ready.args))) missing.push(`${command}: ${ready.todo}`)
  }
  for (const { command, install, version } of checked) {
    if (!version || !has(command)) continue
    // The pattern captures the major, and the minor where the minimum names one, such as '10.16'.
    const found = versionFound(command, version, readVersion)
    if (!versionMet(found, version)) missing.push(`${command} ${versionAsked(version)} (found ${found.join('.') || 'an unknown version'}): ${install}`)
  }
  if (checked.some(({ command, asking: forAsking }) => command === 'gum' && forAsking) && asking && has('gum') && !gumIsNew(gumVersion()))
    missing.push(`gum ${GUM_VERSION.join('.')} or newer: upgrade it (brew upgrade gum, or your package manager)`)
  if (checked.some(({ command }) => command === 'git') && has('git') && !gitEmail()) missing.push('git has no user.email to commit with: git config --global user.email you@example.com')
  return missing
}

/** Whether the version parts [found] are at least [minimum], part by part; none found is not. */
function atLeast(found, minimum) {
  if (!found.length) return false
  for (const [index, least] of minimum.entries()) {
    const part = found[index] ?? 0
    if (part !== least) return part > least
  }
  return true
}

/** Throws naming each thing the machine lacks for [needs]. */
async function requireAll(needs, options) {
  // Two packs may need one command, each with its own check; each check is kept, each line said once.
  const missing = [...new Set(await lacking(needs, options))]
  if (missing.length) throw new NewError(`this machine lacks what the wizard needs:\n${missing.map((line) => `  - ${line}`).join('\n')}`)
}

/** The entries of [projectDir] besides the answers [file], when it sits there. */
function entries(projectDir, file) {
  return readdirSync(projectDir).filter((entry) => resolve(projectDir, entry) !== resolve(file))
}

/** Throws unless [projectDir] holds nothing but the answers [file]. */
function requireEmpty(projectDir, file) {
  const present = entries(projectDir, file)
  if (present.length) throw new NewError(`${projectDir} is not empty (${present.slice(0, 3).join(', ')}${present.length > 3 ? ', …' : ''}): the wizard only starts a project in an empty folder.`)
}

/** Whether the answers [file] sits in [projectDir]. */
const insideOf = (projectDir, file) => Boolean(file) && resolve(dirname(file)) === resolve(projectDir)

/** What [creator] needs for [answers]: each of its `needs` but one whose `when` the answers don't match. */
const applicable = (creator, answers) => (creator.needs ?? []).filter((need) => !need.when || need.when(answers))

/** What building the stacks in [answers] needs on the machine among [creators]: each of their packs' needs, the packs they use included, that applies. */
export const needsOf = (answers, creators) => partsOf(answers.stacks, creators).flatMap((pack) => applicable(creators[pack], answers))

/** What [creator] needs for [answers] that mise supplies on the [machine], each need's `mise`, `{ tool, home }`. */
const supplied = (creator, machine, answers) => applicable(creator, answers).filter((need) => byMise(need, machine)).map(({ mise }) => mise)

/**
 * [steps], a root's, each run with the [tools] that supply its needs (each `{ tool, home }`, its
 * `mise`), led by mise installing them when [install]. `mise install` adds nothing to the project's config
 * (https://mise.jdx.dev/cli/install.html), so setup writes the project's mise.toml as on any machine.
 */
function withMise(steps, tools, { install = true } = {}) {
  if (!tools.length) return steps
  const names = tools.map(({ tool }) => tool)
  return [...(install ? [{ name: `Install ${names.join(' and ')} with mise, for this project`, run: ['mise', 'install', ...names] }] : []), ...steps.map((step) => ({ ...step, mise: tools }))]
}

/**
 * The steps that build each stack in [answers], each part run with the [tools] mise supplies it (by pack): in the root for one stack; for a frontend with a
 * backend, each in a folder named for its compose service, the packs it uses in folders inside it,
 * the frontend's given the backend as `api`: its local port, for its dev server's proxy, and the
 * path from the frontend to the OpenAPI document the backend commits, when its pack records one.
 */
function stackSteps(answers, creators, tools, context) {
  const { stacks } = answers
  if (stacks.length === 1) return stepsOf(stacks[0], answers, creators, tools, context)
  // buildable() puts the frontend first and the backend it calls second.
  const { service, openapi } = creators[stacks[1]]
  if (!Number.isInteger(service.port)) throw new NewError(`${stacks[1]}'s service names no port for ${stacks[0]} to reach it on.`)
  const api = { port: service.port, ...(openapi?.document && { document: `../${service.name}/${openapi.document}` }) }
  const parts = stacks.map((stack, index) => [stack, index === 0 ? { ...answers, api } : answers])
  return settledOrder(parts, context).flatMap(([stack, given]) => inFolder(creators[stack].service.name, stack, given, creators, tools, context))
}

/**
 * [parts], each `[stack, answers]`, in the order their steps run in the phase [context] names: as
 * given while building, and once setup has applied with each part that consumes another's OpenAPI
 * document (its answers carry `api.document`) after the rest, so the producer's settled steps, such
 * as writing the document, come before the consumer's, such as generating its client from it.
 */
const settledOrder = (parts, context) => (context.settled ? [...parts.filter(([, given]) => !consumes(given)), ...parts.filter(([, given]) => consumes(given))] : parts)

/** Whether a part given [answers] consumes another part's OpenAPI document: its `api` names one. */
const consumes = (answers) => Boolean(answers?.api?.document)

/** The steps that build each pack [stack] `uses` with [answers], each in the entry's `dir`, given the answers with what its `with(answers)` adds. */
const usedSteps = (stack, answers, creators, tools, context) =>
  settledOrder((creators[stack].uses ?? []).map(({ pack, dir, with: given }) => [pack, { ...answers, ...given?.(answers) }, dir]), context).flatMap(([pack, given, dir]) => inFolder(dir, pack, given, creators, tools, context))

/** The steps that build [stack] in the root: each pack it `uses`, then its own steps. */
const stepsOf = (stack, answers, creators, tools, context) => [...usedSteps(stack, answers, creators, tools, context), ...ownSteps(stack, answers, creators, tools, context)]

/**
 * [stack]'s own steps in the phase [context] names, each run with the tools mise supplies it: its build
 * `steps` then the [extra] ones, after mise installs the tools, or once setup has applied
 * (`context.settled`) its `settled` steps, the tools installed by then.
 */
function ownSteps(stack, answers, creators, tools, context, extra = []) {
  const { steps, settled } = creators[stack]
  return context.settled ? withMise(settled?.(answers, context) ?? [], tools[stack], { install: false }) : withMise([...steps(answers, context), ...extra], tools[stack])
}

/**
 * The steps that build [stack] with [answers] in [folder]: each pack it `uses` in a folder inside it,
 * then its own steps, with the tools mise supplies it, and any repository a scaffolder made there removed.
 */
function inFolder(folder, stack, answers, creators, tools, context) {
  // A scaffolder that makes its own repository (shadcn does) would leave the folder a nested one, staged as a gitlink.
  const own = ownSteps(stack, answers, creators, tools, context, [{ name: "Leave version control to the project's repository", run: ['rm', '-rf', '.git'] }])
  return [...usedSteps(stack, answers, creators, tools, context), ...own].map(({ root, name, ...step }) => {
    const at = root ? `${folder}/${root}` : folder
    return { ...step, root: at, name: `${at}: ${root ? name.slice(root.length + 2) : name}` }
  })
}

/**
 * Every step that builds [answers] in the empty [projectDir], each with its `name`, on the
 * [machine] (its `has` and `readVersion`), which decides what mise installs. Each pack's steps get
 * the [context]: `login`, the GitHub login the repository is created under, '' when none is, and
 * `withPart`, parts.mjs's, for the parts of its starter files, since a pack can't import another's.
 */
export function plan(projectDir, answers, creators, file = '', machine = {}, context = { login: '' }) {
  requireEmpty(projectDir, file)
  const inside = insideOf(projectDir, file)
  const tools = Object.fromEntries(partsOf(answers.stacks, creators).map((pack) => [pack, supplied(creators[pack], machine, answers)]))
  // The commit's hook runs each root's lint, so it runs with every tool mise supplies.
  const all = [...new Map(Object.values(tools).flat().map((each) => [each.tool, each])).values()]
  const steps = [
    ...stackSteps(answers, creators, tools, { ...context, withPart }),
    { name: 'Make the git repository', run: ['git', 'init', '--quiet'], unless: '.git' },
    // Setup reports what it couldn't do (a skill install, the hooks path) and still succeeds, so its output stays in view.
    { name: 'Set up the workflow', run: ['node', SETUP, 'apply'], shown: true },
    { name: 'Write .claude/settings.json', settings: true },
    // Before the commit, since installing at project scope rewrites the settings file.
    {
      name: 'Install the plugins the settings enable',
      plugins: true,
      // Its commands come from the settings written the step before, so the plan names their shape.
      shows: 'claude plugin marketplace add <each marketplace they need that claude lacks>; claude plugin install <each plugin they enable> --scope project',
    },
    // With the release, so a later setup names the starters each newer release changed (ADR 0047).
    { name: 'Record the answers', write: ANSWERS_PATH, content: () => `${JSON.stringify({ ...answers, release: RELEASE }, null, 2)}\n` },
    // Each pack's steps that need the workflow set up, such as a test run that loads the files setup writes.
    ...stackSteps(answers, creators, tools, { ...context, withPart, settled: true }).map((step) => ({ ...step, settled: true })),
    // The answers file, when it sits in the folder, is the wizard's input, not the app's.
    { name: 'Stage the project', run: ['git', 'add', '--all', '--', '.', ...(inside ? [`:!${resolve(file).slice(resolve(projectDir).length + 1)}`] : [])] },
    { name: 'Commit', run: ['git', 'commit', '--quiet', '--message', `Start ${answers.name} on the skrymer-ai workflow`], ...(all.length && { mise: all }) },
    // Setup's CI runs on pushes to main and the migration test reads origin/main, whatever git's init.defaultBranch named it.
    { name: 'Name the branch main', run: ['git', 'branch', '--move', '--force', 'main'] },
    ...(wantsRepo(answers) ? [repoStep(answers)] : []),
  ]
  return steps.map(({ settled, ...step }, index) => (settled ? { ...step, hint: finishing(steps.slice(index)) } : step))
}

/**
 * How to finish by hand a project whose settled step, the first of [rest], failed: setup has applied
 * and the answers are recorded, so it and each step after it are taken in turn from the project
 * folder. A command runs as the wizard ran it, in its folder and under `mise exec` with the tools
 * mise gave it (https://mise.jdx.dev/cli/exec.html); a step no command repeats, such as a file the
 * wizard writes, is named as left to do by hand.
 */
function finishing(rest) {
  const parts = []
  for (const step of rest) {
    if (!step.run) parts.push(`by hand, what "${step.name}" does, which no command repeats`)
    else if (parts.length && !parts.at(-1).startsWith('by hand')) parts[parts.length - 1] += ` && ${pasteable(step)}`
    else parts.push(pasteable(step))
  }
  return `the project is set up but not committed; once the cause is fixed, finish it in the project folder: ${parts.join('; then ')}`
}

/**
 * A word bash, zsh and fish all take as it stands: zsh expands one starting with `=` to a command's
 * path, and fish one starting with `%` to a process id.
 */
const PLAIN = /^[\w@+:,./-][\w@%+=:,./-]*$/

/**
 * [word] as bash, zsh and fish all read it: as it stands when plain, otherwise in single quotes,
 * where none of them expands a glob, a variable or a `!`. Fish alone reads `\\` and `\'` inside single
 * quotes as escapes, so each quote and backslash goes in double quotes between them, which all three
 * read alike for those two characters.
 */
const quoted = (word) => (PLAIN.test(word) ? word : `'${word.replace(/['\\]/g, (char) => `'"${char === '\\' ? '\\\\' : char}"'`)}'`)

/**
 * The command a `run` [step] runs, pasted into a shell in the project folder: in its folder, with the
 * tools mise gave it. A step in a folder runs through sh, which goes into `./<root>`, so CDPATH finds
 * no other, and execs the words passed after it, quoted once: the user's shell stays where it was,
 * though the step fail, and needs no parentheses, which fish reads as a command substitution
 * (https://fishshell.com/docs/current/language.html#command-substitution).
 */
const pasteable = (step) => {
  const words = [...(step.mise ? ['mise', 'exec', ...step.mise.map(({ tool }) => tool), '--'] : []), ...step.run]
  return [...(step.root ? ['sh', '-c', 'cd "$0" && exec "$@"', `./${step.root}`] : []), ...words].map(quoted).join(' ')
}

/** The step that creates the GitHub repository [answers] ask for and pushes to it, last, so a failure leaves a finished project. */
function repoStep(answers) {
  const run = ['gh', 'repo', 'create', answers.name, `--${answers.github}`, '--source', '.', '--push']
  return { name: `Create the ${answers.github} GitHub repository and push`, run, hint: `the project is built and committed; once the cause is fixed, run ${run.join(' ')} in it` }
}

/** Anthropic's marketplace, which Claude Code adds itself only on the first interactive session. */
const OFFICIAL = { name: 'claude-plugins-official', source: 'anthropics/claude-plugins-official' }

/** What `claude plugin marketplace add` takes for a settings marketplace [source], pinned to its `ref` when it has one. */
function marketplaceSource(name, source) {
  const at = source.source === 'github' ? source.repo : ['git', 'url'].includes(source.source) ? source.url : source.source === 'directory' ? source.path : undefined
  if (!at) throw new NewError(`.claude/settings.json: marketplace ${name} has a ${source.source} source, which the wizard cannot add.`)
  return source.ref && source.source !== 'directory' ? `${at}#${source.ref}` : at
}

/**
 * The commands that install what [settings] enable: each marketplace they need that isn't among
 * the [known] marketplace names (one the user already has, such as a local checkout, is left as it
 * is), then each enabled plugin at project scope. A declared marketplace is declared in the project,
 * where the settings already declare it; Anthropic's, which the settings don't declare, is added for
 * the user, as Claude Code adds it on a first session.
 */
export function pluginInstalls(settings, known) {
  const declared = settings.extraKnownMarketplaces ?? {}
  const enabled = Object.entries(settings.enabledPlugins ?? {}).filter(([, on]) => on).map(([id]) => id)
  const needed = new Set(enabled.map((id) => id.slice(id.indexOf('@') + 1)))
  const marketplaces = [...needed].filter((name) => !known.includes(name)).map((name) => {
    if (declared[name]) return ['claude', 'plugin', 'marketplace', 'add', marketplaceSource(name, declared[name].source), '--scope', 'project']
    if (name === OFFICIAL.name) return ['claude', 'plugin', 'marketplace', 'add', OFFICIAL.source]
    throw new NewError(`.claude/settings.json enables a plugin from ${name}, which it doesn't declare and claude doesn't know.`)
  })
  return [...marketplaces, ...enabled.map((id) => ['claude', 'plugin', 'install', id, '--scope', 'project'])]
}

/** The command a `run` [step] runs, in one line. */
const describe = (step) => step.run.map((arg) => (arg === SETUP ? 'setup.mjs' : /\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')

/** What a [step] runs with from mise, said after its command, or nothing. */
const withTools = (step) => (step.mise ? `, with ${step.mise.map(({ tool }) => tool).join(' and ')} from mise` : '')

/** The plan, one numbered line per step: its name, the command a `run` step runs, and what it runs with from mise. */
const render = (steps) => `${steps.map((step, i) => `${i + 1}. ${step.name}${step.run ? `: ${describe(step)}${withTools(step)}` : step.shows ? `: ${step.shows}` : ''}`).join('\n')}\n`

/**
 * [steps] as the confirmation shows them: one name a line, a run of starter files written one
 * after another folded into a single line, and no commands (`plan` prints those).
 */
export function summary(steps) {
  const lines = []
  for (let i = 0; i < steps.length; ) {
    let end = i
    const starterIn = (step) => step.write && step.name === `${step.root ? `${step.root}: ` : ''}Write ${step.write}` && step.root === steps[i].root
    while (end < steps.length && starterIn(steps[end])) end++
    if (end - i > 1) {
      lines.push(`${steps[i].root ? `${steps[i].root}: ` : ''}Write ${end - i} starter files`)
      i = end
    } else lines.push(steps[i++].name)
  }
  return lines.map((line) => `  • ${line}`).join('\n')
}

/** [steps] without their functions, for `--json`. */
const toJson = (steps) => steps.map(({ content, change, ...step }) => step)

/**
 * Takes each of [steps] in [projectDir], in order, in the environment [env]. With [spin], each command runs under a gum
 * spinner titled with its step, its output shown only if it fails, and each step done gets a tick.
 * A step that fails stops the wizard, naming it and [resume](), how to run again.
 */
export function apply(projectDir, steps, { spin = false, resume = () => 'empty the folder and run the wizard again once the cause is fixed', env = process.env } = {}) {
  const tools = miseTools(env)
  steps.forEach((step, index) => {
    if (step.unless && existsSync(join(projectDir, step.root ?? '', step.unless))) {
      process.stdout.write(`- ${step.name}: skipped, ${step.unless} is already there\n`)
      return
    }
    if (!spin) process.stdout.write(`→ ${step.name}\n`)
    try {
      take(projectDir, step, spin, step.mise ? tools(step.mise) : env)
    } catch (error) {
      throw new NewError(`step ${index + 1}, ${step.name}, failed (${error.message}). The project is left as it stood; ${step.hint ?? resume()}.`)
    }
    if (spin) process.stdout.write(`✓ ${step.name}\n`)
  })
}

/** The command [step] runs: its own, or under a gum spinner titled with its name when [spin], unless its output is to be `shown`. */
export const command = (step, spin) => (spin && !step.shown ? ['gum', 'spin', '--show-error', '--title', `${step.name}…`, '--', ...step.run] : step.run)

/**
 * The environment [env] with each of the given mise tools (`{ tool, home }`): its home, where mise
 * installed it (https://mise.jdx.dev/cli/where.html), as its variable, and its bin first on the PATH,
 * as mise exec gives it (https://mise.jdx.dev/lang/java.html). Each tool is asked of mise once, when
 * a step first runs with it, so after the step installing it.
 */
function miseTools(env) {
  const homes = new Map()
  const where = (tool) => {
    if (!homes.has(tool)) {
      const result = spawnSync('mise', ['where', tool], { env, encoding: 'utf8' })
      if (result.status !== 0) throw new Error(`mise could not say where ${tool} is: ${(result.stderr ?? result.error?.message ?? '').trim()}`)
      homes.set(tool, result.stdout.trim())
    }
    return homes.get(tool)
  }
  return (tools) =>
    tools.reduce((each, { tool, home }) => {
      const dir = where(tool)
      return { ...each, [home]: dir, PATH: `${dir}/bin${each.PATH ? `:${each.PATH}` : ''}` }
    }, env)
}

/** Runs [commandLine] in [projectDir] in the environment [env], its output shown; throws when it fails. */
function runIn(projectDir, [bin, ...args], env = process.env) {
  const result = spawnSync(bin, args, { cwd: projectDir, stdio: 'inherit', env })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`exit ${result.status}`)
}

/** Installs what the settings setup wrote in [projectDir] enable, each command under the [step]'s spinner. */
function installPlugins(projectDir, step, spin) {
  const settings = JSON.parse(readFileSync(join(projectDir, '.claude/settings.json'), 'utf8'))
  const listed = spawnSync('claude', ['plugin', 'marketplace', 'list', '--json'], { encoding: 'utf8' })
  if (listed.status !== 0) throw new Error('claude could not list the marketplaces')
  const known = JSON.parse(listed.stdout).map(({ name }) => name)
  for (const each of pluginInstalls(settings, known)) {
    // The plugin's id, or the marketplace's source, titles the spinner.
    const what = each[2] === 'install' ? each[3] : `the marketplace ${each[4]}`
    runIn(projectDir, command({ name: `Install ${what}`, run: each }, spin))
  }
}

/** Takes one [step] in [projectDir], or in its `root` folder there, a command in the environment [env]; throws when it fails. */
function take(projectDir, step, spin, env) {
  if (step.root) {
    mkdirSync(join(projectDir, step.root), { recursive: true })
    return take(join(projectDir, step.root), { ...step, root: undefined }, spin, env)
  }
  if (step.run) runIn(projectDir, command(step, spin), env)
  else if (step.plugins) installPlugins(projectDir, step, spin)
  else if (step.write) {
    mkdirSync(dirname(join(projectDir, step.write)), { recursive: true })
    writeFileSync(join(projectDir, step.write), step.content())
  } else if (step.edit) {
    // A step may edit a file a scaffolder only sometimes writes, starting from `absent` when it didn't.
    const path = join(projectDir, step.edit)
    const before = step.absent !== undefined && !existsSync(path) ? step.absent : readFileSync(path, 'utf8')
    writeFileSync(path, step.change(before))
  }
  else if (step.hoist) hoist(projectDir, step.hoist, step.drop ?? [])
  else if (step.settings) writeSettings(projectDir)
}

/**
 * Moves the contents of [folder] up into [projectDir], leaving out [drop]. The folder is renamed
 * first, so an entry inside it named like the folder (an app called `src`) can't collide with it.
 */
function hoist(projectDir, folder, drop) {
  const from = join(projectDir, `.skrymer-hoist-${process.pid}`)
  renameSync(join(projectDir, folder), from)
  for (const entry of readdirSync(from)) {
    if (drop.includes(entry)) rmSync(join(from, entry), { recursive: true, force: true })
    else renameSync(join(from, entry), join(projectDir, entry))
  }
  rmdirSync(from)
}

/** Writes `.claude/settings.json` from setup's plan, when setup left it. */
function writeSettings(projectDir) {
  const result = spawnSync('node', [SETUP, 'plan', '--json'], { cwd: projectDir, encoding: 'utf8' })
  if (result.status !== 0) throw new NewError(`setup could not plan the settings: ${result.stderr.trim()}`)
  const settings = JSON.parse(result.stdout).changes.find(({ path }) => path === '.claude/settings.json')
  if (!settings) return
  mkdirSync(dirname(join(projectDir, settings.path)), { recursive: true })
  writeFileSync(join(projectDir, settings.path), settings.after)
}

/** The answers in [file], checked against [packs]. */
function answersIn(file, packs) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    throw new NewError(`cannot read ${file} (${error.code}).`)
  }
  return readAnswers(text, file, packs)
}

/**
 * How to run again after a failed step: with the answers [file], kept when it sits in the folder,
 * or with [answers] saved now to a temporary file when they were asked.
 */
function resumeHint(projectDir, file, answers) {
  if (insideOf(projectDir, file)) return `empty the folder but for ${basename(file)}, then run the wizard again with --answers ${basename(file)}`
  const saved = file ?? join(tmpdir(), `skrymer-ai-${answers.name}-${process.pid}.json`)
  if (!file) writeFileSync(saved, `${JSON.stringify(answers, null, 2)}\n`)
  return `empty the folder, then run the wizard again with --answers ${saved}`
}

/**
 * What the machine lacks to run the project in [projectDir], each with its install, as setup's plan
 * names it: a language server the plugins it enables run, or mise for its mise.toml; none when
 * setup can't plan. A missing one leaves a plugin idle or a tool uninstalled, not the project
 * broken, so the wizard names it when done rather than refusing to start.
 */
export function missingOnMachine(projectDir, env = process.env) {
  const result = spawnSync('node', [SETUP, 'plan', '--json'], { cwd: projectDir, encoding: 'utf8', env })
  return result.status === 0 ? (JSON.parse(result.stdout).machine ?? []) : []
}

/** Throws when the machine lacks what the stack in [answers] needs, or what their GitHub repository needs. */
async function requireMachine(packs, answers, asking) {
  await requireAll([...needsOf(answers, packs), ...(wantsRepo(answers) ? GITHUB_NEEDS : [])], { asking })
  requireFreeRepo(answers)
}

/** Shows what the wizard will build and its steps, for the confirmation. */
function showSummary(steps, answers, packs, projectDir) {
  const heading = `${answers.name}: ${titleOf(answers.stacks, packs)}, in ${projectDir}`
  process.stdout.write(`\n${gum(['style', '--bold', heading]) ?? heading}\n${summary(steps)}\n\n`)
}

/**
 * The wizard: the answers from [file] or the questions, what the machine lacks, the plan shown and
 * one confirmation (skipped with [yes]), then the steps under spinners. A run with no terminal must
 * pass an answers file and [yes].
 */
async function wizard(projectDir, file, yes) {
  // gum reads the keys from stdin and draws its prompts on stderr, so stdout may go to a log.
  const terminal = process.stdin.isTTY && process.stderr.isTTY
  if (!file && !terminal) throw new NewError('no terminal to ask in; pass --answers <file> and --yes.')
  if (file && !yes && !terminal) throw new NewError('no terminal to ask in; pass --yes to take the plan.')
  const asking = !file || !yes
  await requireAll(CORE_NEEDS, { asking })
  const packs = await creators()
  if (!file) requireEmpty(projectDir, '')
  // One lookup of the GitHub login, shared by the questions' defaults and the steps.
  const login = once(githubLogin)
  const answers = file ? answersIn(file, packs) : await askAnswers(projectDir, packs, gum, { login })
  await requireMachine(packs, answers, asking)
  const steps = plan(projectDir, answers, packs, file ?? '', {}, { login: wantsRepo(answers) ? await login() : '' })
  if (!yes) {
    showSummary(steps, answers, packs, projectDir)
    if (gum(['confirm', 'Take these steps?']) === null) throw new Cancelled(true)
  } else process.stdout.write(render(steps))
  apply(projectDir, steps, { spin: asking, resume: () => resumeHint(projectDir, file, answers) })
  process.stdout.write(`\n${answers.name} is ready, on the skrymer-ai workflow.\n`)
  // Before the hand-off, which may open Claude Code: its plugins want their servers there.
  const missing = missingOnMachine(projectDir)
  if (missing.length) process.stdout.write(`${['Install what this machine lacks to run the project:', ...missing.map((line) => `  - ${line}`)].join('\n')}\n`)
  // A run that asks nothing ends naming the command; one in a terminal offers to run it.
  const left = asking ? handOff(projectDir) : handOff(projectDir, { ask: () => null })
  if (left) process.stdout.write(`${left}\n`)
}

/** The command that chooses the architecture, which the wizard hands off to. */
const ARCHITECTURE = ['claude', '/core:architecture']

/**
 * Offers, with [ask], to open Claude Code in [projectDir] on `/core:architecture`, and does with
 * [open] on a yes. Returns what is left to say: nothing once Claude Code ran, else the command left to run.
 */
export function handOff(projectDir, { ask = gum, open = (dir) => spawnSync(ARCHITECTURE[0], ARCHITECTURE.slice(1), { cwd: dir, stdio: 'inherit' }) } = {}) {
  const left = `Left to do: in ${projectDir}, run ${ARCHITECTURE[0]} "${ARCHITECTURE[1]}" to choose the architecture from the app's profile and quality attributes.`
  if (ask(['confirm', 'Open Claude Code on /core:architecture now, to choose the architecture?']) === null) return left
  // Claude Code that fails to start leaves the architecture to choose, so the command is still named.
  const opened = open(projectDir)
  return opened.error || opened.status !== 0 ? left : ''
}

/** Throws on any of [args] that isn't among [flags] or an answers file after `--answers`. */
function requireKnown(args, flags) {
  const unknown = args.filter((arg, index) => !flags.includes(arg) && args[index - 1] !== '--answers')
  if (unknown.length) throw new NewError(`unknown ${unknown.join(' ')}; usage: skrymer-ai new [--answers <file>] [--yes]`)
}

async function main([command, ...args], projectDir) {
  requireKnown(args, command === 'new' ? ['--answers', '--yes'] : ['--answers', '--json'])
  const at = args.indexOf('--answers')
  const file = at >= 0 ? args[at + 1] : undefined
  if (at >= 0 && !file) throw new NewError('--answers needs a file.')
  if (command === 'new') return wizard(projectDir, file, args.includes('--yes'))
  if (!['plan', 'apply'].includes(command) || !file) throw new NewError('usage: new.mjs new [--answers <file>] [--yes] | plan|apply --answers <file> [--json]')
  const packs = await creators()
  const answers = answersIn(file, packs)
  const steps = plan(projectDir, answers, packs, file, {}, { login: wantsRepo(answers) ? await githubLogin() : '' })
  if (command === 'plan') return process.stdout.write(args.includes('--json') ? `${JSON.stringify(toJson(steps), null, 2)}\n` : render(steps))
  await requireAll(CORE_NEEDS, { asking: false })
  await requireMachine(packs, answers, false)
  apply(projectDir, steps)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2), process.cwd())
  } catch (error) {
    if (error instanceof Cancelled) {
      process.stdout.write(error.declined ? 'Nothing was done.\n' : 'Cancelled; nothing was written.\n')
      process.exitCode = error.declined ? 0 : 130
    } else if (error instanceof NewError) {
      process.stderr.write(`skrymer-ai: ${error.message}\n`)
      process.exitCode = 1
    } else throw error
  }
}
