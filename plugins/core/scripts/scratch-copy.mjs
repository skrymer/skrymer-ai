#!/usr/bin/env node
/**
 * Copies the repo to a scratch directory a judge can mutate and run tests in, and prints its path.
 *
 *   node scratch-copy.mjs
 *
 * The copy, from the repo's top, holds what git tracks and what it would track, as it stands now,
 * and nothing git ignores: a whole `cp -r` of a repo with its installs and builds fills a small
 * `/tmp`. Beside each copied `package.json` it makes a `node_modules` of its own whose packages
 * link the installed ones, so tests run with no install. Only the packages, `.bin` and pnpm's `.pnpm`
 * are links. The installer's own files are copied, and any other dot-folder is left out, as a run
 * writes there: Vitest's `.vite/`, or `.tmp/` when a tsconfig keeps its build info in it. So a run in
 * the copy leaves the project's `node_modules` as it was. A workspace's own package leads to the
 * copy's, or a mutant in it would never reach the tests of the package that uses it.
 *
 * Hard links are no way to do this: a write through one changes the project's file. Neither is an
 * install, which pnpm starts by itself before a run whose dependencies look out of date, writing
 * through the links into the project's packages. The note on stderr names the setting that stops it.
 */

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(import.meta.url)

/** The dot-folders of a `node_modules` that are linked. A generated `.prisma` needs no link: its package finds it from where it is installed. */
const LINKED = new Set(['.bin', '.pnpm'])

class Stop extends Error {}

function main(projectDir) {
  const git = (...args) => spawnSync('git', args, { cwd: projectDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const found = git('rev-parse', '--show-toplevel')
  if (found.status !== 0) throw new Stop('not in a git repo, so there is no telling what to copy.')
  const top = realpathSync(found.stdout.trim())
  const listed = git('-C', top, 'ls-files', '-co', '--exclude-standard', '-z')
  if (listed.status !== 0) throw new Stop(`git ls-files: ${listed.stderr.trim().split('\n').at(-1)}`)
  const copy = mkdtempSync(join(realpathSync(tmpdir()), 'skrymer-ai-scratch-'))
  const unread = []
  try {
    const paths = [...new Set(listed.stdout.split('\0').filter(Boolean))]
    for (const path of paths) if (!copyPath(join(top, path), join(copy, path))) unread.push(path)
    for (const path of paths.filter((each) => basename(each) === 'package.json')) {
      const installed = join(top, dirname(path), 'node_modules')
      if (existsSync(installed)) linkPackages(installed, join(copy, dirname(path), 'node_modules'), top, copy)
    }
  } catch (error) {
    rmSync(copy, { recursive: true, force: true })
    throw error
  }
  process.stdout.write(`${copy}\n`)
  if (unread.length) process.stderr.write(`Left out, as it can't be read: ${unread.join(', ')}\n`)
  process.stderr.write(
    'Run its tests with pnpm_config_verify_deps_before_run=false, or pnpm installs through the links into the project. Never install there.\n' +
      'What git ignores is not in it: copy in by hand a file the tests need, such as an .env.\n' +
      'Run them once before any mutation: a test that fails there already proves no kill.\n' +
      'Undo one mutation before the next, use the one copy throughout, and delete it when done.\n'
  )
}

/** Copies the file or link at [from] to [to]; a path git lists that is gone, another repo's folder, or a `node_modules` that is a link, is left out. False when the file may not be read. */
function copyPath(from, to) {
  const stat = lstatSync(from, { throwIfNoEntry: false })
  if (!stat || stat.isDirectory() || basename(from) === 'node_modules') return true
  mkdirSync(dirname(to), { recursive: true })
  if (stat.isSymbolicLink()) symlinkSync(readlinkSync(from), to)
  else {
    try {
      copyFileSync(from, to)
    } catch (error) {
      if (error.code !== 'EACCES') throw error
      return false
    }
  }
  return true
}

/** Makes [to] a folder linking each package installed in [from], one of the repo at [top] itself to its counterpart in [copy]. */
function linkPackages(from, to, top, copy) {
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    if (existsSync(join(to, name))) continue
    const stat = statSync(join(from, name), { throwIfNoEntry: false })
    if (!stat) continue
    if (name.startsWith('@')) linkPackages(join(from, name), join(to, name), top, copy)
    else if (stat.isDirectory() && name.startsWith('.') && !LINKED.has(name)) continue
    else if (stat.isDirectory()) symlinkSync(counterpart(realpathSync(join(from, name)), top, copy), join(to, name), 'dir')
    else copyFileSync(join(from, name), join(to, name))
  }
}

/** Where the copy's link to the package at [real] leads: the [copy]'s own when the repo at [top] is or holds its source, else the installed one. */
function counterpart(real, top, copy) {
  const path = relative(top, real)
  const own = join(copy, path)
  return path.split(sep)[0] !== '..' && existsSync(own) ? own : real
}

if (process.argv[1] === SCRIPT) {
  try {
    main(process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `scratch-copy failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
