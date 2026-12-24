#!/usr/bin/env node
/**
 * The bugs that escaped a sign-off (ADR 0061): which feature brought each one in, and which gate should have caught it.
 *
 *   node escaped-bugs.mjs mark <bug> --from <issue> --gate <gate>    says so in a comment on the bug
 *   node escaped-bugs.mjs mark <bug> --unknown                       the history doesn't show which feature it was
 *
 * The comment holds one line of its own, `**Escaped from:** #<issue>, <gate>` or `**Escaped from:** unknown`. Triage
 * writes it, and the sign-off of the bug's fix writes another where the fix shows otherwise: the newest stands. Only
 * a comment of the repo's owner, a member or a collaborator counts, since anyone may comment on a public one.
 * `rework.mjs` counts them by feature and gate. `SKRYMER_AI_GH` names another command to run in place of gh.
 */

import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { outsideCode } from './decisions.mjs'
import { ghError, runGh, trackerOf } from './gh.mjs'
import { issuesOfBranch } from './session-ledger.mjs'
import { plural } from './transcript.mjs'

const SCRIPT = fileURLToPath(import.meta.url)

/**
 * The gates a bug can have escaped, by the names the rework report counts gates by: a judging agent, the
 * project's own check, the list of weakened tests, the verify walk-through, or `none` for a bug no gate could have caught. A name is added here,
 * never changed, so old counts keep their meaning.
 */
export const ESCAPE_GATES = ['check', 'test-weakening', 'code-reviewer', 'design-reviewer', 'security-reviewer', 'check-adrs', 'language-judge', 'verify', 'break-it-tester', 'mutant-triager', 'acceptance-ledger', 'adversary', 'none']

const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR']
const NO_BUG = ['NOT_PLANNED', 'DUPLICATE']
const LIMIT = 1000
/** How many comments gh's listing gives of each issue at most. */
const LISTED_COMMENTS = 100
const LOCAL = "a local tracker's issue numbers restart in each feature's folder, so a number names no feature"

/**
 * What the newest line in a bug's [comments] says: `{ from, gate }`, `{ unknown: true }`, `{ unread }` with the text of
 * one in neither form, or null when there is none.
 */
export function escapedFrom(comments) {
  const said = comments
    .filter(({ authorAssociation }) => TRUSTED.includes(authorAssociation))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .flatMap(({ body }) => {
      const lines = body.split(/\r?\n/)
      const read = outsideCode(lines)
      return lines.flatMap((line, i) => (read[i] ? (/^\*\*Escaped from:\*\*\s*(.*?)\s*$/.exec(line)?.[1] ?? []) : []))
    })
    .at(-1)
  if (said === undefined) return null
  if (said === 'unknown') return { unknown: true }
  const [, from, gate] = /^#(\d+), (\S+)$/.exec(said) ?? []
  return from ? { from: String(Number(from)), gate } : { unread: said }
}

/** The project's bugs, `{ bugs, cut }`, each with its `number`, when it was `filed` and what its line `says`, or `{ why }` they can't be read. */
async function bugsOf(projectDir) {
  const tracker = await trackerOf(projectDir, ['tracker.kind', 'tracker.labels'])
  if (tracker.errors) return { why: `the project config has errors, so the tracker isn't known: ${tracker.errors.join(' ')}` }
  if (tracker.kind === 'local') return { why: LOCAL }
  const run = runGh(projectDir, ['list', '--state', 'all', '--label', tracker.labels.bug, '--limit', String(LIMIT), '--json', 'number,createdAt,stateReason,comments'])
  if (run.status !== 0) return { why: `gh couldn't list the bugs: ${ghError(run).replaceAll(/\s*\n\s*/g, ' ')}` }
  try {
    const all = JSON.parse(run.stdout)
    const bugs = all.filter(({ stateReason }) => !NO_BUG.includes(stateReason)).map(({ number, createdAt, comments }) => ({ number, filed: Date.parse(createdAt), says: escapedFrom(comments.length < LISTED_COMMENTS ? comments : commentsOf(projectDir, number)) }))
    return { bugs, cut: all.length >= LIMIT }
  } catch (error) {
    return { why: `gh's list of bugs couldn't be read: ${error.message.replaceAll(/\s*\n\s*/g, ' ')}` }
  }
}

/** Every comment of the bug [number]: gh's listing gives only the oldest hundred, and the newest line stands. */
function commentsOf(projectDir, number) {
  const run = runGh(projectDir, ['view', String(number), '--json', 'comments'])
  if (run.status !== 0) throw new Error(`the comments on #${number}: ${ghError(run)}`)
  return JSON.parse(run.stdout).comments
}

/**
 * What the rework report says of the bugs that escaped the sign-offs of [issues], each `{ issue, events, signOffs }`:
 * `of(issue)`, the line of one, empty when it has none to say, and `total`, the lines of all.
 */
export async function escapedBugs(projectDir, issues) {
  const times = issues.flatMap(({ signOffs }) => signOffs.map(({ at }) => at))
  if (!times.length) return { of: () => [], total: [] }
  const { bugs, cut, why } = await bugsOf(projectDir)
  if (why) return { of: () => [], total: [`escaped bugs: unavailable: ${why}`] }
  const recorded = new Set(issues.map(({ issue }) => issue))
  const counted = bugs.filter(({ says }) => ESCAPE_GATES.includes(says?.gate) && recorded.has(says.from))
  const found = new Map(issues.map(({ issue, events }) => [issue, counted.filter(({ says }) => togetherWith(issue, events).has(says.from))]))
  const first = Math.min(...times)
  const since = bugs.filter(({ filed }) => filed >= first)
  const unmarked = since.filter(({ says }) => !says).length
  const unknown = since.filter(({ says }) => says?.unknown).length
  return {
    of: (issue) => {
      const own = found.get(issue)
      const { signOffs } = issues.find((each) => each.issue === issue)
      if (!own.length && !signOffs.length) return []
      return [`escaped bugs: ${byGate(own)}; ${signOffs.length ? `last sign-off started on ${day(Math.max(...signOffs.map(({ at }) => at)))}` : 'no sign-off of it was recorded'}`]
    },
    total: [
      `escaped bugs: ${byGate(counted)}, in ${[...found.values()].filter((own) => own.length).length} of ${plural(issues.length, 'issue')}`,
      ...bugs.flatMap(({ number, says }) => problemOf(says, recorded).map((problem) => `bug #${number} ${problem}`)),
      `bugs filed since the first recorded sign-off, on ${day(first)}: ${since.length}, of which ${unmarked} ${unmarked === 1 ? 'has' : 'have'} no "Escaped from" line, triaged or not, and ${unknown} ${unknown === 1 ? 'reads' : 'read'} unknown`,
      ...(cut ? [`only the ${LIMIT} newest bugs were read, so any older one isn't counted`] : []),
    ],
  }
}

/** The issues signed off with [issue]: those its [events]' branches name beside it. */
const togetherWith = (issue, events) => new Set([issue, ...events.flatMap(({ branch }) => (typeof branch === 'string' ? issuesOfBranch(branch) : []))])

/** Why the line that [says] this counts under no issue, or nothing. */
function problemOf(says, recorded) {
  if (says?.unread !== undefined) return [`has a line that can't be read, "${says.unread}"`]
  if (!says?.gate) return []
  if (!ESCAPE_GATES.includes(says.gate)) return [`names a gate there is none of, "${says.gate}"`]
  return recorded.has(says.from) ? [] : [`escaped from #${says.from}, which this clone has no record of`]
}

/** How many [bugs] there are, and of each gate, the most first. */
function byGate(bugs) {
  const counts = Object.entries(Object.groupBy(bugs, ({ says }) => says.gate)).map(([gate, own]) => [gate, own.length])
  counts.sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
  return `${bugs.length}${counts.length ? ` (${counts.map(([gate, n]) => `${n} ${gate}`).join(', ')})` : ''}`
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10)

class Stop extends Error {}

const USAGE = `usage: escaped-bugs.mjs mark <bug> --from <issue> --gate <gate>, or escaped-bugs.mjs mark <bug> --unknown. The gate is one of ${ESCAPE_GATES.join(', ')}`

async function mark(args, projectDir) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { from: { type: 'string' }, gate: { type: 'string' }, unknown: { type: 'boolean' } } })
  const [bug, from] = [positionals[1], values.from].map((each) => /^#?([1-9]\d*)$/.exec(each ?? '')?.[1])
  const named = Boolean(from && values.gate)
  if (positionals[0] !== 'mark' || positionals.length !== 2 || !bug || (values.unknown ? values.from || values.gate : !named)) throw new Stop(USAGE)
  if (named && !ESCAPE_GATES.includes(values.gate)) throw new Stop(`there is no gate "${values.gate}". It is one of ${ESCAPE_GATES.join(', ')}.`)
  if (from === bug) throw new Stop(`#${bug} can't have escaped from itself: --from is the feature that brought it in.`)
  const tracker = await trackerOf(projectDir)
  if (tracker.errors) throw new Stop(`the project config has errors, so the tracker isn't known:\n${tracker.errors.map((each) => `- ${each}`).join('\n')}`)
  if (tracker.kind === 'local') return `No line is kept on a local tracker: ${LOCAL}.\n`
  const line = `**Escaped from:** ${named ? `#${from}, ${values.gate}` : 'unknown'}`
  const run = runGh(projectDir, ['comment', bug, '--body-file', '-'], `> *This was generated by AI during triage.*\n\n${line}\n`)
  if (run.status !== 0) throw new Stop(`gh couldn't comment on #${bug}: ${ghError(run)}`)
  return `#${bug}: ${line}\n${run.stdout}`
}

if (process.argv[1] === SCRIPT) {
  try {
    process.stdout.write(await mark(process.argv.slice(2), process.cwd()))
  } catch (error) {
    process.stdout.write(error instanceof Stop || error.code?.startsWith('ERR_PARSE_ARGS') ? `STOP: ${error.message}\n` : `escaped-bugs failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
