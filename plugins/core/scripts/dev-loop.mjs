/**
 * The dev loop setup writes at the repo's top (skrymer-ai ADR 0026): `mise.toml`, pinning the tools
 * every developer and CI run (https://mise.jdx.dev/continuous-integration.html), and a `justfile`
 * naming the project's dev commands (https://just.systems/man/en/). Each is written only while the
 * project has none under any name its tool reads, and never rewritten: they are the project's to
 * edit. A mise config is judged against the versions the build files pin, which stay where they do
 * a job of their own: the Gradle toolchain sets the compile target, and `.nvmrc` and the
 * package manager pin (`devEngines.packageManager`, or `packageManager`) set what the Dockerfile builds with.
 */

import { readdirSync } from 'node:fs'
import { basename } from 'node:path'
import { sh, words } from './shell-quote.mjs'
import { overlaps } from './versions.mjs'

/**
 * The project configs mise reads (https://mise.jdx.dev/configuration.html), preferred first, asdf's
 * `.tool-versions` last; setup writes the first.
 */
export const MISE_CONFIGS = ['mise.toml', '.mise.toml', '.config/mise.toml', '.config/mise/config.toml', 'mise/config.toml', '.mise/config.toml', '.tool-versions']

/** asdf's names for the tools a `.tool-versions` pins, where they differ from mise's. */
const ASDF_NAMES = { nodejs: 'node' }

/** The names just finds a justfile under, matched without case (https://just.systems/man/en/finding-and-running-recipes.html); setup writes the first. */
export const JUSTFILES = ['justfile', '.justfile']

/** The just version mise installs: its current major, 1, whose newest release `mise install` takes. */
const JUST = { name: 'just', version: '1' }

/**
 * The just a parallel `up` needs: 1.42 or newer, which runs a recipe's dependencies at once under
 * `[parallel]` (https://just.systems/man/en/attributes.html). mise has no version ranges
 * (https://mise.jdx.dev/dev-tools/versions.html) and takes an older 1.x already installed, so an
 * older one on the PATH is named.
 */
export const PARALLEL_JUST = {
  command: 'just',
  why: "the justfile's up can't run its recipes at once under [parallel]",
  install: 'mise install just, or upgrade just (https://just.systems/man/en/packages.html)',
  version: { args: ['--version'], pattern: /just (\d+)\.(\d+)/, minimum: '1.42' },
}

const MISE_HEADER = `# The tools this project runs: run \`mise install\` (skrymer-ai ADR 0026).
# CI installs them too. Run \`mise lock\` and commit mise.lock, and CI installs exactly the builds you do.
# /core:setup writes this file when it is absent, and never rewrites it.
`

const ROOT_MISE_HEADER = `# The tools this root pins at other versions than the repo top's mise.toml: mise takes these here (skrymer-ai ADR 0026).
# /core:setup writes this file when it is absent, and never rewrites it.
`

const JUSTFILE_HEADER = `# The project's dev commands: \`just\` lists them (skrymer-ai ADR 0026).
# /core:setup writes this file when it is absent, and never rewrites it: it is the project's to edit.`

/** The justfile among the names just reads that [dir] holds, as it is spelled there, or undefined. */
export function justfileIn(dir) {
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return undefined
  }
  return names.find((name) => JUSTFILES.includes(name.toLowerCase()))
}

/** [tools], each `{ name, version, pin }`, one per name: the first that a build file pins exactly, else the first. */
function chosen(tools) {
  const names = [...new Set(tools.map(({ name }) => name))]
  return names.map((name) => {
    const named = tools.filter((tool) => tool.name === name)
    return named.find(({ pin }) => pin) ?? named[0]
  })
}

/** [tools] as a `[tools]` table, one line per tool. */
const toolsTable = (tools) => `[tools]\n${tools.map(({ name, version }) => `${name} = "${version}"`).join('\n')}\n`

/** [tools], each `{ name, version, pin }`, as mise.toml's `[tools]` table, with just last: one entry per name, the first that a build file pins exactly, else the first. */
export const miseToml = (tools) => MISE_HEADER + toolsTable(chosen([...tools, JUST]))

/**
 * The mise.toml for a root whose [own] tools pin versions the top's, chosen from [all], doesn't
 * hold, or null when it holds them all: each such tool at the root's version, which mise takes
 * over the top's in that root and below (https://mise.jdx.dev/configuration.html).
 */
export function rootMiseToml(own, all) {
  const top = new Map(chosen(all).map((tool) => [tool.name, tool]))
  const differing = chosen(own).filter(({ name, pin }) => pin && !meets(top.get(name).version, pin))
  return differing.length ? ROOT_MISE_HEADER + toolsTable(differing) : null
}

/** A TOML key's segments, `tools."npm:prettier"` as `tools` and `npm:prettier`. */
const keySegments = (key) => [...key.matchAll(/"([^"]*)"|'([^']*)'|([^\s."']+)/g)].map((match) => match.slice(1).find((part) => part !== undefined))

/** The first string in a TOML value's [text], or undefined. */
const firstString = (text) => /"([^"]*)"|'([^']*)'/.exec(text)?.slice(1).find((part) => part !== undefined)

/**
 * The tools a mise config's [text] pins, by name, read without a TOML parser. In a `.tool-versions`
 * ([file]), each line's first version, under mise's name. In a TOML config, each tool under
 * `[tools]` or as a dotted `tools.<name>` key: a string's version, an array's first (over several
 * lines too), or an inline table's `version`; and a `[tools.<name>]` table's `version`.
 */
function pinnedTools(text, file) {
  const tools = {}
  const lines = text.split('\n')
  if (basename(file) === '.tool-versions') {
    for (const [name, version] of lines.map((line) => line.replace(/#.*/, '').trim().split(/\s+/))) if (name && version) tools[ASDF_NAMES[name] ?? name] ??= version
    return tools
  }
  let table = []
  let openArray = null
  for (const line of lines) {
    if (openArray) {
      const version = firstString(line)
      if (version !== undefined) tools[openArray] = version
      if (version !== undefined || line.includes(']')) openArray = null
      continue
    }
    const header = /^\s*\[(?!\[)([^\]]+)\]/.exec(line)
    if (header) {
      table = keySegments(header[1])
      continue
    }
    const entry = /^\s*([^=\s#][^=]*?)\s*=\s*(.*)$/.exec(line)
    if (!entry) continue
    const [section, name, field] = [...table, ...keySegments(entry[1])]
    if (section !== 'tools' || !name) continue
    const value = entry[2]
    if (field === 'version') tools[name] = firstString(value)
    else if (field) continue
    else if (value.startsWith('{')) tools[name] = firstString(/\bversion\s*=\s*(.*)/.exec(value)?.[1] ?? '')
    else if (value.startsWith('[') && firstString(value) === undefined) openArray = name
    else tools[name] = firstString(value)
  }
  return tools
}

/** A version's numbers, without a vendor prefix (`temurin-25`) or a leading `v`. */
const numbers = (version) => version.replace(/^[a-z][\w.]*-(?=\d)/i, '').replace(/^v(?=\d)/, '').split('.')

/** Whether [version] agrees with the [pinned] one: either's numbers start the other's, as `25` and `temurin-25.0.1` do. */
function agrees(version, pinned) {
  const [a, b] = [numbers(version), numbers(pinned)]
  return a.slice(0, b.length).join('.') === b.slice(0, a.length).join('.')
}

/** Whether a mise config's [version] meets a build file's [pin], `{ version, range }`: it agrees with the pinned version, or the manifest's range admits it. */
const meets = (version, { version: pinned, range }) => agrees(version, pinned) || (range !== undefined && overlaps(version, range))

/**
 * What the mise configs a root resolves get wrong about the [tools] it runs, `{ name, version, pin }`
 * with `pin` the file that pins the version, `{ file, version, range }`: [configs], each `{ path, text }`, are those at
 * or above the root up to the repo's top, nearest first, which mise merges with the nearest naming a
 * tool winning (https://mise.jdx.dev/configuration.html). CI installs every tool from them, so each
 * tool must be named, and a pinned one at a version its pin agrees with or its range admits. [root] names the root from
 * the project, and [nested] says whether it sits below the top, where a mise.toml of its own can
 * pin it apart. Each disagreement is `{ path, todo }`, on the config to change.
 */
export function rootDisagreements({ root, nested, tools, configs }) {
  const read = configs.map((config) => ({ ...config, pins: pinnedTools(config.text, config.path) }))
  const add = (path, name, version) => (basename(path) === '.tool-versions' ? `Add the line "${name} ${version}".` : `Add ${name} = "${version}" under [tools].`)
  return chosen(tools)
    .map(({ name, version, pin }) => {
      const config = read.find(({ pins }) => pins[name] !== undefined)
      if (!config) {
        const path = read[0].path
        return { path, todo: `pins no ${name}, ${pin ? `but ${pin.file} pins ${pin.version}` : `which ${root || 'the project'} runs`}. ${add(path, name, version)}` }
      }
      if (!pin || meets(config.pins[name], pin)) return null
      const fix = nested ? `Pin ${name} = "${version}" in a mise.toml in ${root}, or make them match` : 'Make them match'
      return { path: config.path, todo: `pins ${name} ${config.pins[name]}, but ${pin.file} pins ${pin.version}. ${fix}, so what runs locally is what the build and the image use.` }
    })
    .filter(Boolean)
}

/** The shell line running [run], a command's words, under [environment]: each value quoted after its name, so the assignment stays one. */
export const devCommand = (environment, run) => [...Object.entries(environment).map(([key, value]) => `${key}=${sh(value)}`), words(run)].join(' ')

/** A just recipe: its doc comment, which `just --list` shows, its name, and its [lines]. */
const recipe = (doc, name, lines) => `# ${doc}\n${name}:\n${lines.map((line) => `    ${line.replaceAll('{{', "{{'{{'}}")}`).join('\n')}`

/** [command], a shell line, run in [dir] from the justfile's folder, the top itself when empty. */
const inDir = (dir, command) => (dir ? `cd ${sh(dir)} && ${command}` : command)

/**
 * The justfile: the recipe list first, as the default; with [compose], the whole app up, or with
 * [parallel] instead, for an app that runs in no container, the whole app up from source, every one
 * of [devs] at once; each of
 * [devs], `{ name, doc, dir, command }`, running a root from source; each of [extras], alike, a
 * further recipe a root's pack runs it with, which up leaves out; every one of [checks], `{ dir,
 * command }`, as CI runs them; each of [tools], `{ name, doc, lines }`, opening a local tool; and
 * with [compose], a reset deleting the local data, which says the next run under the dev profile
 * seeds the database again when a root's dev run is [seeded].
 */
export function justfile({ compose, devs, extras = [], tools = [], checks, seeded = false, parallel = false }) {
  const recipes = [
    recipe('List the recipes', 'default', ['@just --list']),
    ...(compose ? [recipe(`Build and run the whole app in Docker, as ${compose} defines it`, 'up', ['docker compose up --build'])] : []),
    // just 1.42 runs a recipe's dependencies at once under [parallel] (https://just.systems/man/en/parallelism.html); setup names an older one on the PATH (PARALLEL_JUST).
    ...(parallel && devs.length ? [`# Run the whole app from source: every root's dev command at once\n[parallel]\nup: ${devs.map(({ name }) => name).join(' ')}`] : []),
    ...devs.map(({ name, doc, dir, command }) => recipe(doc, name, [inDir(dir, command)])),
    ...extras.map(({ name, doc, dir, command }) => recipe(doc, name, [inDir(dir, command)])),
    ...tools.map(({ name, doc, lines }) => recipe(doc, name, lines)),
    ...(checks.length ? [recipe("Run every root's check, as CI does", 'check', checks.map(({ dir, command }) => inDir(dir, command)))] : []),
    ...(compose ? [recipe(`Stop the app and delete its local data: the database and the monitoring volumes${seeded ? '. The next run under the dev profile seeds the database again' : ''}`, 'reset', ['docker compose down -v'])] : []),
  ]
  return `${JUSTFILE_HEADER}\n\n${recipes.join('\n\n')}\n`
}

/** The recipe name for a root at [root] of [pack]: its folder's name, or the pack's at the top, as just names a recipe, numbered past those [taken]. */
export function recipeName(root, pack, taken) {
  const wanted = (root.split('/').at(-1) || pack).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^(?=[^a-z])/, 'run-')
  let name = wanted
  for (let n = 2; taken.has(name); n++) name = `${wanted}-${n}`
  taken.add(name)
  return name
}

/** The CLAUDE.md line naming the project's [mise] config and [just]file, each a path or undefined, or none without either. */
export function devLoopRule(mise, just) {
  if (mise && just) return `- Install the tools \`${mise}\` pins with \`mise install\`, and run the dev commands in the \`${just}\` with \`just\` (\`just --list\` names them).\n`
  if (mise) return `- Install the tools \`${mise}\` pins with \`mise install\`.\n`
  if (just) return `- Run the dev commands in the \`${just}\` with \`just\` (\`just --list\` names them).\n`
  return ''
}
