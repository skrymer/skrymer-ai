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
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Where the wizard records the answers a project was made from, and the release it took them at. */
export const ANSWERS_PATH = '.claude/skrymer-ai.answers.json'

/** The marketplace's key in a project's settings, whose source names the repository its releases are tagged in. */
const MARKETPLACE = 'skrymer-ai'

/** How long cloning a release may take before setup gives up on it. */
const CLONE_TIMEOUT_MS = 120_000

/** Why setup can't name the starters a release changed: a release it can't fetch, or one whose wizard refuses the answers. */
export class StarterError extends Error {}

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
 * unless the hoist `drop`s it. The wizard's own record of the answers is no starter.
 */
export function starterFiles(steps) {
  const files = new Map()
  for (const step of steps) {
    const at = (path) => (step.root ? posix.join(step.root, path) : posix.normalize(path))
    if (step.write) {
      if (at(step.write) !== ANSWERS_PATH) files.set(at(step.write), step.content())
    } else if (step.edit && files.has(at(step.edit))) {
      files.set(at(step.edit), step.change(files.get(at(step.edit))))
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

/** What git prints for [args] in [cwd], or null when it fails. */
function gitIn(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : null
}

/**
 * The release the project in [projectDir] took its starters at: the one its [answers] record, else,
 * for a project made before the wizard recorded it, the tag the settings pinned in the commit that
 * added the answers file (the wizard's own commit); null when neither names a release.
 */
export function recordedRelease(projectDir, answers) {
  if (typeof answers.release === 'string') return answers.release
  const added = gitIn(projectDir, 'log', '--diff-filter=A', '--format=%H', '--', ANSWERS_PATH)?.split('\n').filter(Boolean).at(-1)
  if (!added) return null
  try {
    const ref = JSON.parse(gitIn(projectDir, 'show', `${added}:./.claude/settings.json`) ?? '').extraKnownMarketplaces?.[MARKETPLACE]?.source?.ref
    return releaseNumbers(ref) ? ref : null
  } catch {
    return null
  }
}

/** Where git clones the marketplace whose settings [source] is from: a GitHub repo, a git URL, or a local checkout. */
export const sourceUrl = (source) => (source?.source === 'github' ? `https://github.com/${source.repo}.git` : source?.url ?? source?.path)

/**
 * The core plugin of release [tag], cloned once from the marketplace's [source] into the project's
 * git dir (a temp dir outside a repository), where later runs reuse it: a release tag is never moved
 * (ADR 0022). Throws a StarterError naming the tag and the source when the clone fails.
 */
export function releaseCheckout(projectDir, source, tag) {
  const common = gitIn(projectDir, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  const home = common ? join(common, 'skrymer-ai', 'releases') : mkdtempSync(join(tmpdir(), 'skrymer-ai-releases-'))
  const dest = join(home, tag)
  const core = join(dest, 'plugins', 'core')
  if (existsSync(join(core, 'scripts', 'new.mjs'))) return core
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
  rmSync(dest, { recursive: true, force: true })
  renameSync(part, dest)
  return core
}

/**
 * The starter files the wizard of the core plugin at [pluginRoot] writes for [answers]: its own
 * `creators`, `readAnswers` and `plan` (each release's wizard has them, `plan` taking the folder it
 * builds in, which must be empty), on a machine with nothing on it, so no step probes the machine.
 * Throws a StarterError with the wizard's reason when it refuses the answers.
 */
export async function releaseStarters(pluginRoot, answers) {
  const dir = mkdtempSync(join(tmpdir(), 'skrymer-ai-starters-'))
  try {
    const wizard = await import(pathToFileURL(join(pluginRoot, 'scripts', 'new.mjs')).href)
    const packs = await wizard.creators(pluginRoot)
    const checked = wizard.readAnswers(JSON.stringify(answers), ANSWERS_PATH, packs)
    return starterFiles(wizard.plan(dir, checked, packs, '', { has: () => false }, { login: '' }))
  } catch (error) {
    throw new StarterError(error.message)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
