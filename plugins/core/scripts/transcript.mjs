#!/usr/bin/env node
/**
 * Reads a sign-off agent's transcript, the session JSONL Claude Code writes for a subagent, so
 * no one retypes a filter to see what an agent was sent and what it said.
 *
 *   node transcript.mjs <transcript>
 *       prints the type the agent ran as, the raw transcript's path, the brief it was sent, each
 *       hand-back and one line per tool call, so a judge sees what the agent did. The report
 *       an agent returns goes through the SubagentHandback tool, not its text blocks, so a
 *       closing text line is never mistaken for it. A session's own transcript prints as a
 *       session's steps instead, read whole, as `session` prints them.
 *   node transcript.mjs session (--issue <n> | --instance) <id>
 *       prints the steps session <id> of the instance took on the issue, in order: each prompt
 *       typed (its first line), each slash command and each tool call, a Skill call with the skill
 *       it ran, then each agent it launched there with its type and transcript. Only its lines on
 *       the issue's branch count, less any line another transcript already holds, as `run --issue`
 *       reads them, so a conformance auditor judges the instance's steps and no other issue's.
 *   node transcript.mjs run [--pack <pack>] <transcript>…
 *       summarises a sign-off for the retro. Each gate's rounds: its first run and each re-run,
 *       labelled `<gate>-N` (the label its saved brief or the pack's Sources row carries), with the
 *       findings each returned where the pack lists the gate, 0 for a round it doesn't row; an
 *       unlabelled relaunch is a launch, not a round. Then each agent's usage: its input, output,
 *       cache-read and cache-creation tokens, its turns (API responses), its largest tool results
 *       by the length of their text with their calls, the images in them counted apart, its
 *       wall-clock span, its longest pause, and the idle time from its last tool result or message
 *       to the start of each hand-back turn. Then the conductor's usage from its first agent's
 *       launch on, read from the session transcript its subagents sit under, or "unavailable"
 *       with why. With a pack, only this sign-off's agents count: one launched before the
 *       running sign-off was planned, as in a session that served an earlier issue, is left out and
 *       named, and one given twice counts once.
 *   node transcript.mjs run --issue <n> | run --instance
 *       summarises the whole workflow instance of issue <n>, or with --instance of the issue the
 *       branch names (by the session ledger's rule, or "unavailable" when it names none), for the
 *       retro: every session its
 *       session ledger records (session-ledger.mjs), each read from its transcript, its turns on
 *       another branch left out, with the subagents it launched while on the issue. The totals
 *       (tokens, turns, span, wall time and the active time something ran, activity.mjs), the
 *       sessions with their starts and compactions, the phases (before the sign-off, the sign-off,
 *       rework after leaving it and the sign-off re-entered; the plugin or user skill running,
 *       each from its Skill call or slash command to the next typed prompt or skill), the biggest
 *       costs by agent and by tool call, images counted apart, then the issue's workflow event
 *       log (events.mjs). A ledger, a transcript or an event log that is not there is
 *       "unavailable", with why, and a session's missing transcript makes the totals partial,
 *       which the summary says.
 *   node transcript.mjs conform (--issue <n> | --instance) [--pack <pack> [--issue-file <file>]]
 *       checks each step of the instance against the mechanical rules of its own skill or agent
 *       text, and prints each deviation with its evidence (conformance.mjs, ADR 0046): the
 *       sign-off's order and presence, every judge's brief and type, the required artifacts, and
 *       the gates on every write. The pack is linted against the issue's saved text, `--issue-file`;
 *       without it, what the lint reads there is not checked. It reports and never fails on a deviation.
 *   node transcript.mjs check <transcript> <agent> [--label <name>]
 *       fails unless the transcript exists, the agent, named with or without `core:`, ran as `core:<agent>` (not a fork, not a
 *       general-purpose subagent), it handed back, and the brief it was sent is, byte for byte,
 *       the one `brief.mjs` rendered and saved for it in the repo's git dir. Only a final newline
 *       may differ: the Bash tool strips it from the brief the conductor reads and sends. A blind
 *       arbiter also fails unless its brief's tree is a plain export of the positions' commit
 *       (arbiter-tree.mjs) and it ran no git and touched no path outside that tree
 *       (arbiter-bounds.mjs). A verify walker also fails when the repo changed since its brief was
 *       rendered, until it passed once (walked-checkout.mjs): it may write its results and nothing else.
 *   node transcript.mjs check --pack <pack>
 *       the same check of every judging agent under the pack's Sources, each by the name it has there,
 *       `<agent>` or `<agent>-<label>`, a line each. It fails when any is rejected, a
 *       walker whose repo its own check never compared included.
 *
 * The agent's type is in the `.meta.json` file Claude Code writes beside each transcript. A
 * subagent's transcript is `<session>/subagents/agent-<id>.jsonl`, beside its session's own,
 * `<session>.jsonl`, so the session that spawned it is known, never guessed from file times.
 * Claude Code logs each content block of one API response as its own line, every line repeating
 * that response's usage, so usage is counted once per response id, from its last line, and an
 * instance counts a response once across all its transcripts, since a fork copies its history.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { runningSince } from './decisions.mjs'
import { LABELLED, labelNeeded } from './labelled-agents.mjs'
import { Stop as PackStop, tableUnder, UNBRIEFED } from './pack-lint.mjs'
import { asSent, briefedAs, briefNames, coreAgent, misnamedSource } from './rendered-briefs.mjs'
import { eventsFile, readEventLog } from './events.mjs'
import { BRANCH_RULE, issueAt, issuesOfBranch, ledgerFile, readLedger } from './session-ledger.mjs'
import { changedSinceBrief, forgetCheckout, uncompared } from './walked-checkout.mjs'
import { unifiedDiff } from './unified-diff.mjs'
import { conform } from './conformance.mjs'
import { HANDBACK, readEntries, skillCheck, toolResults, toolUses, typedPrompt } from './transcript-entries.mjs'
import { breaches, notAnExport, treeOf } from './arbiter-bounds.mjs'
import { iso, lengthOf, merged, overlap, questionsOf, ranIn, withSince } from './activity.mjs'
import { sleepsSince } from './sleep.mjs'
import { BEFORE, LEFT, NO_SKILL, REENTERED, SIGNING, newPhases, walk } from './sign-off-phases.mjs'

export { HANDBACK, iso, readEntries, skillCheck, toolResults, toolUses }

const SCRIPT = fileURLToPath(import.meta.url)
/** The agent that walks the criteria, the one that may write, its results alone. */
const WALKER = 'verify-walker'
const TOP_RESULTS = 5
const PROMPT_CHARS = 200
const USAGE = 'usage: transcript.mjs <transcript> | check <transcript> <agent> [--label <name>] | check --pack <pack> | run [--pack <pack>] <transcript>… | run --issue <n> | run --instance | conform (--issue <n> | --instance) [--pack <pack> [--issue-file <file>]] | session (--issue <n> | --instance) <id>'

class Stop extends Error {}
class Rejected extends Error {}

async function main(argv, projectDir) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { label: { type: 'string' }, pack: { type: 'string' }, issue: { type: 'string' }, 'issue-file': { type: 'string' }, instance: { type: 'boolean' } } })
  if (positionals.length === 1 && positionals[0] === 'conform') return process.stdout.write(await conformance(projectDir, values))
  if (values['issue-file'] !== undefined) throw new Stop(USAGE)
  if (positionals.length === 2 && positionals[0] === 'session') return process.stdout.write(sessionReport(projectDir, positionals[1], values))
  const alone = positionals.length === 1 && positionals[0] === 'run' && !values.pack
  if (values.instance && values.issue === undefined && alone) return process.stdout.write(branchInstance(projectDir))
  if (values.issue !== undefined && !values.instance && alone) return process.stdout.write(instance(projectDir, values.issue.replace(/^0+(?=\d)/, '')))
  if (values.issue !== undefined || values.instance) throw new Stop(USAGE)
  if (positionals[0] === 'check' && positionals.length === 1 && values.pack && !values.label) return checkPack(projectDir, values.pack)
  if (positionals.length === 1 && positionals[0] !== 'run') return isSession(positionals[0]) ? process.stdout.write(ownSession(positionals[0])) : report(readTranscript(positionals[0]))
  if (positionals[0] === 'check' && positionals.length === 3) return check(projectDir, positionals[1], coreAgent(positionals[2], Stop), values.label)
  if (positionals[0] === 'run' && positionals.length > 1) return run(projectDir, positionals.slice(1), values.pack)
  throw new Stop(USAGE)
}

function report({ path, agentType, brief, handbacks, calls }) {
  const backs = handbacks.length ? handbacks : ['(none: the agent never handed back)']
  process.stdout.write(
    `agent: ${agentType ?? 'unknown (no meta file)'}\ntranscript: ${path}\n--- brief\n${brief.endsWith('\n') ? brief : `${brief}\n`}` +
      backs.map((back) => `--- hand-back\n${back}\n`).join('') +
      `--- tool calls\n${calls.map((call) => `${call}\n`).join('') || '(none)\n'}`
  )
}

/** Whether [path] is a session's own transcript, not a subagent's under its `subagents/` folder. */
const isSession = (path) => existsSync(path) && basename(dirname(realpathSync(path))) !== 'subagents'

/** The steps of the session transcript at [path], read whole, with every agent beside it. */
function ownSession(path) {
  const real = realpathSync(path)
  const agents = subagentsOf(real).map((agent) => ({ path: agent, type: agentTypeOf(agent) ?? 'unknown (no meta file)' }))
  return `session: ${basename(real, '.jsonl')}\ntranscripts: ${real}\n${steps(readEntries(real), agents)}`
}

/**
 * The steps session [id] of the instance took on the issue (`--issue <n>`, or with `--instance`
 * the issue the branch names): only its lines on the issue's branch, less any another transcript
 * already holds, as `discover` keeps them, and the agents it launched there.
 */
function sessionReport(projectDir, id, { issue, instance: fromBranch, pack, label }) {
  if ((issue === undefined) === !fromBranch || pack !== undefined || label !== undefined) throw new Stop(USAGE)
  const at = fromBranch ? issueAt(projectDir) : { issues: [issue.replace(/^0+(?=\d)/, '')] }
  if (!at) throw new Stop(NO_ISSUE)
  const [n] = at.issues
  const { file, sessions } = discover(projectDir, n)
  if (!sessions) throw new Stop(`no session ledger at ${file}.`)
  const session = sessions.find((each) => each.id === id)
  if (!session) throw new Stop(`issue ${n}'s session ledger names no session ${id}.`)
  const head = `session: ${id}\ntranscripts: ${session.transcripts.map((path) => (session.missing.includes(path) ? `${path} (gone)` : path)).join(', ')}\n`
  return session.kept ? head + steps(session.kept, session.agents) : `${head}unavailable: every transcript of the session is gone\n`
}

/** One line per step of a session's [entries], in order: a typed prompt's first line, a slash command, or a tool call; then each of its [agents]. */
function steps(entries, agents) {
  const lines = entries.flatMap((entry) => {
    const prompt = typedPrompt(entry, () => true)
    if (prompt) return [prompt.skill ? `/${prompt.skill}` : `prompt: ${prompt.text.trim().split('\n')[0].slice(0, PROMPT_CHARS)}`]
    return toolUses(entry).map(callLine)
  })
  return `--- steps\n${lines.map((step) => `${step}\n`).join('') || '(none)\n'}--- agents\n${agents.map(({ type, path }) => `${type}: ${path}\n`).join('') || '(none)\n'}`
}

function run(projectDir, paths, pack) {
  const missing = paths.find((path) => !existsSync(path))
  if (missing) throw new Stop(`no transcript at ${missing}.`)
  const named = briefNames(projectDir)
  const since = pack ? runningSince(projectDir) : null
  const given = [...new Map(paths.map((path) => readTranscript(path)).map((transcript) => [transcript.path, transcript])).values()]
  const earlier = given.filter(({ entries }) => since !== null && firstTime(entries) < since)
  if (earlier.length === given.length) throw new Stop(`every transcript is of an agent launched before this sign-off was planned, ${iso(since)}. Give this sign-off's.`)
  const agents = given.filter((transcript) => !earlier.includes(transcript)).map(({ path: real, agentType, brief, entries }) => {
    const gate = bare(agentType) ?? 'unknown (no meta file)'
    const name = named.get(asSent(brief))
    return { path: real, gate, round: name && roundOf(name).gate === gate ? name : gate, entries }
  })
  const sources = pack ? packSources(projectDir, pack).map(({ agent, findings }) => ({ name: bare(agent), findings })) : []
  const gates = [...new Set([...agents.map(({ gate }) => gate), ...sources.map(({ name }) => roundOf(name).gate)])]
  const rounds = gates.map((gate) => {
    const launched = agents.filter((agent) => agent.gate === gate)
    if (Object.hasOwn(LABELLED, gate)) return `${gate}: ${plural(launched.length, 'launch', 'launches')}, one per ${LABELLED[gate].settles}\n`
    const rows = sources.filter(({ name }) => roundOf(name).gate === gate)
    const names = [...new Set([...launched.map(({ round }) => round), ...rows.map(({ name }) => name)])].sort((a, b) => roundOf(a).n - roundOf(b).n)
    const findings = rows.length ? ` (findings ${names.map((name) => rows.find((row) => row.name === name)?.findings ?? '0').join(', ')})` : ''
    const relaunched = launched.length > names.length ? `, ${plural(launched.length, 'launch', 'launches')}` : ''
    return `${gate}: ${plural(names.length, 'round')}${findings}${relaunched}\n`
  })
  const start = Math.min(...agents.map(({ entries }) => firstTime(entries)).filter((at) => !Number.isNaN(at)))
  const sessions = [...new Map(agents.map(({ path }) => sessionOf(path)).map((session) => [session.session ?? session.why, session])).values()]
  process.stdout.write(
    (earlier.length ? `--- left out, launched before this sign-off was planned, ${iso(since)}\n${earlier.map(({ path }) => `${path}\n`).join('')}` : '') +
      `--- rounds per gate\n${rounds.join('')}` +
      agents.map(({ round, path, entries }) => `--- agent usage: ${round}, ${path}\n${usage(entries)}`).join('') +
      sessions.map((session) => `--- conductor usage\n${conductorUsage(session, start)}`).join('')
  )
}

const NO_ISSUE = `the branch names no issue. ${BRANCH_RULE}`
const SOURCES = ['startup', 'resume', 'clear', 'compact', 'fork']
const GONE = '; Claude Code may have removed it (cleanupPeriodDays), or the session ran on another machine'
const TOKEN_FIELDS = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']

/**
 * The conformance report of the instance of `--issue <n>`, or with `--instance` of the issue the
 * branch names, checking the resolutions pack `--pack` names when given, against the issue's text
 * in `--issue-file`.
 */
async function conformance(projectDir, { issue, instance: fromBranch, pack, 'issue-file': issueFile, label }) {
  if ((issue === undefined) === !fromBranch || label !== undefined) throw new Stop(USAGE)
  if (issue !== undefined) return conform(projectDir, issue.replace(/^0+(?=\d)/, ''), { pack, issueFile })
  const at = issueAt(projectDir)
  if (!at) return `--- conformance\nunavailable: ${NO_ISSUE}\n`
  return conform(projectDir, at.issues[0], { pack, issueFile })
}

/**
 * The instance summary of the issue the branch in [projectDir] names, by the session ledger's
 * own rule, or "unavailable" when it names none.
 */
function branchInstance(projectDir) {
  const at = issueAt(projectDir)
  if (!at) return `--- instance\nunavailable: ${NO_ISSUE}\n`
  const [first, ...others] = at.issues
  // Every issue a branch names has the same sessions, so one summary covers them all.
  return instance(projectDir, first) + (others.length ? `--- also\nthe branch also names ${others.map((issue) => `issue ${issue}`).join(', ')}; its ledger and event log hold the same sessions and events.\n` : '')
}

/**
 * Every session [issue]'s ledger records in the repo at [projectDir], in ledger order, each read
 * from its own transcripts: `kept`, the lines on the issue's branch less any another transcript
 * already holds; and `agents`, the subagents it launched while on the issue, each with its type,
 * its own lines less copies and the path of the agent that launched it, if one did. `missing` names each transcript that is gone, and a session with
 * every one gone has neither `kept` nor `agents`. `sessions` is null when the issue has
 * no ledger. The instance summary and the conformance check both read an instance through it.
 */
export function discover(projectDir, issue, { common = resolve(projectDir, git(projectDir, 'rev-parse', '--git-common-dir')) } = {}) {
  const file = ledgerFile(common, issue)
  if (!existsSync(file)) return { common, file, sessions: null }
  const rows = readLedger(file)
  // A resumed or forked transcript, or a fork subagent's, repeats lines another transcript already holds, under the same uuid.
  const copied = new Set()
  const fresh = (entries) => {
    const unseen = entries.filter((entry) => !entry.uuid || !copied.has(entry.uuid))
    for (const entry of unseen) if (entry.uuid) copied.add(entry.uuid)
    return unseen
  }
  const onIssue = (branch) => issuesOfBranch(branch).includes(issue)
  const sessions = [...new Set(rows.map(({ session }) => session))].map((id) => {
    const own = rows.filter(({ session }) => session === id)
    const transcripts = [...new Set(own.map(({ transcript }) => transcript))]
    const missing = transcripts.filter((path) => !existsSync(path))
    const session = { id, sources: own.filter(({ event }) => event === 'start').map(({ source }) => source), transcripts, missing }
    if (missing.length === transcripts.length) return session
    const entries = transcripts.filter((path) => existsSync(path)).flatMap((path) => withSince(readEntries(path)).map((entry) => ({ ...entry, path })))
    const kept = fresh(entries.filter((entry) => !entry.gitBranch || onIssue(entry.gitBranch)))
    // What the conductor was doing when a subagent launched: its line just before, on any branch.
    const timeline = entries.map((entry) => ({ at: Date.parse(entry.timestamp), entry })).filter(({ at }) => !Number.isNaN(at)).sort((a, b) => a.at - b.at)
    const agents = transcripts
      .flatMap((path) => subagentsOf(path))
      .map((path) => ({ path, entries: withSince(readEntries(path)).map((entry) => ({ ...entry, path })) }))
      .filter(({ entries: lines }) => {
        // A subagent works on the issue when its own lines say it ran on the issue's branch, or, when they name none, the conductor was on it as it launched.
        const branch = lines.find((entry) => entry.gitBranch)?.gitBranch ?? timeline.findLast(({ at }) => at <= firstTime(lines))?.entry.gitBranch
        return !branch || onIssue(branch)
      })
      .map(({ path, entries: lines }) => {
        const { agentType, parentAgentId, description } = metaOf(path)
        return { path, description, type: agentType ?? 'unknown (no meta file)', parent: parentAgentId ? join(dirname(path), `agent-${parentAgentId}.jsonl`) : null, entries: fresh(lines) }
      })
    return { ...session, kept, agents }
  })
  return { common, file, sessions }
}

/**
 * The summary of the whole workflow instance of [issue]: every session its ledger records, each
 * read from its own transcript (its turns on another issue's branch left out) and its subagents'
 * (those launched while it worked on the issue), every API response counted once across all of
 * them, then split by phase and ranked by cost, and the event log's summary. A ledger or
 * transcript that is not there is "unavailable", with why.
 */
function instance(projectDir, issue) {
  const head = `--- instance: issue ${issue}\n`
  const { common, file, sessions } = discover(projectDir, issue)
  if (!sessions) return `${head}unavailable: no session ledger at ${file}. Core's SessionStart and Stop hook records a session there only on a branch that names it. ${BRANCH_RULE}\n${eventsSummary(common, issue)}`
  const seen = new Set()
  const sleeps = sleepsOf(common, [issue])
  const { state, walked } = phasesOf(sessions, skillCheck(projectDir), sleeps.spans)
  const units = []
  const lines = []
  for (const session of sessions) {
    const { missing, kept } = session
    if (!session.kept) {
      lines.push(`${session.id}: unavailable: no transcript at ${missing.join(', ')}${GONE}\n`)
      continue
    }
    const { labels, active } = walked.get(session)
    // Only the session's own lines time it: a response another session already logged (a fork's
    // copied history) keeps its old time, and a bookkeeping line (a queue operation, a PR link, a
    // file-history delta) has no uuid to tell a copy by, so it never times one.
    const own = kept.filter((entry) => entry.uuid && !(entry.type === 'assistant' && seen.has(entry.message?.id)))
    const conductor = { kind: 'conductor', session: session.id, ...measure(kept, { seen, labelAt: (i) => labels[i] }), active, ran: lengthOf(ranIn(kept, sleeps.spans)) }
    const times = own.map(({ timestamp }) => Date.parse(timestamp)).filter((at) => !Number.isNaN(at))
    const window = times.length ? [Math.min(...times), Math.max(...times)] : null
    const labelled = kept.map((entry, i) => ({ at: Date.parse(entry.timestamp), label: labels[i] })).filter(({ at }) => !Number.isNaN(at)).sort((a, b) => a.at - b.at)
    const agents = session.agents.map(({ path, type, entries: lines }) => {
      const label = labelled.findLast(({ at }) => at <= firstTime(lines))?.label ?? { skill: NO_SKILL, phase: BEFORE }
      return { kind: 'agent', session: session.id, type, path, span: spanOf(lines), ...measure(lines, { seen, labelAt: () => label }) }
    })
    units.push(conductor, ...agents)
    const compactions = kept.filter((entry) => entry.type === 'system' && entry.subtype === 'compact_boundary').length
    const tokens = [conductor, ...agents].reduce((sum, unit) => sum + total(unit.tokens), 0)
    lines.push(
      `${session.id}: ${session.sources.join(', ') || 'no start recorded'} · compactions ${compactions} · tokens ${number(total(conductor.tokens))} · turns ${conductor.turns} · wall ${window ? duration(window[1] - window[0]) : 'unknown'} · active ${duration(conductor.active.ms)} · subagents ${agents.length} · ${session.transcripts.join(', ')}\n` +
        missing.map((path) => `  unavailable: no transcript at ${path}${GONE}\n`).join('')
    )
    session.read = { compactions, window, agents: agents.length, tokens }
  }
  const read = sessions.filter(({ read }) => read)
  const transcripts = sessions.reduce((n, session) => n + session.transcripts.length, 0)
  const gone = sessions.reduce((n, session) => n + session.transcripts.filter((path) => !existsSync(path)).length, 0)
  const all = units.flatMap(({ responses }) => responses)
  const sum = (field) => all.reduce((n, { usage }) => n + (usage[field] ?? 0), 0)
  const grand = TOKEN_FIELDS.reduce((n, field) => n + sum(field), 0)
  const windows = read.map(({ read: { window } }) => window).filter(Boolean)
  const starts = SOURCES.map((source) => `${source} ${sessions.reduce((n, { sources }) => n + sources.filter((s) => s === source).length, 0)}`)
  const share = (tokens) => `tokens ${number(tokens)} (${grand ? Math.round((tokens / grand) * 100) : 0}%)`
  const activeIn = (test) => units.filter(({ kind }) => kind === 'conductor').reduce((ms, { active }) => ms + active.spans.filter(test).reduce((n, span) => n + span.ms, 0), 0)
  const tokensIn = (test) => all.filter(test).reduce((n, { usage }) => n + total(usage), 0)
  const phase = (name, label) => `${label}: ${share(tokensIn((r) => r.phase === name))}, active ${duration(activeIn((t) => t.phase === name))}${state.from.has(name) ? `, from ${iso(state.from.get(name))}` : ''}\n`
  const skills = [...new Set(all.map(({ skill }) => skill))].map((skill) => ({ skill, tokens: tokensIn((r) => r.skill === skill), active: activeIn((t) => t.skill === skill) })).sort((a, b) => b.tokens - a.tokens)
  const calls = new Map()
  for (const { results } of units) for (const { call, size } of results.filter(ranked)) calls.set(call, { count: (calls.get(call)?.count ?? 0) + 1, size: (calls.get(call)?.size ?? 0) + size })
  const costliest = [...units].sort((a, b) => total(b.tokens) - total(a.tokens))
  return (
    head +
    `ledger: ${file}\n` +
    `sessions: ${sessions.length} recorded, ${sessions.length - read.length} unavailable\n` +
    (gone ? `partial: ${gone} of ${plural(transcripts, 'transcript')} unavailable, so every total below leaves ${gone === 1 ? 'it' : 'them'} out\n` : '') +
    `starts: ${starts.join(', ')}\n` +
    `compactions: ${read.reduce((n, { read: { compactions } }) => n + compactions, 0)}, from the transcripts' compact boundaries\n` +
    `tokens: input ${number(sum('input_tokens'))}, output ${number(sum('output_tokens'))}, cache read ${number(sum('cache_read_input_tokens'))}, cache creation ${number(sum('cache_creation_input_tokens'))}, total ${number(grand)}\n` +
    `turns: ${all.length}\n` +
    (windows.length
      ? `span: ${duration(Math.max(...windows.map(([, to]) => to)) - Math.min(...windows.map(([from]) => from)))}, ${iso(Math.min(...windows.map(([from]) => from)))} to ${iso(Math.max(...windows.map(([, to]) => to)))}\n`
      : 'span: unknown (no timestamps)\n') +
    `wall: ${duration(windows.reduce((ms, [from, to]) => ms + to - from, 0))}, each session's own span summed\n` +
    `active: ${duration(activeIn(() => true))}, when a session, its background commands or its agents ran; a question waiting for the user isn't active\n` +
    (sleeps.note ? `${sleeps.note}\n` : '') +
    `subagents: ${units.filter(({ kind }) => kind === 'agent').length}, across ${plural(read.filter(({ read: { agents } }) => agents).length, 'session')}\n` +
    `--- sessions\n${lines.join('')}` +
    '--- phases\n' +
    phase(BEFORE, 'before the sign-off') +
    (state.from.has(SIGNING) ? phase(SIGNING, 'the sign-off') : 'the sign-off: not started\n') +
    (state.from.has(LEFT) ? phase(LEFT, 'rework after leaving the sign-off') : '') +
    (state.from.has(REENTERED) ? phase(REENTERED, 'the sign-off, re-entered') : '') +
    `by skill:\n${skills.map(({ skill, tokens, active }) => `  ${skill}: ${share(tokens)}, active ${duration(active)}\n`).join('')}` +
    '--- biggest costs\n' +
    `by agent:\n${costliest
      .slice(0, TOP_RESULTS)
      .map((unit) =>
        unit.kind === 'agent'
          ? `  ${unit.type}, session ${unit.session}: ${share(total(unit.tokens))}, turns ${unit.turns}, span ${unit.span}, ${unit.path}\n`
          : `  conductor, session ${unit.session}: ${share(total(unit.tokens))}, turns ${unit.turns}, active ${duration(unit.ran)}\n`
      )
      .join('')}` +
    `by tool call, the results landing in context:\n${
      [...calls]
        .sort(([, a], [, b]) => b.size - a.size)
        .slice(0, TOP_RESULTS)
        .map(([call, { count, size }]) => `  ${call}: ${plural(count, 'call')}, ${number(size)} chars\n`)
        .join('') || '  none\n'
    }${imagesLine(units.flatMap(({ results }) => results))}` +
    eventsSummary(common, issue)
  )
}

const KNOWN_EVENTS = ['session-start', 'skills-injected', 'gate', 'sign-off-plan', 'check', 'brief', 'agent-start', 'agent-end', 'verify']
const REASON_SHOWN = 120

/**
 * The summary of [issue]'s workflow event log in the repo whose common git dir is [common]:
 * session starts, each gate's decisions with its deny reasons, the skills injected, the
 * sign-off's plan, checks, briefs and agents, the verify commands, and a count of any other
 * event type, or "unavailable" with why.
 */
function eventsSummary(common, issue) {
  const file = eventsFile(common, issue)
  if (!existsSync(file)) return `--- events\nunavailable: no event log at ${file}. Core's hooks and scripts log to it only on a branch that names it. ${BRANCH_RULE}\n`
  const { events, unreadable } = readEventLog(file)
  const of = (type) => events.filter((event) => event.type === type)
  const counts = (values) => [...values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map())]
  const listed = (pairs) => pairs.map(([value, n]) => `${value} ${n}`).join(', ')
  const times = events.map(({ at }) => Date.parse(at)).filter((at) => !Number.isNaN(at))
  const out = [
    `log: ${file}`,
    `events: ${events.length}${times.length ? `, ${iso(Math.min(...times))} to ${iso(Math.max(...times))}` : ''}${unreadable ? `, ${plural(unreadable, 'line')} unreadable` : ''}`,
  ]
  const starts = of('session-start')
  if (starts.length) out.push(`session starts: ${listed(counts(starts.map(({ source }) => source)))}`)
  const gates = of('gate')
  if (gates.length) {
    out.push('gate decisions:')
    for (const gate of new Set(gates.map((event) => event.gate))) {
      const own = gates.filter((event) => event.gate === gate)
      out.push(`  ${gate}: ${own.length} (${listed(counts(own.map(({ decision }) => decision)))}), ${elapsed(own.reduce((ms, event) => ms + (event.ms ?? 0), 0))} in all`)
      const refused = own.filter(({ decision }) => decision !== 'allow').map(({ decision, reason = '' }) => JSON.stringify([decision, reason.split('\n')[0].slice(0, REASON_SHOWN)]))
      for (const [key, n] of counts(refused)) {
        const [decision, text] = JSON.parse(key)
        out.push(`    ${decision} ${n}: ${text || '(no reason)'}`)
      }
    }
  }
  const skills = of('skills-injected').flatMap(({ skills = [] }) => skills)
  if (skills.length) out.push(`skills injected: ${listed(counts(skills).sort(([, a], [, b]) => b - a))}`)
  for (const { at, gates: selected = [] } of of('sign-off-plan')) out.push(`sign-off: planned ${iso(Date.parse(at))}, gates ${selected.join(', ') || 'none'}`)
  const checks = of('check')
  if (checks.length) {
    out.push('checks:')
    for (const key of new Set(checks.map(({ stack, command }) => `${stack} ${command}`))) {
      const own = checks.filter(({ stack, command }) => `${stack} ${command}` === key)
      out.push(`  ${key}: ${own.map(({ exit, tests }) => (exit === undefined ? `left out, ${tests}` : `exit ${exit}`)).join(', ')}, ${elapsed(own.reduce((ms, event) => ms + (event.ms ?? 0), 0))} in all`)
    }
  }
  const briefs = of('brief')
  if (briefs.length) out.push(`briefs: ${briefs.map(({ name }) => name).join(', ')}`)
  const ends = of('agent-end')
  // Each end pairs with one start, the first unpaired one after it: by agent id, or by agent type when the hook payload carried no id.
  const paired = new Set()
  const agents = of('agent-start').map((start) => {
    const same = (end) => (start.agentId ? end.agentId === start.agentId : !end.agentId && end.agent === start.agent)
    const end = ends.find((end) => !paired.has(end) && same(end) && Date.parse(end.at) >= Date.parse(start.at))
    if (end) paired.add(end)
    return { start, end }
  })
  if (agents.length) {
    out.push('agents:')
    for (const { start, end } of agents) out.push(`  ${start.agent}${start.agentId ? ` ${start.agentId}` : ''}: ${end ? `${duration(Date.parse(end.at) - Date.parse(start.at))}, start to end` : 'no end logged'}`)
  }
  const verify = of('verify')
  if (verify.length) {
    out.push('verify:')
    for (const command of new Set(verify.map((event) => event.command))) {
      const own = verify.filter((event) => event.command === command)
      const whys = own.filter(({ why }) => why).map(({ why }) => why.split('\n')[0].slice(0, REASON_SHOWN))
      out.push(`  ${command}: ${listed(counts(own.map(({ outcome }) => outcome)))}${whys.length ? ` (${[...new Set(whys)].join('; ')})` : ''}`)
    }
  }
  const other = events.filter(({ type }) => !KNOWN_EVENTS.includes(type))
  if (other.length) out.push(`other events: ${listed(counts(other.map(({ type }) => type)))}`)
  return `--- events\n${out.map((line) => `${line}\n`).join('')}`
}

/** [ms] in milliseconds under a second, else as `duration` gives it. */
const elapsed = (ms) => (ms < 1000 ? `${ms}ms` : duration(ms))

/**
 * Each API response in [entries] once, by its message id (its last line's usage, since a
 * response's lines repeat it), with its model, its time and the labels [labelAt] gives its line; their
 * tokens and turns; and each tool result's size and images with the call it answered. What [seen] already
 * holds is skipped and what is counted is added to it, so several transcripts that copy one
 * another count each response and result once. `usage` and the instance summary both measure
 * through it.
 */
export function measure(entries, { seen = new Set(), labelAt = () => ({}) } = {}) {
  const last = new Map()
  entries.forEach((entry, i) => {
    if (entry.type === 'assistant') last.set(entry.message?.id ?? `${entry.path ?? ''} line ${i}`, { model: entry.message?.model, usage: entry.message?.usage ?? {}, at: Date.parse(entry.timestamp), ...labelAt(i) })
  })
  const responses = [...last].filter(([id]) => !seen.has(id)).map(([id, response]) => (seen.add(id), response))
  const tokens = Object.fromEntries(TOKEN_FIELDS.map((field) => [field, responses.reduce((n, { usage }) => n + (usage[field] ?? 0), 0)]))
  const calls = new Map(entries.flatMap(toolUses).map((block) => [block.id, callLine(block)]))
  const results = entries
    .flatMap(toolResults)
    .filter((block) => !block.tool_use_id || !seen.has(`result ${block.tool_use_id}`))
    .map((block) => (block.tool_use_id && seen.add(`result ${block.tool_use_id}`), { size: resultSize(block.content), images: imagesIn(block.content), call: calls.get(block.tool_use_id) ?? 'unknown call' }))
  return { responses, tokens, turns: responses.length, results, calls }
}

/**
 * Walks each of [sessions] `discover` read, in order, carrying the phase across them: the phase
 * state, and each read session's line labels and active spans, less the spans [asleep]. The instance summary, the phase
 * split and the sign-off's start all read an instance's phases through it.
 */
function phasesOf(sessions, isSkill, asleep) {
  const state = newPhases()
  const walked = new Map()
  for (const session of sessions) {
    if (!session.kept) continue
    const labels = walk(session.kept, isSkill, state)
    walked.set(session, { labels, active: activeOf(session, labels, asleep) })
  }
  return { state, walked }
}

/**
 * [issue]'s active time in each phase (before, signing, left, re-entered), as the instance summary
 * sums it, when each entry into the sign-off began, and its sessions' ids, or null when it has no
 * session ledger. `runs` are the sign-off's runs, as the phase state holds them; `ran`, the spans anything ran in
 * any session; `questions`, what each session asked and was answered; `last`, the last line's time; and
 * `agents`, each agent's transcript, gate, launch, running time, responses and whether another agent launched it, which gives it that
 * agent's gate and `brief`, the brief the first of them was sent; `responses`, the main sessions' own. A response counts
 * once, for the first that holds it. `unavailable` counts the sessions whose
 * transcripts are all gone, whose time the split leaves out, and `partial` those with only some
 * gone, whose time it counts in part. No time in the spans [asleep] is active or running. [common] and [isSkill] are shared by a caller splitting many issues.
 */
export function phaseSplit(projectDir, issue, { common, isSkill = skillCheck(projectDir), asleep } = {}) {
  const { file, sessions } = discover(projectDir, issue, { common })
  // A ledger that names no session, as one cut short does, times nothing.
  if (!sessions?.length) return { file, split: null }
  const { state, walked } = phasesOf(sessions, isSkill, asleep)
  const ms = { [BEFORE]: 0, [SIGNING]: 0, [LEFT]: 0, [REENTERED]: 0 }
  for (const { active } of walked.values()) for (const span of active.spans) ms[span.phase] += span.ms
  const read = [...walked.keys()]
  const agents = new Map(read.flatMap((session) => session.agents.map((agent) => [agent.path, agent])))
  const rootOf = (agent) => (agents.has(agent.parent) ? rootOf(agents.get(agent.parent)) : agent)
  const seen = new Set()
  const responsesOf = (entries) => measure(entries, { seen }).responses
  return {
    file,
    split: {
      before: ms[BEFORE],
      signing: ms[SIGNING],
      left: ms[LEFT],
      reentered: ms[REENTERED],
      entries: state.starts.length,
      starts: state.starts,
      runs: state.runs,
      ran: merged([...walked.values()].flatMap(({ active }) => active.ran)),
      questions: read.map(({ kept }) => questionsOf(kept, isSkill)),
      last: read.flatMap(({ kept, agents }) => [kept.filter(({ uuid }) => uuid), ...agents.map(({ entries }) => entries)]).reduce((last, entries) => Math.max(last, lastTime(entries)), 0),
      responses: read.flatMap(({ kept }) => responsesOf(kept)),
      agents: [...agents.values()].map((agent) => ({
        gate: gateOf(rootOf(agent)),
        path: agent.path,
        brief: briefOf(rootOf(agent).entries),
        at: firstTime(agent.entries),
        ms: lengthOf(ranIn(agent.entries, asleep)),
        nested: agents.has(agent.parent),
        responses: responsesOf(agent.entries),
      })),
      sessions: sessions.map(({ id }) => id),
      unavailable: sessions.filter(({ kept }) => !kept).length,
      partial: sessions.filter(({ kept, missing }) => kept && missing.length).length,
    },
  }
}

/**
 * When the computer was asleep, as `sleepsSince` gives it, from the first line of the transcripts the ledgers of [issues]
 * name on. One read serves them all, as the log is slow to search. With no transcript left there is nothing to time.
 */
export function sleepsOf(common, issues) {
  const paths = new Set(issues.map((issue) => ledgerFile(common, issue)).filter(existsSync).flatMap(readLedger).map(({ transcript }) => transcript).filter(existsSync))
  const starts = [...paths].map((path) => Date.parse(/"timestamp":"([^"]+)"/.exec(readFileSync(path, 'utf8'))?.[1])).filter((at) => !Number.isNaN(at))
  return starts.length ? sleepsSince(Math.min(...starts)) : { spans: [], note: null }
}

/** When the sign-off first started across the [sessions] `discover` read in [projectDir], or null when it never did. */
export function signOffStart(projectDir, sessions) {
  return phasesOf(sessions, skillCheck(projectDir)).state.from.get(SIGNING) ?? null
}

/**
 * The spans something ran in a session's kept lines or in one of its agents (`ran`), side by side ones once, with
 * their sum, less the spans [asleep]; and the same cut wherever the line [labels] change, each piece with its length and label (`spans`).
 */
function activeOf({ kept, agents }, labels, asleep) {
  const ran = merged([kept, ...agents.map(({ entries }) => entries)].flatMap((entries) => ranIn(entries, asleep)))
  const stretches = []
  for (const { at, label } of kept.map((entry, i) => ({ at: Date.parse(entry.timestamp), label: labels[i] })).filter(({ at }) => !Number.isNaN(at)).sort((a, b) => a.at - b.at)) {
    const last = stretches.at(-1)
    if (last && last.label.phase === label.phase && last.label.skill === label.skill) continue
    if (last) last.to = at
    // What ran before the first line, a response another branch's line led to, counts under its label.
    stretches.push({ from: last ? at : -Infinity, to: Infinity, label })
  }
  return { ran, ms: lengthOf(ran), spans: stretches.map(({ from, to, label }) => ({ ms: lengthOf(overlap(ran, [[from, to]])), ...label })) }
}

/** The two skills whose agents have a type of Claude Code's own, by how each describes the agents it launches. */
const LAUNCHERS = [[/^simplify\b/i, 'simplify'], [/^\/code-review\b/, '/code-review']]

/** The gate an agent of [type] works for: its own type, or the skill that launched it, by its [description], for one of Claude Code's own types. */
const gateOf = ({ type, description }) => (type.includes(':') ? undefined : LAUNCHERS.find(([launched]) => launched.test(description ?? ''))?.[1]) ?? bare(type)

/** Every subagent transcript beside the session transcript at [path]. */
function subagentsOf(path) {
  const dir = join(path.replace(/\.jsonl$/, ''), 'subagents')
  return existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith('.jsonl')).sort().map((file) => join(dir, file)) : []
}

/** Whether [entry] is a prompt the user typed that Claude Code forwarded into an agent's transcript. It keeps the time it was typed, which can be before the agent was launched. */
const isForwarded = ({ type, attachment }) => type === 'attachment' && attachment?.type === 'queued_command'

/** When the agent whose lines are [entries] started: the time of its first line that isn't a forwarded prompt, its brief, or of its first line when it has no other. */
export function firstTime(entries) {
  const timed = entries.filter(({ timestamp }) => !Number.isNaN(Date.parse(timestamp)))
  return Date.parse((timed.find((entry) => !isForwarded(entry)) ?? timed[0])?.timestamp)
}
const lastTime = (entries) => entries.reduce((last, { timestamp }) => Math.max(last, Date.parse(timestamp) || 0), 0)

/** The span from the first to the last timed user or assistant line of [entries]. */
function spanOf(entries) {
  const times = entries.filter((entry) => entry.type === 'user' || entry.type === 'assistant').map(({ timestamp }) => Date.parse(timestamp)).filter((at) => !Number.isNaN(at))
  return times.length > 1 ? duration(Math.max(...times) - Math.min(...times)) : 'unknown'
}

const total = (usage) => TOKEN_FIELDS.reduce((n, field) => n + (usage[field] ?? 0), 0)

/** [type] less its plugin prefix (`core:code-reviewer` is `code-reviewer`). */
export const bare = (type) => type?.replace(/^[\w-]+:/, '')

/**
 * The gate a round's name belongs to and its number: `code-reviewer-2` is round 2, a bare name round 1.
 * A labelled agent's name is its agent and whatever label follows (`mutant-triager-react-web-2`), never a round.
 */
export function roundOf(name) {
  const agent = Object.keys(LABELLED).find((each) => name === each || name.startsWith(`${each}-`))
  if (agent) return { gate: agent, n: 1 }
  const labelled = /^(.+)-(\d+)$/.exec(name)
  return labelled ? { gate: labelled[1], n: Number(labelled[2]) } : { gate: name, n: 1 }
}

/** The pack's Sources rows, or a Stop naming what is wrong with the pack. */
function packSources(projectDir, pack) {
  if (!existsSync(resolve(projectDir, pack))) throw new Stop(`no pack at ${pack}.`)
  try {
    return tableUnder(readFileSync(resolve(projectDir, pack), 'utf8'), 'Sources', ['agent', 'transcript', 'findings'])
  } catch (error) {
    throw error instanceof PackStop ? new Stop(error.message) : error
  }
}

/** The conductor's usage from its session transcript, from [start] on when it is a time, or why it is unavailable. */
function conductorUsage({ session, why }, start) {
  if (why) return `unavailable: ${why}\n`
  if (!existsSync(session)) return `unavailable: no session transcript at ${session}\n`
  const entries = readEntries(session)
  if (!Number.isFinite(start)) return `session: ${session}\n${usage(entries)}`
  const from = new Date(start).toISOString().replace(/\.\d{3}Z$/, 'Z')
  return `session: ${session}\nfrom: ${from}, the first agent's launch\n${usage(entries.filter((entry) => Date.parse(entry.timestamp) >= start))}`
}

/** The session transcript the subagent transcript at [path] sits under, or why it is unknown. */
function sessionOf(path) {
  const dir = dirname(path)
  if (basename(dir) !== 'subagents') return { why: `${path} is not in a session's subagents directory, so its session is unknown` }
  return { session: `${dirname(dir)}.jsonl` }
}

function check(projectDir, path, agent, label) {
  const ok = checked(projectDir, path, agent, label)
  if (agent === WALKER) leftAsItWas(projectDir, path, label ? `${agent}-${label}` : agent)
  process.stdout.write(`ok: ${ok}\n`)
}

/** Rejects the verify walker at [path], briefed as [name], when the repo isn't as it was then. One that passed isn't held to it again. */
function leftAsItWas(projectDir, path, name) {
  const top = git(projectDir, 'rev-parse', '--show-toplevel')
  const changed = changedSinceBrief(top, name)
  if (changed) throw new Rejected(`${path}: the repo is not as it was when this walk was briefed: ${changed}. A walker records results and changes nothing else, so its results may stand for code nobody wrote. See its transcript for what did it and put the repo back as it was. If the walker did it, walk again under the same label; if the app or another agent did, run this check again.`)
  forgetCheckout(top, name)
}

/** Checks each judging source of the [pack] under the name it has there, a line each, and fails when any is rejected. */
function checkPack(projectDir, pack) {
  const judges = packSources(projectDir, pack).filter(({ agent }) => !UNBRIEFED.test(agent))
  if (!judges.length) throw new Stop(`${pack} lists no judging agent under Sources, so there is no transcript to check.`)
  for (const { agent: name, transcript } of judges) {
    const as = briefedAs(name)
    try {
      if (!as) throw new Rejected(misnamedSource(name))
      const ok = checked(projectDir, resolve(projectDir, transcript), as.agent, as.label)
      if (as.agent === WALKER && uncompared(git(projectDir, 'rev-parse', '--show-toplevel'), name)) {
        throw new Rejected(`${transcript}: the repo was never compared with how it was when this walk was briefed. Run transcript.mjs check <transcript> ${WALKER}${as.label ? ` --label ${as.label}` : ''}, which does that and is meant for as soon as the walker returns. If fixes came since, it can't tell them from the walker's doing: walk again.`)
      }
      process.stdout.write(`ok: ${name}: ${ok}\n`)
    } catch (error) {
      if (!(error instanceof Rejected)) throw error
      process.stdout.write(`REJECTED: ${as ? `${name}: ` : ''}${error.message}\n`)
      process.exitCode = 1
    }
  }
}

/** What the transcript at [path] ran as, once it is that of [agent] with the brief rendered under [label]; throws Rejected with why when it isn't. */
function checked(projectDir, path, agent, label) {
  if (Object.hasOwn(LABELLED, agent) && !label) throw new Stop(labelNeeded(agent, 'its check'))
  if (!existsSync(path)) throw new Rejected(`no transcript at ${path}. Every judging agent leaves one; re-run it.`)
  const { agentType, brief, handbacks, entries } = readTranscript(path)
  const want = `core:${agent}`
  if (agentType === 'fork') throw new Rejected(`${path}: launched as a fork, not as ${want}. A fork carries the author's conversation; re-run it as ${want}.`)
  if (agentType !== want) throw new Rejected(`${path}: launched as ${agentType ?? 'an unknown type (no meta file)'}, not as ${want}. If the sign-off launched it, re-run it as ${want}. It may be an agent a judge spawned inside its own run, which is no source: drop its row, since its findings reach the pack only through that judge's hand-back.`)
  if (!handbacks.length) throw new Rejected(`${path}: it never handed back through ${HANDBACK}, so there is no report to judge.`)
  const name = label ? `${agent}-${label}` : agent
  const top = git(projectDir, 'rev-parse', '--show-toplevel')
  const saved = join(resolve(top, git(top, 'rev-parse', '--git-path', 'skrymer-ai/sign-off')), 'briefs', `${name}.txt`)
  if (!existsSync(saved)) throw new Rejected(`${path}: no brief was rendered for ${name}, so the one it was sent can't be checked. Render it with brief.mjs ${agent}.`)
  const rendered = readFileSync(saved, 'utf8')
  if (asSent(brief) !== asSent(rendered)) throw new Rejected(`${path}: the brief it was sent differs from the one rendered for ${name}.\n${diff(rendered, brief)}`)
  if (agent === 'blind-arbiter') boundToItsTree(top, path, rendered, entries)
  return `${path} ran as ${want} with its rendered brief.`
}

/**
 * Rejects the blind arbiter at [path], briefed with [brief] in the repo at [top], unless its brief
 * names a plain export of the positions' commit as its tree and its transcript's [entries] ran git
 * nowhere and touched no path outside that tree (arbiter-bounds.mjs).
 */
function boundToItsTree(top, path, brief, entries) {
  const bound = treeOf(brief)
  if (!bound) throw new Rejected(`${path}: its brief names no exported tree. Export the commit (arbiter-tree.mjs) and render its brief on the export.`)
  const { tree, commit } = bound
  const common = resolve(top, git(top, 'rev-parse', '--git-common-dir'))
  const why = notAnExport(tree, commit, { top, common })
  if (why) throw new Rejected(`${path}: its brief names ${tree} as its tree, ${why}, not a plain export of ${commit.slice(0, 12)}. Export the commit (arbiter-tree.mjs --commit ${commit.slice(0, 12)}) and render its brief on the export.`)
  const found = breaches(entries.flatMap(toolUses), tree)
  if (found.length) throw new Rejected(`${path}: the blind arbiter reached past its tree, ${tree}, the export of ${commit.slice(0, 12)}:\n${found.map(({ use, why }) => `- ${callLine(use)}: ${why}`).join('\n')}\nExport the commit again (arbiter-tree.mjs), render its brief on the export and re-run it.`)
}

/**
 * The real path, the agent type, the brief, every hand-back in order, and one line per tool call
 * (its name and what it touched) of the transcript at [path].
 */
function readTranscript(path) {
  if (!existsSync(path)) throw new Stop(`no transcript at ${path}.`)
  const real = realpathSync(path)
  const entries = readEntries(real)
  const brief = briefOf(entries)
  const uses = entries.flatMap(toolUses)
  const handbacks = uses.filter((block) => block.name === HANDBACK)
  return { path: real, agentType: agentTypeOf(real), brief, handbacks: handbacks.map((block) => block.input?.message ?? ''), calls: uses.map(callLine), entries }
}

/** The brief a subagent's [entries] open with: its first user message's text. */
export function briefOf(entries) {
  const content = entries.find((entry) => entry.type === 'user')?.message?.content
  return typeof content === 'string' ? content : (content ?? []).filter((block) => block.type === 'text').map((block) => block.text).join('')
}

/** The meta file Claude Code writes beside the transcript at [path], or nothing. */
function metaOf(path) {
  const meta = path.replace(/\.jsonl$/, '.meta.json')
  try {
    return JSON.parse(readFileSync(meta, 'utf8')) ?? {}
  } catch {
    // None, or one a killed session left half written: the agent's type is unknown.
    return {}
  }
}

/** The agent type in the meta file beside the transcript at [path], or null. */
const agentTypeOf = (path) => metaOf(path).agentType ?? null

/**
 * The usage section of a session's [entries]: tokens summed once per API response, turns, the
 * largest tool results with their calls, their images apart, and, where lines carry timestamps, the span, the longest
 * pause and the idle time before each hand-back turn starts, so writing the report is not idle.
 */
export function usage(entries) {
  const { tokens, turns, results, calls } = measure(entries)
  const largest = results.filter(ranked).sort((a, b) => b.size - a.size).slice(0, TOP_RESULTS)
  return (
    `tokens: input ${number(tokens.input_tokens)}, output ${number(tokens.output_tokens)}, cache read ${number(tokens.cache_read_input_tokens)}, cache creation ${number(tokens.cache_creation_input_tokens)}\n` +
    `turns: ${turns}\n` +
    `largest tool results:${largest.length ? `\n${largest.map(({ size, call }) => `  ${number(size)} chars  ${call}\n`).join('')}` : ' none\n'}` +
    imagesLine(results) +
    timing(entries, calls)
  )
}

/** The span, longest pause and idle time before each hand-back of timestamped [entries]. */
function timing(entries, calls) {
  const timed = entries.filter((entry) => (entry.type === 'user' || entry.type === 'assistant') && !Number.isNaN(Date.parse(entry.timestamp)))
  if (timed.length < 2) return 'span: unknown (no timestamps)\n'
  const at = (entry) => Date.parse(entry.timestamp)
  const lines = [`span: ${duration(at(timed.at(-1)) - at(timed[0]))}, ${stamp(timed[0])} to ${stamp(timed.at(-1))}`]
  let pause = { gap: at(timed[1]) - at(timed[0]), before: timed[0] }
  for (let i = 2; i < timed.length; i++) {
    if (at(timed[i]) - at(timed[i - 1]) > pause.gap) pause = { gap: at(timed[i]) - at(timed[i - 1]), before: timed[i - 1] }
  }
  lines.push(`longest pause: ${duration(pause.gap)}, ${what(pause.before, calls)}`)
  timed.forEach((entry, i) => {
    if (!toolUses(entry).some((block) => block.name === HANDBACK)) return
    const id = entry.message?.id
    const turn = (id && timed.slice(0, i).find((earlier) => earlier.type === 'assistant' && earlier.message?.id === id)) || entry
    const last = timed.slice(0, timed.indexOf(turn)).findLast((earlier) => earlier.type === 'user') ?? timed[0]
    lines.push(`idle before the hand-back turn: ${duration(at(turn) - at(last))}, ${what(last, calls)}`)
  })
  return lines.map((text) => `${text}\n`).join('')
}

/** What a pause started after: a tool returning, a tool still running, a user message or a model turn. */
function what(entry, calls) {
  const result = toolResults(entry).at(-1)
  if (result) return `after ${calls.get(result.tool_use_id) ?? 'a tool call'} returned`
  const use = toolUses(entry).at(-1)
  if (use?.name === HANDBACK) return 'after a hand-back'
  if (use) return `while ${callLine(use)} ran`
  return entry.type === 'user' ? 'after a user message' : 'after a model turn'
}

/** A tool result's size in characters: its text, or the JSON of any other block but an image, whose encoding says nothing of its cost. */
const resultSize = (content) =>
  typeof content === 'string' ? content.length : Array.isArray(content) ? content.filter((block) => !isImage(block)).reduce((size, block) => size + (block.type === 'text' ? (block.text ?? '').length : JSON.stringify(block).length), 0) : 0

const isImage = (block) => block?.type === 'image'

/** How many images a tool result's [content] holds. */
const imagesIn = (content) => (Array.isArray(content) ? content.filter(isImage).length : 0)

/** Whether a measured result is ranked by its size: any but one of images alone. */
const ranked = ({ size, images }) => size > 0 || !images

/** The line counting the images in [results], or nothing when they hold none. */
function imagesLine(results) {
  const held = results.filter(({ images }) => images)
  return held.length ? `images: ${held.reduce((n, { images }) => n + images, 0)} in ${plural(held.length, 'call')}, not in the sizes above\n` : ''
}

const number = (n) => n.toLocaleString('en-US')
const stamp = (entry) => new Date(entry.timestamp).toISOString().replace(/\.\d{3}Z$/, 'Z')
export const plural = (n, noun, nouns = `${noun}s`) => `${n} ${n === 1 ? noun : nouns}`

/** [ms] as hours and minutes, or minutes and seconds under an hour. */
export function duration(ms) {
  const seconds = Math.round(ms / 1000)
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`
}

/** A tool call as its name and the command, file, pattern or URL it was given, or the agent it spawned, on one line. */
function callLine({ name, input = {} }) {
  if (typeof input.subagent_type === 'string' || typeof input.description === 'string') return `${name}: ${[input.subagent_type, input.description && `(${input.description})`].filter(Boolean).join(' ')}`
  const target = [input.skill, input.command, input.file_path, input.notebook_path, input.path, input.pattern, input.url].find((value) => typeof value === 'string')
  return target ? `${name}: ${target.split('\n')[0]}` : name
}

/** [after] against [before] as a unified diff of the two briefs. */
const diff = (before, after) => unifiedDiff({ from: 'a/rendered', before, to: 'b/sent', after })

export function git(cwd, ...args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Stop(`git ${args[0]}: ${run.stderr.trim().split('\n').at(-1)}`)
  return run.stdout.trim()
}

if (process.argv[1] === SCRIPT) {
  try {
    await main(process.argv.slice(2), process.cwd())
  } catch (error) {
    if (error instanceof Rejected) process.stdout.write(`REJECTED: ${error.message}\n`)
    else process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `transcript failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
