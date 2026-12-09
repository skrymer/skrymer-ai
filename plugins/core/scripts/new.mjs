#!/usr/bin/env node
/**
 * The new-project wizard's planner: turns an answers file into a project on the workflow, in the
 * empty folder it runs in. `plan` prints every step it would take, `apply` takes them, and
 * `--json` gives the plan to tools. Run as `new.mjs plan|apply --answers <file> [--json]`.
 *
 * The answers name the app and the stacks to build: `{ "name": "shop", "stacks": ["react"] }`.
 * Core knows no stack: each pack that can start one declares `create: { title, steps(answers) }`,
 * and its steps run in order in the root. A step runs a command (`run`), writes a file (`write`,
 * with `content()`), changes one (`edit`, with `change(text)`), or moves a folder's contents up into
 * the root (`hoist`, leaving out the entries `drop` names, such as a node_modules whose recorded paths
 * the move would break). After the stacks' steps, the planner makes the git repository if no step did,
 * runs setup's own planner, writes the settings file setup leaves (ADR 0009 keeps Claude from
 * writing it, not a program the user runs), and commits.
 *
 * Unlike setup, the wizard installs and scaffolds: it acts only in an empty folder, on the project
 * it creates (ADR 0021).
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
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
  return { name, stacks }
}

/** The entries of [projectDir] besides the answers [file], when it sits there. */
function entries(projectDir, file) {
  return readdirSync(projectDir).filter((entry) => resolve(projectDir, entry) !== resolve(file))
}

/** Every step that builds [answers] in the empty [projectDir], each with its `name`. */
export function plan(projectDir, answers, creators, file = '') {
  const present = entries(projectDir, file)
  const inside = file && resolve(dirname(file)) === resolve(projectDir)
  if (present.length) throw new NewError(`${projectDir} is not empty (${present.slice(0, 3).join(', ')}${present.length > 3 ? ', …' : ''}): the wizard only starts a project in an empty folder.`)
  return [
    ...answers.stacks.flatMap((stack) => creators[stack].steps(answers)),
    { name: 'Make the git repository', run: ['git', 'init', '--quiet'], unless: '.git' },
    { name: 'Set up the workflow', run: ['node', SETUP, 'apply'] },
    { name: 'Write .claude/settings.json', settings: true },
    // The answers file, when it sits in the folder, is the wizard's input, not the app's.
    { name: 'Stage the project', run: ['git', 'add', '--all', '--', '.', ...(inside ? [`:!${resolve(file).slice(resolve(projectDir).length + 1)}`] : [])] },
    { name: 'Commit', run: ['git', 'commit', '--quiet', '--message', `Start ${answers.name} on the skrymer-ai workflow`] },
  ]
}

/** The command a `run` [step] runs, in one line. */
const describe = (step) => step.run.map((arg) => (arg === SETUP ? 'setup.mjs' : /\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')

/** The plan, one numbered line per step: its name, and the command a `run` step runs. */
const render = (steps) => `${steps.map((step, i) => `${i + 1}. ${step.name}${step.run ? `: ${describe(step)}` : ''}`).join('\n')}\n`

/** [steps] without their functions, for `--json`. */
const toJson = (steps) => steps.map(({ content, change, ...step }) => step)

/** Takes each of [steps] in [projectDir], in order. A step that fails stops the wizard, naming it. */
export function apply(projectDir, steps) {
  steps.forEach((step, index) => {
    if (step.unless && existsSync(join(projectDir, step.unless))) {
      process.stdout.write(`- ${step.name}: skipped, ${step.unless} is already there\n`)
      return
    }
    process.stdout.write(`→ ${step.name}\n`)
    try {
      take(projectDir, step)
    } catch (error) {
      throw new NewError(`step ${index + 1}, ${step.name}, failed (${error.message}). The project is left as it stood; empty the folder and run the wizard again once the cause is fixed.`)
    }
  })
}

/** Takes one [step] in [projectDir]; throws when it fails. */
function take(projectDir, step) {
  if (step.run) {
    const [bin, ...args] = step.run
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

async function main([command, ...args], projectDir) {
  const at = args.indexOf('--answers')
  const file = at >= 0 ? args[at + 1] : undefined
  if (!['plan', 'apply'].includes(command) || !file) throw new NewError('usage: new.mjs plan|apply --answers <file> [--json]')
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    throw new NewError(`cannot read ${file} (${error.code}).`)
  }
  const packs = await creators()
  const steps = plan(projectDir, readAnswers(text, file, packs), packs, file)
  if (command === 'plan') process.stdout.write(args.includes('--json') ? `${JSON.stringify(toJson(steps), null, 2)}\n` : render(steps))
  else apply(projectDir, steps)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2), process.cwd())
  } catch (error) {
    if (!(error instanceof NewError)) throw error
    process.stderr.write(`skrymer-ai: ${error.message}\n`)
    process.exitCode = 1
  }
}
