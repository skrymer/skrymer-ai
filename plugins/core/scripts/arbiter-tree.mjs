#!/usr/bin/env node
/**
 * Exports the commit a blind arbiter's two positions were judged on, so the arbiter reads that
 * commit and nothing past it: no later commit, no sign-off folder, no resolutions pack (#390).
 *
 *   node arbiter-tree.mjs [--commit <sha>]
 *
 * It writes `git archive`'s export of the commit, HEAD by default, into a fresh directory under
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

const SCRIPT = fileURLToPath(import.meta.url)

class Stop extends Error {}

function main(argv, projectDir) {
  const { values } = parseArgs({ args: argv, options: { commit: { type: 'string', default: 'HEAD' } } })
  const resolved = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${values.commit}^{commit}`], { cwd: projectDir, encoding: 'utf8' })
  if (resolved.status !== 0) throw new Stop(`no commit ${values.commit} in this repo.`)
  const commit = resolved.stdout.trim()
  const archive = spawnSync('git', ['archive', '--format=tar', commit], { cwd: projectDir, maxBuffer: 1024 * 1024 * 1024 })
  if (archive.status !== 0) throw new Stop(`git archive ${commit}: ${String(archive.error ?? archive.stderr).trim().split('\n').at(-1)}`)
  const tree = mkdtempSync(join(tmpdir(), `skrymer-ai-arbiter-${commit.slice(0, 12)}-`))
  const extract = spawnSync('tar', ['-x', '-C', tree], { input: archive.stdout, encoding: 'utf8' })
  if (extract.status !== 0) {
    rmSync(tree, { recursive: true, force: true })
    throw new Stop(`tar: ${extract.stderr.trim().split('\n').at(-1)}`)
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
