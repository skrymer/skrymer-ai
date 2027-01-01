#!/usr/bin/env node
/**
 * The planner `/core:setup` drives. It detects the project's stacks from each available
 * pack's `detect` data and computes the files adopting the workflow would create or change.
 *
 *   setup.mjs plan [--json]   prints the stacks found, the change to each file and the skills to install
 *   setup.mjs apply           writes those changes, except to the protected settings, and installs those skills
 *   setup.mjs check           reports drift without writing, and exits 1 when there is any
 *
 * It runs in the project's root, the directory the session works in.
 *
 * A pack whose app runs in no container, such as a desktop app's shell, declares `containerless:
 * true`: every root beside one of its roots, under that root's parent folder (the whole repo for a
 * shell at its top), gets no Dockerfile, image-only file, compose service or image build in CI, and
 * is told what it would have run in compose: each dependency, to run embedded or by hand, and each of
 * its variant's dev tools. A project all of whose roots run in no container gets no compose file,
 * monitoring file or production overlay, and its justfile's `up` runs every root's `dev` command at
 * once instead of compose, which needs just 1.42. Such a pack may name the variants of the packs
 * beside it that it can't run (`unsupportedVariants`), which an architecture ADR choosing one is
 * told by hand. Any pack may give its `dev` further `recipes`, each `{ name, doc, run }`, which the
 * justfile names after the root's recipe and `up` leaves out, and the runner its root's CI job runs
 * on (`ciRunsOn`), else ubuntu-latest, and its minutes (`ciTimeoutMinutes`, a number or a function
 * of the root's read giving one or undefined), else 30.
 *
 * A pack may give a `release`, `{ runsOn, version, steps, artifacts }`: its root's build job in
 * `.github/workflows/skrymer-ai.release.yml`, which a `v*` tag (for a project in a folder, the
 * folder's slug and a slash before it) or a manual run starts. The job sets
 * up the root's tools with no cache, checks on a tag that the `version` command prints the tag less
 * its `v`, runs the pack's `steps` and uploads the `artifacts`; on a tag, a publish job, the only one
 * that can write, attaches them all to a GitHub release (ADR 0033).
 */

import { spawnSync } from 'node:child_process'
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { recordWrite } from './bash-write-check.mjs'
import { TOOLCHAINS, nodeVersion } from './toolchains.mjs'
import { versionIn } from './versions.mjs'
import { unifiedDiff } from './unified-diff.mjs'
import { sh, words } from './shell-quote.mjs'
import { diagramsDoc, diagramsLine, diagramsPath, diagramsTodo } from './architecture-doc.mjs'
import { MACHINE_HEADING, machineNeeds, missingCommands, projectPluginAt, tempInMemory } from './machine.mjs'
import { MISE_CONFIGS, JUSTFILES, PARALLEL_JUST, devCommand, devLoopRule, justfile, justfileIn, miseToml, recipeName, rootDisagreements, rootMiseToml } from './dev-loop.mjs'
import { ADR_DIR, NOT_RECORDED, RECORDED, adrFiles, chosenVariants, existingArchitectureAdr, nextArchitectureAdr, unrecorded } from './architecture-adr.mjs'
import { CONFIG_PATH, STAGED, availablePacks, escapeRegex, loadConfig, loadPack, mergeConfig, packDir, readIn } from './config.mjs'
import { GRADLE_RETRIES } from './gradle-retries.mjs'
import { reformatsIn, workflowIgnoreSteps } from './prettier-ignore.mjs'
import { committed } from './regeneration.mjs'
import { ANSWERS_PATH, MARKETPLACE, RELEASE, StarterError, recordedRelease, releaseCheckout, releaseNumbers, releaseStarters, releasedBefore, starterChanges } from './starters.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CORE_VERSION = JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version
// The marketplace at the release this core ships in (RELEASE), so every refresh stays on what was released (#218).
const MARKETPLACE_SOURCE = { source: 'github', repo: 'skrymer/skrymer-ai', ref: RELEASE }
const SETTINGS_PATH = join('.claude', 'settings.json')

/** Files Claude Code lets no script write; the session writes them with a tool the user approves (ADR 0009). */
const PROTECTED = new Set([SETTINGS_PATH])

const SECTION_START = '<!-- skrymer-ai:start -->'
const SECTION_END = '<!-- skrymer-ai:end -->'

/** The CLAUDE.md line on the architecture doc at [path], which setup keeps where a stack declares variants. */
const diagramsRule = (path) => `- The architecture's C4 diagrams live in \`${path}\`, in Mermaid. Update them in the change that adds or removes a container or an external system, or changes how two of them talk.\n`

/**
 * The CLAUDE.md section setup owns, naming the architecture doc at [diagrams] when setup keeps one,
 * and the dev loop's line ([devLoop]): everything between its markers is rewritten on each run.
 */
const workflowSection = (diagrams, devLoop = '') => `${SECTION_START}
## Workflow

This project follows the skrymer-ai workflow. Its specifics (stack roots, TDD-gated trees, skill rules) live in \`.claude/skrymer-ai.config.mjs\`, never in the plugins.

${devLoop}- Build test-first, one red-green cycle at a time (\`/core:tdd\`). The TDD gate judges every write to a gated file.
- A correction you could describe in one sentence (a wrong word, a typo, a broken thing put back to what was meant) needs no plan, even when you are asked for one: go straight to a failing test (\`/core:tdd\`). Plan it when it adds or changes what a screen, an endpoint, a job or a rule over data does, who may do something, or behaviour an existing test pins, when it touches more than one module, a public API or a migration, or when its cause is unclear. The TDD gate and the sign-off run either way.
- Settle a plan by talking it through (\`/core:grill-with-docs\`), not with plan mode. Terms go in \`CONTEXT.md\`, decisions in \`docs/adr/\`.
${diagrams ? diagramsRule(diagrams) : ''}- Turn a settled plan into an epic (\`/core:to-epic\`) and vertical-slice issues (\`/core:to-issues\`).
- Fix a bug by reproducing it first (\`/core:diagnose\`), and hand work over with \`/core:handoff\`.
- Before committing, sign the change off with \`/core:feature-sign-off\`. Nothing is pushed unsigned.
${SECTION_END}
`

/**
 * The committed hook and CI workflow can't call into the plugin, whose path differs on every
 * machine and which CI doesn't have, so each stack root's commands are baked into them. Each
 * holds a generated block between these markers, rewritten on each run.
 */
const BLOCK_START = '# skrymer-ai:start'
const BLOCK_END = '# skrymer-ai:end'
const HOOKS_DIR = '.githooks'
const HOOK_PATH = join(HOOKS_DIR, 'pre-commit')
const HOOK_LINE = `sh ${HOOK_PATH}`
const WORKFLOW_PATH = join('.github', 'workflows', 'skrymer-ai.yml')
// A release workflow's name ends in .release.yml, which no check workflow's can: a slug holds no dot.
const RELEASE_PATH = join('.github', 'workflows', 'skrymer-ai.release.yml')
// The copy of branch-check.mjs the workflow runs. With no extension and no shebang, no linter or formatter of the project's reads it.
const BRANCH_CHECK_PATH = join('.github', 'skrymer-ai-branch-check')

/**
 * Where the hook and workflow of the project in [projectDir] go. Git runs hooks from the top of the
 * repo and GitHub reads workflows only there, so a project in a folder of its repo puts them at the
 * top: one hook, holding a block per project marked with the project's folder, and a workflow of
 * its own, both workflows running the one copy of the branch check. Each path is relative to [projectDir]; `offset` is the project's folder from the top.
 * Its release tags start with `tagPrefix`: none at the top, else the folder's slug and a slash, so
 * `v*` never matches another project's tags (a filter's `*` matches no slash).
 */
function placement(projectDir) {
  const top = gitIn(projectDir, 'rev-parse', '--show-toplevel')
  // A folder as git and the shell read it, with forward slashes on Windows too.
  const offset = top ? relative(realpathSync(top), realpathSync(projectDir)).split(sep).join('/') : ''
  if (!offset) return { offset, top: projectDir, hook: HOOK_PATH, workflow: WORKFLOW_PATH, release: RELEASE_PATH, branchCheck: BRANCH_CHECK_PATH, tagPrefix: '', start: BLOCK_START, end: BLOCK_END }
  // A name only this folder maps to: `/` becomes `__`, any other unsafe character `_` and its code.
  const slug = offset.replace(/[^A-Za-z0-9/-]/g, (char) => `_${char.charCodeAt(0).toString(16)}`).replaceAll('/', '__')
  return {
    offset,
    top,
    hook: relative(projectDir, join(top, HOOK_PATH)),
    workflow: relative(projectDir, join(top, '.github', 'workflows', `skrymer-ai-${slug}.yml`)),
    branchCheck: relative(projectDir, join(top, BRANCH_CHECK_PATH)),
    release: relative(projectDir, join(top, '.github', 'workflows', `skrymer-ai-${slug}.release.yml`)),
    tagPrefix: `${slug}/`,
    start: `${BLOCK_START} ${offset}`,
    end: `${BLOCK_END} ${offset}`,
  }
}

/** [root], a stack root of the project, as the repo's top sees it. */
const fromTop = (offset, root) => [offset, root].filter(Boolean).join('/')

const HOOK_HEADER = `#!/bin/sh
# The skrymer-ai pre-commit hook: each stack root with staged files runs its lint on what is staged.
# /core:setup rewrites the lines between the skrymer-ai markers; edits outside them are kept.
`

/** The workflow's header, running on pushes to [branch] and pull requests, only for changes under [paths] when given. */
const workflowHeader = (branch, paths) => `# The skrymer-ai checks: one job per stack root, running its check.
# /core:setup rewrites the jobs between the skrymer-ai markers; edits outside them are kept.
name: skrymer-ai

on:
  push:
    branches: [${branch}]${paths ? `\n    paths: [${paths.map(scalar).join(', ')}]` : ''}
  pull_request:${paths ? `\n    paths: [${paths.map(scalar).join(', ')}]` : ''}

# The token reads only; a superseded pull request run is cancelled, and every push to the branch runs.
permissions:
  contents: read

concurrency:
  group: ${scalar("${{ github.workflow_ref }}-${{ github.event_name == 'pull_request' && github.ref || github.sha }}")}
  cancel-in-progress: true

jobs:
`

/**
 * The release workflow's header: a pushed tag of [prefix] and a v builds and publishes, a run by hand
 * only builds (https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).
 */
const releaseHeader = (prefix) => `# The skrymer-ai release: pushing a ${prefix}v tag builds each root's release and attaches it to a GitHub release.
# Run by hand, it builds without publishing. /core:setup rewrites the jobs between the skrymer-ai markers;
# edits outside them are kept.
name: skrymer-ai release

on:
  push:
    tags: [${scalar(`${prefix}v*`)}]
  workflow_dispatch:

# The token reads only; the publish job alone may write, to create the release.
permissions:
  contents: read

# One release of a ref at a time, never cancelled halfway.
concurrency:
  group: ${scalar('${{ github.workflow_ref }}')}
  cancel-in-progress: false

jobs:
`

/**
 * A skill a pack takes from its upstream at the latest, installed by the skills CLI, at an exact
 * version, into the project's `.claude/skills/` (ADR 0015). A skill `skills-lock.json` already
 * lists is restored from the lock, so a clone gets the commit the project committed.
 * `SKRYMER_AI_SKILLS_CLI` names another command to run the CLI with, and
 * `SKRYMER_AI_SKILLS_TIMEOUT_MS` how long an install may take.
 */
const SKILLS_CLI = ['npx', '-y', 'skills@1.10.1']
const SKILLS_LOCK = 'skills-lock.json'
const installedSkill = (skill) => join('.claude', 'skills', skill)
function skillsCli() {
  const override = (process.env.SKRYMER_AI_SKILLS_CLI ?? '').split(/\s+/).filter(Boolean)
  return override.length ? override : SKILLS_CLI
}
const installTimeout = () => Number(process.env.SKRYMER_AI_SKILLS_TIMEOUT_MS) || 120_000

/** A project's own Probity setup, which would judge each write a second time (ADR 0005). */
const PROBITY_PACKAGE = '@nizos/probity'
const PROBITY_CONFIG = /^probity\.config\.[cm]?[jt]s$/
const PROBITY_COMMAND = /\bprobity\b/

/** A problem in the project that stops the run, worded for the person running setup. */
class SetupError extends Error {}

/** A file that exists but cannot be read, as when Claude Code's Bash sandbox hides a protected one. */
class Unreadable extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

/** Directories no stack root sits inside. */
const SKIPPED = new Set(['node_modules', 'build', 'dist', 'target', 'out'])

/** Each available pack's name, directory and default rule fragment. */
async function loadPacks() {
  const packs = []
  for (const name of availablePacks(PLUGIN_ROOT)) {
    const dir = packDir(PLUGIN_ROOT, name)
    packs.push({ name, dir, fragment: await loadPack(dir) })
  }
  return packs
}

/**
 * The step by hand for the architecture ADR at [path] holding [text] when it doesn't record what the
 * architecture is chosen from: a section among RECORDED that is missing, empty or marked not recorded.
 * Null when both are recorded. Headings match in any case, and fenced blocks are skipped.
 */
function unchosen(path, text) {
  const missing = unrecorded(text)
  if (!missing.length) return null
  const what = missing.map((heading) => heading.toLowerCase()).join(' and ')
  return { path, todo: `the ${what} ${missing.length > 1 || missing[0] === 'Quality attributes' ? 'are' : 'is'} not recorded, so the architecture was not chosen for this app. Run /core:architecture to choose it; it amends this ADR.` }
}

/** [roots] as the ADR and the grill name them. */
const namedRoots = (roots) => roots.map((root) => (root ? `\`${root}\`` : 'the project root')).join(', ')

/** The architecture variants [pack] declares among [packs], and its directory. */
function variantsOf(packs, pack) {
  const { dir, fragment } = packs.find(({ name }) => name === pack) ?? {}
  return { home: dir, variants: fragment?.architectures ?? [] }
}

/**
 * The architecture ADR to create, `{ path, content }`, built from the default variant of each stack
 * the project has (`stacks`, each `{ pack, roots }`) with the profile and quality attributes marked
 * not recorded, or null when no stack's pack declares a variant. It takes the next free number in
 * the ADR directory, whose [adrs] are listed.
 */
function architectureAdr(adrs, stacks, packs) {
  const declared = stacks.flatMap(({ pack, roots }) => {
    const { home, variants } = variantsOf(packs, pack)
    const chosen = variants.find((variant) => variant.default)
    return chosen ? [{ pack, roots, home, chosen, rejected: variants.filter((variant) => variant !== chosen) }] : []
  })
  if (!declared.length) return null
  const sections = declared.map(({ roots, home, chosen: { title, doc } }) => {
    const rules = readFileSync(join(home, doc), 'utf8').replaceAll('\r\n', '\n').replace(/^# .*\n+/, '').trim()
    return `## ${title}\n\nRoots: ${namedRoots(roots)}.\n\n${rules}\n`
  })
  const chosen = declared.map(({ pack, chosen: { name } }) => `- ${pack}: \`${name}\`, the pack's default, not chosen from a profile.`)
  const rejected = declared.flatMap(({ pack, rejected }) => rejected.map(({ name }) => `- ${pack}: \`${name}\`: not weighed.`))
  const content = `# Architecture

The structure the code keeps and the direction its dependencies point, one section per stack.
It is the project's to change: edit it here, and setup never rewrites it. Agents build to it, the
sign-off judges a change against it, and architecture tests, where the project runs them,
enforce what they can express.

## App profile

${NOT_RECORDED} Setup wrote each stack pack's default variant without asking what the app does.
Run \`/core:architecture\` to choose the architecture from the app's profile and its quality
attributes; it amends this ADR.

## Quality attributes

${NOT_RECORDED} No non-functional requirement has a target, so the sign-off has none to judge a
change against. \`/core:architecture\` records each with a target, or as not a concern.

## Chosen variants

${chosen.join('\n')}

${sections.join('\n')}
## Rejected variants

${rejected.length ? rejected.join('\n') : '- None: each stack pack declares one variant.'}

## Considered options

- **Leaving the architecture to be inferred from the code.** An agent copies whatever patterns are
  already there, uneven ones included, and a reviewer has no rule to cite.
`
  return { path: nextArchitectureAdr(adrs), content }
}

/**
 * For each root of the listed [stacks] whose pack's `migrations` has a `scaffold`, the files it
 * plans for the root, project-relative, to create when absent, and its steps by hand, pushed to
 * [hand]. The scaffold reads the root (`read`, `files`) and the whole project (`project`).
 */
function migrationScaffolds(projectDir, files, stacks, packs, hand) {
  const planned = {}
  const project = { files, read: readIn(projectDir) }
  for (const { pack, roots } of stacks) {
    const scaffold = packs.find(({ name }) => name === pack)?.fragment.migrations?.scaffold
    if (!scaffold) continue
    for (const root of roots) {
      const done = scaffold({ read: readIn(join(projectDir, root)), files: projectFiles(join(projectDir, root)), project })
      for (const [path, content] of Object.entries(done.files ?? {})) planned[join(root, path)] = content
      hand.push(...rooted(root, done.hand))
    }
  }
  return planned
}

/** The names directly in [root], from the project's [files]. */
const namesIn = (files, root) => files.filter((file) => dirname(file) === (root || '.')).map((file) => basename(file))

/** [steps], each `{ path, todo }` with its path from [root], with their paths from the project. */
const rooted = (root, steps = []) => steps.map(({ path, todo }) => ({ path: join(root, path), todo }))

/** The port [devPort], a pack's, gives for the root [read] reads, or undefined when it can't tell. */
function portOf(devPort, read) {
  try {
    return devPort(read)
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
}

/**
 * For each root of the listed [stacks], the steps by hand its pack's `hand` names, pushed to
 * [hand]. It reads the root (`read`, and `files`, the names directly in it, from the project's
 * [files]) and gets what the merged [config] runs there: `check`, its check commands, and
 * `mutation`, its mutation engine, or null when the sign-off runs no mutation gate. So a step a
 * project's own commands make moot isn't asked for. It gets `documents` too: the OpenAPI documents
 * other roots commit, where their pack's `openapi` says, each a path from the root, for a frontend
 * that generates its client from one (ADR 0040); `verify`, the dev server its walk-through starts, when
 * the config names one, `{ path, run, port }`, `path` being the config's from the root; `devPorts`, where the
 * other roots' dev servers listen, as their packs' `devPort` reads it, each `{ root, port }`; `root`, the
 * root's path from the project's top; and `reformats`, whether Prettier would rewrite a file of the root or
 * one beside it, read up to the project's top. Setup names a step of its own for a root at the top whose
 * format rules, the project's or the pack's, run Prettier on the workflow's files (ADR 0066), which knows
 * whether the project sits in a folder of its repo ([inRepoFolder]), where setup writes the workflows at the repo's top. A file that
 * can't be parsed stops the run, named.
 */
function packHand(projectDir, files, stacks, packs, config, hand, inRepoFolder = false) {
  const mutates = config?.signOff.gates.includes('mutation')
  const committed = stacks.flatMap(({ pack, roots }) => {
    const document = packs.find(({ name }) => name === pack)?.fragment.openapi?.document
    return document ? roots.map((root) => ({ root, path: join(root, document) })).filter(({ path }) => files.includes(path)) : []
  })
  // Where each root's dev server listens, by its pack; one whose package.json doesn't parse is named by its own steps.
  const servers = stacks.flatMap(({ pack, roots }) => {
    const devPort = packs.find(({ name }) => name === pack)?.fragment.devPort
    return devPort ? roots.map((root) => ({ root, port: portOf(devPort, readIn(join(projectDir, root))) })).filter(({ port }) => port !== undefined) : []
  })
  const named = (root, steps) => {
    try {
      hand.push(...rooted(root, steps()))
    } catch (error) {
      if (error instanceof SyntaxError) throw new SetupError(`${join(root, error.message)} Fix it, then run setup again.`)
      throw error
    }
  }
  for (const { pack, roots } of stacks) {
    const steps = packs.find(({ name }) => name === pack)?.fragment.hand
    if (!steps) continue
    for (const root of roots) {
      const at = (entries) => entries?.find((entry) => entry.pack === pack && entry.root === root)
      const check = at(config?.check)?.run ?? []
      const mutation = (mutates && at(config?.mutation)) || null
      const documents = committed.filter((other) => other.root !== root).map(({ path }) => relative(root || '.', path))
      const read = readIn(join(projectDir, root))
      const dev = config?.verify?.find((stack) => stack.root === root && stack.dev)?.dev
      const verify = dev && { path: relative(root || '.', CONFIG_PATH), run: dev.run, port: dev.port }
      const devPorts = servers.filter((other) => other.root !== root).map((other) => ({ root: relative(root || '.', other.root), port: other.port }))
      named(root, () => steps({ read, files: namesIn(files, root), check, mutation, documents, verify, devPorts, root, reformats: reformatsIn(read, root) }))
    }
  }
  const isTop = (root) => ['', '.'].includes(root)
  const atTop = stacks.filter(({ roots }) => roots.some(isTop))
  const formats = config ? config.format.filter(({ root }) => isTop(root)).flatMap(({ groups }) => groups) : atTop.flatMap(({ pack }) => packs.find(({ name }) => name === pack)?.fragment.format ?? [])
  if (atTop.length) named('', () => workflowIgnoreSteps(readIn(projectDir), formats, inRepoFolder))
}

/**
 * For each root of the listed [stacks], the files its pack's `copies` names there, each another pack's
 * file (`{ path, from: { pack, path } }`), by their paths from the project, with that file's content.
 * Setup owns a copy: it writes it, and rewrites it to the release's, so check reports a copy that
 * differs as drift (ADR 0044). Only a pack at core's own version is the release's: one at another
 * version, or not installed beside core, is named by hand, and the copy left as it is, so an older
 * pack never rewrites a newer copy. A copy the pack marks `retired`, saying why, is named by hand for
 * deleting where the project holds it; setup deletes nothing (ADR 0021).
 */
function packCopies(projectDir, files, stacks, packs, hand) {
  const planned = {}
  for (const { pack, roots } of stacks) {
    const copies = packs.find(({ name }) => name === pack)?.fragment.copies
    if (!copies) continue
    for (const root of roots) {
      for (const { path, from, retired } of copies({ read: readIn(join(projectDir, root)), files: namesIn(files, root), root })) {
        const at = join(root, path)
        // Setup writes in the project alone, whatever a pack asks for.
        if (at.startsWith('..')) continue
        const source = packs.find(({ name }) => name === from.pack)
        const version = source && pluginVersion(source.dir)
        if (retired) {
          if (files.includes(at)) hand.push({ path: at, todo: `is the ${from.pack} pack's ${from.path}, which setup copied in, but ${retired}: delete it, and its import.` })
        } else if (!source) {
          hand.push({ path: at, todo: `is the ${from.pack} pack's ${from.path}, which setup copies in, but that pack isn't installed beside core. Install it, then run /core:setup again.` })
        } else if (version !== CORE_VERSION) {
          hand.push({ path: at, todo: `is the ${from.pack} pack's ${from.path}, which setup copies in and keeps at the release's, but ${from.pack} ${version ?? 'of no version'} differs from core ${CORE_VERSION}, so setup left the copy as it is: update the plugins to one release, then run /core:setup again.` })
        } else {
          planned[at] = readFileSync(join(source.dir, from.path), 'utf8')
        }
      }
    }
  }
  return planned
}

/** The version the plugin at [dir] declares in its manifest, or null where it can't be read. */
function pluginVersion(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).version ?? null
  } catch {
    return null
  }
}

/**
 * The architecture variant of [pack], among [packs], that the architecture ADR's [chosen] variants
 * (by pack, or null while the ADR can't be read) choose, else the pack's default; undefined while
 * the ADR can't be read, or chooses one the pack doesn't declare.
 */
function variantOf(packs, pack, chosen) {
  if (!chosen) return undefined
  const variants = packs.find(({ name }) => name === pack)?.fragment.architectures ?? []
  return chosen[pack] ? variants.find(({ name }) => name === chosen[pack]) : variants.find((each) => each.default)
}

/**
 * The steps by hand for each variant the architecture [adr] (`{ path }`, or null) chooses, by its
 * [chosen] variants (see variantOf), that a pack among the listed [stacks] can't run beside it: a
 * desktop shell declares `unsupportedVariants: { 'kotlin-spring': { 'event-driven': why } }`, by
 * the other pack and its variant, saying why. None while the ADR can't be read.
 */
function unsupportedVariants(stacks, packs, chosen, adr) {
  if (!chosen) return []
  return stacks.flatMap(({ pack }) =>
    Object.entries(packs.find(({ name }) => name === pack)?.fragment.unsupportedVariants ?? {}).flatMap(([other, refused]) => {
      const variant = stacks.some((stack) => stack.pack === other) && variantOf(packs, other, chosen)?.name
      if (!variant || !refused[variant]) return []
      return [{ path: adr?.path ?? ADR_DIR, todo: `chooses ${other}'s \`${variant}\` variant, which is unsupported on ${pack} for now: ${refused[variant]}. Choose another with /core:architecture.` }]
    }),
  )
}

/**
 * For each root of the listed [stacks] whose pack declares an architecture test, the starter test
 * of the variant the architecture [adr] (`{ path, text }`, or null) chooses for its pack, by its
 * [chosen] variants (see variantOf), else the pack's default, to create as `{ path, content }`, unless a file anywhere under the root already
 * holds one. A chosen variant the pack doesn't declare is named by hand, and its stack gets none. A root
 * holding another root of its stack gets none, since each test scans its whole build. A test with
 * a dependency waits until one of the project's [files] names it: until then the root gets the step
 * by hand that adds it, since a test that can't compile breaks every other. A `present` with no
 * `contains` counts any file it names, whatever it holds. A file it cannot read goes to
 * [unreadable], and whatever it would decide is left unplanned.
 */
function architectureTests(projectDir, files, stacks, packs, adr, chosen, unreadable) {
  const tests = []
  const hand = []
  // Whether one of [paths] matches [pattern]: true, false, or null when none does but one can't be read.
  const anyContains = (paths, pattern) => {
    let blind = false
    for (const path of paths) {
      try {
        if (pattern.test(read(projectDir, path) ?? '')) return true
      } catch (error) {
        if (!(error instanceof Unreadable)) throw error
        if (!unreadable.some((each) => each.path === path)) unreadable.push({ path, code: error.code })
        blind = true
      }
    }
    return blind ? null : false
  }
  for (const { pack, roots } of stacks) {
    const { dir: home, fragment } = packs.find(({ name }) => name === pack) ?? {}
    if (!fragment?.architectureTest) continue
    const variants = fragment.architectures ?? []
    const variant = variantOf(packs, pack, chosen)
    if (!variant && !chosen[pack]) continue
    const { path, present, dependency, rules } = fragment.architectureTest
    const under = (root) => files.flatMap((file) => {
      const rel = relative(join(projectDir, root), join(projectDir, file))
      return rel.startsWith('..') ? [] : [rel]
    })
    const outer = (root) => roots.some((other) => other !== root && !relative(join(projectDir, root), join(projectDir, other)).startsWith('..'))
    // A pack whose test needs nothing installed, such as a config a pinned tool reads, has no dependency to wait for.
    const named = dependency ? anyContains(files.filter((file) => dependency.files.test(file)), dependency.contains) : true
    for (const root of roots.filter((root) => !outer(root))) {
      const inRoot = under(root)
      const candidates = inRoot.filter((file) => present.files.test(file))
      // The tests of the pack's other rules, each a file of its own, so a root with an architecture test already gets them too.
      const existing = present.contains && candidates.find((file) => anyContains([join(root, file)], present.contains))
      for (const rule of (named && rules?.(inRoot, existing)) || []) {
        if (anyContains(candidates.map((file) => join(root, file)), rule.present) !== false) continue
        tests.push({ path: join(root, rule.path), content: rule.content })
        if (existing && rule.todo) hand.push({ path: join(root, rule.path), todo: rule.todo })
      }
      const has = present.contains ? anyContains(candidates.map((file) => join(root, file)), present.contains) : candidates.length > 0
      if (has) {
        // An unedited starter of another variant than the ADR chooses was written before the choice.
        let written = null
        try {
          written = read(projectDir, join(root, path))
        } catch (error) {
          if (!(error instanceof Unreadable)) throw error
        }
        const stale = variant && variants.find((other) => other !== variant && readFileSync(join(home, other.template), 'utf8') === written)
        if (stale) hand.push({ path: join(root, path), todo: `is the \`${stale.name}\` starter test, but the architecture ADR chooses \`${variant.name}\`. Delete it and run /core:setup again to write the \`${variant.name}\` one.` })
      }
      if (has !== false || named === null) continue
      if (!variant) {
        const declared = variants.map(({ name }) => `\`${name}\``).join(', ')
        hand.push({ path: adr.path, todo: `chooses \`${chosen[pack]}\` for ${pack}, which the pack doesn\u2019t declare (it declares ${declared}). Name one of them, or run /core:architecture again.` })
        break
      }
      if (named) tests.push({ path: join(root, path), content: readFileSync(join(home, variant.template), 'utf8') })
      else hand.push({ path: join(root, dependency.build.find((file) => inRoot.includes(file)) ?? dependency.build[0]), todo: dependency.todo })
    }
  }
  return { tests, hand }
}

/**
 * The names compose reads a base file and its local override under, preferred first
 * (https://docs.docker.com/compose/intro/compose-application-model/#the-compose-file). Setup writes
 * the first of each, and neither once the project has either, at the repo's top or in its own folder:
 * a base and an override that name different services break `docker compose up`.
 */
const COMPOSE_BASES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']
const COMPOSE_OVERRIDES = ['compose.override.yaml', 'compose.override.yml', 'docker-compose.override.yaml', 'docker-compose.override.yml']

/**
 * The values a build argument a pack declares can carry, by kind, as compose and the generated CI
 * step pass them: the commit is the environment's GIT_COMMIT in compose, else unknown, and the
 * commit a CI run checked out.
 */
const BUILD_ARGS = { commit: { compose: (name) => `\${${name}:-unknown}`, ci: '$GITHUB_SHA' } }

/**
 * The value compose passes a build context a pack declares: the path its [env] variable names, which
 * a CI job sets, else none, so the Dockerfile's own stage stands in, empty, as in a plain local build.
 */
const contextFrom = (env) => `\${${env}:-}`

/** What every compose file setup writes says, so a later run knows it as setup's. */
const COMPOSE_OWNED = '/core:setup writes this file when it is absent'

/** The production overlay setup writes beside the base file, applied with -f. */
const COMPOSE_PROD = 'compose.prod.yaml'

const COMPOSE_PROD_HEADER = `# Production on a single host, applied over compose.yaml with -f and without the local override:
#   docker compose -f compose.yaml -f compose.prod.yaml up -d
# Each app runs the image its *_IMAGE variable names, which the project's pipeline builds, passing
# --build-arg GIT_COMMIT so the image reports its commit, and pushes (the skrymer-ai workflow only
# builds it, to catch a broken Dockerfile); none is built on the host. Every secret comes from the
# environment or an env file (--env-file), never committed, and compose stops when one is unset.
# Only the app's port is published.
# /core:setup writes this file when it is absent, and never rewrites it.
services:
`

const COMPOSE_BASE_HEADER = `# The app and the services it needs. compose.override.yaml adds what only local runs need;
# /core:setup writes this file when it is absent, and never rewrites it.
services:
`
const COMPOSE_OVERRIDE_HEADER = `# Local runs only: docker compose up merges this file over compose.yaml by default.
# /core:setup writes this file when it is absent, and never rewrites it.
services:
`

/**
 * The container files for each root of the listed [stacks] whose pack declares a `container`, as
 * path to content: its Dockerfile and .dockerignore in the root, and at the repo's top (from
 * [place]) the base compose file building each root's image beside the dependency services its
 * build selects, and the local override publishing each port with the dev credentials. Each root is
 * a service named for its folder, or the pack's service name at the top, numbered when the name is
 * taken; it gets each dependency's connection settings and waits until it is healthy. Roots
 * selecting one dependency share its service, and each port gets the next free host port. Each file
 * is written only when absent, and the compose files only while the project has no compose file;
 * for one it has, a dependency it doesn't run goes to [hand]. A root whose pack `declines` it, as
 * one the image can't run, gets the pack's step by hand instead. Returns the `files`, and each
 * app's image, `{ pack, root, dockerfile }` with its root from the repo's top, for its CI job to build.
 * A root's toolchain comes from [chainAt], its dev profile from [profileAt], the plan's one per
 * root, and its pack's architecture variant from [variantOf]: the dependencies a variant `dev`
 * `needs` run from day one, as if the build named them, and its `tools` are local-only services
 * behind a compose profile in the override, or a step by hand in an override of the project's own.
 * Returns the `tools` too, each with its URL, for the justfile's recipes. What a root needs by hand
 * goes to [hand], and what the plan only suggests to [suggested].
 * A dependency marked `embedded` runs inside the app or as its child, as SQLite and a desktop app's
 * PostgreSQL do, so it brings no service and the app neither connects to nor waits for one; listed
 * before the server it shares a driver with, it claims the app's one relational database first. A root [containerlessAt] says runs in no container, as
 * a desktop app's do, gets no Dockerfile, no .dockerignore, no `files` entry marked `image` (an nginx
 * config), no compose service and no image for CI to build, and its pack sees it need no service;
 * what compose would have run for it, each dependency and each of its variant's dev tools, goes to
 * [hand]. Its other files, such as its runtime defaults, are still written. A project with no root
 * that runs in a container gets no compose file, monitoring file or production overlay.
 */
function containers(projectDir, stacks, packs, place, { hand, suggested }, chainAt, profileAt, variantOf, containerlessAt = () => false) {
  const files = {}
  const images = []
  const apps = []
  const dependencies = new Map()
  const tools = new Map()
  // Every host port taken so far, whatever port it was asked from, so no two services share one.
  const taken = new Set()
  const hostPort = (port) => {
    let host = port
    while (taken.has(host)) host++
    taken.add(host)
    return host
  }
  const own = ownCompose(projectDir, place)
  const compose = composeFiles(own, place)
  for (const { pack, roots } of stacks) {
    const { fragment } = packs.find(({ name }) => name === pack) ?? {}
    const container = fragment?.container
    if (!container) continue
    for (const root of roots) {
      const read = readIn(join(projectDir, root))
      const inRoot = projectFiles(join(projectDir, root))
      const build = inRoot.filter((file) => container.build?.test(file)).map((file) => read(file) ?? '').join('\n')
      const { name, port } = container.service
      const wanted = root ? root.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') : name
      let unique = wanted
      for (let n = 2; apps.some((app) => app.name === unique); n++) unique = `${wanted}-${n}`
      const chain = chainAt(fragment.toolchain, root)
      const containerless = containerlessAt(root)
      // Why the image can't run the root is moot where no image is built.
      const declined = !containerless && container.declines?.(read, { root: fromTop(place.offset, root), lockfile: chain?.lockfile })
      if (declined) {
        hand.push({ path: join(root, declined.path), todo: declined.todo })
        continue
      }
      // A root that runs brings its dependencies and its variant's tools; one the image can't run brings none.
      const variant = variantOf(pack)
      const named = (container.dependencies ?? []).filter(({ name, marker }) => marker.test(build) || variant?.dev?.needs?.includes(name))
      // One relational database per app: the first named, which may be one the app runs embedded,
      // such as a PostgreSQL it starts on PostgreSQL's driver; an embedded one brings no service.
      const selected = named.filter((need) => !need.relational || need === named.find((each) => each.relational)).filter(({ embedded }) => !embedded)
      // A root in no container has no compose to run its services and tools, so it is told what it goes without.
      if (containerless) {
        const without = [...selected.map(({ name }) => `${name} must run embedded in the app, or be provided by hand`), ...(variant?.dev?.tools ?? []).map(({ title }) => `the ${variant.name} variant's ${title} is not run: run it by hand if you want it`)]
        hand.push(...without.map((todo) => ({ path: root || '.', todo: `the project runs in no container, so ${todo}.` })))
      }
      const needs = containerless ? [] : selected
      // A tool runs behind a compose profile, so a root with no compose service has none.
      if (!containerless) for (const tool of variant?.dev?.tools ?? []) if (!tools.has(tool.name)) tools.set(tool.name, tool)
      for (const need of needs) if (!dependencies.has(need.name)) dependencies.set(need.name, need)
      const toolchain = chain && { manager: chain.manager, major: chain.major, node: nodeMajor(place.top, chain.nodeFile) }
      // A second stack in the same root gets a Dockerfile of its own, which Docker pairs with its own .dockerignore.
      const dockerfile = apps.some((app) => app.root === root) ? `Dockerfile.${unique}` : 'Dockerfile'
      apps.push({ pack, name: unique, root, context: fromTop(place.offset, root) || '.', port, host: containerless ? undefined : hostPort(port), needs, service: container.service, container, read, inRoot, toolchain, dockerfile, profile: profileAt(fragment, root), variant, containerless })
    }
  }
  if (!apps.length) return { files, images, tools: [] }
  // An app takes the next number when a dependency or monitoring service has its name.
  const reserved = (name) => dependencies.has(name) || MONITORING_SERVICES.includes(name)
  for (const app of apps.filter(({ name }) => reserved(name))) {
    let n = 2
    while (reserved(`${app.name}-${n}`) || apps.some(({ name }) => name === `${app.name}-${n}`)) n++
    app.name = `${app.name}-${n}`
  }
  // The apps an app's service waits for and reaches: those that provide what it is the upstream of, such as a frontend's API.
  const upstreams = ({ service }) => apps.filter((other) => !other.containerless && service.upstream && other.service.provides === service.upstream)
  // Each pack's build files across the project, read once per pack.
  const projectBuild = new Map()
  for (const app of apps) {
    const { pack, root, container, read, inRoot, needs, toolchain, dockerfile, profile, variant, containerless } = app
    if (!containerless) {
      try {
        files[join(root, dockerfile)] = container.dockerfile(read, needs, { ...toolchain, files: inRoot, variant })
      } catch (error) {
        if (error instanceof SyntaxError) throw new SetupError(`${join(root, error.message)} Fix it, then run setup again.`)
        throw error
      }
      files[join(root, dockerfile === 'Dockerfile' ? '.dockerignore' : `${dockerfile}.dockerignore`)] = container.dockerignore
      // A build argument goes only to a Dockerfile that takes it: setup's, or the project's own with its ARG.
      const text = read(dockerfile) ?? files[join(root, dockerfile)]
      app.buildArgs = Object.entries(app.service.buildArgs ?? {}).filter(([name]) => new RegExp(`^ARG\\s+${name}\\b`, 'm').test(text))
      // A build context goes only to a Dockerfile with the stage it stands in for; the project's own without one, building as the context's `used` says, is told to add it.
      const staged = ([stage]) => new RegExp(`^FROM\\s+(?:--\\S+\\s+)*\\S+\\s+AS\\s+${stage}\\s*$`, 'im').test(text)
      app.buildContexts = Object.entries(app.service.buildContexts ?? {}).filter(staged)
      for (const [, { todo, used }] of Object.entries(app.service.buildContexts ?? {}).filter((context) => !staged(context))) if (used.test(text)) hand.push({ path: join(root, dockerfile), todo })
      images.push({ pack, root: fromTop(place.offset, root), dockerfile, buildArgs: app.buildArgs, buildContexts: app.buildContexts })
    }
    const fromRoot = (containerless ? [] : compose).map((file) => relative(join(projectDir, root), file).split(sep).join('/'))
    const apis = upstreams(app).map(({ name, port }) => ({ name, port }))
    if (!projectBuild.has(container)) projectBuild.set(container, projectFiles(projectDir).filter((file) => container.build?.test(file)).map((file) => readIn(projectDir)(file) ?? '').join('\n'))
    // A file the root has is judged by each of its checks, a `present` with its `todo` or each of its `checks`.
    for (const { path, content, present, todo, checks = [], image } of container.files?.({ needs, compose: fromRoot, own: Boolean(own), read, apis, profile, files: inRoot, variant }) ?? []) {
      if (image && containerless) continue
      const before = read(path)
      if (before === null) files[join(root, path)] = content
      else for (const check of [...(present ? [{ present, todo }] : []), ...checks]) if (!check.present.test(before)) hand.push({ path: join(root, path), todo: check.todo })
    }
    hand.push(...rooted(root, container.hand?.({ project: projectBuild.get(container), files: inRoot, read, needs, variant })))
    suggested.push(...rooted(root, container.suggest?.({ project: projectBuild.get(container), files: inRoot, read, variant })))
  }
  // Compose runs only the apps in containers.
  const running = apps.filter(({ containerless }) => !containerless)
  if (!running.length) return { files, images, tools: [] }
  // Each tool's host port is taken after the apps', so it moves past an app's rather than an app past it.
  const local = [...tools.values()].map((tool) => ({ ...tool, url: `http://localhost:${hostPort(tool.host)}` }))
  const at = (name) => relative(projectDir, join(place.top, name))
  const observed = running.filter(({ service }) => service.metrics)
  // The monitoring files and the production overlay go with compose files setup writes now, or wrote before (its header says so).
  const setups = own && dirname(own) === place.top && readIn(place.top)(basename(own))?.includes(COMPOSE_OWNED)
  if (observed.length && (!own || setups)) for (const [path, content] of Object.entries(monitoringFiles(observed))) files[at(path)] = content
  // Over a base setup wrote before, only the services that base defines.
  let overlay
  if (!own || setups) {
    const defined = own ? new Set([...(readIn(place.top)(basename(own)) ?? '').matchAll(/^ {2}([\w.-]+):\s*$/gm)].map(([, name]) => name)) : null
    overlay = productionOverlay(running, [...dependencies.values()], observed.length > 0, upstreams, defined)
  }
  if (own) {
    if (overlay) files[at(COMPOSE_PROD)] = overlay
    hand.push(...unrun(own, relative(projectDir, own), running, local))
    hand.push(...unprofiled(own, running, projectDir))
    hand.push(...untooled(own, local, projectDir))
    hand.push(...uncontexted(own, relative(projectDir, own), running, projectDir))
    hand.push(...publishedManagement(own, observed, projectDir))
    return { files, images, tools: local }
  }
  const some = (entries) => Object.fromEntries(entries.filter(([, value]) => Object.keys(value).length))
  const services = {}
  const overrides = {}
  const volumes = {}
  for (const app of running) {
    const { name, context, port, host, needs, service, dockerfile, buildArgs, buildContexts } = app
    const environment = Object.assign({}, service.environment, ...needs.map((need) => need.connection))
    const healthy = Object.fromEntries([
      ...needs.map((need) => [need.name, { condition: 'service_healthy' }]),
      ...upstreams(app).map((other) => [other.name, { condition: other.service.healthcheck ? 'service_healthy' : 'service_started' }]),
    ])
    services[name] = {
      build: {
        context,
        ...(dockerfile !== 'Dockerfile' && { dockerfile }),
        ...(buildArgs.length && { args: Object.fromEntries(buildArgs.map(([name, kind]) => [name, BUILD_ARGS[kind].compose(name)])) }),
        ...(buildContexts.length && { additional_contexts: Object.fromEntries(buildContexts.map(([stage, { env }]) => [stage, contextFrom(env)])) }),
      },
      ...some([['environment', environment], ['depends_on', healthy], ['healthcheck', service.healthcheck ?? {}]]),
      ...(service.stopGracePeriod && { stop_grace_period: service.stopGracePeriod }),
    }
    // Published on the loopback only: a port Docker publishes on every interface skips the host's firewall (https://docs.docker.com/engine/network/port-publishing/).
    const localEnvironment = Object.assign({}, ...needs.map((need) => need.local.connection), app.profile?.environment)
    overrides[name] = { ports: [`127.0.0.1:${host}:${port}`], ...some([['environment', localEnvironment]]) }
  }
  for (const { name, image, environment, healthcheck, volume, local: dev } of dependencies.values()) {
    services[name] = { image, ...some([['environment', environment]]), healthcheck, volumes: [`${name}-data:${volume}`] }
    volumes[`${name}-data`] = {}
    overrides[name] = { ports: [`127.0.0.1:${hostPort(dev.port)}:${dev.port}`], ...some([['environment', dev.environment]]) }
  }
  if (observed.length) {
    services.prometheus = PROMETHEUS
    services.grafana = GRAFANA
    volumes['prometheus-data'] = {}
    volumes['grafana-data'] = {}
    overrides.prometheus = { ports: [`127.0.0.1:${hostPort(9090)}:9090`] }
    overrides.grafana = { ports: [`127.0.0.1:${hostPort(3000)}:3000`], environment: GRAFANA_LOCAL }
  }
  // A tool runs only under its compose profile, so `docker compose up` and Spring Boot's Docker Compose support leave it off (https://docs.docker.com/compose/how-tos/profiles/).
  for (const { name, image, profile, port, url, environment, after } of local) {
    overrides[name] = { image, profiles: [profile], ports: [`127.0.0.1:${new URL(url).port}:${port}`], ...some([['environment', environment]]), ...(after && { depends_on: { [after]: { condition: 'service_healthy' } } }) }
  }
  files[at(COMPOSE_BASES[0])] = COMPOSE_BASE_HEADER + yaml({ services, ...some([['volumes', volumes]]) }).slice(1).join('\n') + '\n'
  files[at(COMPOSE_OVERRIDES[0])] = COMPOSE_OVERRIDE_HEADER + yaml({ services: overrides }).slice(1).join('\n') + '\n'
  files[at(COMPOSE_PROD)] = overlay
  return { files, images, tools: local }
}

/**
 * The tools mise installs for the root at [root], from the project at [projectDir], of the pack
 * whose fragment is [fragment] and toolchain [chain]: its pack's, then its toolchain's, each
 * `{ name, version, pin }` with `pin` naming its file from the project. A pack's pin is in its
 * root, a toolchain's from the repo's top ([place]).
 */
function rootTools(projectDir, place, fragment, root, chain) {
  const fromProject = (file) => relative(projectDir, join(place.top, file))
  const own = (fragment?.tools?.(readIn(join(projectDir, root))) ?? []).map((tool) => (tool.pin ? { ...tool, pin: { ...tool.pin, file: join(root, tool.pin.file) } } : tool))
  const chained = (chain?.tools() ?? []).map((tool) => (tool.pin ? { ...tool, pin: { ...tool.pin, file: fromProject(tool.pin.file) } } : tool))
  return [...own, ...chained]
}

/** The mise config in [dir], under the first name mise reads that it holds, or undefined. */
const miseConfigIn = (dir) => MISE_CONFIGS.find((name) => existsSync(join(dir, name)))

/**
 * The dev loop at the repo's top (from [place], ADR 0026): the mise config and the justfile the
 * project keeps or gets, as paths from [projectDir], and the `targets` writing each it lacks. The
 * mise config pins each tool the listed [stacks]' packs and each root's toolchain ([chainAt]) name,
 * the first exact pin winning, else the first root's default; a root below the top whose pins it
 * doesn't hold, with no mise config of its own between, gets a mise.toml pinning them. Once the
 * project has a mise config, each root is judged against the configs mise resolves for it, each
 * disagreement going to [hand]. The justfile runs the app in compose
 * when the top has a compose file or gets one ([containerFiles]), each root whose pack has a `dev`
 * command from source, its doc read from the project's [files], and each root's check from the
 * [config], and a recipe opening each of the variants' [tools], which a justfile of the project's
 * own lacking it gets as a step by hand. A [containerless] project, none of whose roots runs in a
 * container, runs nothing in compose: its justfile brings the app up by running every root's dev
 * command at once. Neither is written while
 * no stack names a tool.
 */
function devLoop(projectDir, files, stacks, packs, config, place, containerFiles, hand, chainAt, profileAt, tools = [], containerless = false) {
  const at = (name) => relative(projectDir, join(place.top, name))
  const roots = []
  const devs = []
  const extras = []
  const taken = new Set(['default', 'up', 'check', 'reset', ...tools.map(({ recipe }) => recipe.name)])
  for (const { pack, roots: paths } of stacks) {
    const fragment = packs.find(({ name }) => name === pack)?.fragment
    if (!fragment) continue
    for (const root of paths) {
      const top = fromTop(place.offset, root)
      const chain = chainAt(fragment.toolchain, root)
      roots.push({ root, dir: join(projectDir, root), tools: rootTools(projectDir, place, fragment, root, chain) })
      if (fragment.dev) {
        const name = recipeName(top, pack, taken)
        // The root runs under its dev profile's environment, as assignments before its command.
        const profile = profileAt(fragment, root)
        const command = devCommand(profile?.environment ?? {}, chain ? chain.command(fragment.dev.run) : fragment.dev.run)
        devs.push({ name, doc: fragment.dev.doc({ name, files, read: readIn(projectDir) }), dir: top, command, seeds: Boolean(profile?.seeds) })
        // A further recipe, such as a desktop shell's built app, is named after the root's and left out of up.
        for (const more of fragment.dev.recipes ?? []) {
          const named = recipeName(`${name}-${more.name}`, pack, taken)
          extras.push({ name: named, doc: more.doc, dir: top, command: devCommand(profile?.environment ?? {}, chain ? chain.command(more.run) : more.run) })
        }
      }
    }
  }
  const pinned = roots.flatMap((root) => root.tools)
  if (!pinned.length) return { targets: {} }
  const targets = {}
  const ownMise = miseConfigIn(place.top)
  const mise = at(ownMise ?? MISE_CONFIGS[0])
  // The folders from [dir] up to the top, nearest first.
  const upward = (dir) => (dir === place.top || dirname(dir) === dir ? [place.top] : [dir, ...upward(dirname(dir))])
  targets[mise] = (before) => {
    if (before === null) return miseToml(pinned)
    const found = new Map()
    for (const { root, dir, tools: own } of roots) {
      const configs = upward(dir).flatMap((folder) => {
        if (folder === place.top) return [{ path: mise, text: before }]
        const name = miseConfigIn(folder)
        const text = name && readIn(folder)(name)
        return text == null ? [] : [{ path: relative(projectDir, join(folder, name)), text }]
      })
      for (const todo of rootDisagreements({ root, nested: dir !== place.top, tools: own, configs })) found.set(`${todo.path}\0${todo.todo}`, todo)
    }
    hand.push(...found.values())
    return before
  }
  if (!ownMise) {
    // Roots sharing a folder share its config; one under a mise config of its own keeps that.
    const folders = Map.groupBy(roots.filter(({ dir }) => dir !== place.top), ({ dir }) => dir)
    for (const [dir, here] of folders) {
      if (upward(dir).some((folder) => folder !== place.top && miseConfigIn(folder))) continue
      const content = rootMiseToml(here.flatMap((root) => root.tools), pinned)
      if (content) targets[relative(projectDir, join(dir, MISE_CONFIGS[0]))] = (before) => before ?? content
    }
  }
  const ownJust = justfileIn(place.top)
  const just = at(ownJust ?? JUSTFILES[0])
  if (!ownJust) {
    const compose = containerless ? undefined : COMPOSE_BASES.find((name) => existsSync(join(place.top, name)) || containerFiles[at(name)])
    const checks = (config?.check ?? []).flatMap(({ root, run }) => run.map((command) => ({ dir: fromTop(place.offset, root), command: words(command) })))
    targets[just] = (before) => before ?? justfile({ compose, devs, extras, tools: tools.map(toolRecipe), checks, seeded: devs.some(({ seeds }) => seeds), parallel: containerless })
  } else {
    const text = readIn(place.top)(ownJust) ?? ''
    for (const tool of tools.map(toolRecipe)) {
      if (!new RegExp(`^${tool.name}\\b[^\\n]*:`, 'm').test(text)) hand.push({ path: just, todo: `add the ${tool.name} recipe, which opens ${tool.title}: ${tool.lines.join(', then ')}.` })
    }
    // A pack's further recipe, such as a desktop shell's built app, is named too, as the project's own justfile is never rewritten.
    for (const extra of extras) {
      if (!new RegExp(`^${escapeRegex(extra.name)}\\b[^\\n]*:`, 'm').test(text)) hand.push({ path: just, todo: `add the ${extra.name} recipe ("${extra.doc}"): ${extra.dir ? `cd ${extra.dir} && ` : ''}${extra.command}.` })
    }
  }
  return { mise, just, targets }
}

/** The just recipe that starts a local [tool] under its compose profile and prints where it opens. */
const toolRecipe = ({ name, title, profile, url, recipe }) => ({
  name: recipe.name,
  title,
  doc: `${recipe.doc}, ${title}, at ${url}`,
  lines: [`docker compose --profile ${profile} up -d ${name}`, `@echo "${title}: ${url}"`],
})

/** [name] as an environment variable's name: upper case, with anything but letters and digits as `_`, and never a leading digit, which compose's interpolation refuses. */
const envName = (name) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^(?=\d)/, 'APP_')

/** A reference to the environment variable [name] that stops compose, saying why, while it is unset. */
const required = (name, why) => `\${${name}:?set ${name}, ${why}}`

/**
 * The production overlay for the [apps] and [dependencies], with the monitoring stack when
 * [monitored], limited to the services a base setup wrote before defines ([defined]) when there is
 * one: each app runs the image its `<NAME>_IMAGE` variable names, never one built on the host;
 * every service restarts
 * unless stopped and has its limits (https://docs.docker.com/reference/compose-file/deploy/#resources);
 * every dev credential is read from the dependency's `secret` variable instead; and only the app's
 * port is published, on every interface at the host port its `<NAME>_PORT` variable names (by
 * default its own port, the next free one when another published app has it): each app but those
 * another reaches through its first upstream, as a frontend's server proxies to one backend.
 */
function productionOverlay(apps, dependencies, monitored, upstreams, defined) {
  const run = (limits) => ({ restart: 'unless-stopped', deploy: { resources: { limits } } })
  const proxied = new Set(apps.flatMap((app) => upstreams(app).slice(0, 1).map(({ name }) => name)))
  const secrets = (need, keys) => Object.fromEntries(Object.keys(keys).map((key) => [key, required(need.secret, `the ${need.name} password`)]))
  const services = {}
  const hosts = {}
  for (const { name, port, needs, service } of apps) {
    const host = proxied.has(name) ? null : (hosts[port] = (hosts[port] ?? port - 1) + 1)
    const environment = Object.assign({}, ...needs.filter((need) => need.secret).map((need) => secrets(need, need.local.connection)))
    services[name] = {
      image: required(`${envName(name)}_IMAGE`, 'the image CI built'),
      build: RESET,
      ...run(service.limits ?? { cpus: '1.0', memory: '512m' }),
      ...(Object.keys(environment).length && { environment }),
      ...(!proxied.has(name) && { ports: [`\${${envName(name)}_PORT:-${host}}:${port}`] }),
    }
  }
  for (const need of dependencies) {
    services[need.name] = { ...run(need.limits ?? { cpus: '0.5', memory: '512m' }), ...(need.prod ?? {}), ...(need.secret && { environment: secrets(need, need.local.environment) }) }
  }
  if (monitored) {
    services.prometheus = run(MONITORING_LIMITS.prometheus)
    services.grafana = { ...run(MONITORING_LIMITS.grafana), environment: { GF_SECURITY_ADMIN_PASSWORD: required('GF_SECURITY_ADMIN_PASSWORD', "Grafana's admin password") } }
  }
  const kept = defined ? Object.fromEntries(Object.entries(services).filter(([name]) => defined.has(name))) : services
  return COMPOSE_PROD_HEADER + yaml({ services: kept }).slice(1).join('\n') + '\n'
}

/**
 * The Node major the toolchain's [file] (from the repo's [top]) pins: a version file's first number,
 * or a package.json's volta pin; undefined when there is none, or it names no number (`lts/*`).
 */
const nodeMajor = (top, file) => (file ? /^(\d+)/.exec(nodeVersion(top, file) ?? '')?.[1] : undefined)

/**
 * The monitoring stack compose runs once an app exposes metrics: Prometheus scraping each such app,
 * and Grafana provisioned with Prometheus and the packs' dashboards
 * (https://grafana.com/docs/grafana/latest/administration/provisioning/). Its files live under
 * `monitoring/` at the repo's top, which the compose files mount. Both images ship wget, which
 * their health checks use.
 */
const MONITORING = 'monitoring'
const MONITORING_SERVICES = ['prometheus', 'grafana']
const PROMETHEUS = {
  image: 'prom/prometheus:v3.16.0',
  volumes: [`./${MONITORING}/prometheus.yml:/etc/prometheus/prometheus.yml:ro`, 'prometheus-data:/prometheus'],
  healthcheck: { test: ['CMD-SHELL', 'wget -q --spider http://127.0.0.1:9090/-/ready || exit 1'], interval: '10s', timeout: '5s', retries: 6, start_period: '10s' },
}
const GRAFANA = {
  image: 'grafana/grafana:13.3.2',
  volumes: [`./${MONITORING}/grafana/provisioning:/etc/grafana/provisioning:ro`, `./${MONITORING}/grafana/dashboards:/var/lib/grafana/dashboards:ro`, 'grafana-data:/var/lib/grafana'],
  depends_on: { prometheus: { condition: 'service_healthy' } },
  healthcheck: { test: ['CMD-SHELL', 'wget -q --spider http://127.0.0.1:3000/api/health || exit 1'], interval: '10s', timeout: '5s', retries: 6, start_period: '20s' },
}
/** Local runs only: a dev login, and anonymous viewers so the dashboard opens without one. The production overlay requires its own password from the environment. */
const GRAFANA_LOCAL = { GF_SECURITY_ADMIN_PASSWORD: 'admin', GF_AUTH_ANONYMOUS_ENABLED: 'true', GF_AUTH_ANONYMOUS_ORG_ROLE: 'Viewer' }
/** The monitoring services' production ceilings. */
const MONITORING_LIMITS = { prometheus: { cpus: '0.5', memory: '512m' }, grafana: { cpus: '0.5', memory: '512m' } }

const MONITORING_HEADER = '# /core:setup writes this file when it is absent, and never rewrites it.\n'

/** The monitoring files for the [apps] that expose metrics, as path from the repo's top to content. */
function monitoringFiles(apps) {
  const jobs = apps.map(({ name, service: { metrics } }) => ({ job_name: name, metrics_path: metrics.path, static_configs: [{ targets: [`${name}:${metrics.port}`] }] }))
  const scrape = `# Prometheus scrapes each app's management port, which compose never publishes.\n${MONITORING_HEADER}${yaml({ global: { scrape_interval: '15s' } }).join('\n')}\nscrape_configs:\n${jobs.map(jobLinesYaml).join('')}`
  const datasource = `${MONITORING_HEADER}apiVersion: 1\ndatasources:\n  - name: Prometheus\n    type: prometheus\n    uid: prometheus\n    url: "http://prometheus:9090"\n    isDefault: true\n    access: proxy\n`
  const provider = `${MONITORING_HEADER}apiVersion: 1\nproviders:\n  - name: skrymer-ai\n    type: file\n    options:\n      path: /var/lib/grafana/dashboards\n`
  const dashboards = new Map(apps.flatMap(({ service: { metrics } }) => metrics.dashboards ?? []).map(({ name, content }) => [name, content]))
  return {
    [`${MONITORING}/prometheus.yml`]: scrape,
    [`${MONITORING}/grafana/provisioning/datasources/prometheus.yaml`]: datasource,
    [`${MONITORING}/grafana/provisioning/dashboards/dashboards.yaml`]: provider,
    ...Object.fromEntries([...dashboards].map(([name, content]) => [`${MONITORING}/grafana/dashboards/${name}`, content])),
  }
}

/** A scrape job as list-item YAML under `scrape_configs`. */
const jobLinesYaml = ({ job_name, metrics_path, static_configs: [{ targets }] }) =>
  `  - job_name: ${scalar(job_name)}\n    metrics_path: ${metrics_path}\n    static_configs:\n      - targets:\n${targets.map((target) => `          - ${JSON.stringify(target)}\n`).join('')}`

/** The project's own compose file, at the repo's top or in its folder, or undefined. */
const ownCompose = (projectDir, place) => [place.top, projectDir].flatMap((dir) => [...COMPOSE_BASES, ...COMPOSE_OVERRIDES].map((name) => join(dir, name))).find((file) => existsSync(file))

/**
 * The compose files `docker compose up` reads, as absolute paths: beside the project's [own] compose
 * file, its base file and any override, or none when it has only an override; else the two setup
 * writes at the repo's top.
 */
function composeFiles(own, place) {
  if (!own) return [join(place.top, COMPOSE_BASES[0]), join(place.top, COMPOSE_OVERRIDES[0])]
  const [base, override] = [COMPOSE_BASES, COMPOSE_OVERRIDES].map((names) => names.map((name) => join(dirname(own), name)).find((file) => existsSync(file)))
  return base ? [base, override].filter(Boolean) : []
}

/**
 * For each dependency an app among [apps] needs that the project's own compose [file], named [path], runs
 * neither as a service nor from an image its `aliases` name, the step by hand that adds it. A service
 * or image of one of the [tools], such as a topic UI named for its broker, runs no dependency.
 */
function unrun(file, path, apps, tools = []) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const keys = [...text.matchAll(/^ {2}([\w.-]+):/gm)].map(([, key]) => key).filter((key) => !tools.some(({ name }) => name === key))
  const images = [...text.matchAll(/^\s+image:\s*(.+)$/gm)].map(([, image]) => image).filter((image) => !tools.some(({ aliases }) => aliases.test(image.toLowerCase())))
  const runs = ({ aliases }) => [...keys, ...images].some((each) => aliases.test(each.toLowerCase()))
  return apps.flatMap(({ root, needs }) =>
    needs.filter((need) => !runs(need)).map(({ name, image }) => {
      const who = root || 'the project root'
      return { path, todo: `${who}'s build names ${name}, which this file doesn't run. Add a ${name} service (image ${image}), with a health check and a named volume, and the settings that connect ${who} to it.` }
    })
  )
}

/**
 * A step by hand for each build context an app's image takes that the service of the project's [own]
 * compose file at [path] building the app's root doesn't name, since setup doesn't write that file
 * for it, so a compose build in CI gets it too. A file with no service built from the root gets none.
 */
function uncontexted(own, path, apps, projectDir) {
  let text
  try {
    text = readFileSync(own, 'utf8')
  } catch {
    return []
  }
  const services = serviceBlocks(text)
  const building = (root) => {
    const context = (relative(dirname(own), join(projectDir, root)).split(sep).join('/') || '.').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const at = new RegExp(`(?:\\bbuild|\\bcontext):\\s*["']?(?:\\./)?${context}/?["']?\\s*(?:[,}]|$)`, 'm')
    return services.find(({ body }) => at.test(body))
  }
  return apps.flatMap(({ root, buildContexts = [] }) => {
    const service = building(root)
    if (!service) return []
    return buildContexts
      .filter(([stage]) => !new RegExp(`["'\\s{\\[]${stage}["']?\\s*[:=]`).test(service.body))
      .map(([stage, { env }]) => ({ path, todo: `add \`additional_contexts: { ${stage}: "${contextFrom(env)}" }\` to the ${service.name} service's build, so a compose build in CI reads the module cache ${env} names, as the generated workflow's image step does.` }))
  })
}

/** Each service of the compose file [text], `{ name, body }`, its body its own lines. */
function serviceBlocks(text) {
  const services = []
  let inServices = false
  for (const line of text.split('\n')) {
    if (line.startsWith('#')) continue
    const service = /^ {2}([\w.-]+):(.*)$/.exec(line)
    if (/^\S/.test(line)) inServices = /^services:\s*(?:#.*)?$/.test(line)
    else if (inServices && service) services.push({ name: service[1], body: ` ${service[2]}\n` })
    else if (inServices && services.length) services.at(-1).body += `${line}\n`
  }
  return services
}

/**
 * The container ports a compose service's [body] publishes, in the short or the long form, each a
 * string: a variable's default for the variable, and each port of a range.
 */
function publishedPorts(body) {
  const lines = body.split('\n').map((line) => line.replace(/(^|\s)#.*$/, ''))
  const at = lines.findIndex((line) => /^\s*ports:/.test(line))
  if (at < 0) return []
  const depth = /^\s*/.exec(lines[at])[0].length
  const after = lines.slice(at + 1)
  // A list may sit at its key's own depth.
  const end = after.findIndex((line) => line.trim() && /^\s*/.exec(line)[0].length <= depth && !new RegExp(`^ {${depth}}- `).test(line))
  const text = [lines[at].replace(/^\s*ports:/, ''), ...(end < 0 ? after : after.slice(0, end))].join('\n')
  const plain = text.replace(/\$\{\w+:?-(\d+)\}/g, '$1')
  const long = [...plain.matchAll(/\btarget:\s*["']?(\d+)/g)].map(([, port]) => port)
  const entries = [...plain.matchAll(/(?:^\s*-\s+|[[,]\s*)(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"',\][]+))(?=\s*(?:[,\]]|$))/gm)].map(([, double, single, bare]) => double ?? single ?? bare)
  const short = entries.flatMap((entry) => {
    const [, from, to = from] = /(?:^|:)(\d+)(?:-(\d+))?(?:\/\w+)?$/.exec(entry) ?? []
    return from ? Array.from({ length: Number(to) - Number(from) + 1 }, (_, i) => String(Number(from) + i)) : []
  })
  return [...long, ...short]
}

/**
 * A step by hand for each compose file beside the project's [own] that publishes the management port of
 * one of [apps]: its actuator answers with no login, and compose's health check already reads it from
 * inside. A service counts by setting that port as its management port in one of the files: another
 * image listening on the same number, or an app serving its API there, publishes no actuator.
 */
function publishedManagement(own, apps, projectDir) {
  const ports = new Set(apps.map(({ service }) => String(service.metrics.port)))
  const named = [...COMPOSE_BASES, ...COMPOSE_OVERRIDES, COMPOSE_PROD].map((name) => join(dirname(own), name)).filter((file) => existsSync(file))
  const services = named.flatMap((file) => serviceBlocks(readIn(dirname(file))(basename(file)) ?? '').map((service) => ({ ...service, file })))
  const manages = (name, port) =>
    services.some((service) => service.name === name && new RegExp(`\\bMANAGEMENT_SERVER_PORT["']?\\s*[:=]\\s*["']?${port}\\b`).test(service.body))
  return services.flatMap(({ name, body, file }) =>
    [...new Set(publishedPorts(body))]
      .filter((port) => ports.has(port) && manages(name, port))
      .map((port) => ({
        path: relative(projectDir, file),
        todo: `publishes ${name}'s management port ${port}, whose actuator answers anyone who reaches it with no login. Remove it from ${name}'s ports: docker compose ps shows the app's health, and docker compose exec ${name} reaches the actuator from inside.`,
      }))
  )
}

/**
 * A step by hand for each app with a dev profile whose environment the project's [own] compose
 * files leave out of the local override, which setup doesn't write for them, so `docker compose up`
 * runs the app under the profile as `just` does.
 */
function unprofiled(own, apps, projectDir) {
  const override = COMPOSE_OVERRIDES.map((name) => join(dirname(own), name)).find((file) => existsSync(file)) ?? join(dirname(own), COMPOSE_OVERRIDES[0])
  const text = existsSync(override) ? readFileSync(override, 'utf8') : ''
  return apps.flatMap(({ name, profile }) => {
    const unset = Object.entries(profile?.environment ?? {}).filter(([key, value]) => !new RegExp(`\\b${key}\\s*[:=]\\s*["']?${value}\\b`).test(text))
    if (!unset.length) return []
    const lines = unset.map(([key, value]) => `${key}: ${value}`).join(', ')
    return [{ path: relative(projectDir, override), todo: `add ${lines} to the ${name} service's environment, so the app it runs locally applies its dev profile as \`just\` does.` }]
  })
}

/**
 * A step by hand for each of the [tools] the local override of the project's [own] compose files
 * runs neither as a service nor from an image its `aliases` name, since setup doesn't write that
 * override for them.
 */
function untooled(own, tools, projectDir) {
  const override = COMPOSE_OVERRIDES.map((name) => join(dirname(own), name)).find((file) => existsSync(file)) ?? join(dirname(own), COMPOSE_OVERRIDES[0])
  const text = existsSync(override) ? readFileSync(override, 'utf8') : ''
  const runs = ({ name, aliases }) => new RegExp(`^ {2}${name}:`, 'm').test(text) || [...text.matchAll(/^\s+image:\s*(.+)$/gm)].some(([, image]) => aliases.test(image))
  return tools.filter((tool) => !runs(tool)).map(({ name, title, image, profile, port, url, environment }) => ({
    path: relative(projectDir, override),
    todo: `add a ${name} service running ${title} (image ${image}) under the "${profile}" profile, publishing ${port} on 127.0.0.1:${new URL(url).port}, with ${Object.entries(environment).map(([key, value]) => `${key}: ${value}`).join(', ')}.`,
  }))
}

/** Compose's `!reset` of a key a file it merges over sets (https://docs.docker.com/reference/compose-file/merge/#reset-value). */
const RESET = Symbol('reset')

/** [value], nested objects of scalars and lists (or RESET), as YAML lines at [depth]; a list's items are quoted, and an empty object is `{}`. */
function yaml(value, depth = 0) {
  const pad = '  '.repeat(depth)
  return Object.entries(value).flatMap(([key, item]) => {
    const head = `${pad}${scalar(key)}:`
    if (Array.isArray(item)) return [head, ...item.map((each) => `${pad}  - ${JSON.stringify(each)}`)]
    if (item === RESET) return [`${head} !reset null`]
    if (item && typeof item === 'object') return Object.keys(item).length ? [head, ...yaml(item, depth + 1)] : [`${head} {}`]
    return [`${head} ${scalar(item)}`]
  })
}

/** Every file under [dir], as project-relative paths, outside hidden and build directories and those it cannot read. */
function projectFiles(projectDir, dir = projectDir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (dir !== projectDir && ['EACCES', 'EPERM'].includes(error.code)) return []
    throw error
  }
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name.startsWith('.') || SKIPPED.has(entry.name) ? [] : projectFiles(projectDir, path)
    return entry.isFile() ? [relative(projectDir, path)] : []
  })
}

/** The stacks found in [projectDir]: each pack whose `detect` matches a file, with that file's directory as a root. */
function detectStacks(projectDir, files, packs) {
  const stacks = []
  for (const { name, fragment } of packs) {
    const detect = fragment.detect
    if (!detect) continue
    const roots = files
      .filter((file) => detect.files.includes(basename(file)))
      .filter((file) => !detect.contains || detect.contains.test(readFileSync(join(projectDir, file), 'utf8')))
      .map((file) => dirname(file))
      .sort()
    if (roots.length) stacks.push({ pack: name, roots, requires: fragment.requires ?? [] })
  }
  return stacks
}

function projectConfig(stacks) {
  const entries = stacks.map(({ pack, roots }) => `    '${pack}': { roots: [${roots.map((root) => `'${root}'`).join(', ')}] },`)
  return ["import { defineConfig } from 'skrymer-ai'", '', 'export default defineConfig({', '  stacks: {', ...entries, '  },', '})', ''].join('\n')
}

/** The packs [stacks] enable: each stack's own, and each one it requires. */
const enabledPacks = (stacks) => new Set(stacks.flatMap(({ pack, requires }) => [pack, ...requires.map((required) => required.pack)]))

/** The rule fragment of each pack among [packs] that [stacks] enable. */
function enabledFragments(stacks, packs) {
  const names = enabledPacks(stacks)
  return packs.filter(({ name }) => names.has(name)).map(({ fragment }) => fragment)
}

/**
 * [before], the project's settings or null, with the marketplace known, core and the packs
 * enabled, with each enabled pack's code-intelligence (`lsp`) and other `plugins`, and no Probity
 * hook. A pack's `marketplaces` are declared where the project doesn't declare them itself, and a
 * pack's other plugin the project turned off stays off, since it is optional (ADR 0024). A
 * code-intelligence plugin in [replaced], which a project plugin stands in for, is turned off.
 */
function settings(stacks, packs, replaced, before) {
  const current = before === null ? {} : JSON.parse(before)
  const names = enabledPacks(stacks)
  const fragments = enabledFragments(stacks, packs)
  const optional = new Set(fragments.flatMap((fragment) => fragment.plugins ?? []))
  const plugins = [...new Set([...['core', ...names].map((plugin) => `${plugin}@${MARKETPLACE}`), ...fragments.flatMap((fragment) => (fragment.lsp ?? []).map(({ plugin }) => plugin)), ...optional])]
  const turnedOn = plugins.filter((plugin) => !(optional.has(plugin) && current.enabledPlugins?.[plugin] === false))
  const declared = Object.assign({}, ...fragments.map((fragment) => fragment.marketplaces ?? {}))
  const missing = Object.entries(declared).filter(([name]) => !current.extraKnownMarketplaces?.[name])
  const merged = {
    ...current,
    hooks: withoutProbity(current.hooks),
    extraKnownMarketplaces: {
      ...current.extraKnownMarketplaces,
      [MARKETPLACE]: marketplace(current.extraKnownMarketplaces?.[MARKETPLACE]),
      ...Object.fromEntries(missing.map(([name, source]) => [name, { source }])),
    },
    enabledPlugins: { ...current.enabledPlugins, ...Object.fromEntries(turnedOn.map((plugin) => [plugin, !replaced.has(plugin)])) },
  }
  return JSON.stringify(merged) === JSON.stringify(current) ? before : `${JSON.stringify(merged, null, 2)}\n`
}

/**
 * The project's own plugin for each `lsp` entry of [packs] that declares one (`projectPlugin`, `{ name,
 * manifest(roots, read) }`), from the roots the listed [stacks] give its pack: the `path` of its manifest,
 * the official `plugin` it stands in for, and its `manifest`, null where the official plugin serves the
 * project, so one written before is deleted (ADR 0069).
 */
function projectPlugins(projectDir, stacks, packs) {
  return packs.flatMap(({ name: pack, fragment }) =>
    (fragment.lsp ?? []).flatMap(({ plugin, projectPlugin }) => {
      if (!projectPlugin) return []
      const roots = stacks.filter((stack) => stack.pack === pack).flatMap((stack) => stack.roots)
      return [{ plugin, path: projectPluginAt(projectPlugin.name).path, manifest: projectPlugin.manifest(roots, readIn(projectDir)) }]
    }),
  )
}

/** [manifest] as a file's text, or [before] when it says the same in the project's own formatting, or null for no manifest. */
function manifestText(manifest, before) {
  if (!manifest) return null
  try {
    if (before !== null && isDeepStrictEqual(JSON.parse(before), manifest)) return before
  } catch {}
  return `${JSON.stringify(manifest, null, 2)}\n`
}

/**
 * The marketplace entry for the project's [entry]: pinned to this core's release, unless the
 * project is already on a newer one, which an older cached core must not move it back from. An
 * entry with the same source in another key order is kept as written.
 */
function marketplace(entry) {
  const [ours, theirs] = [RELEASE, entry?.source?.ref].map(releaseNumbers)
  const at = theirs ? theirs.findIndex((part, i) => part !== ours[i]) : -1
  const ahead = at >= 0 && theirs[at] > ours[at]
  const source = ahead ? { ...MARKETPLACE_SOURCE, ref: entry.source.ref } : MARKETPLACE_SOURCE
  const same = entry?.source && Object.keys(entry.source).length === Object.keys(source).length && Object.entries(source).every(([key, value]) => entry.source[key] === value)
  return same ? entry : { source }
}

/** Settings [hooks] without the groups that run Probity, or undefined when none are left. */
function withoutProbity(hooks) {
  if (!hooks) return hooks
  const events = Object.entries(hooks)
    .map(([event, groups]) => [
      event,
      groups
        .map((group) => ({ ...group, hooks: group.hooks.filter((hook) => !PROBITY_COMMAND.test(hook.command ?? '')) }))
        .filter((group) => group.hooks.length),
    ])
    .filter(([, groups]) => groups.length)
  return events.length ? Object.fromEntries(events) : undefined
}

/** [before], a package.json, without Probity among its dependencies. */
function packageJson(before) {
  const pkg = JSON.parse(before)
  for (const key of ['dependencies', 'devDependencies']) delete pkg[key]?.[PROBITY_PACKAGE]
  const after = `${JSON.stringify(pkg, null, 2)}\n`
  return JSON.stringify(pkg) === JSON.stringify(JSON.parse(before)) ? before : after
}

/** The project config as written, or {} when it does not load. */
async function ownConfig(projectDir) {
  try {
    return (await import(pathToFileURL(join(projectDir, CONFIG_PATH)).href)).default ?? {}
  } catch {
    return {}
  }
}

/** The project config's own `stacks`, or {} when it does not load. */
const listedStacks = async (projectDir) => (await ownConfig(projectDir)).stacks ?? {}

/** For each detected root an existing config does not list, the stacks entry that would list it. */
async function unlistedRoots(projectDir, stacks) {
  if (!existsSync(join(projectDir, CONFIG_PATH))) return []
  const listed = await listedStacks(projectDir)
  return stacks.flatMap(({ pack, roots }) => {
    const current = Array.isArray(listed[pack]?.roots) ? listed[pack].roots : []
    const missing = roots.filter((root) => !current.includes(root))
    if (!missing.length) return []
    const all = [...new Set([...missing, ...current])].sort()
    const where = missing.map((root) => `"${root}"`).join(', ')
    return [`${pack} is detected in ${where}${current.length ? ' too' : ''}. List it: '${pack}': { roots: [${all.map((root) => `'${root}'`).join(', ')}] }`]
  })
}

/**
 * Each upstream skill a stack takes that the project lacks: one whose `when` file is in one of the
 * stack's roots, whose SKILL.md is not in the project's `.claude/skills/`, and which the config
 * does not turn off with `upstreamSkills: { <skill>: false }`. The roots are the config's once it
 * exists, else the detected [stacks]'. Each carries the command `apply` runs: a restore from the
 * lock when the lock lists the skill, else an add.
 */
async function upstreamInstalls(projectDir, packs, stacks) {
  const configured = existsSync(join(projectDir, CONFIG_PATH))
  const own = configured ? await ownConfig(projectDir) : {}
  const rootsOf = (pack) => {
    if (!configured) return stacks.find((stack) => stack.pack === pack)?.roots ?? []
    const roots = own.stacks?.[pack]?.roots
    return Array.isArray(roots) ? roots : []
  }
  let locked = {}
  try {
    locked = JSON.parse(readFileSync(join(projectDir, SKILLS_LOCK), 'utf8')).skills ?? {}
  } catch {}
  const installs = new Map()
  for (const { name, fragment } of packs) {
    const roots = rootsOf(name)
    for (const { source, skill, when } of fragment.upstreamSkills ?? []) {
      if (own.upstreamSkills?.[skill] === false) continue
      if (!roots.some((root) => existsSync(join(projectDir, root, when)))) continue
      if (existsSync(join(projectDir, installedSkill(skill), 'SKILL.md'))) continue
      const args = locked[skill] ? ['install', '-a', 'claude-code'] : ['add', source, '--skill', skill, '-a', 'claude-code', '-y']
      installs.set(skill, { source, skill, command: [...skillsCli(), ...args] })
    }
  }
  return [...installs.values()]
}

/**
 * For each stack whose pack requires another the project has no root for, the step by hand that
 * adds it, at the required pack's marker file in each of the stack's roots, worded by the pack.
 */
function missingRequired(stacks) {
  return stacks.flatMap(({ roots, requires }) =>
    requires
      .filter((required) => !stacks.some((stack) => stack.pack === required.pack))
      .flatMap(({ marker, todo }) => roots.map((root) => ({ path: join(root, marker), todo })))
  )
}

/** [before], CLAUDE.md or null, with the workflow [section] in place of any older copy, or appended. */
function claudeMd(before, section) {
  if (before === null) return section
  return replaceSection(before, section, SECTION_START, SECTION_END) ?? `${before.trimEnd()}\n\n${section}`
}

/** [before] with the lines from the [start] marker to the [end] marker replaced by [section], or null when it holds no such pair. */
function replaceSection(before, section, start, end) {
  const lines = before.split('\n')
  const from = lines.findIndex((line) => line.trim() === start)
  const to = lines.findIndex((line, i) => i > from && line.trim() === end)
  if (from === -1 || to === -1) return null
  return [...lines.slice(0, from), section.replace(/\n$/, ''), ...lines.slice(to + 1)].join('\n')
}

/**
 * The merged config the hook and workflow are rendered from: the project's own, or, before it
 * has one, the config setup is about to write for the detected [stacks]. Null when it has errors,
 * which `check` reports.
 */
async function mergedConfig(projectDir, stacks) {
  if (existsSync(join(projectDir, CONFIG_PATH))) return (await loadConfig(projectDir, PLUGIN_ROOT)).config ?? null
  const project = { stacks: Object.fromEntries(stacks.map(({ pack, roots }) => [pack, { roots }])) }
  return (await mergeConfig(projectDir, PLUGIN_ROOT, project)).config ?? null
}

/**
 * The hook's first lines: a linter reads the work tree, not what is staged, so before a root's
 * lint runs, the unstaged changes to tracked files are saved as a patch in the git dir and those
 * files checked out to their staged content, as the pre-commit framework does. The patch comes
 * from plumbing, so textconv and the user's diff settings can't change it, and leaves out new and
 * intent-to-add files. The index, untracked files and a stopped merge are left alone. The patch
 * goes back at the end of the block, or however the hook ends before it. When the lint's own
 * unstaged changes clash with it, they are dropped; when the lint staged changes to a file with
 * unstaged edits, the patch can't go back, and the commit stops naming it.
 */
const SET_ASIDE = [
  'skrymer_aside() {',
  '  [ -n "$skrymer_patch" ] && return 0',
  '  skrymer_patch="$(git rev-parse --git-path skrymer-ai)/unstaged-$$.patch"',
  '  mkdir -p "$(dirname "$skrymer_patch")" || exit 1',
  '  git diff-files -p --binary --no-color --diff-filter=MDT --ignore-submodules > "$skrymer_patch" || exit 1',
  '  if [ ! -s "$skrymer_patch" ]; then rm -f "$skrymer_patch"; return 0; fi',
  "  trap 'skrymer_status=$?; skrymer_putback || skrymer_status=1; exit $skrymer_status' EXIT",
  "  trap 'exit 1' HUP INT TERM",
  '  git diff-files --name-only -z --diff-filter=MDT --ignore-submodules | xargs -0 git checkout -q -- || exit 1',
  '}',
  'skrymer_putback() {',
  '  [ -n "$skrymer_patch" ] && [ -s "$skrymer_patch" ] || return 0',
  '  trap - EXIT HUP INT TERM',
  '  if ! git apply --whitespace=nowarn "$skrymer_patch" 2>/dev/null; then',
  '    git diff-files --name-only -z --diff-filter=MDT --ignore-submodules | xargs -0 -r git checkout -q --',
  '    if ! git apply --whitespace=nowarn "$skrymer_patch" 2>/dev/null; then',
  `      echo "skrymer-ai: the lint staged changes to files you have unstaged edits in, so your edits could not be put back. They are in $skrymer_patch: run git apply --3way \\"$skrymer_patch\\", then commit again." >&2`,
  '      return 1',
  '    fi',
  `    echo 'skrymer-ai: the lint changed files you have unstaged edits in; its unstaged changes were dropped, what it staged is kept.' >&2`,
  '  fi',
  '  rm -f "$skrymer_patch"',
  '  skrymer_patch=',
  '}',
]

/** [before], the pre-commit hook or null, with a generated block running each root's [lint] when it has staged files. */
function hook(before, lint, { start, end }) {
  if (!lint.length) return before
  const block = [start, ...SET_ASIDE, ...lint.flatMap(lintLines), 'skrymer_putback || exit 1', end, ''].join('\n')
  if (before === null) return `${HOOK_HEADER}${block}`
  return replaceSection(before, block, start, end) ?? `${before.trimEnd()}\n${block}`
}

/**
 * The hook's lines for one root: when it has staged files, its lint commands in turn, run in
 * the root, each stopping the commit when it fails. A command ending in `{staged}` gets the
 * root's staged files, relative to the root.
 */
function lintLines({ pack, root, run, isolates }) {
  const inRoot = (command) => (root ? `(cd ${sh(root)} && ${command})` : command)
  const commands = run.map((command) => {
    if (command.at(-1) !== STAGED) return `  ${inRoot(words(command))} || exit 1`
    const staged = `git diff --cached --name-only --diff-filter=ACMR -z${root ? ` --relative=${sh(root)}` : ''}`
    return `  ${staged} | ${inRoot(`xargs -0 -r ${words(command.slice(0, -1))}`)} || exit 1`
  })
  // lint-staged sets unstaged work aside itself, and re-stages its fixes.
  const own = isolates === true
  return [
    `if ! git diff --cached --quiet --diff-filter=ACMR -- ${sh(root || '.')}; then`,
    `  echo ${sh(`skrymer-ai: ${pack} lint in ${root || 'the project root'}`)}`,
    ...(own ? [] : ['  skrymer_aside']),
    ...commands,
    'fi',
  ]
}

/** [before], the CI workflow or null, with a generated job per root of [jobs]; one without markers is left, and [hand] says why. */
function workflow(before, jobs, branch, hand, { offset, workflow: path, branchCheck }) {
  if (!jobs.length) return before
  const block = [`  ${BLOCK_START}`, ...branchCheckLines(offset, branchCheck), ...jobs.flatMap(jobLines), `  ${BLOCK_END}`, ''].join('\n')
  if (before === null) return `${workflowHeader(branch, offset ? [`${offset}/**`, path.replace(/^(?:\.\.\/)+/, '')] : null)}${block}`
  const after = replaceSection(before, block, BLOCK_START, BLOCK_END)
  if (after !== null && (!/^permissions:/m.test(before) || !/^concurrency:/m.test(before))) {
    hand.push({ path, todo: 'add the top-level permissions (contents: read) and concurrency blocks a new skrymer-ai workflow has; setup writes them only when it creates the file.' })
  }
  if (after === null) hand.push({ path, todo: `put the skrymer-ai jobs between "${BLOCK_START}" and "${BLOCK_END}" lines under jobs:, or delete the file, then run setup again.` })
  return after ?? before
}

/**
 * [before], the release workflow or null, with a build job per root of [jobs] whose pack releases,
 * and the job publishing what they built; one without markers is left, and [hand] says why. With no
 * root releasing, a workflow setup wrote, unedited outside its markers, is deleted; an edited one is
 * left, and [hand] says to delete it.
 */
function releaseWorkflow(before, jobs, hand, { release: path, tagPrefix }) {
  const header = releaseHeader(tagPrefix)
  if (!jobs.length) {
    if (before === null) return null
    const outside = replaceSection(before, `  ${BLOCK_START}\n  ${BLOCK_END}\n`, BLOCK_START, BLOCK_END)
    if (outside === `${header}  ${BLOCK_START}\n  ${BLOCK_END}\n`) return null
    hand.push({ path, todo: 'no root releases any more: delete the file, keeping what you added to it elsewhere.' })
    return before
  }
  const block = [`  ${BLOCK_START}`, ...jobs.flatMap(releaseJobLines), ...publishLines(jobs), `  ${BLOCK_END}`, ''].join('\n')
  if (before === null) return `${header}${block}`
  const after = replaceSection(before, block, BLOCK_START, BLOCK_END)
  if (after === null) hand.push({ path, todo: `put the skrymer-ai jobs between "${BLOCK_START}" and "${BLOCK_END}" lines under jobs:, or delete the file, then run setup again.` })
  return after ?? before
}

/**
 * The step failing a tag's build whose version, as the pack's [version] command prints it, isn't
 * the tag's less its [prefix] and v. The tag is read from GITHUB_REF_NAME, never expanded into the script
 * (https://docs.github.com/en/actions/reference/security/secure-use#good-practices-for-mitigating-script-injection-attacks).
 */
function versionCheck(version, prefix) {
  if (!version) return []
  const run = [
    `version="$(${words(version)})"`,
    `if [ "$version" != "\${GITHUB_REF_NAME#${prefix}v}" ]; then`,
    `  echo "::error::The version is $version, but the tag is $GITHUB_REF_NAME. Tag ${prefix}v$version, or set the version to \${GITHUB_REF_NAME#${prefix}v} and tag that commit."`,
    '  exit 1',
    'fi',
  ].join('\n')
  return [{ name: "Check the version is the tag's", if: "startsWith(github.ref, 'refs/tags/')", run }]
}

/** The release build's id and artifact name for the job [id] checks a root under. */
const releaseId = (job) => `build-${jobId(job)}`
const releaseArtifact = (job) => `release-${jobId(job)}`

/**
 * A root's release build, on the runner its pack's release names: checkout, mise and the install
 * uncached, the version check, the pack's steps, then its artifacts uploaded, from the root.
 */
function releaseJobLines(job) {
  const { pack, root, release } = job
  const { runsOn = 'ubuntu-latest', steps, artifacts } = release
  const upload = { uses: 'actions/upload-artifact', with: { name: releaseArtifact(job), path: artifacts.map((path) => [root, path].filter(Boolean).join('/')).join('\n'), 'if-no-files-found': 'error' } }
  return [
    `  ${releaseId(job)}:`,
    `    name: ${scalar(`${pack} release${root ? ` in ${root}` : ''}`)}`,
    `    runs-on: ${scalar(runsOn)}`,
    `    timeout-minutes: ${JOB_TIMEOUT_MINUTES}`,
    ...(root ? ['    defaults:', '      run:', `        working-directory: ${scalar(root)}`] : []),
    '    steps:',
    ...[{ uses: 'actions/checkout', with: { 'persist-credentials': false } }, ...steps, upload].flatMap(stepLines),
  ]
}

/**
 * The job publishing a pushed tag's release, once every build has passed: the one job whose token
 * may write, it downloads what they uploaded and creates the release with generated notes, failing
 * should the tag not be on GitHub (https://cli.github.com/manual/gh_release_create).
 */
function publishLines(jobs) {
  return [
    '  publish:',
    '    name: Publish the release',
    `    needs: [${jobs.map(releaseId).join(', ')}]`,
    `    if: ${scalar("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/')")}`,
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 10',
    '    permissions:',
    '      contents: write # to create the release and attach its files',
    '    steps:',
    ...[
      { uses: 'actions/download-artifact', with: { pattern: 'release-*', path: 'release', 'merge-multiple': true } },
      { env: { GH_TOKEN: '${{ github.token }}' }, run: 'gh release create "$GITHUB_REF_NAME" --repo "$GITHUB_REPOSITORY" --verify-tag --generate-notes release/*' },
    ].flatMap(stepLines),
  ]
}

/** The folder, from [top], of the nearest package.json at or above [dir], or undefined when there is none. */
function nearestManifest(dir, top) {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, 'package.json'))) return relative(top, at).split(sep).join('/')
    if (at === top || dirname(at) === at) return undefined
  }
}

/** The pinned actions, by name (`actions/checkout`), each `{ sha, version }`, from core's pins file, which Dependabot bumps. */
const PINS = new Map(
  [...readFileSync(join(PLUGIN_ROOT, 'actions', 'pins', 'action.yml'), 'utf8').matchAll(/uses:\s*([\w.-]+\/[\w./-]+)@([0-9a-f]{40})\s*#\s*(\S+)/g)].map(([, name, sha, version]) => [name, { sha, version }])
)

/** [name], an action as a pack names it (`gradle/actions/setup-gradle`), at its pinned commit with its version. An action with no pin is an error, never rendered unpinned. */
function pinned(name) {
  const pin = PINS.get(name)
  if (!pin) throw new SetupError(`the workflow uses ${name}, which plugins/core/actions/pins/action.yml doesn't pin. Pin it there.`)
  return { ref: `${name}@${pin.sha}`, version: pin.version }
}

/** A job's minutes before GitHub stops it, so a hung build doesn't run for the default six hours. */
const JOB_TIMEOUT_MINUTES = 30

/** The id of the job checking [root] of [pack]. */
const jobId = ({ pack, root }) => (root ? `${pack}-${root.replace(/[^A-Za-z0-9_-]/g, '-')}` : pack)

/**
 * A root's CI job, on the runner its pack names (`ciRunsOn`, such as a desktop shell's pinned
 * Ubuntu), else ubuntu-latest, with the minutes it names for the root (`ciTimeoutMinutes`), else 30: checkout
 * (with what its pack adds to it), its pack's setup steps, its check, each command a step run in
 * the root, then its pack's steps after the check.
 */
function jobLines({ pack, root, run, steps, after = [], checkout = {}, runsOn = 'ubuntu-latest', timeout = JOB_TIMEOUT_MINUTES }) {
  const id = jobId({ pack, root })
  return [
    `  ${id}:`,
    `    name: ${scalar(`${pack} check${root ? ` in ${root}` : ''}`)}`,
    `    runs-on: ${scalar(runsOn)}`,
    `    timeout-minutes: ${timeout}`,
    ...(root ? ['    defaults:', '      run:', `        working-directory: ${scalar(root)}`] : []),
    '    steps:',
    // The checkout keeps no token in .git/config, where an install script could read it.
    ...[{ uses: 'actions/checkout', with: { 'persist-credentials': false, ...checkout } }, ...steps, ...run.map((command) => ({ run: words(command) })), ...after].flatMap(stepLines),
  ]
}

/**
 * The job checking what a pull request adds that no stack's check reads, on GitHub's merge of it, whose
 * first parent is the branch it goes into (https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request).
 */
function branchCheckLines(offset, script) {
  return [
    '  branch-check:',
    '    name: branch check',
    `    if: ${scalar("github.event_name == 'pull_request'")}`,
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 5',
    ...(offset ? ['    defaults:', '      run:', `        working-directory: ${scalar(offset)}`] : []),
    '    steps:',
    ...[{ uses: 'actions/checkout', with: { 'persist-credentials': false, 'fetch-depth': 2 } }, { run: `node --input-type=module - --base HEAD^1 < ${sh(script.split(sep).join('/'))}` }].flatMap(stepLines),
  ]
}

/** A workflow step, `{ uses?, with?, run? }`, as YAML lines in a job's steps, its action at its pinned commit. */
function stepLines(step) {
  const line = ([key, value]) => {
    if (key !== 'uses') return [`${key}: ${scalar(value)}`]
    const { ref, version } = pinned(value)
    return [`uses: ${scalar(ref)}${version ? ` # ${version}` : ''}`]
  }
  const [first, ...rest] = Object.entries(step).flatMap(([key, value]) =>
    typeof value === 'object' ? [`${key}:`, ...Object.entries(value).map(([field, v]) => `  ${field}: ${scalar(v)}`)] : line([key, value])
  )
  return [`      - ${first}`, ...rest.map((line) => `        ${line}`)]
}

/** [value] as a YAML scalar: plain when YAML reads it back as the same string, else double-quoted. */
function scalar(value) {
  if (typeof value === 'number') return String(value)
  const plain = /^[\w./@-][^'"{}[\],&*!|>%`#\n]*$/.test(value) && !/: |:$|\s$/.test(value)
  const other = /^(?:true|false|yes|no|on|off|null|~|[-+]?[\d.]+)$/i.test(value)
  return plain && !other ? value : JSON.stringify(value)
}


/** `git [args]` in [cwd], kept to its output, or null when git fails. */
function gitIn(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : null
}

/** origin's default branch, as `origin/HEAD` names it, else main. */
const defaultBranch = (projectDir) => gitIn(projectDir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')?.replace(/^origin\//, '') || 'main'

/**
 * How the hook comes to run in this clone: the `core.hooksPath` setting setup plans, or, for a
 * project on husky or a hooks path of its own, which setup leaves alone, the line to add to
 * that hook. Nothing outside a git repo.
 */
function activation(projectDir, top) {
  if (gitIn(projectDir, 'rev-parse', '--is-inside-work-tree') !== 'true') return { git: [], hand: [] }
  const current = gitIn(projectDir, 'config', '--local', '--get', 'core.hooksPath')
  const husky = existsSync(join(top, '.husky'))
  if (!husky && (current === null || current.replace(/\/+$/, '') === HOOKS_DIR)) {
    return { git: current === null ? [{ key: 'core.hooksPath', before: null, after: HOOKS_DIR }] : [], hand: [] }
  }
  const theirs = join(husky ? '.husky' : current, 'pre-commit')
  let runsOurs
  try {
    runsOurs = (isAbsolute(theirs) ? read('/', theirs) : read(top, theirs))?.includes(HOOK_PATH)
  } catch {}
  const where = isAbsolute(theirs) ? theirs : relative(projectDir, join(top, theirs))
  return { git: [], hand: runsOurs ? [] : [{ path: where, todo: `add the line that runs the skrymer-ai hook: ${HOOK_LINE}` }] }
}

/** A hook or workflow an older setup left in the folder of a project in a folder of its repo, where neither runs. */
function misplaced(projectDir) {
  const left = []
  if (read(projectDir, HOOK_PATH)?.includes(BLOCK_START)) {
    left.push({ path: HOOK_PATH, todo: 'git never runs a hook here, in a folder of the repo: setup now writes it at the top. Delete this one.' })
  }
  if (existsSync(join(projectDir, WORKFLOW_PATH))) {
    left.push({ path: WORKFLOW_PATH, todo: 'GitHub never runs a workflow here, in a folder of the repo: setup now writes it at the top. Delete this one.' })
  }
  return left
}

/** What a project's file holds by hand for each way a release changed one of the wizard's starters, by the change and how the project holds the file. */
const STARTER_TODOS = {
  changed: {
    untouched: (since) => `the wizard wrote it from ${since}'s starter, which ${RELEASE} changed, and the project hasn't changed it: replace it with ${RELEASE}'s, as the starter diff shows.`,
    edited: (since) => `the wizard wrote it from ${since}'s starter, which ${RELEASE} changed, and the project has changed it since: apply the starter diff by hand, keeping the project's own changes.`,
    missing: (since) => `the wizard wrote it from ${since}'s starter, which ${RELEASE} changed, and the project has deleted it: bring it back only if the starter diff fixes something the project still needs.`,
  },
  added: {
    missing: (since) => `${RELEASE}'s wizard writes this starter, which ${since}'s didn't: add it as the starter diff shows, unless the project has no use for it.`,
    edited: (since) => `${RELEASE}'s wizard writes this starter, which ${since}'s didn't, and the project has a file of its own here: compare it with the starter diff.`,
  },
  removed: {
    untouched: (since) => `${RELEASE}'s wizard no longer writes this ${since} starter, which moved or went: delete it, unless the project still uses it.`,
    edited: (since) => `${RELEASE}'s wizard no longer writes this ${since} starter, which moved or went, and the project has changed it since: keep it only if the project still uses it.`,
  },
}

/**
 * The starter files the wizard wrote into [projectDir] that this release changed since the release its
 * answers record (ADR 0047), each named in [hand] with how the project holds it, and the target that
 * moves the answers' release to this one once they are named. The starters of both releases come from
 * each release's own wizard plan for the recorded answers, the older one cloned from the marketplace the
 * settings declare. Nothing for a project the wizard didn't make, or one at this release or a newer one.
 */
async function starterUpdates(projectDir, hand) {
  const none = { starters: null, targets: {} }
  let answers
  try {
    const text = read(projectDir, ANSWERS_PATH)
    if (text === null) return none
    answers = JSON.parse(text)
    if (answers === null || typeof answers !== 'object' || Array.isArray(answers)) throw new SyntaxError('it holds no JSON object')
  } catch (error) {
    if (!(error instanceof Unreadable) && !(error instanceof SyntaxError)) throw error
    hand.push({ path: ANSWERS_PATH, todo: `setup can't read it (${error instanceof Unreadable ? error.code : error.message}), so it can't name the starter files a release changed.` })
    return none
  }
  const { release: since, why, pin } = recordedRelease(projectDir, answers)
  if (!releaseNumbers(since)) {
    const cause =
      why === 'shallow' ? "records no release, and this is a shallow clone, whose history can't tell which release made the project"
      : why === 'pinned' ? `records no release, and the commit that added it already pins ${pin}, whose wizard would have recorded one, as a squashed history or a pin bumped in that commit does`
      : since === null ? "records no release, and git can't tell which made the project"
      : `records "${since}", which is no release tag`
    const unshallow = why === 'shallow' ? ', or fetch the whole history with `git fetch --unshallow`' : ''
    hand.push({ path: ANSWERS_PATH, todo: `${cause}, so setup can't name the starter files changed since: add "release": "v<x.y.z>" with the tag the wizard ran at, such as "v0.4.0"${unshallow}, then run /core:setup again.` })
    return none
  }
  // A project at this release or a newer one keeps its record, as its marketplace pin does: an older core must not move it back.
  if (!releasedBefore(since, RELEASE)) return none
  const record = { [ANSWERS_PATH]: (before) => `${JSON.stringify({ ...JSON.parse(before), release: RELEASE }, null, 2)}\n` }
  let files
  try {
    let source
    try {
      source = JSON.parse(read(projectDir, SETTINGS_PATH) ?? '{}').extraKnownMarketplaces?.[MARKETPLACE]?.source
    } catch {}
    const before = await releaseStarters(releaseCheckout(projectDir, source ?? MARKETPLACE_SOURCE, since), answers)
    const after = await releaseStarters(PLUGIN_ROOT, answers)
    files = starterChanges(before, after, (path) => {
      try {
        return read(projectDir, path)
      } catch (error) {
        // A file setup can't read is none it can call untouched or missing.
        if (error instanceof Unreadable) return undefined
        throw error
      }
    })
  } catch (error) {
    if (!(error instanceof StarterError)) throw error
    const todo = error.refused
      ? `${RELEASE}'s wizard refuses the recorded answers (${error.message}): add or fix that answer as the project was built, then run /core:setup again.`
      : `setup can't name the starter files changed since ${since}: ${error.message}. Run /core:setup again once it can.`
    hand.push({ path: ANSWERS_PATH, todo })
    return none
  }
  hand.push(...files.map(({ path, change, state }) => ({ path, todo: STARTER_TODOS[change][state](since) })))
  return { starters: { since, files }, targets: record }
}

/** [path]'s content in [projectDir], or null when it does not exist. */
function read(projectDir, path) {
  const file = join(projectDir, path)
  if (!existsSync(file)) return null
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code !== 'EACCES' && error.code !== 'EPERM') throw error
    throw new Unreadable(error.code)
  }
}

/**
 * The stacks found in [projectDir] and the change to each file. A file's target maps its
 * content, or null when it does not exist, to the content it should have, or null to delete it.
 */
async function plan(projectDir) {
  const files = projectFiles(projectDir)
  const packs = await loadPacks()
  const stacks = detectStacks(projectDir, files, packs)
  const config = await mergedConfig(projectDir, stacks)
  // The hook and workflow run from the repo's top, so each root is named from there.
  const place = placement(projectDir)
  // Each root's toolchain, built once and shared by its CI job, its container and the dev loop.
  const chains = new Map()
  const chainAt = (toolchain, root) => {
    const key = `${toolchain}\0${root}`
    if (!chains.has(key)) chains.set(key, TOOLCHAINS[toolchain]?.at(fromTop(place.offset, root), join(projectDir, root), place.top))
    return chains.get(key)
  }
  // Each root's dev profile, from its pack's hook, read once and shared by its recipe and its local container.
  const profiles = new Map()
  const profileAt = (fragment, root) => {
    if (!fragment?.devProfile) return undefined
    if (!profiles.has(root)) profiles.set(root, fragment.devProfile(readIn(join(projectDir, root)), projectFiles(join(projectDir, root))))
    return profiles.get(root)
  }
  const lint = (config?.lint ?? []).map((stack) => ({ ...stack, root: fromTop(place.offset, stack.root) }))
  const jobs = (config?.check ?? []).map((stack) => {
    const fragment = packs.find(({ name }) => name === stack.pack)?.fragment
    const root = fromTop(place.offset, stack.root)
    const read = readIn(join(projectDir, stack.root))
    const chain = chainAt(fragment?.toolchain, stack.root)
    // A pack's own steps come after its toolchain's; a step's command written for pnpm runs through the root's package manager.
    const own = (steps = []) => steps.map((step) => (Array.isArray(step.run) ? { ...step, run: words(chain ? chain.command(step.run) : step.run) } : step))
    // A root with no package.json of its own, such as an e2e folder holding only a Playwright config, installs where one is.
    const manifest = chain && !existsSync(join(projectDir, stack.root, 'package.json')) && nearestManifest(join(projectDir, stack.root), place.top)
    const install = (steps) => (manifest === undefined || manifest === false ? steps : steps.map((step) => (step.run ? { ...step, 'working-directory': manifest || '.' } : step)))
    // The job installs the tools its root runs, and only those, from the configs mise resolves in the root (https://github.com/jdx/mise-action).
    const tools = [...new Set(rootTools(projectDir, place, fragment, stack.root, chain).map(({ name }) => name))]
    const mise = tools.length ? [{ uses: 'jdx/mise-action', with: { install_args: tools.join(' '), ...(root && { working_directory: root }) } }] : []
    // A release build reads no cache, which a pull request's run could have poisoned (https://docs.zizmor.sh/audits/#cache-poisoning).
    const release = fragment?.release?.(root, read, { gradleRetries: GRADLE_RETRIES })
    const uncached = mise.map((step) => ({ ...step, with: { ...step.with, cache: false } }))
    return {
      ...stack,
      root,
      steps: [...mise, ...install(chain?.ci() ?? []), ...own(fragment?.ci?.(root, read, { gradleRetries: GRADLE_RETRIES }))],
      // A pack's steps after the check get core's comparison with the commit, and whether the project names its own check.
      after: own(fragment?.ciAfter?.(root, read, { committed, ownCheck: Boolean(stack.own) })),
      checkout: fragment?.ciCheckout?.(read) ?? {},
      runsOn: fragment?.ciRunsOn,
      timeout: typeof fragment?.ciTimeoutMinutes === 'function' ? fragment.ciTimeoutMinutes(read) : fragment?.ciTimeoutMinutes,
      release: release && { ...release, steps: [...uncached, ...install(chain?.ci({ cache: false }) ?? []), ...versionCheck(release.version, place.tagPrefix), ...own(release.steps)] },
    }
  })
  const github = config?.tracker.kind === 'github'
  const skipped = jobs.length && config && !github ? [`${place.workflow}: the workflow is GitHub Actions only, and tracker.kind is "${config.tracker.kind}".`] : []
  const { git, hand } = lint.length ? activation(projectDir, place.top) : { git: [], hand: [] }
  if (place.offset) hand.push(...misplaced(projectDir))
  hand.push(...missingRequired(stacks))
  const unreadable = []
  const listed = listedStacksOf(config, stacks)
  // An ADR is planned, or an existing one judged, only for stacks whose packs declare variants.
  const variants = listed.some(({ pack }) => packs.find(({ name }) => name === pack)?.fragment.architectures?.length)
  const existing = variants ? existingArchitectureAdr(projectDir) : null
  const notChosen = existing?.text && unchosen(existing.path, existing.text)
  if (existing?.unreadable) unreadable.push(existing.unreadable)
  // The variants the ADR chooses, by pack, parsed once; null while it can't be read, which may choose any.
  const chosen = existing?.unreadable ? null : existing?.text ? chosenVariants(existing.text) : {}
  if (notChosen) hand.push(notChosen)
  hand.push(...unsupportedVariants(listed, packs, chosen, existing))
  const adr = variants && !existing ? architectureAdr(adrFiles(projectDir), listed, packs) : null
  // The diagrams draw the architecture, so they are planned and judged wherever it is.
  const diagrams = variants ? diagramsPath(projectDir) : null
  // An ADR setup can't read may choose any variant, so no starter test is planned until it can.
  const archTests = chosen ? architectureTests(projectDir, files, listed, packs, existing, chosen, unreadable) : { tests: [], hand: [] }
  hand.push(...archTests.hand)
  const migrationFiles = migrationScaffolds(projectDir, files, listed, packs, hand)
  packHand(projectDir, files, listed, packs, config, hand, Boolean(place.offset))
  const copies = packCopies(projectDir, files, listed, packs, hand)
  const servers = projectPlugins(projectDir, listed, packs)
  const replaced = new Set(servers.filter(({ manifest }) => manifest).map(({ plugin }) => plugin))
  const { starters, targets: recorded } = await starterUpdates(projectDir, hand)
  // Each containerised root's CI job builds its image after its check, so a broken Dockerfile fails
  // the build before a deploy finds it; it pushes none. BuildKit, which the Dockerfiles' cache mounts
  // need, is Docker Engine's default builder (https://docs.docker.com/build/buildkit/).
  const suggested = tempInMemory()
  // A pack whose app runs in no container, such as a desktop app's shell, takes the roots beside it, under its folder's parent, out of containers.
  const shells = listed.flatMap(({ pack, roots }) => (packs.find(({ name }) => name === pack)?.fragment.containerless ? roots : []))
  const containerlessAt = (root) => shells.some((shell) => [dirname(shell)].some((parent) => parent === '.' || root === parent || root.startsWith(`${parent}/`)))
  const containerless = shells.length > 0 && listed.every(({ roots }) => roots.every(containerlessAt))
  const { files: containerFiles, images, tools } = containers(projectDir, listed, packs, place, { hand, suggested }, chainAt, profileAt, (pack) => variantOf(packs, pack, chosen), containerlessAt)
  const loop = devLoop(projectDir, files, listed, packs, config, place, containerFiles, hand, chainAt, profileAt, tools, containerless)
  const withImage = (job) => {
    const image = images.find(({ pack, root }) => pack === job.pack && root === job.root)
    const args = [
      ...(image?.buildArgs ?? []).map(([name, kind]) => `--build-arg ${name}="${BUILD_ARGS[kind].ci}" `),
      ...(image?.buildContexts ?? []).map(([stage, { ci }]) => `--build-context ${stage}="${ci}" `),
    ].join('')
    // A context's folder is made first, so a job that filled none, such as one whose check doesn't run Gradle, builds without it rather than failing.
    const folders = (image?.buildContexts ?? []).map(([, { ci }]) => `"${ci}"`)
    const made = folders.length ? [{ name: "Make the folder of each build context the image reads", run: `mkdir -p ${folders.join(' ')}` }] : []
    return image ? { ...job, after: [...job.after, ...made, { name: 'Build the image', run: `docker build ${args}--file ${image.dockerfile} .` }] } : job
  }
  const targets = {
    // An existing config is the project's own code; `check` reports what it lacks instead.
    [CONFIG_PATH]: (before) => before ?? projectConfig(stacks),
    [SETTINGS_PATH]: (before) => settings(stacks, packs, replaced, before),
    // Setup owns the project's plugins, and keeps each to the config's roots.
    ...Object.fromEntries(servers.map(({ path, manifest }) => [path, (before) => manifestText(manifest, before)])),
    'CLAUDE.md': (before) => claudeMd(before, workflowSection(diagrams, devLoopRule(loop.mise, loop.just))),
    'CONTEXT.md': (before) => before ?? `# ${basename(projectDir)}\n\n## Language\n`,
    // Keeps an empty ADR directory in git; one that already holds decisions, or gets the architecture ADR, needs none.
    [join(ADR_DIR, '.gitkeep')]: (before) => before ?? (existsSync(join(projectDir, ADR_DIR)) || adr ? null : ''),
    ...(adr && { [adr.path]: (before) => before ?? adr.content }),
    // An existing doc is judged as it is read here, and an unreadable one is reported with the other targets.
    ...(diagrams && {
      [diagrams]: (before) => {
        if (before === null) return diagramsDoc(basename(projectDir))
        hand.push(...diagramsTodo(before, diagrams))
        return before
      },
    }),
    ...Object.fromEntries(archTests.tests.map(({ path, content }) => [path, (before) => before ?? content])),
    ...Object.fromEntries(Object.entries(migrationFiles).map(([path, content]) => [path, (before) => before ?? content])),
    // A copy of a pack's file is setup's own, kept at the release's.
    ...Object.fromEntries(Object.entries(copies).map(([path, content]) => [path, () => content])),
    ...Object.fromEntries(Object.entries(containerFiles).map(([path, content]) => [path, (before) => before ?? content])),
    // The answers move to this release once its starter changes are named, so the next run names only a later release's.
    ...recorded,
    ...loop.targets,
    [place.hook]: (before) => hook(before, lint, place),
    [place.workflow]: (before) => (github ? workflow(before, jobs.map(withImage), defaultBranch(projectDir), hand, place) : before),
    [place.branchCheck]: (before) => (github && jobs.length ? readFileSync(join(PLUGIN_ROOT, 'scripts', 'branch-check.mjs'), 'utf8').replace(/^#!.*\n/, '') : before),
    [place.release]: (before) => (github ? releaseWorkflow(before, jobs.filter(({ release }) => release), hand, place) : before),
  }
  for (const file of files) {
    if (PROBITY_CONFIG.test(basename(file))) targets[file] = () => null
    else if (basename(file) === 'package.json') targets[file] = (before) => (before.includes(PROBITY_PACKAGE) ? packageJson(before) : before)
  }
  const changes = Object.entries(targets)
    .flatMap(([path, target]) => {
      let before
      try {
        before = read(projectDir, path)
      } catch (error) {
        if (!(error instanceof Unreadable)) throw error
        unreadable.push({ path, code: error.code })
        return []
      }
      try {
        return [{ path, before, after: target(before) }]
      } catch (error) {
        if (error instanceof SyntaxError) throw new SetupError(`${path} is not valid JSON (${error.message}). Fix it, then run setup again.`)
        throw error
      }
    })
    .filter(({ before, after }) => before !== after)
    .map(({ path, before, after }) => ({ path, action: before === null ? 'create' : after === null ? 'delete' : 'update', before, after }))
  const notes = await unlistedRoots(projectDir, stacks)
  const installs = await upstreamInstalls(projectDir, packs, stacks)
  const machine = missingCommands([...machineNeeds(enabledFragments(stacks, packs), projectDir, { mise: loop.mise }), ...(containerless && loop.just ? [PARALLEL_JUST] : [])])
  return { stacks: stacks.map(({ pack, roots }) => ({ pack, roots })), machine, architecture: adr ? { path: adr.path, adr: 'planned' } : notChosen ? { path: existing.path, adr: 'not chosen' } : null, notes, unreadable, changes, git, installs, hand, suggested, skipped, starters }
}

/** The stacks the [config] lists, which a detection miss can't drop, else the [detected] ones. */
function listedStacksOf(config, detected) {
  if (!config) return detected
  return Object.values(Object.groupBy(config.stacks, ({ pack }) => pack)).map((group) => ({ pack: group[0].pack, roots: group.map(({ root }) => root) }))
}

/**
 * What `/core:architecture` grills from, as a person reads it: the architecture ADR to amend in
 * place or the path to write one at, which of the app profile and quality attributes it records,
 * and for each listed stack whose pack declares variants, its roots, the variant the ADR chooses,
 * and every variant with its rules doc and the profiles and quality attributes it fits and doesn't.
 */
async function architecture(projectDir) {
  const files = projectFiles(projectDir)
  const packs = await loadPacks()
  const stacks = detectStacks(projectDir, files, packs)
  const listed = listedStacksOf(await mergedConfig(projectDir, stacks), stacks)
  const stacksWithVariants = listed.filter(({ pack }) => variantsOf(packs, pack).variants.length)
  if (!stacksWithVariants.length) {
    process.stdout.write('No stack here declares architecture variants, so there is no architecture to choose.\n')
    return
  }
  const existing = existingArchitectureAdr(projectDir)
  if (existing?.unreadable) throw new SetupError(`${existing.unreadable.path} cannot be read (${existing.unreadable.code}).`)
  const lines = [existing ? `Architecture ADR: ${existing.path}. Amend it in place.` : `Architecture ADR: none yet. Write ${nextArchitectureAdr(adrFiles(projectDir))}.`]
  const missing = existing ? unrecorded(existing.text) : RECORDED
  const recorded = RECORDED.filter((heading) => !missing.includes(heading)).map((heading) => `the ${heading.toLowerCase()}`)
  lines.push(`Recorded: ${recorded.length === RECORDED.length ? recorded.join(' and ') : recorded.length ? `${recorded[0]} only` : 'neither the app profile nor the quality attributes'}.`)
  const diagrams = diagramsPath(projectDir)
  try {
    lines.push(diagramsLine(read(projectDir, diagrams), diagrams))
  } catch (error) {
    if (error instanceof Unreadable) throw new SetupError(`${diagrams} cannot be read (${error.code}).`)
    throw error
  }
  const chosen = existing ? chosenVariants(existing.text) : {}
  for (const { pack, roots } of stacksWithVariants) {
    const { home, variants } = variantsOf(packs, pack)
    const fallback = variants.find((variant) => variant.default)
    const declared = variants.some(({ name }) => name === chosen[pack])
    const choice = chosen[pack] ? `\`${chosen[pack]}\`${declared ? '' : ', which the pack doesn\u2019t declare'}` : `none (the default is \`${fallback?.name}\`)`
    lines.push('', `Stack ${pack}, roots: ${namedRoots(roots)}. Chosen: ${choice}.`)
    for (const { name, title, doc, fits, doesNotFit, default: isDefault } of variants) {
      lines.push(`- \`${name}\`${isDefault ? ' (default)' : ''}: ${title}.`, `  Rules: ${join(home, doc)}`, `  Fits: ${fits}`, `  Doesn't fit: ${doesNotFit}`)
    }
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

/** [change] as a unified diff. */
const diff = ({ path, before, after }) => unifiedDiff({ from: `a/${path}`, before, to: `b/${path}`, after })

/** The plan as a person reads it: the stacks found, what the machine lacks, the architecture choice it leaves open, what to add to the config, and a diff of each change. */
function render({ stacks, machine, architecture: open, notes, unreadable, changes, git, installs, hand, suggested = [], skipped, starters }) {
  const lines = ['Stacks found:', ...(stacks.length ? stacks.map(({ pack, roots }) => `- ${pack}: ${roots.join(', ')}`) : ['- none']), '']
  // What the machine lacks is short and comes first, so a reader shown only the plan's start still sees it.
  if (machine.length) lines.push(MACHINE_HEADING, ...machine.map((line) => `- ${line}`), '')
  // The grill chooses the architecture; the default is what a skip leaves, marked as not chosen.
  if (open?.adr === 'planned') lines.push(`Architecture: no architecture ADR yet. Choose it now with /core:architecture, or skip and this plan writes ${open.path} from each pack\u2019s default variant, marked not chosen.`, '')
  if (open?.adr === 'not chosen') lines.push(`Architecture: ${open.path} doesn\u2019t record the app profile and quality attributes, so the architecture wasn\u2019t chosen from them. Choose it now with /core:architecture, which amends it, or skip.`, '')
  if (notes.length) lines.push(`Add to ${CONFIG_PATH} by hand:`, ...notes.map((note) => `- ${note}`), '')
  if (hand.length) lines.push('By hand:', ...hand.map(({ path, todo }) => `- ${path}: ${todo}`), '')
  // A suggestion is a convenience, not drift, so check never names it.
  if (suggested.length) lines.push('Suggested:', ...suggested.map(({ path, todo }) => `- ${path}: ${todo}`), '')
  if (unreadable.length) lines.push('Cannot read, so not planned:', ...unreadable.map(({ path, code }) => `- ${path} (${code})`), '')
  if (skipped.length) lines.push('Skipped:', ...skipped.map((skip) => `- ${skip}`), '')
  if (git.length) lines.push('Git config:', ...git.map(({ key, before, after }) => `- ${key}: ${before ?? 'unset'} → ${after}`), '')
  if (installs.length) lines.push('Skills to install:', ...installs.map(({ source, skill, command }) => `- ${skill} from ${source}: ${words(command)}`), '')
  const head = `${lines.join('\n')}\n`
  // The starter diffs come last: the steps by hand name each file, and these show what to take.
  const tail = starters?.files.length
    ? `\nStarter changes since ${starters.since}, from the wizard's plan for this project's answers at ${starters.since} and at ${RELEASE}:\n${starters.files.map(diff).join('\n')}`
    : ''
  if (changes.length) return `${head}${changes.map(diff).join('\n')}${tail}`
  return git.length || installs.length ? `${head}${tail}` : `${head}Nothing to change: the project is set up.\n`
}

/** Deletes the file at [path] in [projectDir], and each folder above it that this leaves empty. */
function deleteFile(projectDir, path) {
  rmSync(join(projectDir, path))
  for (let dir = dirname(path); dir !== '.' && !readdirSync(join(projectDir, dir)).length; dir = dirname(dir)) rmdirSync(join(projectDir, dir))
}

function apply(projectDir, { changes, git, installs }) {
  const ours = changes.filter(({ path }) => !PROTECTED.has(path))
  const deleted = ours.filter(({ after }) => after === null)
  const written = ours.filter(({ after }) => after !== null)
  for (const { path } of deleted) deleteFile(projectDir, path)
  for (const { path, after } of written) {
    mkdirSync(dirname(join(projectDir, path)), { recursive: true })
    writeFileSync(join(projectDir, path), after)
    // The session runs apply through Bash, whose check puts back a gated file nothing recorded.
    recordWrite(projectDir, join(projectDir, path))
    if (basename(path) === 'pre-commit') chmodSync(join(projectDir, path), 0o755)
  }
  const left = changes.filter(({ path }) => PROTECTED.has(path))
  const lines = written.length ? [`Wrote ${written.map(({ path }) => path).join(', ')}.`] : []
  if (deleted.length) lines.push(`Deleted ${deleted.map(({ path }) => path).join(', ')}.`)
  for (const { path } of left) {
    lines.push(`Left ${path}: Claude Code protects it, so write it with the Write tool and the content \`plan --json\` gives.`)
  }
  for (const { key, after } of git) {
    const set = spawnSync('git', ['config', '--local', key, after], { cwd: projectDir, encoding: 'utf8' })
    if (set.status === 0) lines.push(`Set ${key} to ${after}.`)
    else lines.push(`Could not set ${key} (${set.stderr.trim().split('\n').at(-1)}): run \`git config --local ${key} ${after}\`.`)
  }
  for (const { source, skill, command } of installs) {
    const why = install(projectDir, command)
    if (why === null) lines.push(`Installed the ${skill} skill from ${source}.`)
    else lines.push(`Could not install the ${skill} skill from ${source} (${why}). Give the user this line to run: ! ${words(command)}`)
  }
  if (lines.length) process.stdout.write(`${lines.join('\n')}\n`)
}

/**
 * Runs the skills CLI [command] in [projectDir], stopped at its timeout: null when it installs,
 * else why not. Its stderr goes to a file, not a pipe, so a process it leaves behind holding the
 * pipe open can't keep `apply` waiting past the timeout.
 */
function install(projectDir, [command, ...args]) {
  const dir = mkdtempSync(join(tmpdir(), 'skrymer-ai-skills-'))
  try {
    const fd = openSync(join(dir, 'stderr.log'), 'w')
    const timeout = installTimeout()
    const run = spawnSync(command, args, { cwd: projectDir, stdio: ['ignore', 'ignore', fd], timeout, killSignal: 'SIGKILL' })
    closeSync(fd)
    if (run.status === 0) return null
    if (run.error?.code === 'ETIMEDOUT') return `timed out after ${timeout} ms`
    return readFileSync(join(dir, 'stderr.log'), 'utf8').trim().split('\n').at(-1) || run.error?.message || `exit ${run.status ?? run.signal}`
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Whether [version] is inside a pack's caret [range]: the same major, or the same minor below 1.0. */
function inRange([major, minor], range) {
  const [wantMajor, wantMinor] = versionIn(range)
  return major === wantMajor && (major > 0 || minor === wantMinor)
}

/**
 * For each listed stack root, each package a pack's `versions` targets that the root's
 * package.json declares outside that range. The installed copy's version wins over the
 * declared range, since a range like `>=3` says little about what runs.
 */
async function staleVersions(projectDir) {
  const listed = await listedStacks(projectDir)
  const stale = []
  for (const { name, fragment } of await loadPacks()) {
    const roots = listed[name]?.roots
    if (!fragment.versions || !Array.isArray(roots)) continue
    for (const root of roots) {
      const manifest = join(root, 'package.json')
      let declared
      try {
        const json = JSON.parse(readFileSync(join(projectDir, manifest), 'utf8'))
        declared = { ...json.dependencies, ...json.devDependencies }
      } catch {
        continue
      }
      for (const [pkg, range] of Object.entries(fragment.versions)) {
        if (typeof declared[pkg] !== 'string') continue
        let found = declared[pkg].match(/\d+(?:\.\d+){0,2}/)?.[0]
        try {
          found = JSON.parse(readFileSync(join(projectDir, root, 'node_modules', pkg, 'package.json'), 'utf8')).version ?? found
        } catch {}
        if (!found || inRange(versionIn(found), range)) continue
        const shown = found.split('.').concat(['0', '0']).slice(0, 3).join('.')
        stale.push(`${manifest}: ${name} targets ${pkg} ${range}, but ${root} has ${shown}, so its skills may be out of date.`)
      }
    }
  }
  return stale
}

/**
 * A line for each verify block the project wrote for a stack another pack's verify supersedes, such as a
 * web-e2e walk of a desktop app's SPA (ADR 0041): it does nothing, so it only misleads. Report only.
 */
const supersededBlocks = (config) =>
  (config?.superseded ?? [])
    .filter(({ own }) => own)
    .map(({ pack, root, by }) => `stacks.${pack}.verify does nothing: the ${by} stack's verify supersedes the ${pack} walk of ${root || '.'} (skrymer-ai ADR 0041). Remove the block; the ${pack} stack keeps its Playwright check.`)

/**
 * Each way [projectDir] has drifted from the workflow, as `problems` (config errors, unlisted roots,
 * pending changes and installs, and stale packs), and the commands the machine lacks, as `machine`:
 * a machine's PATH is no drift of the project, so those are named and don't fail the check.
 */
async function drift(projectDir) {
  const { machine, notes, unreadable, changes, git, installs, hand } = await plan(projectDir)
  const { config, errors = [] } = await loadConfig(projectDir, PLUGIN_ROOT)
  const problems = [
    ...[...errors, ...notes, ...supersededBlocks(config)].map((problem) => `${CONFIG_PATH}: ${problem}`),
    ...unreadable.map(({ path, code }) => `${path}: setup cannot read it (${code}).`),
    ...changes.map(({ path, action }) => `${path}: setup would ${action} it.`),
    ...git.map(({ key, before, after }) => `${key}: setup would set it to ${after}; it is ${before === null ? 'unset' : `"${before}"`}.`),
    ...installs.map(({ source, skill }) => `${installedSkill(skill)}: setup would install the ${skill} skill from ${source}.`),
    ...hand.map(({ path, todo }) => `${path}: ${todo}`),
    ...(await staleVersions(projectDir)),
  ]
  return { problems, machine }
}

async function check(projectDir) {
  const { problems, machine } = await drift(projectDir)
  const lacks = machine.length ? [MACHINE_HEADING, ...machine.map((line) => `- ${line}`)] : []
  if (!problems.length) {
    process.stdout.write(`${['skrymer-ai: no drift.', ...lacks].join('\n')}\n`)
    return
  }
  const lines = ['skrymer-ai: the project has drifted from the workflow. Run /core:setup to fix what it can.', ...problems.map((p) => `- ${p}`), ...lacks]
  process.stdout.write(`${lines.join('\n')}\n`)
  process.exitCode = 1
}

async function main(command, projectDir) {
  if (command === 'plan') {
    const result = await plan(projectDir)
    process.stdout.write(process.argv.includes('--json') ? JSON.stringify(result, null, 2) : render(result))
  } else if (command === 'apply') apply(projectDir, await plan(projectDir))
  else if (command === 'check') await check(projectDir)
  else if (command === 'architecture') await architecture(projectDir)
  else throw new SetupError('usage: setup.mjs plan [--json] | apply | check | architecture')
}

try {
  await main(process.argv[2], process.cwd())
} catch (error) {
  if (!(error instanceof SetupError)) throw error
  process.stderr.write(`skrymer-ai: ${error.message}\n`)
  process.exitCode = 1
}
