#!/usr/bin/env node
/**
 * Exports the commit a blind arbiter's two positions were judged on, so the arbiter reads that
 * commit and nothing past it: no later commit, no sign-off folder, no resolutions pack (#390).
 *
 *   node arbiter-tree.mjs --commit <sha>
 *
 * It writes `git archive`'s export of the commit, from the repo's top, into a fresh directory under
 * the system's temp dir and prints the directory's path. The export holds the commit's tracked
 * files only, with no git dir, so no git command run in it reaches the repo's history, and it sits
 * outside the repo, so nothing beside it is the checkout. The arbiter's brief names it as its tree
 * (`brief.mjs blind-arbiter --commit <sha> --slot tree=<dir>`), and `transcript.mjs check` rejects
 * an arbiter that ran git or touched a path outside it.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { treePrefix } from './arbiter-bounds.mjs'

const SCRIPT = fileURLToPath(import.meta.url)

class Stop extends Error {}

function main(argv, projectDir) {
  const { values } = parseArgs({ args: argv, options: { commit: { type: 'string' } } })
  if (!values.commit) throw new Stop('usage: arbiter-tree.mjs --commit <sha>, the commit both positions were judged on.')
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: projectDir, encoding: 'utf8' })
  if (top.status !== 0) throw new Stop('not in a git repo.')
  const run = (command, args) => spawnSync(command, args, { cwd: top.stdout.trim(), encoding: 'utf8' })
  const resolved = run('git', ['rev-parse', '--verify', '--quiet', `${values.commit}^{commit}`])
  if (resolved.status !== 0) throw new Stop(`no commit ${values.commit} in this repo.`)
  const commit = resolved.stdout.trim()
  // Archived from the repo's top, so a run from a subfolder still exports the whole commit, and
  // through a file, so a large repo is never held in memory.
  const scratch = mkdtempSync(join(tmpdir(), 'skrymer-ai-archive-'))
  const tree = mkdtempSync(join(tmpdir(), treePrefix(commit)))
  try {
    const tar = join(scratch, 'tree.tar')
    const archive = run('git', ['archive', '--format=tar', '-o', tar, commit])
    if (archive.status !== 0) throw new Stop(`git archive ${commit}: ${archive.stderr.trim().split('\n').at(-1)}`)
    const extract = run('tar', ['-x', '-f', tar, '-C', tree])
    if (extract.status !== 0) throw new Stop(`tar: ${extract.stderr.trim().split('\n').at(-1)}`)
  } catch (error) {
    rmSync(tree, { recursive: true, force: true })
    throw error
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  process.stdout.write(`${tree}\n`)
}

if (process.argv[1] === SCRIPT) {
  try {
    main(process.argv.slice(2), process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `arbiter-tree failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
