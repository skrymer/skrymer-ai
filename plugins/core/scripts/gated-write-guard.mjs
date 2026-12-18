#!/usr/bin/env node
/**
 * PreToolUse hook (Bash): refuses a shell command that writes a TDD-gated file. Probity judges
 * RED and GREEN on Write and Edit only, so a `sed -i`, a redirect, a `tee`, a `cp` or `mv`
 * onto the file, or an inline script that writes it would land unjudged. Which files are
 * gated comes from the merged project config, the same list the TDD gate reads.
 *
 * Fails open on any error: a gate that cannot read its input never blocks.
 */

import { readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { denyAs, escapeRegex, isTddGated, loadConfigFor, projectFor } from './config.mjs'
import { commandsOf } from './shell.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A path with an extension, route characters included: `[slug]`, `$postId`, `(group)`, `{-$locale}`, `%C3`. */
const PATH_TOKEN = /[\w./~@+$()[\]{}%-]+\.\w+\b/g

/** A quoted path with an extension, which may hold spaces. */
const QUOTED_PATH = /(['"])([^'"\n]*\.\w+)\1/g

/** Every path [text] names: bare ones, and quoted ones whole. */
const pathsIn = (text) => [...new Set([...(text.match(PATH_TOKEN) ?? []), ...[...text.matchAll(QUOTED_PATH)].map(([, , path]) => path)])]

const CD = /\bcd\s+(['"]?)([^\s;&|'"]+)\1/g

/** The shell's directory and each directory [command] changes into. */
const dirsOf = (command, cwd) => [cwd, ...[...command.matchAll(CD)].map(([, , dir]) => resolve(cwd, dir))]

/**
 * Whether [token], a path as the command names it, is a gated file of the checkout holding it,
 * read from the shell's directory or from any directory the command changes into.
 */
function isGated(token, command, { cwd, gated }) {
  return dirsOf(command, cwd).some((dir) => gated(resolve(dir, token)))
}

/** A `sed` or `perl` in-place edit, its flag spelled `-i`, `-Ei`, `-i.bak`, `-pi` or `--in-place`. */
const IN_PLACE = /\b(?:sed|perl)\b[^|]*\s(?:-[a-zA-Z]*i|--in-place)/

/** A redirect, `tee`, or an in-place edit aimed at [path], its operator outside quotes. */
function writesWithShell({ text, code }, path) {
  const write = new RegExp(`(?:>>|>\\|?|\\btee\\b(?:\\s+(?:-a|--append))?)\\s*['"]?${escapeRegex(path)}(?![\\w./-])`, 'g')
  return [...text.matchAll(write)].some(({ index }) => code[index] === text[index]) || (IN_PLACE.test(code) && text.includes(path))
}

const COPY = /\b(?:cp|mv|install)\s+(.*)$/

/** A redirection token such as `2>/dev/null` or `&>log`, or a bare one whose target is the next token. */
const REDIRECT = /^(?:\d*|&)>>?/

/**
 * The files a `cp`, `mv` or `install` writes: its destination, or each source's name inside
 * it when the destination is a directory (`-t dir`, a trailing `/`, or a name without an
 * extension).
 */
function copyTargets({ text, code }) {
  const copy = code.match(COPY)
  if (!copy) return []
  const args = text.slice(copy.index + copy[0].length - copy[1].length).trim().split(/\s+/).map((arg) => arg.replace(/['"]/g, ''))
  const operands = []
  let directory = null
  for (let i = 0; i < args.length; i++) {
    if (REDIRECT.test(args[i])) {
      if (args[i].replace(REDIRECT, '') === '') i++
    } else if (args[i] === '-t' || args[i] === '--target-directory') directory = args[++i]
    else if (args[i].startsWith('--target-directory=')) directory = args[i].split('=')[1]
    else if (!args[i].startsWith('-')) operands.push(args[i])
  }
  if (directory === null) {
    const destination = operands.pop()
    if (destination === undefined) return []
    if (!destination.endsWith('/') && /\.\w+$/.test(basename(destination))) return [destination]
    directory = destination
  }
  return operands.map((source) => join(directory, basename(source)))
}

/**
 * A write call in an inline script: `open` in a writing mode or `appendFile`, `writeFile` or
 * `createWriteStream` with its target captured, or a call whose target is not its first argument.
 */
const SCRIPT_WRITE =
  /open\(([^)]*)['"](?:[wax]|r\+)[bt+]*['"]|(?:writeFile|appendFile)(?:Sync)?\(([^,)]*)|createWriteStream\(([^,)]*)|\.write_(?:text|bytes)\(|shutil\.(?:copy\w*|move)\(|os\.(?:rename|replace)\(|(?:copyFile|rename)(?:Sync)?\(/g

/**
 * An inline Python or Node script that names [path] and writes a file it does not name as a
 * literal ungated path. A variable, an expression, or a call whose target is not captured is
 * taken as possibly the gated file.
 */
function scriptWrites(command, path, scope) {
  if (!/\b(?:python3?|node)\b/.test(command) || !command.includes(path)) return false
  return [...command.matchAll(SCRIPT_WRITE)].some(([, openArgs, writeFileTarget, streamTarget]) => {
    const literal = (openArgs ?? writeFileTarget ?? streamTarget ?? '').match(/^\s*['"]([^'"]+)['"]/)
    return literal === null || isGated(literal[1], command, scope)
  })
}

/**
 * The paths [command], run in [scope]'s `cwd`, writes through the shell that [scope]'s `gated`
 * holds TDD-gated: a redirect, `tee`, an in-place edit, a copy or move onto one, or an inline
 * script that writes one. The conformance check reads a transcript's commands through it.
 */
export function offendingPaths(command, scope) {
  const offending = new Set()
  for (const segment of commandsOf(command)) {
    for (const path of pathsIn(segment.text)) {
      if (writesWithShell(segment, path) && isGated(path, command, scope)) offending.add(path)
    }
    for (const target of copyTargets(segment)) {
      if (isGated(target, command, scope)) offending.add(target)
    }
  }
  for (const path of pathsIn(command)) {
    if (isGated(path, command, scope) && scriptWrites(command, path, scope)) offending.add(path)
  }
  return [...offending]
}

/**
 * `{ gated }`, whether a file is TDD-gated in the checkout holding it, for [command] run in [cwd]
 * of the project at [projectDir]: any path the command names may sit in a worktree of the
 * project, with the roots taken there. `{ errors }` when the config is broken, `{}` with no
 * config. The conformance check judges a transcript's commands through it, as this guard does.
 */
export async function gatedFor(projectDir, command, cwd, pluginRoot = PLUGIN_ROOT) {
  const { dir: home, config, errors } = await loadConfigFor(projectDir, join(cwd, '_'), pluginRoot)
  if (errors) return { errors }
  if (!config) return {}
  const checkouts = new Map([[home, config.tdd]])
  const named = dirsOf(command, cwd).flatMap((dir) => [join(dir, '_'), ...command.split(/[\s'"=<>|;&()]+/).filter((word) => word.includes('/')).map((word) => resolve(dir, word))])
  for (const file of named) {
    const checkout = projectFor(projectDir, file)
    if (checkouts.has(checkout)) continue
    const { config: own } = await loadConfigFor(projectDir, file, pluginRoot)
    checkouts.set(checkout, own?.tdd ?? null)
  }
  const gated = (file) => {
    const checkout = projectFor(projectDir, file)
    const tdd = checkouts.get(checkout)
    return tdd ? isTddGated(checkout, file, tdd.files, tdd.ignore) : isTddGated(home, file, config.tdd.files, config.tdd.ignore)
  }
  return { gated }
}

async function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const command = payload?.tool_input?.command
  if (typeof command !== 'string') return
  const projectDir = process.env.CLAUDE_PROJECT_DIR
  const cwd = payload.cwd ?? projectDir
  const { gated, errors } = await gatedFor(projectDir, command, cwd)
  if (errors) {
    const message = `skrymer-ai: the gated-write guard is off until the project config is fixed:\n${errors.join('\n')}`
    process.stdout.write(JSON.stringify({ systemMessage: message }))
    return
  }
  if (!gated) return
  const offending = offendingPaths(command, { cwd, gated })
  if (offending.length === 0) return
  process.stdout.write(
    JSON.stringify(
      denyAs(
        'gated-write-guard',
        `Project convention: ${offending.join(', ')} is TDD-gated, and Probity judges only Write ` +
          'and Edit, so write it with Edit/Write, not a shell command. To change a copy, write it ' +
          'outside the gated trees, such as an absolute /tmp/ path named as a literal. An inline ' +
          'script that only reads the file can run from a script file instead.'
      )
    )
  )
}

// Run as the hook, the path it was started by real-pathed as Node real-paths the module's own.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main()
  } catch {
    // Fail open: a gate that cannot read its input must not block a command.
  }
}
