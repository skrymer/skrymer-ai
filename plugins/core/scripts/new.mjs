#!/usr/bin/env node
/**
 * The new-project wizard's planner: turns an answers file into a project on the workflow, in the
 * empty folder it runs in. `new` asks its questions in the terminal with gum (or reads them from
 * `--answers <file>`), checks what the machine lacks, shows the plan in a box and asks once, then
 * takes the steps, each under a spinner. `plan` prints the steps, `apply` takes them without asking,
 * and `--json` gives the plan to tools: `new.mjs new [--answers <file>] [--yes]`,
 * `new.mjs plan|apply --answers <file> [--json]`.
 *
 * The answers name the app, the stack to build and any answer that stack's pack asks for:
 * `{ "name": "shop", "stacks": ["react"] }`. Core knows no stack: each pack that can start one
 * declares `create: { title, why?, needs?, questions?, steps(answers) }`: the commands it needs on
 * the machine (with how to install each), the questions it adds (each option a `{ label, value, why? }`,
 * the recommended one first), and its steps,
 * and its steps run in order in the root. A step runs a command (`run`), writes a file (`write`,
 * with `content()`), changes one (`edit`, with `change(text)`), or moves a folder's contents up into
 * the root (`hoist`, leaving out the entries `drop` names, such as a node_modules whose recorded paths
 * the move would break). After the stacks' steps, the planner makes the git repository if no step did,
 * runs setup's own planner, writes the settings file setup leaves (ADR 0009 keeps Claude from
 * writing it, not a program the user runs), records the answers in `.claude/skrymer-ai.answers.json`
 * so the run can be repeated, and commits.
 *
 * Unlike setup, the wizard installs and scaffolds: it acts only in an empty folder, on the project
 * it creates (ADR 0021).
 */

import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { availablePacks, loadPack, packDir } from './config.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SETUP = join(dirname(fileURLToPath(import.meta.url)), 'setup.mjs')
/** An app name npm and the scaffolders accept: lowercase, starting with a letter or digit. */
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

export class NewError extends Error {}

/** The packs that can start a stack, by name: `{ react: { title, steps } }`. */
export async function creators(pluginRoot = PLUGIN_ROOT) {
  const packs = await Promise.all(availablePacks(pluginRoot).map(async (name) => [name, (await loadPack(packDir(pluginRoot, name))).create]))
  return Object.fromEntries(packs.filter(([, create]) => create))
}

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
  if (stacks.length > 1) throw new NewError(`${file}: the wizard builds one stack for now; name one of ${stacks.join(', ')}.`)
  const asked = {}
  for (const { key, options } of creators[stacks[0]].questions ?? []) {
    const values = options.map(({ value }) => value)
    if (!values.includes(answers[key])) throw new NewError(`${file}: "${key}" must be one of ${values.join(', ')}.`)
    asked[key] = answers[key]
  }
  return { name, stacks, ...asked }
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
 * The answers, asked with [ask] (gum, or a stand-in): the stack among [creators], listed by title, the app's name,
 * guessed from [projectDir]'s name when that is a valid one, and the stack's own questions.
 * Throws Cancelled when the user backs out.
 */
export function askAnswers(projectDir, creators, ask = gum) {
  const options = Object.entries(creators)
    .map(([value, { title, why }]) => ({ label: title, value, why }))
    .sort((a, b) => a.label.localeCompare(b.label))
  const stack = choose(ask, 'What are you building?', options)
  if (stack === null) throw new Cancelled()
  const guess = NAME.test(basename(projectDir)) ? basename(projectDir) : ''
  let name = null
  while (name === null || !NAME.test(name)) {
    if (name !== null) process.stderr.write(`"${name}" won't do: use lowercase letters, digits and dashes, starting with a letter or digit.\n`)
    name = ask(['input', '--header', 'The app’s name', '--placeholder', 'shop', '--value', guess])
    if (name === null) throw new Cancelled()
  }
  const asked = {}
  for (const { key, header, options } of creators[stack].questions ?? []) {
    asked[key] = choose(ask, header, options)
    if (asked[key] === null) throw new Cancelled()
  }
  return { name, stacks: [stack], ...asked }
}

/** What every run needs, whatever the stack. */
const CORE_NEEDS = [
  { command: 'git', install: 'install git from your package manager' },
  { command: 'gum', install: 'brew install gum, or see https://github.com/charmbracelet/gum#installation', asking: true },
]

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

/** Whether [command] is on the PATH. */
const onPath = (command) => spawnSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' }).status === 0

/**
 * What the machine lacks for [needs] (`{ command, install, asking?, version? }`, a `version` being the
 * `args` that print it, the `pattern` whose first group is its major and the `minimum`), each with how to install it,
 * skipping gum when nothing is [asking]. Git with no identity can't make the first commit, so that
 * counts too.
 */
export function lacking(needs, { asking = true, has = onPath, gitEmail = identity, gumVersion = () => spawnSync('gum', ['--version'], { encoding: 'utf8' }).stdout ?? '', readVersion = versionOf } = {}) {
  const missing = needs.filter((need) => (asking || !need.asking) && !has(need.command)).map(({ command, install }) => `${command}: ${install}`)
  for (const { command, install, version } of needs) {
    if (!version || !has(command)) continue
    const found = Number(version.pattern.exec(readVersion(command, version.args))?.[1])
    if (!(found >= version.minimum)) missing.push(`${command} ${version.minimum} or newer (found ${found || 'an unknown version'}): ${install}`)
  }
  if (needs.some(({ command, asking: forAsking }) => command === 'gum' && forAsking) && asking && has('gum') && !gumIsNew(gumVersion()))
    missing.push(`gum ${GUM_VERSION.join('.')} or newer: upgrade it (brew upgrade gum, or your package manager)`)
  if (needs.some(({ command }) => command === 'git') && has('git') && !gitEmail()) missing.push('git has no user.email to commit with: git config --global user.email you@example.com')
  return missing
}

/** Throws naming each thing the machine lacks for [needs]. */
function requireAll(needs, options) {
  const missing = lacking(needs, options)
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

/** Every step that builds [answers] in the empty [projectDir], each with its `name`. */
export function plan(projectDir, answers, creators, file = '') {
  requireEmpty(projectDir, file)
  const inside = insideOf(projectDir, file)
  return [
    ...answers.stacks.flatMap((stack) => creators[stack].steps(answers)),
    { name: 'Make the git repository', run: ['git', 'init', '--quiet'], unless: '.git' },
    // Setup reports what it couldn't do (a skill install, the hooks path) and still succeeds, so its output stays in view.
    { name: 'Set up the workflow', run: ['node', SETUP, 'apply'], shown: true },
    { name: 'Write .claude/settings.json', settings: true },
    { name: 'Record the answers', write: '.claude/skrymer-ai.answers.json', content: () => `${JSON.stringify(answers, null, 2)}\n` },
    // The answers file, when it sits in the folder, is the wizard's input, not the app's.
    { name: 'Stage the project', run: ['git', 'add', '--all', '--', '.', ...(inside ? [`:!${resolve(file).slice(resolve(projectDir).length + 1)}`] : [])] },
    { name: 'Commit', run: ['git', 'commit', '--quiet', '--message', `Start ${answers.name} on the skrymer-ai workflow`] },
  ]
}

/** The command a `run` [step] runs, in one line. */
const describe = (step) => step.run.map((arg) => (arg === SETUP ? 'setup.mjs' : /\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')

/** The plan, one numbered line per step: its name, and the command a `run` step runs. */
const render = (steps) => `${steps.map((step, i) => `${i + 1}. ${step.name}${step.run ? `: ${describe(step)}` : ''}`).join('\n')}\n`

/**
 * [steps] as the confirmation shows them: one name a line, a run of starter files written one
 * after another folded into a single line, and no commands (`plan` prints those).
 */
export function summary(steps) {
  const lines = []
  for (let i = 0; i < steps.length; ) {
    let end = i
    while (end < steps.length && steps[end].write && steps[end].name === `Write ${steps[end].write}`) end++
    if (end - i > 1) {
      lines.push(`Write ${end - i} starter files`)
      i = end
    } else lines.push(steps[i++].name)
  }
  return lines.map((line) => `  • ${line}`).join('\n')
}

/** [steps] without their functions, for `--json`. */
const toJson = (steps) => steps.map(({ content, change, ...step }) => step)

/**
 * Takes each of [steps] in [projectDir], in order. With [spin], each command runs under a gum
 * spinner titled with its step, its output shown only if it fails, and each step done gets a tick.
 * A step that fails stops the wizard, naming it and [resume](), how to run again.
 */
export function apply(projectDir, steps, { spin = false, resume = () => 'empty the folder and run the wizard again once the cause is fixed' } = {}) {
  steps.forEach((step, index) => {
    if (step.unless && existsSync(join(projectDir, step.unless))) {
      process.stdout.write(`- ${step.name}: skipped, ${step.unless} is already there\n`)
      return
    }
    if (!spin) process.stdout.write(`→ ${step.name}\n`)
    try {
      take(projectDir, step, spin)
    } catch (error) {
      throw new NewError(`step ${index + 1}, ${step.name}, failed (${error.message}). The project is left as it stood; ${resume()}.`)
    }
    if (spin) process.stdout.write(`✓ ${step.name}\n`)
  })
}

/** The command [step] runs: its own, or under a gum spinner titled with its name when [spin], unless its output is to be `shown`. */
export const command = (step, spin) => (spin && !step.shown ? ['gum', 'spin', '--show-error', '--title', `${step.name}…`, '--', ...step.run] : step.run)

/** Takes one [step] in [projectDir]; throws when it fails. */
function take(projectDir, step, spin) {
  if (step.run) {
    const [bin, ...args] = command(step, spin)
    const result = spawnSync(bin, args, { cwd: projectDir, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`exit ${result.status}`)
  } else if (step.write) {
    mkdirSync(dirname(join(projectDir, step.write)), { recursive: true })
    writeFileSync(join(projectDir, step.write), step.content())
  } else if (step.edit) writeFileSync(join(projectDir, step.edit), step.change(readFileSync(join(projectDir, step.edit), 'utf8')))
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

/** Shows what the wizard will build and its steps, for the confirmation. */
function showSummary(steps, answers, packs, projectDir) {
  const heading = `${answers.name}: ${packs[answers.stacks[0]].title}, in ${projectDir}`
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
  requireAll(CORE_NEEDS, { asking })
  const packs = await creators()
  if (!file) requireEmpty(projectDir, '')
  const answers = file ? answersIn(file, packs) : askAnswers(projectDir, packs)
  requireAll(packs[answers.stacks[0]].needs ?? [], { asking })
  const steps = plan(projectDir, answers, packs, file ?? '')
  if (!yes) {
    showSummary(steps, answers, packs, projectDir)
    if (gum(['confirm', 'Take these steps?']) === null) throw new Cancelled(true)
  } else process.stdout.write(render(steps))
  apply(projectDir, steps, { spin: asking, resume: () => resumeHint(projectDir, file, answers) })
  process.stdout.write(`\n${answers.name} is ready, on the skrymer-ai workflow.\n`)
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
  const steps = plan(projectDir, answersIn(file, packs), packs, file)
  if (command === 'plan') process.stdout.write(args.includes('--json') ? `${JSON.stringify(toJson(steps), null, 2)}\n` : render(steps))
  else apply(projectDir, steps)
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
