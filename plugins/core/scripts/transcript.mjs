#!/usr/bin/env node
/**
 * Reads a sign-off agent's transcript, the session JSONL Claude Code writes for a subagent, so
 * no one retypes a filter to see what an agent was sent and what it said.
 *
 *   node transcript.mjs <transcript>
 *       prints the type the agent ran as, the raw transcript's path, the brief it was sent, each
 *       hand-back and one line per tool call, so a judge sees what the agent did. The report
 *       an agent returns goes through the SubagentHandback tool, not its text blocks, so a
 *       closing text line is never mistaken for it.
 *   node transcript.mjs run [--pack <pack>] <transcript>…
 *       summarises a sign-off for the retro. Each gate's rounds: its first run and each re-run,
 *       labelled `<gate>-N` (the label its saved brief or the pack's Sources row carries), with the
 *       findings each returned where the pack lists the gate, 0 for a round it doesn't row; an
 *       unlabelled relaunch is a launch, not a round. Then each agent's usage: its input, output,
 *       cache-read and cache-creation tokens, its turns (API responses), its largest tool results
 *       by size with their calls, its wall-clock span, its longest pause, and the idle time from
 *       its last tool result or message to the start of each hand-back turn. Then the conductor's
 *       usage from its first agent's launch on, read from the session transcript its subagents
 *       sit under, or "unavailable" with why.
 *   node transcript.mjs check <transcript> <agent> [--label <name>]
 *       fails unless the transcript exists, the agent ran as `core:<agent>` (not a fork, not a
 *       general-purpose subagent), it handed back, and the brief it was sent is, byte for byte,
 *       the one `brief.mjs` rendered and saved for it in the repo's git dir. Only a final newline
 *       may differ: the Bash tool strips it from the brief the conductor reads and sends.
 *
 * The agent's type is in the `.meta.json` file Claude Code writes beside each transcript. A
 * subagent's transcript is `<session>/subagents/agent-<id>.jsonl`, beside its session's own,
 * `<session>.jsonl`, so the session that spawned it is known, never guessed from file times.
 * Claude Code logs each content block of one API response as its own line, every line repeating
 * that response's usage, so usage is counted once per response id, from its last line.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { LABELLED, labelNeeded } from './labelled-agents.mjs'
import { Stop as PackStop, tableUnder } from './pack-lint.mjs'
import { unifiedDiff } from './unified-diff.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const HANDBACK = 'SubagentHandback'
const TOP_RESULTS = 5

class Stop extends Error {}
class Rejected extends Error {}

function main(argv, projectDir) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { label: { type: 'string' }, pack: { type: 'string' } } })
  if (positionals.length === 1 && positionals[0] !== 'run') return report(readTranscript(positionals[0]))
  if (positionals[0] === 'check' && positionals.length === 3) return check(projectDir, positionals[1], positionals[2], values.label)
  if (positionals[0] === 'run' && positionals.length > 1) return run(projectDir, positionals.slice(1), values.pack)
  throw new Stop('usage: transcript.mjs <transcript> | check <transcript> <agent> [--label <name>] | run [--pack <pack>] <transcript>…')
}

function report({ path, agentType, brief, handbacks, calls }) {
  const backs = handbacks.length ? handbacks : ['(none: the agent never handed back)']
  process.stdout.write(
    `agent: ${agentType ?? 'unknown (no meta file)'}\ntranscript: ${path}\n--- brief\n${brief.endsWith('\n') ? brief : `${brief}\n`}` +
      backs.map((back) => `--- hand-back\n${back}\n`).join('') +
      `--- tool calls\n${calls.map((call) => `${call}\n`).join('') || '(none)\n'}`
  )
}

function run(projectDir, paths, pack) {
  const missing = paths.find((path) => !existsSync(path))
  if (missing) throw new Stop(`no transcript at ${missing}.`)
  const named = briefNames(projectDir)
  const agents = paths.map((path) => {
    const { path: real, agentType, brief, entries } = readTranscript(path)
    const gate = bare(agentType) ?? 'unknown (no meta file)'
    const name = named.get(brief.replace(/\n+$/, ''))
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
  const start = Math.min(...agents.map(({ entries }) => Date.parse(entries.find((entry) => !Number.isNaN(Date.parse(entry.timestamp)))?.timestamp)).filter((at) => !Number.isNaN(at)))
  const sessions = [...new Map(agents.map(({ path }) => sessionOf(path)).map((session) => [session.session ?? session.why, session])).values()]
  process.stdout.write(
    `--- rounds per gate\n${rounds.join('')}` +
      agents.map(({ round, path, entries }) => `--- agent usage: ${round}, ${path}\n${usage(entries)}`).join('') +
      sessions.map((session) => `--- conductor usage\n${conductorUsage(session, start)}`).join('')
  )
}

/** [type] less its plugin prefix (`core:code-reviewer` is `code-reviewer`). */
const bare = (type) => type?.replace(/^[\w-]+:/, '')

/**
 * The gate a round's name belongs to and its number: `code-reviewer-2` is round 2, a bare name round 1.
 * A labelled agent's name is its agent and whatever label follows (`mutant-triager-react-web-2`), never a round.
 */
function roundOf(name) {
  const agent = Object.keys(LABELLED).find((each) => name === each || name.startsWith(`${each}-`))
  if (agent) return { gate: agent, n: 1 }
  const labelled = /^(.+)-(\d+)$/.exec(name)
  return labelled ? { gate: labelled[1], n: Number(labelled[2]) } : { gate: name, n: 1 }
}

/** The name each brief the renderer saved in the repo's git dir goes by, keyed by its text, or none outside a repo. */
function briefNames(projectDir) {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: projectDir, encoding: 'utf8' })
  const out = top.status === 0 && spawnSync('git', ['rev-parse', '--git-path', 'skrymer-ai/sign-off'], { cwd: top.stdout.trim(), encoding: 'utf8' })
  if (!out || out.status !== 0) return new Map()
  const dir = join(resolve(top.stdout.trim(), out.stdout.trim()), 'briefs')
  if (!existsSync(dir)) return new Map()
  return new Map(readdirSync(dir).filter((file) => file.endsWith('.txt')).map((file) => [readFileSync(join(dir, file), 'utf8').replace(/\n+$/, ''), file.replace(/\.txt$/, '')]))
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
  if (Object.hasOwn(LABELLED, agent) && !label) throw new Stop(labelNeeded(agent, 'its check'))
  if (!existsSync(path)) throw new Rejected(`no transcript at ${path}. Every judging agent leaves one; re-run it.`)
  const { agentType, brief, handbacks } = readTranscript(path)
  const want = `core:${agent}`
  if (agentType === 'fork') throw new Rejected(`${path}: launched as a fork, not as ${want}. A fork carries the author's conversation; re-run it as ${want}.`)
  if (agentType !== want) throw new Rejected(`${path}: launched as ${agentType ?? 'an unknown type (no meta file)'}, not as ${want}. Re-run it as ${want}.`)
  if (!handbacks.length) throw new Rejected(`${path}: it never handed back through ${HANDBACK}, so there is no report to judge.`)
  const name = label ? `${agent}-${label}` : agent
  const top = git(projectDir, 'rev-parse', '--show-toplevel')
  const saved = join(resolve(top, git(top, 'rev-parse', '--git-path', 'skrymer-ai/sign-off')), 'briefs', `${name}.txt`)
  if (!existsSync(saved)) throw new Rejected(`${path}: no brief was rendered for ${name}, so the one it was sent can't be checked. Render it with brief.mjs ${agent}.`)
  const rendered = readFileSync(saved, 'utf8')
  if (brief.replace(/\n+$/, '') !== rendered.replace(/\n+$/, '')) throw new Rejected(`${path}: the brief it was sent differs from the one rendered for ${name}.\n${diff(rendered, brief)}`)
  process.stdout.write(`ok: ${path} ran as ${want} with its rendered brief.\n`)
}

/**
 * The real path, the agent type, the brief, every hand-back in order, and one line per tool call
 * (its name and what it touched) of the transcript at [path].
 */
function readTranscript(path) {
  if (!existsSync(path)) throw new Stop(`no transcript at ${path}.`)
  const real = realpathSync(path)
  const entries = readEntries(real)
  const first = entries.find((entry) => entry.type === 'user')
  const content = first?.message?.content
  const brief = typeof content === 'string' ? content : (content ?? []).filter((block) => block.type === 'text').map((block) => block.text).join('')
  const uses = entries.flatMap(toolUses)
  const handbacks = uses.filter((block) => block.name === HANDBACK)
  return { path: real, agentType: agentTypeOf(real), brief, handbacks: handbacks.map((block) => block.input?.message ?? ''), calls: uses.map(callLine), entries }
}

/** Every line of the session JSONL at [path] that parses. */
export function readEntries(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((text) => {
      try {
        return [JSON.parse(text)]
      } catch {
        return []
      }
    })
}

/** The agent type in the meta file beside the transcript at [path], or null. */
function agentTypeOf(path) {
  const meta = path.replace(/\.jsonl$/, '.meta.json')
  return existsSync(meta) ? (JSON.parse(readFileSync(meta, 'utf8')).agentType ?? null) : null
}

/** The tool_use blocks of an assistant [entry]. */
const toolUses = (entry) => (entry.type === 'assistant' && Array.isArray(entry.message?.content) ? entry.message.content.filter((block) => block.type === 'tool_use') : [])

/** The tool_result blocks of a user [entry]. */
const toolResults = (entry) => (entry.type === 'user' && Array.isArray(entry.message?.content) ? entry.message.content.filter((block) => block.type === 'tool_result') : [])

/**
 * The usage section of a session's [entries]: tokens summed once per API response, turns, the
 * largest tool results with their calls, and, where lines carry timestamps, the span, the longest
 * pause and the idle time before each hand-back turn starts, so writing the report is not idle.
 */
export function usage(entries) {
  const responses = new Map()
  entries.forEach((entry, i) => {
    if (entry.type === 'assistant') responses.set(entry.message?.id ?? `line ${i}`, entry.message?.usage ?? {})
  })
  const sum = (field) => [...responses.values()].reduce((total, counts) => total + (counts[field] ?? 0), 0)
  const calls = new Map(entries.flatMap(toolUses).map((block) => [block.id, callLine(block)]))
  const results = entries
    .flatMap(toolResults)
    .map((block) => ({ size: resultSize(block.content), call: calls.get(block.tool_use_id) ?? 'unknown call' }))
    .sort((a, b) => b.size - a.size)
    .slice(0, TOP_RESULTS)
  return (
    `tokens: input ${number(sum('input_tokens'))}, output ${number(sum('output_tokens'))}, cache read ${number(sum('cache_read_input_tokens'))}, cache creation ${number(sum('cache_creation_input_tokens'))}\n` +
    `turns: ${responses.size}\n` +
    `largest tool results:${results.length ? `\n${results.map(({ size, call }) => `  ${number(size)} chars  ${call}\n`).join('')}` : ' none\n'}` +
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

/** A tool result's size in characters: its text, or the JSON of any block that isn't text. */
const resultSize = (content) =>
  typeof content === 'string' ? content.length : Array.isArray(content) ? content.reduce((size, block) => size + (block.type === 'text' ? (block.text ?? '').length : JSON.stringify(block).length), 0) : 0

const number = (n) => n.toLocaleString('en-US')
const stamp = (entry) => new Date(entry.timestamp).toISOString().replace(/\.\d{3}Z$/, 'Z')
const plural = (n, noun, nouns = `${noun}s`) => `${n} ${n === 1 ? noun : nouns}`

/** [ms] as hours and minutes, or minutes and seconds under an hour. */
function duration(ms) {
  const seconds = Math.round(ms / 1000)
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`
}

/** A tool call as its name and the command, file, pattern or URL it was given, or the agent it spawned, on one line. */
function callLine({ name, input = {} }) {
  if (typeof input.subagent_type === 'string' || typeof input.description === 'string') return `${name}: ${[input.subagent_type, input.description && `(${input.description})`].filter(Boolean).join(' ')}`
  const target = [input.command, input.file_path, input.notebook_path, input.path, input.pattern, input.url].find((value) => typeof value === 'string')
  return target ? `${name}: ${target.split('\n')[0]}` : name
}

/** [after] against [before] as a unified diff of the two briefs. */
const diff = (before, after) => unifiedDiff({ from: 'a/rendered', before, to: 'b/sent', after })

function git(cwd, ...args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Stop(`git ${args[0]}: ${run.stderr.trim().split('\n').at(-1)}`)
  return run.stdout.trim()
}

if (process.argv[1] === SCRIPT) {
  try {
    main(process.argv.slice(2), process.cwd())
  } catch (error) {
    if (error instanceof Rejected) process.stdout.write(`REJECTED: ${error.message}\n`)
    else process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `transcript failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
