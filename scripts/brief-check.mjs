#!/usr/bin/env node
/**
 * This repo's PreToolUse hook on Bash: refuses to post an agent brief, an issue or a comment with an
 * `## Agent Brief` heading, unless an adversary passed that exact file (verdicts.mjs).
 *
 * It judges the file as it is before the command runs, so a brief is written in one call and posted
 * in another. A command it can't read as posting an issue goes through, and so does a call whose
 * input it can't read.
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { commandsOf } from '../plugins/core/scripts/shell.mjs'
import { mainCheckout, newestVerdict, sha256Of, transcriptsOf, verdictsIn } from './verdicts.mjs'

/** A post anywhere in a command, in `$(…)` or a function too. One in a double-quoted `"$(…)"` isn't seen. */
const POSTS = /(?<![\w./-])gh\s+(?:-\S+\s+(?:[^\s-]\S*\s+)?)*issue\s+(?:comment|create|edit|new)\b/
const HEADING = /^ {0,3}#{1,6}\s+Agent Brief\b/im
/** The heading in a command: on a line of its own, or opening the body it is given. */
const INLINE = /(?:^|(?:--body|-b)[=\s]+["'])\s*#{1,6}\s+Agent Brief\b/im
const HEREDOC = /(?<!<)<<(?!<)/
const BODY_FILE = /\s(?:--body-file|-F)(?![\w-])/
const BODY = /\s(?:--body|-b)(?![\w-])/
const VALUE = /^[=\s]*("[^"]*"|'[^']*'|[^\s;|&)]+)/
/** A body that is nothing but what the shell puts there. */
const FILLED_IN = /^[=\s]*(?:"?(?:\$\(|`)|"\$\{?\w+\}?"|\$\{?\w+\}?(?=\s|$))/

const HOW = 'Send the adversary agent its full path, or the new version to the one that checked it before. It ends with VERDICT: PASS and the file\'s SHA-256 when nothing blocks it.'

const UNREAD = "Whether this holds an agent brief can't be read here. Post it with --body-file and the file's full path, once the file is written."

/** Why [command], run in [cwd], may not run, or null. */
export function refusalOf({ command, cwd, verdictOn }) {
  const joined = command.replaceAll(/\\\n/g, ' ')
  const posts = commandsOf(joined).filter(({ code }) => POSTS.test(code))
  if (!posts.length) return null
  if (INLINE.test(joined)) return 'An agent brief is posted from a file an adversary passed. Write it to a file in a call of its own, have the adversary agent check that file, then post it with --body-file.'
  for (const { text, code } of posts) {
    // The flag is looked for outside quotes, and its value read from the text as written.
    const after = (flag) => {
      const found = flag.exec(code)
      return found ? text.slice(found.index + found[0].length) : ''
    }
    const given = VALUE.exec(after(BODY_FILE))?.[1]
    // A body this command writes itself is in it, and was read above.
    if (!given && FILLED_IN.test(after(BODY)) && !HEREDOC.test(joined)) return UNREAD
    if (!given) continue
    const path = pathOf(given, joined, cwd)
    let bytes = null
    try {
      bytes = path && readFileSync(path)
    } catch {}
    if (!bytes) {
      if (HEREDOC.test(joined)) continue
      return UNREAD
    }
    if (!HEADING.test(bytes.toString('utf8'))) continue
    const found = verdictOn(sha256Of(bytes))
    if (found?.verdict === 'PASS') continue
    return found ? `The adversary blocked the brief in ${path}. Fix what it found. ${HOW}` : `No adversary passed the brief in ${path} as it is now. ${HOW}`
  }
  return null
}

/** The path [given] names, with the variables [command] itself sets, or null where one isn't known. */
function pathOf(given, command, cwd) {
  const known = { HOME: homedir(), PWD: cwd, ...Object.fromEntries([...command.matchAll(/(?:^|[\s;&(])(\w+)=["']?([^\s;&"'$`()]+)["']?(?=[\s;&]|$)/gm)].map(([, name, value]) => [name, value])) }
  const path = given
    .replaceAll(/["']/g, '')
    .replace(/^~(?=\/)/, homedir())
    .replaceAll(/\$(?:\{(\w+)\}|(\w+))/g, (whole, braced, bare) => known[braced ?? bare] ?? whole)
  return path === '-' || /[$`]/.test(path) ? null : resolve(cwd, path)
}

if (import.meta.main) {
  try {
    const { cwd, tool_input: { command } } = JSON.parse(readFileSync(0, 'utf8'))
    const verdictOn = (hash) => newestVerdict(verdictsIn(transcriptsOf(mainCheckout(import.meta.dirname))), (version) => version === hash)
    const reason = refusalOf({ command, cwd, verdictOn })
    if (reason) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }))
  } catch {
    // Fails open, as this repo's other gates do.
  }
}
