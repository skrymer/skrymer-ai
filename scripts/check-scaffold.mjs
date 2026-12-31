#!/usr/bin/env node
/**
 * Scaffolds a project with the new-project wizard and checks the result, as CI does for each stack:
 * `node scripts/check-scaffold.mjs <scaffold.json> <empty-dir>`. The scaffold file holds the wizard's
 * `answers` and the packs whose `checks` must run: `{ "answers": { "name": "shop", "stacks":
 * ["react"] }, "checks": ["react", "web-e2e"] }`. It runs `skrymer-ai new --answers <file> --yes` in
 * the folder, then each root's checks as the project's own config resolves them (the packs' `check`
 * commands: builds, unit tests, Playwright), then builds each image the project's workflow builds,
 * as its CI does, and last `setup.mjs check`, which must report nothing but the architecture and the
 * diagrams the wizard leaves to `/core:architecture`.
 *
 * A scaffold file's `migration` (`{ "sql": "create table …", "generate": ["./gradlew",
 * "generateJooqClasses"], "generated": "src/generated/jooq" }`) adds the next versioned migration to
 * each root whose pack keeps migrations, generates from it and commits, as a developer does. A fresh
 * clone, at another path as CI's checkout is, then runs the root's steps that regenerate or compare
 * what `generated` holds, from its CI job and its check: they must pass, since nothing changed. In
 * the scaffold's own folder they would prove nothing: Gradle finds the task up to date and skips it.
 * A root whose steps generate nothing, such as kotlin-spring on MongoDB, gets no migration. The
 * commit holds the migration and the generated folder, and the endpoint's files when there is one,
 * and nothing else the tree holds. setup's check runs before it, on the scaffold as the wizard left
 * it, and again after it.
 *
 * A scaffold file's `endpoint` (`{ "file": "src/main/kotlin/…/NoteController.kt", "content": "…",
 * "expect": "/api/notes" }`) adds that controller to each root whose pack records an OpenAPI document
 * (`openapi`), regenerates the document as the pack says, fails unless it then holds `expect`, and
 * commits the two; the fresh clone then runs the steps that regenerate or compare the document. It
 * follows the migration, when there is one, in the same commit and the same clone, each root running
 * the steps either picks once, so the clone's Gradle runs aren't repeated; a failure still names
 * whose it is. setup's check runs again after both.
 *
 * A scaffold file's `refused` (`[{ "pack": "kotlin-spring", "what": "a dropped column", "files":
 * { "src/…/V3__drop.sql": "alter table note drop column body;" }, "run": ["./gradlew", "test"], "expect":
 * ["the release that is running"] }]`) proves the project's own checks refuse what they are for, as a
 * passing scaffold can't. In each root of the pack, with the default branch at the commit the changes
 * above left, it writes the files (null deletes one), runs the command, fails unless that fails with
 * every text `expect` names in its output, and puts the files back.
 *
 * A scaffold file's `proof` (`{ "file": "desktop/src/main/index.ts", "find": "…", "replace": "…",
 * "test": "the main window opens …" }`) proves one test by a mutation with core's red-proof.mjs, as the
 * sign-off does (ADR 0063), so the runner the pack declares runs a real one. Something else holds the
 * backend's port of the answers meanwhile, as the developer's own open app would.
 *
 * A scaffold file's `walk` (`{ "issue": 1, "sees": [{ "window": "app://app/", "text": "Hello, world!" }],
 * "menu": "api-key", "window": "app://api-key/", "clicks": ["Generate", "Regenerate"] }`) walks the
 * desktop app last, as `/desktop:verify` does (ADR 0041): it opens the real app through the desktop
 * pack's verify engine, waits for each window `sees` names to show its text, as the starter screen
 * shows the greeting the real backend answers, clicks the menu item of that id,
 * selects the window at that URL, clicks each button in turn from a fresh snapshot, screenshots it,
 * fails on any Content Security Policy violation since launch, records the issue's one AC as a pass
 * and checks the results against a stand-in gh, then closes the app.
 *
 * Before the checks, each root whose pack names the files the wizard writes from its starters
 * (`starters`, `{ files, check }`) holds each the root holds to what the wizard's plan for the answers
 * writes, so no later step, such as the wizard's closing format step, rewrote it and setup reads it as
 * untouched (ADR 0047), then runs each of its `check` commands on them, as the root's toolchain runs
 * them. Each root whose pack gives a `formatCheck` then runs it in the root, so every file there, the
 * scaffolders' and setup's too, is as the project's own formatter config gives it: one off it fails
 * the job, as the format-on-edit hook would rewrite the whole file on an agent's first edit of it.
 * A scaffold file's `variants` (`[{ "mcp": "no" }]`) name other answers, each changing some of its
 * own: the starters the plan writes for each are checked in the same roots the same way, in a folder
 * of their own removed after, so an answer CI never scaffolds can't leave a starter off the format.
 *
 * While all that runs, it holds Vite's default port, 5173, on localhost, as another project's dev server
 * would, and fails if anything connects: a project serves and tests on a port of its own (#302). One
 * something else holds already is left alone and not judged.
 *
 * Under CI (`CI` set), each pack's own CI `run` steps go first in its root, through the root's
 * toolchain as setup's workflow runs them, such as Playwright's browser install with its system
 * packages, and its `run` steps after the check (`ciAfter`) follow the checks, such as the desktop
 * shell's installers, built and smoked. Each command's output streams as it runs. A failure is a GitHub annotation naming the
 * stacks and the step, the wizard's own or the check's, so the job's summary says what broke.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RECORDED } from '../plugins/core/scripts/architecture-adr.mjs'
import { DIAGRAMS_DOC } from '../plugins/core/scripts/architecture-doc.mjs'
import { insideRoot, loadConfig, loadPack, packDir, readIn } from '../plugins/core/scripts/config.mjs'
import { MACHINE_HEADING } from '../plugins/core/scripts/machine.mjs'
import { committed } from '../plugins/core/scripts/regeneration.mjs'
import { StarterError, releaseStarters } from '../plugins/core/scripts/starters.mjs'
import { TOOLCHAINS } from '../plugins/core/scripts/toolchains.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN_ROOT = join(REPO, 'plugins/core')
const WIZARD = process.env.SKRYMER_AI_WIZARD ?? join(REPO, 'bin/skrymer-ai')
// What runs setup's check: core's, or a stand-in a test names.
const SETUP = process.env.SKRYMER_AI_SETUP ?? join(PLUGIN_ROOT, 'scripts/setup.mjs')
/** How much of a command's output is kept to name a failure: its tail, where the error is. */
const TAIL = 64 * 1024

/** A GitHub annotation for a failure of [stacks] at [step], saying [message] (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#setting-an-error-message). */
export const annotation = (stacks, step, message) => `::error title=${stacks.join(' + ')}: ${step}::${message.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`

/**
 * Whether [line], a finding of setup's check, is one a fresh project has: the architecture ADR not
 * recording what the architecture is chosen from, or the diagrams still placeholders, which
 * `/core:architecture` fills in and draws.
 */
const isArchitecture = (line) =>
  (/^- docs\/adr\/\d+-[^:]*architecture[^:]*\.md: /.test(line) && RECORDED.some((heading) => line.toLowerCase().includes(heading.toLowerCase()))) ||
  (line.startsWith(`- ${DIAGRAMS_DOC}: `) && / placeholders?\. Run \/core:architecture /.test(line))

/**
 * What is wrong with setup's check, from its exit [status] and [output]: nothing when it passed or
 * reported only the architecture, else each other finding, or its output when it failed without one.
 */
export function setupProblems(status, output) {
  const lines = output.split('\n')
  const end = lines.indexOf(MACHINE_HEADING)
  // What the runner lacks comes after the drift, and is none of it.
  const findings = (end >= 0 ? lines.slice(0, end) : lines).filter((line) => line.startsWith('- '))
  if (status === 0) return []
  if (status !== 1 || !findings.length) return [`exit ${status}: ${output.trim().split('\n').slice(-5).join('\n')}`]
  return findings.filter((line) => !isArchitecture(line)).map((line) => line.slice(2))
}

/**
 * The failure the wizard named on [stderr]: its failed step (`step 3, Scaffold the app with
 * shadcn`), else its last refusal with the lines listed under it, else null.
 */
export function failedStep(stderr) {
  const steps = [...stderr.matchAll(/skrymer-ai: (step \d+, .+?), failed/g)]
  if (steps.length) return steps.at(-1)[1]
  const lines = stderr.split('\n')
  const at = lines.findLastIndex((line) => line.startsWith('skrymer-ai: '))
  if (at < 0) return null
  const listed = lines.slice(at + 1).filter((line) => /^\s+- /.test(line)).map((line) => line.trim().slice(2))
  return [lines[at].slice('skrymer-ai: '.length), ...listed].join(' ')
}

/** Runs [command] in [cwd], its output streamed; resolves to its status and the tail of its stderr. */
function run([bin, ...args], cwd) {
  return new Promise((done) => {
    const child = spawn(bin, args, { cwd, stdio: ['ignore', 'inherit', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk)
      stderr = (stderr + chunk).slice(-TAIL)
    })
    child.on('error', (error) => done({ status: 127, stderr: error.message }))
    child.on('close', (status) => done({ status: status ?? 1, stderr }))
  })
}

/** Runs [command] in [cwd], capturing its stdout too; for setup's check, whose findings are on stdout. */
function capture([bin, ...args], cwd) {
  return new Promise((done) => {
    const child = spawn(bin, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const keep = (stream) => (chunk) => {
      stream.write(chunk)
      output += chunk
    }
    child.stdout.on('data', keep(process.stdout))
    child.stderr.on('data', keep(process.stderr))
    child.on('error', (error) => done({ status: 127, output: error.message }))
    child.on('close', (status) => done({ status: status ?? 1, output }))
  })
}

/**
 * The `docker build` commands the project's [workflow] runs, each `{ dir, command }`: the command
 * as the shell reads it, and the working directory its job's defaults set, '' for the top. A
 * step's own working directory is a setup step's, never an image build's.
 */
export function imageBuilds(workflow) {
  const builds = []
  let dir = ''
  let inSteps = false
  for (const line of workflow.split('\n')) {
    if (/^ {2}[\w-]+:$/.test(line)) [dir, inSteps] = ['', false]
    else if (line === '    steps:') inSteps = true
    else if (!inSteps && /^ {8}working-directory: /.test(line)) dir = scalarValue(line.replace(/^ {8}working-directory: /, ''))
    else {
      const run = /^ {6}(?:- | {2})run: (.+)$/.exec(line)?.[1]
      const command = run && scalarValue(run)
      if (command?.startsWith('docker build ')) builds.push({ dir, command })
    }
  }
  return builds
}

/** A YAML scalar as setup writes one: plain, or double-quoted as JSON. */
const scalarValue = (text) => (text.startsWith('"') ? JSON.parse(text) : text)

/**
 * The commands [pack]'s CI job runs in [root] of [projectDir] around its checks: under CI, or with
 * [ci], the `run` steps its `ci` takes before them (`before`) and its `ciAfter` after them (`after`),
 * as its toolchain runs them; none otherwise. [fragment], when given, is [pack]'s, already loaded;
 * [ownCheck], whether the project names the root's check, which the pack's `ciAfter` regenerates around.
 * With the root's toolchain (`chain`), when it is CI's and its pack names one.
 */
async function stepsFor(pack, root, projectDir, { ci = Boolean(process.env.CI), fragment: loaded, ownCheck = false } = {}) {
  if (!ci) return { before: [], after: [] }
  const fragment = loaded ?? (await loadPack(packDir(PLUGIN_ROOT, pack)))
  const chain = TOOLCHAINS[fragment.toolchain]?.at(root, join(projectDir, root), projectDir)
  const read = readIn(join(projectDir, root))
  const runs = (steps = []) => steps.filter((step) => Array.isArray(step.run)).map((step) => (chain ? chain.command(step.run) : step.run))
  return { before: runs(fragment.ci?.(root, read)), after: runs(fragment.ciAfter?.(root, read, { committed, ownCheck })), chain }
}

/**
 * The steps among [commands] that regenerate what [generate] writes or compare [generated], the
 * folder or file it writes: [generate] itself, or ending a toolchain's wrapper, and those naming [generated], as the check's
 * regeneration and CI's comparison do. A word merely holding the task's name, as `--tests` holds
 * `test`, is no match.
 */
export const generationSteps = (commands, { generate, generated }) =>
  commands.filter((command) => command.slice(-generate.length).join('\0') === generate.join('\0') || command.some((word) => word.includes(generated)))

/** The folder a versioned migration goes in, from [pack]'s migration globs, such as `db/migration` from `db/migration/**\/V*`; null when it keeps none. */
export const migrationDir = (pack) => {
  const glob = pack.migrations?.files?.[0]
  return glob ? glob.split('/').filter((part, i, parts) => !parts.slice(0, i + 1).some((each) => /[*?[{]/.test(each))).join('/') : null
}

/**
 * The name of a migration after those in [dir] and its subfolders, as the pack's `**` glob finds
 * them, versions read as [pack] reads them: `V<n>__note.sql`, one past the newest's first part,
 * since a version is never reused (the desktop stack's starts at V1).
 */
export const nextMigration = (pack, dir) => {
  const names = readdirSync(dir, { recursive: true }).map((file) => basename(String(file)))
  const newest = Math.max(0, ...names.map((name) => Number(pack.migrations.version?.(name)?.split('.')[0])).filter(Number.isInteger))
  return `V${newest + 1}__note.sql`
}

/**
 * Each root in [config], of the project in [dir], whose pack one of [picks] wants, given its fragment,
 * with the fragment, its toolchain (`chain`), its check (`commands`), the files it reads, and every
 * step of its CI job and check (`all`), as a push runs them on a fresh checkout. Worked out once for every change the scaffold check makes, so each change's picks share
 * the same step arrays.
 */
async function rootSteps(config, dir, picks) {
  const roots = []
  for (const { pack, root, run: commands, reads = [], own } of config.check) {
    const fragment = await loadPack(packDir(PLUGIN_ROOT, pack))
    if (!picks.some((pick) => pick(fragment))) continue
    // CI's own steps run in the clone with or without CI set: they are what a push runs on a fresh checkout.
    const { before, after, chain } = await stepsFor(pack, root, dir, { ci: true, fragment, ownCheck: Boolean(own) })
    roots.push({ pack, root, fragment, chain, commands, reads, all: [...before, ...commands, ...after] })
  }
  return roots
}

/**
 * Each of [roots] whose pack [picks], given its fragment, with the steps that regenerate or compare
 * what the pick generates; a root with no such step is left out.
 */
const generatingRoots = (roots, picks) =>
  roots.flatMap((each) => {
    const generation = picks(each.fragment)
    const steps = generation ? generationSteps(each.all, generation) : []
    return steps.length ? [{ ...each, steps, generation }] : []
  })

/**
 * Commits [staged], paths in [dir], as a developer commits [message], then, in a fresh clone of
 * [dir] at another path, runs each of [roots]' generation steps. The annotations of what failed.
 */
async function commitAndClone(dir, staged, message, roots, stacks, step) {
  // The commit holds what a developer commits after the change, and skips the hooks: what is checked
  // is the generated output, not the lint the checks already ran. It names its own author and signs
  // nothing, so it commits on a machine with no git identity or a signing key.
  const commit = ['git', '-c', 'user.name=Scaffold check', '-c', 'user.email=scaffold-check@users.noreply.github.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--no-verify', '--message', message]
  for (const command of [['git', 'add', '--all', '--', ...staged], commit]) {
    if ((await run(command, dir)).status !== 0) return [annotation(stacks, step, `${command.join(' ')} failed`)]
  }
  const clone = mkdtempSync(join(tmpdir(), 'skrymer-ai-clone-'))
  try {
    if ((await run(['git', 'clone', '--quiet', dir, clone], tmpdir())).status !== 0) return [annotation(stacks, 'the clone', 'git clone failed')]
    for (const { pack, root, steps } of roots) {
      const where = `${pack} in ${root || '.'}, cloned`
      for (const command of steps) {
        process.stdout.write(`\n▶ ${where}: ${command.join(' ')}\n`)
        if ((await run(command, join(clone, root))).status !== 0) return [annotation(stacks, where, `${command.join(' ')} failed`)]
      }
    }
  } finally {
    rmSync(clone, { recursive: true, force: true })
  }
  return []
}

/**
 * [lists] of generating roots, picked from one rootSteps result, as one: a root in several runs each
 * step any of them picks once, in the order its CI job and check run them. A step is matched by its
 * text, so lists worked out apart merge alike.
 */
const mergedRoots = (...lists) => {
  const merged = new Map()
  for (const { pack, root, steps, all } of lists.flat()) {
    const key = `${pack}\0${root}`
    merged.set(key, { pack, root, all, picked: new Set([...(merged.get(key)?.picked ?? []), ...steps.map((command) => command.join('\0'))]) })
  }
  // A command the root lists twice runs at its first place only.
  const once = (all, picked) => all.filter((command, index) => picked.has(command.join('\0')) && all.findIndex((other) => other.join('\0') === command.join('\0')) === index)
  return [...merged.values()].map(({ pack, root, all, picked }) => ({ pack, root, steps: once(all, picked) }))
}

/** What a migration generates, for a pack keeping versioned migrations. */
const migrationPick = (migration) => (fragment) => migrationDir(fragment) && migration

/** What an endpoint regenerates, for a pack recording an OpenAPI document. */
const endpointPick = ({ openapi }) => openapi && { generate: openapi.regenerate, generated: openapi.document }

/** Whether a pack, given its fragment, generates an API client from a root's OpenAPI document. */
const clientPick = ({ openapiClient }) => Boolean(openapiClient)

/**
 * Adds [migration]'s SQL as the next versioned migration of each of [all], the roots, whose CI job or
 * check regenerates or compares the generated folder (a root on MongoDB, or with no database, has
 * none) and generates from it. The paths to commit and those roots, or the annotations of what failed.
 */
async function addMigration(migration, all, dir, stacks) {
  const roots = generatingRoots(all, migrationPick(migration))
  if (!roots.length) return { failures: [annotation(stacks, 'the migration', 'no root generates from versioned migrations')] }
  const staged = []
  for (const { pack, root, fragment } of roots) {
    const where = join(dir, root)
    const folder = migrationDir(fragment)
    mkdirSync(join(where, folder), { recursive: true })
    writeFileSync(join(where, folder, nextMigration(fragment, join(where, folder))), `${migration.sql}\n`)
    process.stdout.write(`\n▶ ${pack} in ${root || '.'}: ${migration.generate.join(' ')}\n`)
    if ((await run(migration.generate, where)).status !== 0) return { failures: [annotation(stacks, `${pack} in ${root || '.'}`, `${migration.generate.join(' ')} failed`)] }
    staged.push(...[folder, migration.generated].map((each) => join(root, each)).filter((each) => existsSync(join(dir, each))))
  }
  return { staged, roots, what: 'a migration', step: 'the migration' }
}

/**
 * Adds [endpoint]'s controller to each of [all], the roots, whose pack records an OpenAPI document
 * (`openapi`) that its CI job or check regenerates or compares, regenerates the document as the pack
 * records, and fails unless it describes [endpoint]'s path; then regenerates each client of [config]'s
 * roots generated from a changed document, and runs that root's check (see `regenerateClients`). The
 * paths to commit and those roots, or the annotations of what failed.
 */
async function addEndpoint(endpoint, all, dir, stacks) {
  const roots = generatingRoots(all, endpointPick)
  if (!roots.length) return { failures: [annotation(stacks, 'the endpoint', 'no root writes an OpenAPI document')] }
  const staged = []
  for (const { pack, root, generation } of roots) {
    const where = join(dir, root)
    const named = `${pack} in ${root || '.'}`
    mkdirSync(dirname(join(where, endpoint.file)), { recursive: true })
    writeFileSync(join(where, endpoint.file), `${endpoint.content}\n`)
    process.stdout.write(`\n▶ ${named}: ${generation.generate.join(' ')}\n`)
    if ((await run(generation.generate, where)).status !== 0) return { failures: [annotation(stacks, named, `${generation.generate.join(' ')} failed`)] }
    const document = join(where, generation.generated)
    if (!existsSync(document) || !readFileSync(document, 'utf8').includes(endpoint.expect)) return { failures: [annotation(stacks, named, `${generation.generated} does not describe ${endpoint.expect}`)] }
    staged.push(join(root, endpoint.file), join(root, generation.generated))
  }
  const documents = roots.map(({ root, generation }) => posix.join(root || '.', generation.generated))
  const consumed = await regenerateClients(documents, all, dir, stacks)
  if (consumed.failures) return consumed
  return { staged: [...staged, ...consumed.staged], roots: [...roots, ...consumed.roots], what: 'an endpoint', step: 'the endpoint' }
}

/**
 * Regenerates the API client of each of [all], the roots of the project in [dir], whose check reads
 * one of [documents] and whose pack generates a client from it (`openapiClient`), through the root's
 * toolchain, then runs the root's check on it, so a contract change runs through to the frontend's
 * type check and tests, as a developer's next check would. The clients to commit and those roots,
 * each with what the fresh clone runs in it as CI's job would: the install, then the steps of its CI
 * job and check that regenerate or compare the client. Or the annotations of what failed.
 */
async function regenerateClients(documents, all, dir, stacks) {
  const staged = []
  const roots = []
  for (const each of all) {
    const { pack, root, fragment, chain, commands, reads } = each
    const client = fragment.openapiClient
    if (!client || !reads.some((path) => documents.includes(path))) continue
    const where = join(dir, root)
    const named = `${pack} in ${root || '.'}`
    const output = client.output(readIn(where))
    // The root itself is no client folder: staging it would commit the whole root as the client.
    if (!insideRoot(output) || posix.normalize(output) === '.') return { failures: [annotation(stacks, named, `the API client's output, ${output}, is no folder inside the root`)] }
    const regenerate = chain ? chain.command(client.regenerate) : client.regenerate
    for (const command of [regenerate, ...commands]) {
      process.stdout.write(`\n▶ ${named}: ${command.join(' ')}\n`)
      if ((await run(command, where)).status !== 0) return { failures: [annotation(stacks, named, `${command.join(' ')} failed`)] }
    }
    staged.push(join(root, output))
    // A CI step's run is a shell line, so it runs through a shell, as given.
    const install = (chain?.ci({ cache: false }) ?? []).filter((step) => typeof step.run === 'string').map((step) => ['sh', '-c', step.run])
    const steps = [...install, ...generationSteps(each.all, { generate: regenerate, generated: output })]
    // The clone keeps a root's steps in the order of `all`, so the install, which CI's job runs first, leads it.
    roots.push({ ...each, steps, all: [...install, ...each.all] })
  }
  return { staged, roots }
}

/**
 * Adds [migration] and [endpoint], those given, as a developer would, then commits what each
 * generated and runs the steps regenerating it in one fresh clone of [dir]. A failure adding either
 * is annotated as that one's, and one in the clone names the step that failed, which says whose it
 * is, so sharing the clone loses no failure's cause. The annotations of what failed.
 */
async function checkChanges({ migration, endpoint }, config, dir, stacks) {
  const changes = []
  const all = await rootSteps(config, dir, [...(migration ? [migrationPick(migration)] : []), ...(endpoint ? [endpointPick, clientPick] : [])])
  for (const [given, add] of [[migration, addMigration], [endpoint, addEndpoint]]) {
    if (!given) continue
    const change = await add(given, all, dir, stacks)
    if (change.failures) return change.failures
    changes.push(change)
  }
  const message = `Add ${changes.map(({ what }) => what).join(' and ')}, and what is generated from ${changes.length > 1 ? 'them' : 'it'}`
  return commitAndClone(dir, changes.flatMap(({ staged }) => staged), message, mergedRoots(...changes.map(({ roots }) => roots)), stacks, changes.map(({ step }) => step).join(' and '))
}

/** The ref playwright-cli's [snapshot] gives the button named [label], or null. */
export const buttonRef = (snapshot, label) => new RegExp(`button "${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"(?: \\[[^\\]]*\\])* \\[ref=(e\\d+)\\]`).exec(snapshot)?.[1] ?? null

/** The index playwright-cli's [tabList] gives the tab at [url], or null. */
export const tabIndex = (tabList, url) => new RegExp(`^- (\\d+): .*\\]\\(${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)$`, 'm').exec(tabList)?.[1] ?? null

/** How long the walk waits for a window to open or a text or a button to show; SKRYMER_AI_WALK_WAIT_MS sets another. */
const WALK_WAIT_MS = 30_000

/**
 * Walks the desktop app in [projectDir] as [walk] says, through the desktop pack's verify engine (its
 * `verify.mjs`, or `SKRYMER_AI_DESKTOP_VERIFY`'s) and playwright-cli as it prints the command to drive
 * it. The annotations of what failed; the app is closed whatever happened.
 */
export async function walkApp(walk, projectDir, stacks) {
  const verify = process.env.SKRYMER_AI_DESKTOP_VERIFY ?? join(REPO, 'plugins/desktop/scripts/verify.mjs')
  const fail = (step, message) => [annotation(stacks, `the walk: ${step}`, message)]
  const engine = async (args, env = {}) => {
    process.stdout.write(`\n▶ the walk: verify.mjs ${args.join(' ')}\n`)
    return capture(['env', ...Object.entries(env).map(([key, value]) => `${key}=${value}`), 'node', verify, ...args], projectDir)
  }
  const opened = await engine(['app', 'open'])
  if (opened.status !== 0) return fail('open', opened.output.trim().split('\n').at(-1))
  const scratch = mkdtempSync(join(tmpdir(), 'skrymer-ai-walk-'))
  try {
    // The line naming the window target holds the command that drives it, with its session.
    const drive = /^\S+ \d+x\d+: NO_UPDATE_NOTIFIER=1 (.+) <command>$/m.exec(opened.output)?.[1]
    if (!drive) return fail('open', 'it printed no command to drive the app')
    const cli = (args) => {
      process.stdout.write(`\n▶ the walk: playwright-cli ${args.join(' ')}\n`)
      return capture(['env', 'NO_UPDATE_NOTIFIER=1', ...drive.split(' '), ...args], projectDir)
    }
    // A window opens, and a text or a button shows, when the app gets there, so each is asked for until it does.
    // A setting that is no positive number would never time out, or never wait, so it falls back.
    const set = Number(process.env.SKRYMER_AI_WALK_WAIT_MS)
    const wait = Number.isFinite(set) && set > 0 ? set : WALK_WAIT_MS
    const until = async (find) => {
      for (const deadline = Date.now() + wait; ; await new Promise((resolve) => setTimeout(resolve, 500))) {
        const found = await find()
        if (found !== null || Date.now() > deadline) return found
      }
    }
    // The annotation of selecting the window at [url], or null once it is selected.
    const select = async (url) => {
      const tab = await until(async () => tabIndex((await cli(['tab-list'])).output, url))
      if (tab === null) return fail('tab-list', `no window shows ${url}`)
      return (await cli(['tab-select', tab])).status === 0 ? null : fail('tab-select', `${url} could not be selected`)
    }
    // Each text the walk sees first, such as the starter screen's greeting, which the backend answers.
    for (const { window, text } of walk.sees ?? []) {
      const failed = await select(window)
      if (failed) return failed
      if (!(await until(async () => ((await cli(['snapshot'])).output.includes(text) ? true : null)))) return fail('snapshot', `"${text}" never showed in ${window}`)
    }
    const menu = await engine(['app', 'menu', walk.menu])
    if (menu.status !== 0) return fail(`menu ${walk.menu}`, menu.output.trim().split('\n').at(-1))
    const selected = await select(walk.window)
    if (selected) return selected
    for (const label of walk.clicks) {
      const ref = await until(async () => buttonRef((await cli(['snapshot'])).output, label))
      if (!ref) return fail('snapshot', `no button "${label}" in ${walk.window}`)
      if ((await cli(['click', ref])).status !== 0) return fail(`click ${label}`, `clicking "${label}" failed`)
    }
    const shot = join(scratch, 'walk.png')
    if ((await cli(['screenshot', `--filename=${shot}`])).status !== 0 || !existsSync(shot)) return fail('screenshot', `no screenshot at ${shot}`)
    const csp = await engine(['app', 'csp'])
    if (csp.status !== 0) return fail('csp', csp.output.trim().split('\n').slice(0, 2).join(' '))
    // The results check reads the issue's ACs through gh, here a stand-in printing one.
    const bin = join(scratch, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\nprintf '## Acceptance criteria\\n- [ ] ${walk.clicks.join(', then ')} in ${walk.window}\\n'\n`, { mode: 0o755 })
    const ac = `AC-${walk.issue}.1`
    for (const args of [['head', String(walk.issue)], ['record', ac, 'window', 'pass', '--screenshot', shot], ['check', String(walk.issue)]]) {
      const result = await engine(['result', ...args], { PATH: `${bin}:${process.env.PATH}` })
      if (result.status !== 0) return fail(`result ${args[0]}`, result.output.trim().split('\n').at(-1))
    }
    return []
  } finally {
    await engine(['app', 'close'])
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Checks the format of each root of [config]'s checks, in [projectDir], whose pack names its starters
 * or its `formatCheck`: each starter the root holds must be as the wizard's plan for [answers] writes
 * it, so no later step, such as the closing format step, rewrote it and setup reads it as untouched
 * (ADR 0047); the starters' `check` commands run on those, and the `formatCheck` commands in the
 * root, each through the root's toolchain. Then, for each of [variants], answers that change some of
 * [answers], the starters the plan writes in the root for those answers are written into a folder of
 * their own there, VARIANT_DIR, so the root's configs apply, and checked the same way, the
 * `formatCheck` given that folder for `.`, the folder removed after. The annotations of what failed.
 */
async function checkFormat(config, projectDir, answers, variants = []) {
  const { stacks } = answers
  let planned
  for (const { pack, root } of config.check) {
    const fragment = await loadPack(packDir(PLUGIN_ROOT, pack))
    const { files = [], check = [] } = fragment.starters ?? {}
    const held = files.filter((path) => existsSync(join(projectDir, root, path)))
    const chain = TOOLCHAINS[fragment.toolchain]?.at(root, join(projectDir, root), projectDir)
    const toolchain = (words) => (chain ? chain.command(words) : words)
    const where = `${pack} in ${root || '.'}`
    if (held.length) {
      try {
        planned ??= await releaseStarters(PLUGIN_ROOT, answers)
      } catch (error) {
        if (!(error instanceof StarterError)) throw error
        return [annotation(stacks, `${where}, its starters`, `the wizard's plan, which the starters are compared with, failed: ${error.message}`)]
      }
      // A starter of another variant than the plan's, such as the stack's in a frontend alone, has nothing to compare; but a root
      // whose starters the plan writes none of is one the plan places elsewhere, where a comparison would check nothing.
      const compared = held.filter((path) => planned.has(posix.join(root, path)))
      if (!compared.length) return [annotation(stacks, `${where}, its starters`, `the wizard's plan writes none of the starters ${root || '.'} holds (${held.join(', ')}), so none could be compared with it: the plan places this root's files elsewhere.`)]
      const rewritten = compared.filter((path) => planned.get(posix.join(root, path)) !== readFileSync(join(projectDir, root, path), 'utf8'))
      if (rewritten.length) return [annotation(stacks, `${where}, its starters`, `${rewritten.join(', ')} differ from what the wizard's plan writes: a step after the plan's, such as the closing format step or setup, changed them, so setup reads them as edited (ADR 0047). Write each starter as that step leaves it, in the format if the format step changed it, or keep the step off it.`)]
      for (const command of check.map(toolchain)) {
        process.stdout.write(`\n▶ ${where}: ${[...command, ...held].join(' ')}\n`)
        if ((await run([...command, ...held], join(projectDir, root))).status !== 0) return [annotation(stacks, `${where}, its starters' format`, `${command.join(' ')} failed on the starter files`)]
      }
    }
    for (const command of (fragment.formatCheck ?? []).map(toolchain)) {
      process.stdout.write(`\n▶ ${where}: ${command.join(' ')}\n`)
      if ((await run(command, join(projectDir, root))).status !== 0) return [annotation(stacks, `${where}, its format`, `${command.join(' ')} failed`)]
    }
    for (const variant of files.length ? variants : []) {
      const failed = await checkVariant({ fragment, root, where, toolchain, projectDir, answers: { ...answers, ...variant }, label: JSON.stringify(variant) })
      if (failed) return [annotation(stacks, `${where}, its starters for ${JSON.stringify(variant)}`, failed)]
    }
  }
  return []
}

/** The folder in a root that another answer's starters are written into to be checked, removed after. */
const VARIANT_DIR = 'skrymer-ai-variant'

/**
 * Checks the starters the wizard's plan writes in [root] for [answers], another answer than the
 * scaffold's, as [fragment]'s `starters.check` and `formatCheck` check a fresh root's: written into
 * VARIANT_DIR in the root in [projectDir], so the root's own configs and tools apply, then removed.
 * An ESLint config the same as the root's is left out: ESLint reads the one nearest a file, and the
 * lint presets setup copies in, which it imports, sit beside the root's alone.
 * An answer CI never scaffolds can't drift off the format unseen, as a part it leaves out may leave a
 * starter that is formatted as stored unformatted (#373). Why it failed, or undefined when it passed.
 */
async function checkVariant({ fragment, root, where, toolchain, projectDir, answers, label }) {
  let planned
  try {
    planned = await releaseStarters(PLUGIN_ROOT, answers)
  } catch (error) {
    if (!(error instanceof StarterError)) throw error
    return `the wizard's plan for those answers failed: ${error.message}`
  }
  const dir = join(projectDir, root, VARIANT_DIR)
  const isRootsConfig = (path) => path === 'eslint.config.js' && readIn(join(projectDir, root))(path) === planned.get(posix.join(root, path))
  const written = fragment.starters.files.filter((path) => planned.has(posix.join(root, path)) && !isRootsConfig(path)).map((path) => posix.join(VARIANT_DIR, path))
  if (!written.length) return `the wizard's plan for those answers writes none of the starters in ${root || '.'}`
  try {
    for (const path of written) {
      mkdirSync(dirname(join(projectDir, root, path)), { recursive: true })
      writeFileSync(join(projectDir, root, path), planned.get(posix.join(root, path.slice(VARIANT_DIR.length + 1))))
    }
    for (const command of (fragment.starters.check ?? []).map(toolchain)) {
      process.stdout.write(`\n▶ ${where}, for ${label}: ${[...command, ...written].join(' ')}\n`)
      if ((await run([...command, ...written], join(projectDir, root))).status !== 0) return `${command.join(' ')} failed on the starter files`
    }
    for (const command of (fragment.formatCheck ?? []).map((words) => toolchain(words.map((word) => (word === '.' ? VARIANT_DIR : word))))) {
      process.stdout.write(`\n▶ ${where}, for ${label}: ${command.join(' ')}\n`)
      if ((await run(command, join(projectDir, root))).status !== 0) return `${command.join(' ')} failed on the starter files`
    }
    return undefined
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** setup's check in [projectDir]: the annotations of what it reports beyond what the wizard leaves to do. */
async function setupCheck(projectDir, stacks) {
  process.stdout.write('\n▶ setup.mjs check\n')
  const check = await capture(['node', SETUP, 'check'], projectDir)
  return setupProblems(check.status, check.output).map((problem) => annotation(stacks, 'setup check', problem))
}

/**
 * Whether each of [refused], a breach a project's own check is for, fails that check in each root of
 * its pack in [config], of the project in [dir]. The annotations of those let through.
 */
async function checkRefused(refused, config, dir, stacks) {
  // What a check compares the branch with: a scaffold has no remote, so its commit stands in for one.
  const pinned = await run(['git', 'update-ref', 'refs/remotes/origin/main', 'HEAD'], dir)
  if (pinned.status !== 0) return [annotation(stacks, 'the refused changes', 'git update-ref failed')]
  try {
    for (const { pack, what, files, run: command, expect } of refused) {
      const roots = config.check.filter((each) => each.pack === pack)
      if (!roots.length) return [annotation(stacks, what, `no ${pack} root to try it in`)]
      for (const { root } of roots) {
        const where = `${pack} in ${root || '.'}, given ${what}`
        const paths = Object.keys(files).map((file) => join(dir, root, file))
        const held = paths.map((path) => (existsSync(path) ? readFileSync(path) : null))
        try {
          Object.values(files).forEach((content, i) => put(paths[i], content))
          process.stdout.write(`\n▶ ${where}: ${command.join(' ')}\n`)
          const { status, output } = await capture(command, join(dir, root))
          if (status === 0) return [annotation(stacks, where, `${command.join(' ')} passed, so nothing refuses it`)]
          const unsaid = expect.filter((text) => !output.includes(text))
          if (unsaid.length) return [annotation(stacks, where, `${command.join(' ')} failed without naming ${unsaid.join(', ')}`)]
        } finally {
          held.forEach((content, i) => put(paths[i], content))
        }
      }
    }
  } finally {
    await run(['git', 'update-ref', '-d', 'refs/remotes/origin/main'], dir)
  }
  return []
}

/**
 * Proves [proof]'s test in [projectDir] with red-proof.mjs, while [port], the app's own, is held. The
 * annotation of a proof that failed, its run's log printed first, since that is where the cause is.
 */
async function checkProof({ file, find, replace, test }, port, projectDir, stacks) {
  const held = port && (await holdPort(Number(port)))
  try {
    process.stdout.write(`\n▶ red-proof.mjs: "${test}", given ${replace} for ${find} in ${file}\n`)
    const { status, output } = await capture(['node', join(PLUGIN_ROOT, 'scripts/red-proof.mjs'), 'scaffold', '--file', file, '--find', find, '--replace', replace, '--test', test], projectDir)
    if (status === 0) return []
    const log = join(projectDir, '.git/skrymer-ai/red/scaffold.log')
    if (existsSync(log)) process.stdout.write(`${readFileSync(log, 'utf8')}\n`)
    return [annotation(stacks, `the proof of "${test}"`, output.trim())]
  } finally {
    if (held) await held.stop()
  }
}

/** Writes [content] at [path], or deletes the file when it is null. */
function put(path, content) {
  if (content === null) return rmSync(path, { force: true })
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

/** Vite's default port, which every project that names none shares. */
const VITE_PORT = 5173

/**
 * Holds [port] on both loopback addresses, answering each request with a page of another app's, so a
 * test that reuses what answers there runs against it. Resolves to `stop()`, which lets go and gives
 * what came, each request's time, line and client, or a bare connection; an address held already, or one
 * the machine lacks, is left out.
 */
export async function holdPort(port) {
  const came = []
  const servers = []
  for (const host of ['127.0.0.1', '::1']) {
    const server = createServer((request, response) => {
      came.push(`${new Date().toISOString()} ${request.method} ${request.url} from ${request.headers['user-agent'] ?? 'no named client'}`)
      response.setHeader('content-type', 'text/html').end('<h1>Another app</h1>')
    })
    server.on('connection', (socket) => socket.once('close', () => !socket.bytesRead && came.push(`${new Date().toISOString()} a connection with no request`)))
    const listening = await new Promise((done) => server.once('error', () => done(false)).listen(port, host, () => done(true)))
    if (listening) servers.push(server)
  }
  return {
    async stop() {
      await Promise.all(servers.map((server) => new Promise((done) => {
        server.close(done)
        server.closeAllConnections()
      })))
      return came
    },
  }
}

/** Runs checkScaffold on [scaffoldFile] in [projectDir] while Vite's default port is another app's; a connection to it is a failure too. */
export async function checkBesideAnotherApp(scaffoldFile, projectDir) {
  const held = await holdPort(VITE_PORT)
  let failures = []
  let came
  try {
    failures = await checkScaffold(scaffoldFile, projectDir)
  } finally {
    came = await held.stop()
  }
  if (!came.length) return failures
  const { stacks } = JSON.parse(readFileSync(scaffoldFile, 'utf8')).answers
  return [...failures, annotation(stacks, 'the dev port', `something connected to localhost:${VITE_PORT}, Vite's default port, which another project's dev server may hold: the project must serve and test on the port in its dev-port.ts. On a machine others use too, it may be theirs. What came: ${came.slice(0, 5).join('; ')}`)]
}

/** Scaffolds what [scaffoldFile] describes in [projectDir] and checks it; returns the annotations of what failed, empty when all passed. */
export async function checkScaffold(scaffoldFile, projectDir) {
  const { answers, checks = [], migration, endpoint, refused = [], proof, walk, variants = [] } = JSON.parse(readFileSync(scaffoldFile, 'utf8'))
  const { stacks } = answers
  const scratch = mkdtempSync(join(tmpdir(), 'skrymer-ai-scaffold-'))
  const answersFile = join(scratch, 'answers.json')
  writeFileSync(answersFile, JSON.stringify(answers))
  let wizard
  try {
    wizard = await run([WIZARD, 'new', '--answers', answersFile, '--yes'], projectDir)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  if (wizard.status !== 0) return [annotation(stacks, 'the wizard', failedStep(wizard.stderr) ?? `exit ${wizard.status}`)]
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) return [annotation(stacks, 'the config', errors.join('; '))]
  if (!config) return [annotation(stacks, 'the config', 'the wizard wrote no .claude/skrymer-ai.config.mjs')]
  // A pack whose checks didn't run, such as web-e2e not detected, would pass without testing anything.
  const ran = new Set(config.check.map(({ pack }) => pack))
  const missing = checks.filter((pack) => !ran.has(pack))
  if (missing.length) return [annotation(stacks, 'the config', `no check runs for ${missing.join(', ')}`)]
  const unformatted = await checkFormat(config, projectDir, answers, variants)
  if (unformatted.length) return unformatted
  for (const { pack, root, run: commands, own } of config.check) {
    const where = `${pack} in ${root || '.'}`
    const { before, after } = await stepsFor(pack, root, projectDir, { ownCheck: Boolean(own) })
    for (const command of [...before, ...commands, ...after]) {
      process.stdout.write(`\n▶ ${where}: ${command.join(' ')}\n`)
      if ((await run(command, join(projectDir, root))).status !== 0) return [annotation(stacks, where, `${command.join(' ')} failed`)]
    }
  }
  // Each image CI builds, so a Dockerfile that can't build the scaffold fails here, before a project's first push.
  const workflow = join(projectDir, '.github/workflows/skrymer-ai.yml') // setup's WORKFLOW_PATH
  for (const { dir, command } of existsSync(workflow) ? imageBuilds(readFileSync(workflow, 'utf8')) : []) {
    process.stdout.write(`\n▶ ${dir || '.'}: ${command}\n`)
    if ((await run(['sh', '-c', command], join(projectDir, dir))).status !== 0) return [annotation(stacks, `the image in ${dir || '.'}`, `${command} failed`)]
  }
  // setup's check judges the scaffold as the wizard left it, and again once the migration and the
  // endpoint are committed, as its drift checks read the jOOQ classes and the OpenAPI document.
  const problems = await setupCheck(projectDir, stacks)
  if (problems.length) return problems
  if (migration || endpoint) {
    const failures = await checkChanges({ migration, endpoint }, config, projectDir, stacks)
    const after = failures.length ? failures : await setupCheck(projectDir, stacks)
    if (after.length) return after
  }
  const letThrough = refused.length ? await checkRefused(refused, config, projectDir, stacks) : []
  if (letThrough.length) return letThrough
  const unproved = proof ? await checkProof(proof, answers.port, projectDir, stacks) : []
  if (unproved.length) return unproved
  // The walk goes last, on the app as everything before left it.
  return walk ? walkApp(walk, projectDir, stacks) : []
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [scaffoldFile, projectDir] = process.argv.slice(2)
  if (!scaffoldFile || !projectDir) {
    process.stderr.write('usage: check-scaffold.mjs <scaffold.json> <empty-dir>\n')
    process.exit(2)
  }
  const failures = await checkBesideAnotherApp(scaffoldFile, projectDir)
  for (const failure of failures) process.stdout.write(`${failure}\n`)
  process.exitCode = failures.length ? 1 : 0
}
