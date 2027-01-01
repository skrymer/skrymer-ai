/**
 * The mechanical half of the conformance check: whether each step of an issue's workflow instance
 * did what its own skill or agent text says, where a script can tell (ADR 0046). `transcript.mjs
 * conform --issue <n>` (or `conform --instance`) prints it. The conformance auditor judges the
 * rest, from its output and the transcript reports.
 *
 * It reads the instance as the instance summary does (`discover`: every session the ledger
 * records, its lines on the issue's branch, the subagents it launched there), with the issue's
 * workflow event log, and checks five rules:
 *
 *   1. Order and presence. Once the sign-off started: its preflight and its plan ran, every gate
 *      the plan selected and every step of the fixed core ran (the test weakening check by its
 *      event, and each of the sign-off's two phase skills by its Skill call, before the steps it
 *      holds), and each ran no earlier than a step
 *      core orders before it, by first occurrence, so a gate's re-run after the fixes is no
 *      deviation. The first batch's agents share one place in the order, the browser walk and the
 *      break-it tester among them. The conformance auditor and the retro run after this check, in the
 *      sign-offs whose plan says they are due, so one not yet run is pending, not missing.
 *   2. Briefs and agent types. Every subagent launched as a core judge (one with a brief template)
 *      was sent a brief the renderer printed for that agent, matched by the hash its brief event
 *      records or by the brief it saved; no fork ran in the sign-off; and no agent of another type
 *      was sent a judge's rendered brief.
 *   3. Required artifacts. The ledger; the verify results, through `verify-result.mjs check`
 *      (`--explore` once charters were registered or a break-it tester ran), whenever a walk-through
 *      stamped them or verify was selected; the resolutions pack through `pack-lint.mjs`, given
 *      `--pack`, against the issue's text in `--issue-file`, or without it with what the lint reads
 *      there named as not checked; and the retro miner's report, once it ran.
 *   4. Skills before edits. Each Write and Edit of a TDD-gated file was judged by the TDD gate, and
 *      of a file the project's skill rules cover by the skill gate, by a gate event for that file
 *      just after the call; and no Bash command wrote a gated file around them (a redirect, `tee`,
 *      an in-place edit, a heredoc, a copy), unless the gated-write guard refused it.
 *   5. The walk. Once the sign-off started, the conductor ran no command that records a verify result, or
 *      carries a criterion's: the walker and the tester do (ADR 0067). Carrying a charter is the conductor's.
 *
 * Each deviation is printed with its evidence: the transcript, tool call or event it rests on. It
 * reports, and never blocks: a deviation is the auditor's and the retro's to route.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { briefHash } from './brief.mjs'
import { inside, isTddGated, loadConfig, loadConfigFor, requiredSkills } from './config.mjs'
import { decisionsIn, readDecisions, unmetIn } from './decisions.mjs'
import { eventsFile, readEvents } from './events.mjs'
import { openPullRequest } from './gh.mjs'
import { gatedFor, offendingPaths } from './gated-write-guard.mjs'
import { criteriaById, ofLevel } from './criterion-levels.mjs'
import { trusted } from './issue-text.mjs'
import { NOT_RESOLVED } from './pack-lint.mjs'
import { BRANCH_RULE } from './session-ledger.mjs'
import { unreviewed } from './unreviewed.mjs'
import { briefedAgents, briefedAs, briefNames, gitPath } from './rendered-briefs.mjs'
import { bare, briefOf, discover, firstTime, HANDBACK, iso, signOffStart, toolResults, toolUses } from './transcript.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = join(HERE, '..')
const VERIFY = join(HERE, 'verify-result.mjs')
const PACK_LINT = join(HERE, 'pack-lint.mjs')

/**
 * Each sign-off step's place in core's order; steps sharing a place may run in any order. Every
 * gate in config's `GATES` has one, and a step below that shows it ran (a test holds them so).
 */
export const RANK = {
  preflight: 0,
  plan: 1,
  simplify: 2,
  'sign-off-judging': 4,
  'test-weakening': 5,
  'code-review': 6,
  'design-review': 6,
  security: 6,
  'check-adrs': 6,
  language: 6,
  diagrams: 6,
  adversary: 6,
  'acceptance-ledger': 6,
  verify: 6,
  mutation: 7,
  resolutions: 8,
  'sign-off-close': 9,
  conformance: 10,
  retro: 11,
}

/** The step each core agent's launch is. A blind arbiter settles a split whenever one arises, so it has no place. */
export const AGENT_STEP = {
  'mutant-triager': 'mutation',
  'code-reviewer': 'code-review',
  'design-reviewer': 'design-review',
  'security-reviewer': 'security',
  'check-adrs': 'check-adrs',
  'language-judge': 'language',
  'diagram-auditor': 'diagrams',
  adversary: 'adversary',
  'acceptance-ledger': 'acceptance-ledger',
  resolutions: 'resolutions',
  'verify-walker': 'verify',
  'break-it-tester': 'verify',
  'verdict-auditor': 'verify',
  'conformance-auditor': 'conformance',
  'retro-miner': 'retro',
}

/**
 * The step a Skill call is, by the skill's name less its plugin. The sign-off's two phase skills
 * are steps of their own, each loaded before the steps it holds, so a run that skips one deviates.
 */
export const SKILL_STEP = { simplify: 'simplify', 'mutation-test': 'mutation', verify: 'verify', 'sign-off-judging': 'sign-off-judging', 'sign-off-close': 'sign-off-close' }

/** What runs in every sign-off whatever the project selects. */
const FIXED = ['sign-off-judging', 'test-weakening', 'adversary', 'acceptance-ledger', 'resolutions', 'sign-off-close']

/** Steps that run after this check, so one not yet run is pending. */
const AFTER = ['conformance', 'retro']

/** How long after a Write or Edit its gates' decision may be logged: the TDD gate's hook timeout, with room. */
const GATE_WINDOW_MS = [-5_000, 300_000]

const GATES = ['tdd-gate', 'skill-gate']

/** A tool result saying the call never ran: refused by the gated-write guard, or rejected by the user at the permission prompt. */
const NOT_RUN = /TDD-gated|doesn't want to proceed|tool use was rejected/

/** A problem the pack lint reports only because it was given no issue text: nothing it could check, so no fault of the pack. */
const NEEDS_ISSUE = /^- (?:--final needs --issue <file>: |(.+?): .*; lint with --issue <file>\.$)/

/**
 * The conformance report of [issue]'s instance in the repo at [projectDir], as text, checking the
 * resolutions pack at [pack] when given, against the issue's saved text at [issueFile].
 */
export async function conform(projectDir, issue, { pack, issueFile } = {}) {
  const head = `--- conformance: issue ${issue}\n`
  const { common, file, sessions } = discover(projectDir, issue)
  if (!sessions) return `${head}unavailable: no session ledger at ${file}. Core's SessionStart and Stop hook records a session there only on a branch that names it. ${BRANCH_RULE}\n`
  const read = sessions.filter(({ kept }) => kept)
  const log = eventsFile(common, issue)
  const events = readEvents(log)
  const start = signOffStart(projectDir, sessions)
  const plan = events.filter(({ type }) => type === 'sign-off-plan').at(-1)
  const gates = plan?.gates ?? null
  // A plan from before the auditor and the retro had a schedule ran them every time.
  const audit = plan?.audit ?? true
  const small = plan?.size === 'small'
  // A subagent left with no lines once another transcript's copies are dropped is that transcript's, and read there.
  const agents = read.flatMap((session) => session.agents.filter(({ entries }) => entries.length).map((agent) => ({ ...agent, at: firstTime(agent.entries), brief: briefOf(agent.entries) })))
  const conductor = read.flatMap(({ kept }) => kept)
  const ctx = { projectDir, issue, common, log, events, start, gates, audit, small, agents, conductor, pack, issueFile }

  const order = orderAndPresence(ctx)
  const briefs = briefsAndTypes(ctx)
  const artifacts = await requiredArtifacts({ ...ctx, ran: order.ran })
  const edits = await skillsBeforeEdits(ctx)
  const walk = walkByItsAgent(ctx)
  const deviations = [...order.deviations, ...briefs.deviations, ...artifacts.deviations, ...edits.deviations, ...walk.deviations]
  return (
    head +
    `ledger: ${file}\n` +
    `sessions: ${read.length} read, ${sessions.length - read.length} unavailable\n` +
    sessions.map(({ id, transcripts, missing }) => `  ${id}: ${transcripts.map((path) => (missing.includes(path) ? `${path} (gone)` : path)).join(', ')}\n`).join('') +
    (start === null ? 'sign-off: not started\n' : `sign-off: started ${iso(start)}, ${small ? 'a small change, ' : ''}gates selected: ${gates ? gates.join(', ') || 'none' : 'unknown (no plan)'}\n`) +
    '--- checked\n' +
    [order.line, briefs.line, artifacts.line, edits.line, walk.line].join('') +
    (deviations.length
      ? `--- deviations: ${deviations.length}\n${deviations.map(({ rule, text, evidence }, i) => `${i + 1}. ${rule}: ${text}\n${evidence.map((line) => `   evidence: ${line}\n`).join('')}`).join('')}`
      : '--- deviations: none\n')
  )
}

/** Rule 1: the sign-off's steps ran, each no earlier than a step core orders before it. */
function orderAndPresence({ events, start, gates, audit, small, agents, conductor, log }) {
  if (start === null) return { line: 'order and presence: not checked, since the sign-off never started\n', deviations: [], ran: new Set() }
  const seen = []
  for (const event of events) {
    const at = Date.parse(event.at)
    if (!(at >= start)) continue
    if (event.type === 'preflight' && event.mode === 'sign-off') seen.push({ step: 'preflight', at, evidence: `the preflight event at ${iso(at)} in ${log}` })
    if (event.type === 'sign-off-plan') seen.push({ step: 'plan', at, evidence: `the sign-off-plan event at ${iso(at)} in ${log}` })
    if (event.type === 'test-weakening') seen.push({ step: 'test-weakening', at, evidence: `the test-weakening event at ${iso(at)} in ${log}` })
  }
  for (const entry of conductor) {
    const at = Date.parse(entry.timestamp)
    if (!(at >= start)) continue
    for (const block of toolUses(entry)) {
      const step = block.name === 'Skill' && SKILL_STEP[bare(String(block.input?.skill ?? ''))]
      if (step) seen.push({ step, at, evidence: `Skill ${block.input.skill} (tool call ${block.id}) in ${entry.path}` })
    }
  }
  for (const agent of agents) {
    const step = AGENT_STEP[core(agent.type)]
    if (step && agent.at >= start) seen.push({ step, at: agent.at, evidence: agent.path })
  }
  const first = new Map()
  for (const occurrence of seen.sort((a, b) => a.at - b.at)) if (!first.has(occurrence.step)) first.set(occurrence.step, occurrence)
  const present = [...first.values()]
  const deviations = []
  // Once a small change grew, the steps that adds run after those that ran, so the two aren't in one order.
  const grew = Date.parse(events.findLast(({ type, at, grown }) => type === 'sign-off-plan' && grown && Date.parse(at) >= start)?.at)
  const apart = (early, late) => early.at >= grew && late.at < grew
  for (const late of present) {
    for (const early of present.filter((step) => RANK[step.step] < RANK[late.step] && step.at > late.at && !apart(step, late))) {
      deviations.push({ rule: 'order', text: `${late.step} ran at ${iso(late.at)}, before ${early.step} at ${iso(early.at)}, which core runs first`, evidence: [late.evidence, early.evidence] })
    }
  }
  deviations.sort((a, b) => present.findIndex(({ evidence }) => evidence === a.evidence[0]) - present.findIndex(({ evidence }) => evidence === b.evidence[0]))
  // A small change gets no adversary, and the resolutions pass only once a finding was fixed, decided or dismissed (ADR 0060).
  const fixed = events.some(({ type, at, rows }) => type === 'findings' && Date.parse(at) >= start && rows?.some(({ outcome }) => !NOT_RESOLVED.includes(outcome)))
  const skipped = small ? ['adversary', ...(fixed ? [] : ['resolutions'])] : []
  const expected = [...new Set(['preflight', 'plan', ...(gates ?? []), ...FIXED.filter((step) => !skipped.includes(step)), ...(audit ? AFTER : [])])]
  const unknown = expected.filter((step) => !(step in RANK))
  const pending = []
  for (const step of expected.filter((step) => step in RANK && !first.has(step))) {
    // A step that runs after this check is pending, until a step core runs after it has run.
    if (AFTER.includes(step) && !present.some((other) => RANK[other.step] > RANK[step])) pending.push(step)
    else deviations.push(missing(step, { gates, start, log }))
  }
  const leftOut = skipped.filter((step) => !first.has(step))
  const notDue = audit ? [] : AFTER.filter((step) => !first.has(step))
  return {
    line:
      `order and presence: ${present.map(({ step }) => step).join(', ') || 'no step ran'}${deviations.some(({ rule }) => rule === 'order') ? '' : ", in core's order"}\n` +
      (pending.length ? `  pending: ${pending.join(', ')}, which ${pending.length === 1 ? 'runs' : 'run'} after this check\n` : '') +
      (notDue.length ? `  not due: ${notDue.join(', ')}, which run in the first sign-off after a new skrymer-ai release, or when asked for\n` : '') +
      (leftOut.length ? `  not due: ${leftOut.join(', ')}, since the change is small${leftOut.includes('resolutions') ? ' and nothing was fixed, decided or dismissed' : ''}\n` : '') +
      (unknown.length ? `  not checked: ${unknown.join(', ')}, which this check knows no step for\n` : ''),
    deviations,
    ran: new Set(first.keys()),
  }
}

/** The deviation for [step], expected in the sign-off begun at [start], never having run. */
function missing(step, { gates, start, log }) {
  const since = `nothing in the instance or ${log} since the sign-off started at ${iso(start)}`
  if (step === 'preflight') return { rule: 'presence', text: "the sign-off's preflight never ran (preflight.mjs --sign-off)", evidence: [since] }
  if (step === 'plan') return { rule: 'presence', text: "the sign-off's plan never ran (sign-off.mjs), so the gates it selected are unknown", evidence: [since] }
  if (AFTER.includes(step)) return { rule: 'presence', text: `${step} was due, and never ran`, evidence: [since] }
  if (FIXED.includes(step)) return { rule: 'presence', text: `${step} runs in every sign-off, and never ran`, evidence: [since] }
  return { rule: 'presence', text: `${step} was selected, and never ran`, evidence: [`the plan selected ${gates.join(', ')}; ${since}`] }
}

/** Rule 2: each core judge was sent a brief rendered for it, no fork judged, and no other type took a judge's brief. */
function briefsAndTypes({ projectDir, events, start, agents }) {
  const templates = briefedAgents()
  const rendered = new Map(templates.map((agent) => [agent, new Set()]))
  for (const { type, agent, sha256 } of events) if (type === 'brief' && rendered.has(agent) && sha256) rendered.get(agent).add(sha256)
  for (const [text, name] of briefNames(projectDir)) {
    const as = briefedAs(name)
    if (as) rendered.get(as.agent).add(briefHash(text))
  }
  // An agent a judge spawned, or one of those did, is part of that judge's run.
  const byPath = new Map(agents.map((agent) => [agent.path, agent]))
  const inJudge = ({ parent }) => byPath.has(parent) && (rendered.has(core(byPath.get(parent).type)) || inJudge(byPath.get(parent)))
  const deviations = []
  let judges = 0
  for (const agent of agents) {
    const hash = briefHash(agent.brief)
    const name = core(agent.type)
    if (name && rendered.has(name)) {
      judges++
      if (!rendered.get(name).has(hash)) deviations.push({ rule: 'brief', text: `${agent.type} was sent a brief that matches no brief rendered for ${name}`, evidence: [`${agent.path}, sent "${opening(agent.brief)}"`] })
      continue
    }
    if (inJudge(agent)) continue
    if (agent.type === 'fork' && start !== null && agent.at >= start) {
      deviations.push({ rule: 'brief', text: 'a fork ran in the sign-off, which judges only through fresh agents launched as their definitions', evidence: [`${agent.path}, sent "${opening(agent.brief)}"`] })
      continue
    }
    const owner = templates.find((each) => rendered.get(each).has(hash))
    if (owner) deviations.push({ rule: 'brief', text: `an agent launched as ${agent.type} was sent the brief rendered for ${owner}, not launched as core:${owner}`, evidence: [agent.path] })
  }
  return { line: `briefs and agent types: ${plural(judges, 'judge')}${deviations.length ? '' : judges ? ', each launched as its definition with its rendered brief' : ''}\n`, deviations }
}

/** Rule 3: the ledger, the verify results, the pack and the retro's report exist and validate. */
async function requiredArtifacts({ projectDir, issue, common, events, gates, audit, ran, agents, pack, issueFile }) {
  const parts = ['the ledger']
  const deviations = []
  const verify = gitPath(projectDir, `skrymer-ai/verify/${issue}`)
  if (verify && existsSync(join(verify, 'head'))) {
    const explore = existsSync(join(verify, 'charters.tsv')) || agents.some(({ type }) => core(type) === 'break-it-tester')
    const args = ['check', issue, ...(explore ? ['--explore'] : [])]
    const run = spawnSync('node', [VERIFY, ...args], { cwd: projectDir, encoding: 'utf8' })
    const lines = run.stdout.split('\n').filter(Boolean)
    const evidence = lines.filter((line) => /MISSING|INCOMPLETE|STALE|^rows that match|^\s/.test(line))
    if (run.status === 0) parts.push(`the verify results (${lines.filter((line) => /every one with a result\.$/.test(line)).join(' ')})`)
    else if (lines[0]?.startsWith('STOP: ')) parts.push(`the verify results not checked (${lines[0].slice(6)})`)
    else if (!evidence.length) parts.push(`the verify results not checked (verify-result.mjs ${args.join(' ')} failed: ${failure(run)})`)
    else {
      parts.push('the verify results incomplete')
      deviations.push({ rule: 'artifact', text: `the verify results of issue ${issue} are incomplete (verify-result.mjs ${args.join(' ')})`, evidence })
    }
  } else if (ran.has('verify')) {
    // Verify selected but never run is the order and presence rule's deviation, so it is reported once.
    parts.push('no verify results')
    deviations.push({ rule: 'artifact', text: `verify was selected, and no walk-through stamped results for issue ${issue}`, evidence: [`no head in ${verify}`] })
  } else parts.push('no verify results, as verify did not run')
  if (pack) {
    const run = spawnSync('node', [PACK_LINT, '--no-log', '--final', ...(issueFile ? ['--issue', issueFile] : []), pack], { cwd: projectDir, encoding: 'utf8' })
    const all = run.stdout.split('\n').filter(Boolean)
    const needing = all.flatMap((line) => (NEEDS_ISSUE.test(line) ? [NEEDS_ISSUE.exec(line)[1] ?? 'the criteria verify walks'] : []))
    const unread = needing.length ? `not checked against the issue, as ${issueFile ? `${issueFile} is empty` : 'no --issue-file was given'}: ${needing.join(', ')}` : ''
    const lines = all.filter((line) => !NEEDS_ISSUE.test(line) && !line.startsWith('pack lint: '))
    if (run.status === 0 || (unread && !lines.length)) parts.push(`the pack, lint clean${unread && `, but ${unread}`}`)
    else if (lines[0]?.startsWith('STOP: ')) parts.push(`the pack not checked (${lines[0].slice(6)})`)
    else if (!lines.length) parts.push(`the pack not checked (pack-lint.mjs ${pack} failed: ${failure(run)})`)
    else {
      parts.push(`the pack failing its lint${unread && `, and ${unread}`}`)
      deviations.push({ rule: 'artifact', text: `the resolutions pack fails its lint (pack-lint.mjs ${pack})`, evidence: lines })
    }
  } else parts.push('the pack not checked (no --pack given)')
  const unmet = unmetIn(readDecisions(decisionsIn(common, issue)) ?? [])
  const branch = events.findLast(({ type }) => type === 'sign-off-plan')?.branch
  if (unmet.length) {
    const pr = branch ? openPullRequest(projectDir, branch) : null
    const unnamed = pr === null ? [] : unmet.filter(({ criterion }) => !names(pr, criterion))
    parts.push(pr === null ? `the criteria left unmet (${unmet.map(({ criterion }) => criterion).join(', ')}) not looked for in a PR, as the branch has no open one gh can read` : unnamed.length ? 'a PR that leaves out a criterion left unmet' : 'the PR, which names each criterion left unmet')
    for (const { criterion, id, leftTo } of unnamed) deviations.push({ rule: 'artifact', text: `the PR doesn't say that ${criterion} is left unmet`, evidence: [`${id}, left to ${leftTo}, in ${decisionsIn(common, issue)}`] })
  }
  const { source: unread = [] } = (await sinceReview(projectDir)) ?? {}
  if (unread.length) {
    const pr = branch ? openPullRequest(projectDir, branch) : null
    const unnamed = pr === null ? [] : unread.filter((file) => !pr.includes(file))
    parts.push(pr === null ? `the source files changed since the last code review (${unread.join(', ')}) not looked for in a PR, as the branch has no open one gh can read` : unnamed.length ? 'a PR that leaves out a source file changed since the last code review' : 'the PR, which names each source file changed since the last code review')
    for (const file of unnamed) deviations.push({ rule: 'artifact', text: `the PR doesn't say that ${file} changed after the last code review`, evidence: [`pack-lint.mjs --final lists it`] })
  }
  const low = issueFile && existsSync(resolve(projectDir, issueFile)) ? ofLevel(criteriaById(projectDir, trusted(readFileSync(resolve(projectDir, issueFile), 'utf8')).text, issueFile), 'low').map(([id]) => id) : []
  if (low.length) {
    const pr = branch ? openPullRequest(projectDir, branch) : null
    const unnamed = pr === null ? [] : low.filter((id) => !names(pr, id))
    parts.push(pr === null ? `the criteria marked low (${low.join(', ')}) not looked for in a PR, as the branch has no open one gh can read` : unnamed.length ? 'a PR that leaves out a criterion marked low' : 'the PR, which lists each criterion marked low')
    for (const id of unnamed) deviations.push({ rule: 'artifact', text: `the PR doesn't list ${id}, which is marked low`, evidence: ['pack-lint.mjs --final lists it'] })
  }
  const retros = agents.filter(({ type }) => core(type) === 'retro-miner')
  if (!retros.length) parts.push(audit ? 'the retro pending' : 'the retro not due')
  else {
    const silent = retros.filter(({ entries }) => !entries.some((entry) => toolUses(entry).some((block) => block.name === HANDBACK)))
    for (const { path } of silent) deviations.push({ rule: 'artifact', text: `the retro miner never handed back its report through ${HANDBACK}`, evidence: [path] })
    parts.push(silent.length ? 'the retro without its report' : "the retro's report")
  }
  return { line: `required artifacts: ${parts.join('; ')}\n`, deviations }
}

/** Whether the text [pr] names the [criterion] by its id, and not another whose id begins with it. */
const names = (pr, criterion) => new RegExp(`${criterion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(pr)

/** What the running sign-off changed since its last code review, or null where there was none or the branch can't be measured. */
async function sinceReview(projectDir) {
  try {
    return await unreviewed(projectDir)
  } catch {
    return null
  }
}

/** Rule 4: every Write and Edit of a gated file was judged by its gates, and no Bash command wrote one around them. */
async function skillsBeforeEdits({ projectDir, events, agents, conductor }) {
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) return { line: `skills before edits: not checked, since the project config has errors: ${errors[0]}\n`, deviations: [] }
  if (!config) return { line: 'skills before edits: not checked, since the project has no skrymer-ai config\n', deviations: [] }
  const entries = [...conductor, ...agents.flatMap(({ entries }) => entries)]
  const results = new Map(entries.flatMap((entry) => toolResults(entry).map((block) => [block.tool_use_id, { ...block, at: Date.parse(entry.timestamp) }])))
  const decisions = events.filter(({ type, gate }) => type === 'gate' && GATES.includes(gate)).map((event) => ({ ...event, ms: Date.parse(event.at) })).sort((a, b) => a.ms - b.ms)
  const used = new Set()
  const configs = new Map()
  const found = []
  let writes = 0
  let commands = 0
  let bypassing = 0
  const calls = entries.flatMap((entry) => toolUses(entry).map((block) => ({ block, entry, at: Date.parse(entry.timestamp) }))).sort((a, b) => a.at - b.at)
  for (const { block, entry, at } of calls) {
    const where = `${block.name} (tool call ${block.id}) at ${iso(at)} in ${entry.path}`
    if (block.name === 'Write' || block.name === 'Edit') {
      const file = block.input?.file_path
      if (typeof file !== 'string') continue
      if (!configs.has(file)) configs.set(file, await loadConfigFor(projectDir, file, PLUGIN_ROOT))
      const { dir, config: own } = configs.get(file)
      if (!own) continue
      const relative = inside(dir, file)
      const needed = [
        ...(isTddGated(dir, file, own.tdd.files, own.tdd.ignore) ? ['tdd-gate'] : []),
        ...(relative !== null && requiredSkills(own.skills.files, [relative]).length ? ['skill-gate'] : []),
      ]
      if (!needed.length) continue
      const result = results.get(block.id)
      if (result?.is_error) {
        // A call that failed wrote nothing: before the hooks ran (its own validation), with no decision, or refused by a gate, whose decision is its.
        for (const gate of needed) {
          const decision = decisions.find((event) => !used.has(event) && event.gate === gate && event.file === file && event.ms - at >= GATE_WINDOW_MS[0] && event.ms <= result.at)
          if (decision) used.add(decision)
        }
        continue
      }
      writes++
      for (const gate of needed) {
        const decision = decisions.find((event) => !used.has(event) && event.gate === gate && event.file === file && event.ms - at >= GATE_WINDOW_MS[0] && event.ms - at <= GATE_WINDOW_MS[1])
        if (decision) used.add(decision)
        else found.push({ rule: 'gate', text: `${gate} never judged the ${block.name} of ${relative ?? file}`, evidence: [where] })
      }
    }
    if (block.name === 'Bash' && typeof block.input?.command === 'string') {
      commands++
      const command = block.input.command
      const cwd = entry.cwd ?? projectDir
      const result = results.get(block.id)
      if (result?.is_error && NOT_RUN.test(text(result.content))) continue
      // Only a command that writes some file is worth the guard's per-checkout config.
      if (!offendingPaths(command, { cwd, gated: () => true }).length) continue
      const { gated } = await gatedFor(projectDir, command, cwd, PLUGIN_ROOT)
      const paths = gated ? offendingPaths(command, { cwd, gated }) : []
      if (!paths.length) continue
      bypassing++
      found.push({ rule: 'bypass', text: `Bash wrote ${paths.join(', ')}, which ${paths.length === 1 ? 'is' : 'are'} TDD-gated, around the gates`, evidence: [`${where}: ${command.split('\n')[0]}`] })
    }
  }
  const unjudged = found.filter(({ rule }) => rule === 'gate').length
  return {
    line: `skills before edits: ${plural(writes, 'write')} to gated files, ${unjudged ? `${unjudged} gate decision${unjudged === 1 ? '' : 's'} missing` : 'each judged by its gates'}; ${plural(commands, 'Bash command')}, ${bypassing ? `${bypassing} writing a gated file` : 'none writing a gated file'}\n`,
    deviations: found,
  }
}

/** The results command, written out or kept in a shell variable, up to its subcommand. */
const RESULTS = String.raw`(?:\bresult|\bverify-result\.mjs["']?|\$\{?\w+\}?["']?)[\s\\]+`
/** A command that records a verify result or carries a criterion's, or that keeps the recording command in a variable. */
const RECORDS = new RegExp(String.raw`${RESULTS}(?:record\s+["']?(?:AC-|EX-|\$)|carry\s+["']?AC-)|=["'][^"'\n]*${RESULTS}record["']`)

/** The commands of a shell [text] that could record a result: no file it writes from a heredoc, and none that only searches, prints or commits words. */
const run = (text) =>
  text
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, '$3')
    .replace(/\\\n/g, ' ')
    .split(/&&|[;|\n]/)
    .filter((part) => !/^\s*(?:grep|rg|git|gh|echo|printf|cat|sed|awk)\b/.test(part))

/** Rule 5: no verify result was recorded by the conductor itself since the sign-off's [start]. */
function walkByItsAgent({ start, conductor }) {
  if (start === null) return { line: 'who recorded the verify results: not checked, since the sign-off never started\n', deviations: [] }
  const deviations = conductor
    .map((entry) => ({ entry, at: Date.parse(entry.timestamp) }))
    .filter(({ at }) => at >= start)
    .flatMap(({ entry, at }) =>
      toolUses(entry)
        .filter((block) => block.name === 'Bash' && run(block.input?.command ?? '').some((part) => RECORDS.test(part)))
        .map((block) => ({ rule: 'walk', text: 'the conductor recorded a verify result itself, which the agent that saw it does in a sign-off: core:verify-walker, or core:break-it-tester for a charter', evidence: [`Bash (tool call ${block.id}) at ${iso(at)} in ${entry.path}`] }))
    )
  return { line: `who recorded the verify results: ${deviations.length} by the conductor itself\n`, deviations }
}

/** The core agent [type] names (`core:adversary` is `adversary`), or null for any other type. */
const core = (type) => (type?.startsWith('core:') ? type.slice(5) : null)

/** The text blocks of [content], joined, or [content] when it is a string. */
const text = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((block) => block.type === 'text').map((block) => block.text).join('') : '')

/** The first line of [brief], cut to a length a report can quote. */
const opening = (brief) => brief.split('\n')[0].slice(0, 160)

/** Why a check script [run] failed: its first line of error output, or its exit. */
const failure = (run) => run.stderr?.split('\n').find(Boolean) ?? `exit ${run.status}`
const plural = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`
