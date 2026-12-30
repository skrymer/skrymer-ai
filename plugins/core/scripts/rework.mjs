#!/usr/bin/env node
/**
 * Reports a project's sign-offs across every issue its hooks recorded, what each took and what it
 * found, so a pattern one retro sees can be told from noise (ADR 0051), and a change to the sign-off
 * can be measured. It measures; whether a gate is worth its time is for people to decide.
 *
 *   node rework.mjs
 *
 * It reads each issue with a session ledger or a workflow event log in the repo's common git dir
 * (`skrymer-ai/sessions/<issue>.tsv`, `skrymer-ai/events/<issue>.jsonl`) and prints, per issue and
 * in total:
 *   - how many times the sign-off was entered and re-entered;
 *   - the active time before the sign-off, in it, in rework after leaving it and in the sign-off
 *     re-entered, as `transcript.mjs run --issue` splits it, with rework and re-entered as a share of
 *     the time before;
 *   - for each sign-off, the time from its start to its close, how much of it nothing ran in any
 *     session or agent, and how much of that waited for the user: from a question, a turn that ends
 *     asking or a recorded pause to their next message, and how much of it the computer was asleep
 *     (sleep.mjs), which is in no active or agent time;
 *   - each sign-off's size as its plan logged it, small or full with the changed source lines, and what a small one
 *     grew to;
 *   - the active time of all its sign-offs per 1,000 changed source lines, those of the last plan on each branch. An
 *     issue with only small ones has none, as their cost is mostly fixed;
 *   - the decisions the sign-offs took, how many the user answered and how many they overturned, as this clone last
 *     saw them;
 *   - the bugs that escaped to after its sign-off, by the gate that should have caught each, as a comment on the
 *     bug says (escaped-bugs.mjs), read from the tracker. When that can't be read, the report says why;
 *   - the findings the pack lint logged, by outcome, sent back meaning fixed, refactored or
 *     restored, and other a dismissal or a change no red pins.
 *
 * Then the gates of each sign-off, and of all:
 *   - runs, the agents launched;
 *   - agent time, each agent's own running time from its transcript, less any rest between its
 *     hand-backs, side by side ones added up. An agent another launched adds its time to that one's
 *     gate, and no run;
 *   - rounds, the names a brief was rendered or a finding rowed under;
 *   - the pack's rows, its findings, and its fixes: the rows sent back, so a finding with two
 *     remedies can have two;
 *   - its fixes for each hour of its agent time, in the totals from the sign-offs that have both figures.
 *
 * Then what each gate cost at list price (model-prices.mjs), with the main session's own responses in the sign-off as a
 * row of its own: its fixes, or for the resolutions pass, which finds nothing itself, the rows it rejected, the cost of each and its tokens by kind. A cost is "at least" where a transcript is gone, a
 * sign-off's is unknown or a model has no price, and then no fix has a cost.
 *
 * Then each gate that had more than one round in a sign-off, by round: the runs sent that round's brief, by its hash, and
 * the findings and fixes rowed under its name, or its rejections. Runs sent the same brief are one round, and a run sent a
 * brief the log doesn't hold is unmatched.
 *
 * Then a table of findings by gate, class and step, and each class recorded in more than one issue.
 *
 * A finding split into several remedies counts once, and so does a survivor or a weakened test a
 * later run rows again: its rows share a logged `subject`. It was sent back if any of its rows was,
 * and a survivor fixed twice is two.
 *
 * Each sign-off is an entry the transcript shows, or with none runs from a `sign-off-plan` event to
 * its recorded end, or to the next from a release that recorded none, and its last `findings` event holds its pack. One with no such event has its findings
 * unavailable: a release from before they were logged said nothing, not that there were none. A
 * branch naming several issues is counted once in the totals, under all of them. An issue with no
 * ledger has its time unavailable, with why, and still counts its findings. How a transcript's times
 * are read is activity.mjs's.
 */

import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lengthOf, merged, overlap, waitsOf } from './activity.mjs'
import { briefHash } from './brief.mjs'
import { escapedBugs } from './escaped-bugs.mjs'
import { eventsFile, EVENTS_DIR, readEvents } from './events.mjs'
import { costOf, KINDS, READ, SOURCE } from './model-prices.mjs'
import { BRANCH_RULE, LEDGER_DIR } from './session-ledger.mjs'
import { verdictsIn } from './resolutions-report.mjs'
import { decisionsLine, decisionsOf, sizeIn, sizeLine, speedLine, speedOf, speedOfAll, startingPlans } from './sign-off-figures.mjs'
import { duration, git, phaseSplit, plural, roundOf, skillCheck, sleepsOf } from './transcript.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const SENT_BACK = ['fixed', 'refactored', 'restored']
const KEPT = ['justified', 'claim', 'ruled', 'decided', 'deferred', 'other']
const UNRECORDED = 'unrecorded'
const UNAVAILABLE = 'unavailable'
const TIMES = "times: from the transcripts' line times, not Claude Code's turn durations. Something ran while a turn, a tool call, a background command or an agent did; agent time adds up agents that ran side by side."

async function main(projectDir) {
  const common = resolve(projectDir, git(projectDir, 'rev-parse', '--git-common-dir'))
  const issues = recorded(common)
  if (!issues.length) return `--- rework across 0 issues\nnothing recorded: no session ledger or event log under ${join(common, 'skrymer-ai')}. Core's hooks record an issue only on a branch that names it. ${BRANCH_RULE}\n`
  const isSkill = skillCheck(projectDir)
  const sleeps = sleepsOf(common, issues)
  const read = issues.map((issue) => {
    const { file, split } = phaseSplit(projectDir, issue, { common, isSkill, asleep: sleeps.spans })
    const events = readEvents(eventsFile(common, issue))
    const signOffs = signOffsOf(events, split, sleeps.spans)
    return { issue, file, split, events, signOffs, speed: speedOf(signOffs, events), decisions: decisionsOf(common, issue, events) }
  })
  const escaped = await escapedBugs(projectDir, read)
  const out = [`--- rework across ${plural(issues.length, 'issue')}: ${issues.join(', ')}`, TIMES, ...(sleeps.note ? [sleeps.note] : [])]
  for (const { issue, file, split, signOffs, speed, decisions } of read) {
    out.push(`--- issue ${issue}`)
    if (split) out.push(`sign-off: entered ${split.entries === 1 ? 'once' : plural(split.entries, 'time')}, re-entered ${plural(Math.max(split.entries - 1, 0), 'time')}${!split.entries && signOffs.length ? ', though its event log holds a plan: the transcript shows no start on this branch' : ''}`, active(split))
    else out.push('sign-off: unavailable: no session ledger', `active: unavailable: no session ledger at ${file}`)
    for (const { n, time } of signOffs) if (time) out.push(`sign-off ${n}: ${took(time)}`)
    for (const { n, size } of signOffs) out.push(`size of sign-off ${n}: ${sizeLine(size)}`)
    if (signOffs.length) out.push(`speed: ${speedLine(speed)}`)
    if (signOffs.length || decisions.files.size) out.push(`decisions: ${decisionsLine([decisions])}`)
    out.push(...escaped.of(issue))
    out.push(outcomes(signOffs))
  }
  // A branch naming several issues records its sessions and events under each, so the totals count
  // each session set and each sign-off once, under every issue it was recorded for.
  const shared = new Map()
  for (const { issue, split } of read) if (split) shared.set(split.sessions.join(), [...(shared.get(split.sessions.join()) ?? []), { issue, split }])
  const splits = [...shared.values()].map(([{ split }]) => split)
  const sharing = [...shared.values()].filter((group) => group.length > 1).map((group) => `${group.map(({ issue }) => issue).join(' and ')} share their sessions, counted once`)
  const unique = new Map()
  for (const { issue, signOffs } of read) for (const signOff of signOffs) unique.set(signOff.key, { ...signOff, issues: [...(unique.get(signOff.key)?.issues ?? []), issue] })
  const signOffs = [...unique.values()].map((signOff) => ({ ...signOff, issue: signOff.issues.join('+') }))
  const all = signOffs.flatMap(({ findings, issue }) => (findings ?? []).map((finding) => ({ ...finding, issue })))
  const timed = signOffs.flatMap(({ time }) => time ?? [])
  const reentered = splits.filter(({ entries }) => entries > 1)
  out.push(
    '--- in total',
    splits.length
      ? `sign-offs re-entered: ${reentered.reduce((n, { entries }) => n + entries - 1, 0)}, in ${reentered.length} of ${plural(splits.length, 'issue')} with a session ledger${sharing.length ? ` (${sharing.join('; ')})` : ''}`
      : 'sign-offs re-entered: unavailable: no issue has a session ledger',
    splits.length ? active(['before', 'signing', 'left', 'reentered', 'unavailable', 'partial'].reduce((sum, key) => ({ ...sum, [key]: splits.reduce((n, split) => n + split[key], 0) }), {})) : 'active: unavailable: no issue has a session ledger'
  )
  if (timed.length) out.push(`${plural(timed.length, 'sign-off')}: ${took({ ...Object.fromEntries(['elapsed', 'idle', 'waiting', 'asleep'].map((key) => [key, timed.reduce((ms, time) => ms + time[key], 0)])), partial: timed.some(({ partial }) => partial), over: 'together' })}`)
  const signed = read.filter(({ signOffs, decisions }) => signOffs.length || decisions.files.size)
  if (signed.length) out.push(`speed: ${speedOfAll(signed.map(({ speed }) => speed))}`, `decisions: ${decisionsLine(signed.map(({ decisions }) => decisions))}`)
  out.push(...escaped.total)
  out.push(outcomes(signOffs))
  out.push('--- gates by sign-off', '| sign-off | gate | runs | agent time | rounds | rows | findings | fixes | fixes an hour |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const { issue, n, gates } of signOffs) for (const gate of gates) out.push(gateRow(`${issue}.${n}`, gate))
  const totals = groups(signOffs.flatMap(({ gates }) => gates), ({ gate }) => [gate]).map(([[gate], own]) => ({ gate, ...Object.fromEntries(COUNTS.map((key) => [key, own.map((each) => each[key]).reduce(added)])), rate: rateOf(own.map(({ rate }) => rate)) }))
  for (const gate of totals.sort(costliest)) out.push(gateRow('all', gate))
  if (signOffs.some(({ findings }) => findings?.some(({ gate, subject }) => gate === TRIAGER && !subject))) out.push(`a ${TRIAGER} row logged by a release that named no subject counts again each time a sweep rowed its survivor again`)
  out.push(...costSection(signOffs), ...roundSection(signOffs))
  out.push('--- findings by gate, class and step', '| gate | class | step | findings | sent back | issues |', '| --- | --- | --- | --- | --- | --- |')
  const cells = groups(all, ({ gate, class: kind, step }) => [gate, kind, step]).sort(([a, x], [b, y]) => y.length - x.length || a.join('\0').localeCompare(b.join('\0')))
  for (const [[gate, kind, step], rows] of cells) out.push(`| ${gate} | ${kind} | ${step} | ${rows.length} | ${rows.filter(sentBack).length} | ${issuesOf(rows)} |`)
  out.push('--- recurring across issues')
  const recurring = groups(all, ({ class: kind }) => [kind]).filter(([[kind], rows]) => kind !== UNRECORDED && new Set(rows.map(({ issue }) => issue)).size > 1)
  for (const [[kind], rows] of recurring) out.push(`${kind}: ${plural(rows.length, 'finding')} in issues ${issuesOf(rows)}; by ${tally(rows, 'gate')}; catchable at ${tally(rows, 'step')}`)
  if (!recurring.length) out.push('none: no finding class was recorded in more than one issue')
  return `${out.join('\n')}\n`
}

/** Every issue with a session ledger or an event log under the common git dir [common], in number order. */
function recorded(common) {
  const names = (dir, extension) => (existsSync(join(common, dir)) ? readdirSync(join(common, dir)).filter((name) => name.endsWith(extension)).map((name) => name.slice(0, -extension.length)) : [])
  return [...new Set([...names(LEDGER_DIR, '.tsv'), ...names(EVENTS_DIR, '.jsonl')])].filter((name) => /^\d+$/.test(name)).sort((a, b) => Number(a) - Number(b))
}

/** The agent whose rounds are one stack's sweeps, each with a survivors file of its own. */
const TRIAGER = 'mutant-triager'

/** What a gate's row counts, in the table's order. */
const COUNTS = ['runs', 'ms', 'rounds', 'rows', 'findings', 'fixes']

/**
 * An issue's sign-offs, from its workflow [events] and its phase [split]: each entry the transcript shows, or with
 * none each plan `startingPlans` gives, to its recorded end or its branch's next. Each has its number and a `key` it shares under every issue the branch
 * names; its `time`, when a session ledger gives one; its `findings`, from its last `findings` event, since each lint
 * logs the whole pack, or null when it has none; and its `gates`.
 */
function signOffsOf(events, split, asleep) {
  const timed = (type) => events.filter((event) => event.type === type).map((event) => ({ ...event, ms: Date.parse(event.at) }))
  const shown = split?.starts.length > 0
  const planned = shown ? [] : startingPlans(events).map(({ at, branch }) => ({ ms: Date.parse(at), branch }))
  const starts = shown ? split.starts : planned.map(({ ms }) => ms)
  // Two branches of one issue can each be in a sign-off at once, and only a plan says which it is of.
  const entryOf = ({ ms, branch }) => Math.max((shown ? starts.findLastIndex((start) => start <= ms) : planned.findLastIndex((plan) => plan.ms <= ms && plan.branch === branch)) + 1, 1)
  const nextOf = (i) => (shown ? starts[i + 1] : planned.slice(i + 1).find(({ branch }) => branch === planned[i].branch)?.ms)
  const partial = split !== null && split.unavailable + split.partial > 0
  const logged = timed('findings').filter(({ rows }) => Array.isArray(rows))
  const waits = split && waitsOf([...split.questions, { asked: timed('sign-off-pause').map(({ ms }) => ms), answered: [] }])
  return Array.from({ length: starts.length || (logged.length ? 1 : 0) }, (_, i) => {
    const n = i + 1
    const within = (event) => entryOf(event) === n
    const last = logged.filter(within).at(-1)
    const briefs = new Map(timed('brief').filter(within).map(({ name, agent }) => [name, agent]))
    const others = new Map(timed('brief').filter((event) => !within(event)).map(({ name, agent }) => [name, agent]))
    const rows = last ? rowsOf(last.rows, new Map([...others, ...briefs])) : null
    // The pack goes on through every entry, so it still holds what an earlier one's agents found.
    const elsewhere = new Set([...others.keys()].filter((name) => !briefs.has(name)))
    const runs = !split
      ? null
      : split.starts.length
        ? split.runs.filter(({ entry }) => entry === n)
        : [{ from: starts[i], to: timed('sign-off-done').find((event) => event.ms >= starts[i] && within(event))?.ms ?? null, next: nextOf(i) }]
    const spans = runs?.length ? merged(runs.map(({ from, to, next }) => [from, to ?? next ?? split.last])) : []
    // With no start or end that can be told, as when every transcript is gone, its time is unknown and not none.
    const windows = lengthOf(spans) ? spans : null
    const findings = rows && findingsIn(rows)
    const inside = ({ at }) => windows.some(([from, to]) => at >= from && at <= to)
    const agents = windows && split.unavailable < split.sessions.length ? split.agents.filter(inside) : null
    return {
      n,
      at: starts[i] ?? Date.parse(last.at),
      key: starts.length ? String(starts[i]) : `${last.at}\0${last.branch}`,
      time: windows && { ...idleIn(windows, split.ran, waits, asleep), active: activeByRun(runs, windows, split.ran), partial, from: split.starts.length ? 'start' : 'its plan', to: runs.at(-1).to !== null ? 'close' : runs.at(-1).next ? 'its next plan' : 'its last line, with no end recorded' },
      size: sizeIn(events.filter((event) => within({ ms: Date.parse(event.at), branch: event.branch }))),
      findings,
      gates: gatesOf({ agents, briefs, rows, findings, partial, elsewhere }),
      main: { gate: MAIN, fixes: null, cost: agents && { ...costOf(split.responses.filter(inside)), partial } },
      rounds: roundsIn({ agents, briefs, hashes: new Map(timed('brief').filter(within).map(({ name, sha256 }) => [sha256, name])), rows, findings }),
    }
  })
}

/**
 * How long something [ran] in each of a sign-off's [runs], by the run's start, which is the same under every issue that
 * shares the run. The [windows] are the runs' own, merged, so where two overlap the time is the earlier one's.
 */
function activeByRun(runs, windows, ran) {
  const starts = [...new Set(runs.map(({ from }) => from))].sort((a, b) => a - b)
  return new Map(starts.map((from, i) => [from, lengthOf(overlap(overlap(ran, windows), [[from, starts[i + 1] ?? Infinity]]))]))
}

/** How long [windows] are, how much of them nothing [ran], and how much of that is in [waits], the spans a question waited, and in [asleep]. */
function idleIn(windows, ran, waits, asleep) {
  const running = overlap(ran, windows)
  const waited = overlap(waits, windows)
  const elapsed = lengthOf(windows)
  return { elapsed, idle: elapsed - lengthOf(running), waiting: lengthOf(waited) - lengthOf(overlap(waited, running)), asleep: lengthOf(overlap(asleep, windows)) }
}

/**
 * The logged [rows], each with its gate and its agent's label: the gate the brief of that name was rendered for, by
 * [briefs], or the one the label reads as. A cell a row lacks reads unrecorded.
 */
function rowsOf(rows, briefs) {
  return rows
    .filter((row) => row && typeof row === 'object')
    .map((row) => {
      const cell = (field) => (typeof row[field] === 'string' && row[field] ? row[field] : UNRECORDED)
      const name = cell('agent').replace(/\s*\(.*\)$/, '')
      return { ...row, class: cell('class'), step: cell('step'), name, gate: briefs.get(name) ?? roundOf(name).gate }
    })
}

/**
 * The findings of the pack's [rows]: one for all that share a subject in one gate, or one agent's id up to its dot, as
 * the pack lint counts remedies. A row sent back a second time is a new finding: the first fix settled its mutant, so
 * this one is on code written since. One a later sweep only judged again, as when an end-to-end test the engine never
 * runs is its fix, is the same. A finding reads as its row sent back, or else as its last.
 */
function findingsIn(rows) {
  const fixes = new Map()
  const findings = groups(rows, (row) => {
    if (!row.subject) return [row.name, String(row.id).split('.')[0]]
    const subject = JSON.stringify([row.gate, row.subject])
    const earlier = fixes.get(subject) ?? 0
    if (sentBack(row)) fixes.set(subject, earlier + 1)
    return [subject, sentBack(row) ? earlier : Math.max(earlier - 1, 0)]
  })
  return findings.map(([, own]) => own.find(sentBack) ?? own.at(-1))
}

/**
 * Each gate of a sign-off, the costliest first: the [agents] launched in it, or null when no ledger names them, and its share of
 * the pack's [rows] and [findings], or null when none were logged. Its rounds are the names its [briefs] and rows
 * go by, and a triager's the most sweeps one stack had, none for an agent no brief was rendered for. Its `rate` is
 * what its fixes for each hour of agent time are counted from, null where one of the two is not known or, with a
 * transcript gone, only [partial], or where some of its fixes are of a round briefed [elsewhere], in another entry,
 * which `mixed` says.
 */
function gatesOf({ agents, briefs, rows, findings, partial, elsewhere }) {
  const names = new Map([...briefs, ...(rows ?? []).map(({ name, gate }) => [name, gate])])
  return [...new Set([...(agents ?? []).map(({ gate }) => gate), ...names.values()])]
    .map((gate) => {
      const own = agents?.filter((agent) => agent.gate === gate)
      const labels = [...names].filter(([, of]) => of === gate).map(([name]) => name)
      const counted = (list) => list?.filter((each) => each.gate === gate) ?? null
      const ms = own?.reduce((total, agent) => total + agent.ms, 0) ?? null
      const fixes = counted(rows)?.filter(sentBack).length ?? null
      const mixed = counted(rows)?.some((row) => sentBack(row) && elsewhere.has(row.name)) ?? false
      return {
        gate,
        runs: own?.filter(({ nested }) => !nested).length ?? null,
        ms,
        rounds: gate === TRIAGER ? Math.max(...groups(labels, (name) => [name.replace(/-\d+$/, '')]).map(([, sweeps]) => sweeps.length), 0) : labels.length,
        rows: counted(rows)?.length ?? null,
        findings: counted(findings)?.length ?? null,
        fixes,
        mixed,
        cost: own?.length ? { ...costOf(own.flatMap(({ responses }) => responses)), partial } : null,
        rejected: rejectedBy(gate, own),
        // A gate that is a script, as the verify walk, has no agent to cost anything. One a brief was rendered for had, whatever is left of it.
        agentless: own?.length === 0 && ![...briefs.values()].includes(gate),
        rate: ms === null || fixes === null || partial || mixed ? null : { ms, fixes },
      }
    })
    .sort(costliest)
}

/** The row of the session that ran the sign-off itself. */
const MAIN = 'main session'

/** The judge of the pack's rows. It has no findings of its own to fix. */
const RESOLVER = 'resolutions'

/** What logs no fixes of its own: the session, and the skills that fix before the pack is written. */
const UNLOGGED = [MAIN, 'simplify', '/code-review']

/** How many rows the resolutions pass's [runs] rejected, or null for another [gate] or where no run is known. */
const rejectedBy = (gate, runs) => (gate === RESOLVER && runs?.length ? runs.flatMap(({ path }) => verdictsIn(path) ?? []).filter(({ upheld }) => !upheld).length : null)
const rejections = (count) => (count === null ? UNAVAILABLE : `${count} rejected`)

/**
 * The rounds of each gate that had more than one, in the order their briefs were rendered: the runs of [agents] sent the
 * brief of that name, by [hashes], with what they took and cost, and the [rows] and [findings] under it. Runs whose brief
 * no event holds come last, with no findings to give them. A gate no brief was rendered for, as `Explore`, has no rounds,
 * nor has one that is a script. A round with no run, as one of an earlier entry, has a dash for its time and cost.
 */
function roundsIn({ agents, briefs, hashes, rows, findings }) {
  const names = new Map([...briefs, ...(rows ?? []).map(({ name, gate }) => [name, gate])])
  const nameOf = new Map((agents ?? []).map((agent) => [agent, hashes.get(briefHash(agent.brief)) ?? null]))
  return groups([...names], ([, gate]) => [gate]).flatMap(([[gate], named]) => {
    const all = agents?.filter((agent) => agent.gate === gate)
    const rounds = [...named.map(([name]) => name), ...(all?.some((agent) => !named.some(([name]) => name === nameOf.get(agent))) ? [null] : [])]
    if (rounds.length < 2 || (all?.length === 0 && ![...briefs.values()].includes(gate))) return []
    return rounds.map((round) => {
      const own = all?.filter((agent) => (named.some(([name]) => name === nameOf.get(agent)) ? nameOf.get(agent) : null) === round)
      const counted = (list) => (round === null ? '-' : (list?.filter(({ name }) => name === round).length ?? UNAVAILABLE))
      return {
        gate,
        round: round ?? 'unmatched',
        runs: own?.filter(({ nested }) => !nested).length ?? UNAVAILABLE,
        time: own?.length === 0 ? '-' : own ? duration(own.reduce((ms, agent) => ms + agent.ms, 0)) : UNAVAILABLE,
        cost: own?.length === 0 ? '-' : own ? dollars(costOf(own.flatMap(({ responses }) => responses))) : UNAVAILABLE,
        findings: counted(findings),
        fixes: gate === RESOLVER ? rejections(rejectedBy(gate, own)) : counted(rows?.filter(sentBack)),
      }
    })
  })
}

/** The section of what each gate of [signOffs] cost, by sign-off and in all, the costliest first. */
function costSection(signOffs) {
  const known = signOffs.filter(({ main }) => main.cost)
  if (!known.length) return ['--- costs by sign-off', 'unavailable: no sign-off has a transcript to read']
  const costly = (a, b) => (b.cost?.usd ?? 0) - (a.cost?.usd ?? 0)
  const each = signOffs.flatMap(({ issue, n, main, gates }) => [main, ...gates.filter(({ agentless }) => !agentless)].sort(costly).map((gate) => ({ ...gate, signOff: `${issue}.${n}` })))
  const totals = groups(each, ({ gate }) => [gate]).map(([[gate], own]) => ({ signOff: 'all', gate, fixes: own.map(({ fixes }) => fixes).reduce(added), rejected: own.map(({ rejected }) => rejected ?? null).reduce(added), cost: own.map(({ cost }) => cost).reduce(together), whole: own.filter(isWhole), of: own.length }))
  const unpriced = groups(
    each.flatMap(({ cost }) => cost?.unpriced ?? []),
    (model) => [model]
  )
  return [
    '--- costs by sign-off',
    `costs: at Anthropic's list price on ${READ} (${SOURCE}), not a bill. A dash under fixes is what logs none, and the resolutions pass shows the rows it rejected`,
    ...(unpriced.length ? [`no price for ${unpriced.map(([[model]]) => model).join(', ')}: its tokens count and its cost doesn't`] : []),
    `| sign-off | gate | fixes | cost | cost a fix | ${Object.values(KINDS).join(' | ')} |`,
    `|${' --- |'.repeat(5 + Object.keys(KINDS).length)}`,
    ...each.map((gate) => costRow({ ...gate, whole: isWhole(gate) ? [gate] : [], of: 1 })),
    ...totals.sort(costly).map(costRow),
  ]
}

/** Whether all that a gate cost and fixed is known, and the cost is that of those fixes. */
const isWhole = ({ fixes, cost, mixed }) => fixes !== null && !mixed && cost !== null && !cost.partial && !cost.unpriced.length

/** Two costs as one, one that isn't known making it [partial]. */
function together(a, b) {
  if (!a || !b) return (a ?? b) && { ...(a ?? b), partial: true }
  return { usd: a.usd + b.usd, tokens: Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, a.tokens[kind] + b.tokens[kind]])), unpriced: [...a.unpriced, ...b.unpriced], partial: a.partial || b.partial }
}

/** A gate's row in the table of costs. Its cost a fix is counted from the [whole] ones of the [of] sign-offs it ran in. */
function costRow({ signOff, gate, fixes, rejected, cost, whole, of }) {
  const usd = whole.reduce((sum, each) => sum + each.cost.usd, 0)
  const fixed = whole.reduce((sum, each) => sum + each.fixes, 0)
  const perFix = [...UNLOGGED, RESOLVER].includes(gate) ? '-' : !whole.length ? UNAVAILABLE : `${fixed ? `$${(usd / fixed).toFixed(2)}` : '-'}${whole.length < of ? ` (${whole.length} of ${plural(of, 'sign-off')})` : ''}`
  const tokens = Object.keys(KINDS).map((kind) => (cost ? cost.tokens[kind].toLocaleString('en-US') : UNAVAILABLE))
  return `| ${[signOff, gate, UNLOGGED.includes(gate) ? '-' : gate === RESOLVER ? rejections(rejected) : (fixes ?? UNAVAILABLE), dollars(cost), perFix, ...tokens].join(' | ')} |`
}

/** A cost in dollars, the least it can be where some of it isn't known. */
const dollars = (cost) => (cost ? `${cost.partial || cost.unpriced.length ? 'at least ' : ''}$${cost.usd.toFixed(2)}` : UNAVAILABLE)

/** The section of the rounds of each gate that had more than one in a sign-off, or nothing where none had. */
function roundSection(signOffs) {
  const rows = signOffs.flatMap(({ issue, n, rounds }) => rounds.map(({ gate, ...round }) => `| ${[`${issue}.${n}`, gate, ...Object.values(round)].join(' | ')} |`))
  if (!rows.length) return []
  return ['--- rounds of a gate that had several', '| sign-off | gate | round | runs | agent time | cost | findings | fixes |', '| --- | --- | --- | --- | --- | --- | --- | --- |', ...rows]
}

/** The gate with the most agent time first, then the one with the most rows. */
const costliest = (a, b) => (b.ms ?? 0) - (a.ms ?? 0) || (b.rows ?? 0) - (a.rows ?? 0)

/** The table row of a [gate]'s counts under [signOff], a count that isn't known reading unavailable and no round a dash. */
const gateRow = (signOff, gate) => `| ${[signOff, gate.gate, ...COUNTS.map((key) => (gate[key] === null ? UNAVAILABLE : key === 'ms' ? duration(gate.ms) : key === 'rounds' ? gate.rounds || '-' : gate[key])), hourly(gate.rate)].join(' | ')} |`

/** [rates] in one, from those with agent time, saying how many when some are left out; or none, or null where none is known. */
function rateOf(rates) {
  const known = rates.filter(Boolean)
  const timed = known.filter(({ ms }) => ms)
  if (!timed.length) return known[0] ?? null
  return { ...timed.reduce((sum, { ms, fixes }) => ({ ms: sum.ms + ms, fixes: sum.fixes + fixes })), ...(timed.length < rates.length && { from: `${timed.length} of ${plural(rates.length, 'sign-off')}` }) }
}

/** Fixes for each hour of agent time by [rate], a dash with no agent time. */
const hourly = (rate) => (rate === null ? UNAVAILABLE : rate.ms ? `${((rate.fixes * 3_600_000) / rate.ms).toFixed(1)}${rate.from ? ` (${rate.from})` : ''}` : '-')

/** Two counts together, one that isn't known left out. */
const added = (a, b) => (a === null ? b : b === null ? a : a + b)

/** What a sign-off's [time] line says: how long it took, how much of it nothing ran, how much of that waited, the most each can be when a transcript is gone, and how much was sleep. */
const took = ({ elapsed, idle, waiting, asleep, partial, from, to, over = `from ${from} to ${to}` }) =>
  `${duration(elapsed)} ${over}; nothing ran for ${partial ? 'at most ' : ''}${duration(idle)}, ${partial ? 'at most ' : ''}${duration(waiting)} of it waiting for the user's answer${asleep ? `, ${duration(asleep)} of it with the computer asleep` : ''}`

/** The active-time line of a phase [split], with rework and re-entered as a share of the time before. */
function active({ before, signing, left, reentered, unavailable, partial }) {
  const share = before ? `${Math.round(((left + reentered) / before) * 100)}%` : 'none'
  const notes = [unavailable && `${plural(unavailable, 'session')} with no transcript left out`, partial && `${plural(partial, 'session')} with a transcript gone counted in part`].filter(Boolean)
  const gone = notes.length ? ` (${notes.join('; ')})` : ''
  return `active: before the sign-off ${duration(before)}, the sign-off ${duration(signing)}, rework ${duration(left)}, re-entered ${duration(reentered)}; rework and re-entered ${share} of before${gone}`
}

/** The findings line of [signOffs]: how many, how many were sent back by each outcome, how many of each kept, and what is unavailable. */
function outcomes(signOffs) {
  if (!signOffs.length) return 'findings: no sign-off was entered'
  const missing = signOffs.filter(({ findings }) => !findings).length
  if (missing === signOffs.length) return 'findings: unavailable: no pack lint logged any here. It ran a release from before they were logged, or never reached a clean lint'
  const all = signOffs.flatMap(({ findings }) => findings ?? [])
  const of = (outcome) => all.filter((finding) => finding.outcome === outcome).length
  const back = SENT_BACK.filter(of).map((outcome) => `${outcome} ${of(outcome)}`)
  const kept = KEPT.filter(of).map((outcome) => `${outcome} ${of(outcome)}`)
  return `findings: ${[all.length, `sent back ${all.filter(sentBack).length}${back.length ? ` (${back.join(', ')})` : ''}`, ...kept].join(', ')}${missing ? `; unavailable in ${missing} of ${plural(signOffs.length, 'sign-off')}` : ''}`
}

const sentBack = ({ outcome }) => SENT_BACK.includes(outcome)

/** [rows] grouped by the cells [key] gives each, in the order each key first appears. */
function groups(rows, key) {
  const map = new Map()
  for (const row of rows) {
    const cells = key(row)
    const id = JSON.stringify(cells)
    if (!map.has(id)) map.set(id, [cells, []])
    map.get(id)[1].push(row)
  }
  return [...map.values()]
}

/** The issues [rows] come from, in number order. */
const issuesOf = (rows) => [...new Set(rows.map(({ issue }) => issue))].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).join(', ')

/** Each value of [field] across [rows] with its count, most first. */
const tally = (rows, field) =>
  groups(rows, (row) => [row[field]])
    .sort(([[a], x], [[b], y]) => y.length - x.length || a.localeCompare(b))
    .map(([[value], matched]) => `${value} ${matched.length}`)
    .join(', ')

if (process.argv[1] === SCRIPT) {
  try {
    process.stdout.write(await main(process.cwd()))
  } catch (error) {
    process.stdout.write(`rework failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
