#!/usr/bin/env node
/**
 * SessionStart, Stop, SubagentStart and SubagentStop hook: records the session against the issue
 * its branch names, so the retro can read every session that worked on an issue, not only the
 * sign-off's, and logs each session start (with its source) and each subagent's start and end to
 * the issue's workflow event log (events.mjs).
 *
 * The issues are the numbers the branch names, by `issuesOfBranch`'s rule (`42-cart-total`,
 * `feat/issue-42`, `328-329-retro`), each recorded and logged under its own. A session on
 * origin's default branch, on a branch naming no issue, or with a detached HEAD is not recorded.
 * The ledger is
 * `<git common dir>/skrymer-ai/sessions/<issue>.tsv`, so every worktree's sessions of one issue
 * meet there and it is never committed. One row per event, no header:
 * `time<TAB>event<TAB>source<TAB>session id<TAB>branch<TAB>transcript path`, where the event is
 * `start` (its source `startup`, `resume`, `clear`, `compact` or `fork`) or `stop` (source `-`).
 * Every start is a row, so resumes, clears and compactions can be counted; a Stop is a row only
 * the first time it sees a session and transcript in that ledger, so a session that switched onto
 * the issue's branch after it started is still recorded, without a row per turn.
 *
 * Fails open and prints nothing: a SessionStart hook's stdout would become the session's context.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { logEvent } from './events.mjs'

const SCRIPT = fileURLToPath(import.meta.url)

/** The ledger directory, under the repo's common git dir. */
export const LEDGER_DIR = join('skrymer-ai', 'sessions')

const BOT_BRANCH = /^(?:dependabot|renovate)\//i
const PREFIXED = /^(?:issue[-_]?|gh-)((?:\d+[-_])*\d+)(?:[-_]|$)/i
const BEFORE_A_WORD = /^((?:\d+[-_])*\d+)[-_][a-z]/i
const YEAR = /^(?:19|20)\d\d$/

/**
 * The issues [branch] names, each without leading zeros: the numbers its last path segment starts
 * with after `issue-`, `issue_` or `gh-` (`issue-42`, `gh-7-8`), or, with no prefix, numbers
 * followed by a word (`42-cart-total`, `328-329-retro`), unless the first is a year
 * (`2026-release`). A bot's update branch (`dependabot/`, `renovate/`), a bare number (`hotfix/1`),
 * a version (`release/2026-01`) and issue 0 name none.
 */
export function issuesOfBranch(branch) {
  const name = branch ?? ''
  if (BOT_BRANCH.test(name)) return []
  const segment = name.split('/').at(-1)
  const prefixed = PREFIXED.exec(segment)?.[1]
  const bare = prefixed ? null : BEFORE_A_WORD.exec(segment)?.[1]
  const numbers = (prefixed ?? bare ?? '').split(/[-_]/).filter(Boolean)
  if (bare && YEAR.test(numbers[0])) return []
  return [...new Set(numbers.map((number) => number.replace(/^0+(?=\d)/, '')))].filter((number) => number !== '0')
}

/** Which branches name an issue, as `issuesOfBranch` reads them, for every message that says why nothing was recorded. */
export const BRANCH_RULE = "Its last path segment starts with the issue's number after `issue-` or `gh-`, or before a word (`issue-42`, `42-cart-total`), and the default branch names none."

/** The ledger of [issue] in the repo whose common git dir is [commonDir]. */
export const ledgerFile = (commonDir, issue) => join(commonDir, LEDGER_DIR, `${issue}.tsv`)

/** The rows of the ledger at [file], each `{ at, event, source, session, branch, transcript }`. */
export function readLedger(file) {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))
    .filter((fields) => fields.length === 6)
    .map(([at, event, source, session, branch, transcript]) => ({ at, event, source, session, branch, transcript }))
}

const field = (value) => String(value ?? '').replace(/[\t\r\n]+/g, ' ')

/** The text of [file] trimmed, or null when it can't be read. */
function read(file) {
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    return null
  }
}

/** What a symbolic ref file's [text] points to under [prefix], or null. */
const target = (text, prefix) => (text?.startsWith(`ref: ${prefix}`) ? text.slice(`ref: ${prefix}`.length) : null)

/**
 * The issues the repo at [cwd] is working on, as `{ issues, branch, common }` (common: its common
 * git dir), or null on the default branch, a branch naming no issue, a detached HEAD or outside
 * a repo. It reads git's own files rather than running git, so a gate that logs its decision
 * stays well within its hook timeout and a Stop hook adds nothing to a turn's end: the nearest
 * `.git` up from [cwd] (a worktree's `.git` file names its git dir, whose `commondir` names the
 * common one), its `HEAD`, and origin's `HEAD`, the default branch as `branch.mjs`'s
 * `defaultBranch` reads it first. Without origin/HEAD that falls back to origin/main, whose name
 * starts with no number, so the two agree on every branch that could name an issue.
 */
export function issueAt(cwd) {
  const at = branchAt(cwd)
  const issues = issuesOfBranch(at?.branch)
  return !issues.length || at.branch === at.trunk ? null : { issues, branch: at.branch, common: at.common }
}

/**
 * The branch the repo at [cwd] is on when nothing is recorded there since it names no issue, else null: a default branch, a
 * bot's and a detached HEAD are meant to record nothing. With no origin/HEAD to tell the default branch, it is main or master.
 */
export function namelessBranch(cwd) {
  const at = branchAt(cwd)
  if (!at?.branch || BOT_BRANCH.test(at.branch) || (at.trunk ? [at.trunk] : ['main', 'master']).includes(at.branch)) return null
  return issuesOfBranch(at.branch).length ? null : at.branch
}

/** The repo at [cwd] as git's own files have it, `{ branch, trunk, common }`: the branch checked out, origin's default one, each null when there is none, and the common git dir; null outside a repo. */
function branchAt(cwd) {
  if (!cwd) return null
  let dir = resolve(cwd)
  while (!existsSync(join(dir, '.git'))) {
    if (dirname(dir) === dir) return null
    dir = dirname(dir)
  }
  const dotGit = join(dir, '.git')
  const pointer = statSync(dotGit).isFile() ? /^gitdir:\s*(.+)$/m.exec(read(dotGit) ?? '')?.[1] : null
  const gitDir = pointer ? resolve(dir, pointer) : dotGit
  const commonPointer = read(join(gitDir, 'commondir'))
  const common = commonPointer ? resolve(gitDir, commonPointer) : gitDir
  const branch = target(read(join(gitDir, 'HEAD')), 'refs/heads/')
  return { branch, trunk: target(read(join(common, 'refs', 'remotes', 'origin', 'HEAD')), 'refs/remotes/origin/'), common }
}

/** Appends the ledger row of a SessionStart or Stop [event] to each ledger of an issue the branch at [at] names. */
function record(at, input) {
  for (const issue of at.issues) recordIn(ledgerFile(at.common, issue), at, input)
}

/** Appends the ledger row of a SessionStart or Stop [event] for the repo at [at] to the ledger [file]. */
function recordIn(file, at, { hook_event_name: event, session_id: session, transcript_path: transcript, source }) {
  const kind = event === 'SessionStart' ? 'start' : 'stop'
  const row = { session: field(session), transcript: field(transcript) }
  // A substring test of each row rather than a parse, since this runs at every turn's end.
  if (kind === 'stop' && (read(file) ?? '').split('\n').some((seen) => seen.includes(`\t${row.session}\t`) && seen.endsWith(`\t${row.transcript}`))) return
  mkdirSync(join(at.common, LEDGER_DIR), { recursive: true })
  appendFileSync(file, `${[new Date().toISOString(), kind, kind === 'start' ? field(source) || '-' : '-', row.session, field(at.branch), row.transcript].join('\t')}\n`)
}

/** The event a hook [input] logs: a session's start, or a subagent's start or end. */
function eventOf({ hook_event_name: event, source, agent_id: agentId, agent_type: agent, agent_transcript_path: transcript }) {
  if (event === 'SessionStart') return ['session-start', { source }]
  if (event === 'SubagentStart') return ['agent-start', { agent, agentId }]
  if (event === 'SubagentStop') return ['agent-end', { agent, agentId, transcript }]
  return null
}

async function main() {
  const input = JSON.parse(readFileSync(0, 'utf8'))
  if (!input.session_id) return
  const at = issueAt(input.cwd)
  if (!at) return
  if (input.hook_event_name === 'SessionStart' || input.hook_event_name === 'Stop') record(at, input)
  const event = eventOf(input)
  if (event) logEvent(event[0], event[1], { by: 'session-ledger', session: input.session_id, at })
}

if (process.argv[1] === SCRIPT) {
  try {
    await main()
  } catch {
    // Fail open: a session must start, and a turn end, even when this hook cannot record it.
  }
}
