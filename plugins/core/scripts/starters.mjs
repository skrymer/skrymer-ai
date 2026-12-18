/**
 * The wizard's starter files across releases (ADR 0047). The wizard writes a project's starter files
 * once, from its packs and the answers it was given, and leaves them to the project; setup never
 * writes them. So when a project moves to a newer release, setup names each starter that release
 * changed, as copier's update and cruft's check do: it plans the wizard's steps for the project's
 * recorded answers twice, with the release the project was made from (or last took) and with its own,
 * takes the files each plan writes, and compares the two with what the project holds.
 *
 * A starter file is one a `write` step writes, as every later `edit` step and `hoist` leaves it.
 * A file only a scaffolder wrote, such as the build Initializr generates, is the scaffolder's, though
 * a step edits it: no plan can say what it held without running the scaffolder.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gitIn } from './config.mjs'

/** Where the wizard records the answers a project was made from, and the release it took them at. */
export const ANSWERS_PATH = '.claude/skrymer-ai.answers.json'

/** The marketplace's key in a project's settings, whose source names the repository its releases are tagged in. */
export const MARKETPLACE = 'skrymer-ai'

/** The release this core ships in: its version as a tag, which setup pins and the wizard records. */
export const RELEASE = `v${JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '.claude-plugin', 'plugin.json'), 'utf8')).version}`

/** How long cloning a release may take before setup gives up on it. */
const CLONE_TIMEOUT_MS = 120_000

/**
 * Why setup can't name the starters a release changed: a release it can't fetch, or one whose wizard
 * can't plan, its message ending in no stop. One whose wizard refuses the answers carries `refused`.
 */
export class StarterError extends Error {
  constructor(message, { refused = false } = {}) {
    super(message.trim().replace(/\.$/, ''))
    this.refused = refused
  }
}

/** The three numbers of release tag [tag], or null when it is no release tag. */
export const releaseNumbers = (tag) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag ?? '')?.slice(1).map(Number) ?? null

/** Whether release tag [a] comes before [b]. */
export function releasedBefore(a, b) {
  const [x, y] = [a, b].map(releaseNumbers)
  const at = x.findIndex((part, i) => part !== y[i])
  return at >= 0 && x[at] < y[at]
}

/**
 * The starter files [steps] write, a wizard plan's, by their paths from the project: each `write`
 * at its step's `root`, with every later `edit` of it applied, moved up by a `hoist` of its folder
 * unless the hoist `drop`s it. An `edit` of a file no step wrote makes a starter from its `absent`
 * text when it has one, as the wizard does where the scaffolder left none; the scaffolder may have
 * written one, so the project's copy may read as changed, the safe side. The wizard's own record of
 * the answers is no starter.
 */
export function starterFiles(steps) {
  const files = new Map()
  for (const step of steps) {
    const at = (path) => (step.root ? posix.join(step.root, path) : posix.normalize(path))
    if (step.write) {
      if (at(step.write) !== ANSWERS_PATH) files.set(at(step.write), step.content())
    } else if (step.edit && (files.has(at(step.edit)) || step.absent !== undefined)) {
      files.set(at(step.edit), step.change(files.get(at(step.edit)) ?? step.absent))
    } else if (step.hoist) {
      const folder = `${at(step.hoist)}/`
      for (const [path, content] of [...files]) {
        if (!path.startsWith(folder)) continue
        files.delete(path)
        const inside = path.slice(folder.length)
        if (!(step.drop ?? []).includes(inside.split('/')[0])) files.set(at(inside), content)
      }
    }
  }
  return files
}

/**
 * Each starter whose content differs between [before] and [after], the starters of an older release
 * and of this one, with how the project holds it, [read] giving a path's content or null: `changed`,
 * `added` or `removed` by the release, and the project's file `untouched` (as the older release
 * wrote it), `edited` or `missing`. A file the project already holds as this release writes it is
 * taken, and one the release dropped that the project no longer holds needs nothing.
 */
export function starterChanges(before, after, read) {
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort()
  return paths.flatMap((path) => {
    const [old, current] = [before.get(path) ?? null, after.get(path) ?? null]
    if (old === current) return []
    const held = read(path)
    if (held === current) return []
    const change = old === null ? 'added' : current === null ? 'removed' : 'changed'
    const state = held === null ? 'missing' : held === old ? 'untouched' : 'edited'
    return [{ path, change, state, before: old, after: current }]
  })
}

/** The first release whose wizard records `release` in the answers, so no project it made needs one inferred. */
export const FIRST_RECORDING = 'v0.6.0'

/**
 * The release the project in [projectDir] took its starters at, as `{ release }`: the one its
 * [answers] record, else, for a project made before the wizard recorded it, the tag the settings
 * pinned in the commit that added the answers file (the wizard's own commit). The release is null
 * when neither names one, and `why` says when git's answer can't be trusted: `shallow`, a shallow
 * clone, whose oldest commit may be no wizard commit; `pinned`, a `pin` at a release whose wizard
 * records it, as setup's own does, which only a squashed history or a pin bumped in that commit
 * gives, and which would hide the changes since the release that really made the project.
 */
export function recordedRelease(projectDir, answers) {
  if (typeof answers?.release === 'string') return { release: answers.release }
  const added = gitIn(projectDir, ['log', '--diff-filter=A', '--format=%H', '--', ANSWERS_PATH])?.split('\n').filter(Boolean).at(-1)
  if (!added) return { release: null }
  if (gitIn(projectDir, ['rev-parse', '--is-shallow-repository']) === 'true') return { release: null, why: 'shallow' }
  let ref
  try {
    ref = JSON.parse(gitIn(projectDir, ['show', `${added}:./.claude/settings.json`]) ?? '').extraKnownMarketplaces?.[MARKETPLACE]?.source?.ref
  } catch {
    return { release: null }
  }
  if (!releaseNumbers(ref)) return { release: null }
  return releasedBefore(ref, FIRST_RECORDING) ? { release: ref } : { release: null, why: 'pinned', pin: ref }
}

/**
 * Where git clones the marketplace whose settings [source] is from: a GitHub repo, a git URL, or a
 * local checkout. Any other source, such as a marketplace.json URL, holds no tags to clone.
 */
export function sourceUrl(source) {
  if (source.source === 'github') return `https://github.com/${source.repo}.git`
  if (source.source === 'git') return source.url
  if (source.source === 'directory') return source.path
  throw new StarterError(`the marketplace's ${source.source} source holds no release tags to clone`)
}

/**
 * The core plugin of release [tag], cloned once from the marketplace's [source] into the project's
 * git dir (a temp dir outside a repository), where later runs reuse it: a release tag is never moved
 * (ADR 0022); a temp dir, outside a repository, is removed as the process exits. Every worktree shares
 * the git dir, so a clone another run finished first is kept. Throws a StarterError naming the tag and
 * the source when the clone fails.
 *
 * Running the release's wizard runs code from that source, as setup already runs the project's own
 * config module: the project's settings are trusted as its code is.
 */
export function releaseCheckout(projectDir, source, tag) {
  const common = gitIn(projectDir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const home = common ? join(common, 'skrymer-ai', 'releases') : temporary()
  const dest = join(home, tag)
  const core = join(dest, 'plugins', 'core')
  const done = () => existsSync(join(core, 'scripts', 'new.mjs'))
  if (done()) return core
  const url = sourceUrl(source)
  mkdirSync(home, { recursive: true })
  const part = `${dest}.part-${process.pid}`
  rmSync(part, { recursive: true, force: true })
  const clone = spawnSync('git', ['clone', '--quiet', '--depth', '1', '--branch', tag, '--', url, part], {
    encoding: 'utf8',
    timeout: CLONE_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
  if (clone.status !== 0) {
    rmSync(part, { recursive: true, force: true })
    const why = clone.error?.code === 'ETIMEDOUT' ? `timed out after ${CLONE_TIMEOUT_MS} ms` : clone.stderr?.trim().split('\n').at(-1) || clone.error?.message || `exit ${clone.status}`
    throw new StarterError(`can't fetch ${tag} from ${url} (${why})`)
  }
  if (!done()) {
    rmSync(dest, { recursive: true, force: true })
    try {
      renameSync(part, dest)
    } catch (error) {
      // Another run renamed its clone in between.
      if (!done()) throw error
    }
  }
  rmSync(part, { recursive: true, force: true })
  return core
}

/** A temp dir for releases cloned outside a repository, removed as the process exits. */
function temporary() {
  const dir = mkdtempSync(join(tmpdir(), 'skrymer-ai-releases-'))
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/**
 * The starter files the wizard of the core plugin at [pluginRoot] writes for [answers]: its own
 * `creators`, `readAnswers` and `plan` (each release's wizard has them, `plan` taking the folder it
 * builds in, which must be empty), on a machine with nothing on it, so no step probes the machine.
 * Throws a StarterError with the wizard's reason, marked `refused` when it refuses the answers, as an
 * older project's answers may lack a question a later release added.
 */
export async function releaseStarters(pluginRoot, answers) {
  const dir = mkdtempSync(join(tmpdir(), 'skrymer-ai-starters-'))
  try {
    const wizard = await import(pathToFileURL(join(pluginRoot, 'scripts', 'new.mjs')).href)
    const packs = await wizard.creators(pluginRoot)
    let checked
    try {
      checked = wizard.readAnswers(JSON.stringify(answers), ANSWERS_PATH, packs)
    } catch (error) {
      throw new StarterError(error.message, { refused: true })
    }
    return starterFiles(wizard.plan(dir, checked, packs, '', { has: () => false }, { login: '' }))
  } catch (error) {
    throw error instanceof StarterError ? error : new StarterError(error.message)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
