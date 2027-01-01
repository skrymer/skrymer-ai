#!/usr/bin/env node
/**
 * Renders a sign-off agent's brief from its template, so the brief an agent is sent can be
 * checked against what it should have been by exact diff, never by a hand comparison.
 *
 *   node brief.mjs <agent> [--label <name>] [--commit <sha>] [--base <ref>] [--issue <file>] [--closing] --slot <name>=<value> … --slot-file <name>=<file> …
 *
 * A template, `skills/feature-sign-off/briefs/<agent>.txt`, is only its slots: the agent's
 * contract lives in its definition. `{opening}` stands for the opening every diff-reading brief
 * shares. The script fills what the branch says (`repo`, `checkout`, `base`, `commit`, and
 * `diff`, the gate's diff saved without lockfiles, which no judge reads as the change), and for
 * the design reviewer `principles`, core's design principles doc, `playbooks`, the skills the
 * project's file rules require for the files the commit changed, less core's process skills, and
 * `qualities`, where the architecture ADR records the quality attributes, or "none recorded"; for
 * the acceptance ledger `testNames`, how each stack root the change touches names a test, a line
 * left out when none names its form; and
 * for the retro miner `findings`, the directory of every branch's design findings log, or "none". It takes
 * every other slot from `--slot`, taken literally, or `--slot-file`, read from a file; the retro miner's
 * summaries and reports are too long to send, so its brief names each file for it to read. A slot left
 * unfilled stops the render: "none" is a value, an absent slot is not.
 *
 * It prints the brief, exactly as it is to be sent, and saves it in the repo's git dir under
 * `skrymer-ai/sign-off/briefs/<agent>[-<label>].txt`, where the transcript report checks it, and
 * logs a `brief` event naming it, with its hash, to the issue's workflow event log (events.mjs). A blind
 * arbiter and a mutant triager always take a label: each settles its own split, or its own
 * stack's survivors file. The base is the merge base with origin's default branch, or with
 * `--base <ref>` in a repo that has no origin.
 *
 * A judge only the sign-off launches gets no brief until the branch's build check passed
 * (sign-off-state.mjs). The resolutions pass, which judges what ships, needs it to have passed on the
 * code the commit holds, and its pack to pass the pack lint, given `--issue <file>` as that takes it.
 *
 * A judge runs at most ROUNDS_MAX rounds in a sign-off, and the adversary one (ADR 0060). A round is a
 * commit it is briefed on. A brief rendered again under a label it had is a relaunch, as of an agent
 * whose transcript was rejected: it gets the commit it had, and starts no new round, so a second round takes a
 * label of its own. After its two rounds the code reviewer has one closing review, of what the branch changed since the second, when a
 * source file is among it (unreviewed.mjs), and no resolutions brief renders while that is due. `sign-off.mjs done` ends the count. A second round's brief names the commits made since the first.
 * The first WHOLE break-it testers of a sign-off have the whole change. Each one after has the diff since the one before it, and is
 * told to derive new charters from that alone: another tester of the whole change mostly repeats what those found.
 * The verify walker walks the checkout, so it gets no brief for another commit, and the repo's state is kept with its
 * brief for the transcript check to compare (walked-checkout.mjs).
 * `--issue <file>`, the saved text of the issue, also gives every judge, the mutant triager and verify's three agents included, the questions the user has
 * ruled on: its lines that read `- **Ruling:** <the question> "<the user's words>"`. From the same file the acceptance ledger and the
 * resolutions pass are told which criteria the user marked low, and the break-it tester those and the important ones.
 * `--closing` renders the code reviewer's closing review after one round, for a sign-off whose fixes were to low criteria alone.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { branchOf, NoBaseline } from './branch.mjs'
import { DEFAULT_RUNNER, insideRoot, loadConfig, requiredSkills, stackHolding } from './config.mjs'
import { decisionsFile } from './decisions.mjs'
import { LOGS } from './design-findings-logs.mjs'
import { LABELLED, labelNeeded } from './labelled-agents.mjs'
import { briefedAs, coreAgent } from './rendered-briefs.mjs'
import { logEvent } from './events.mjs'
import { existingArchitectureAdr, unrecorded } from './architecture-adr.mjs'
import { criteriaById, ofLevel } from './criterion-levels.mjs'
import { forged, rulingsIn, trusted } from './issue-text.mjs'
import { filesAtLimit } from './repeated-fixes.mjs'
import { copyPack, copyReports } from './pack-copy.mjs'
import { ledgerRowsOf, SUPERSEDED, tableUnder } from './pack-lint.mjs'
import { lastCheck, launchesOf, roundsOf, runningPlan, saveRound, treeOf } from './sign-off-state.mjs'
import { runnersInUse } from './test-runners.mjs'
import { changedSince, LOCKFILES, unreviewed } from './unreviewed.mjs'
import { saveCheckout } from './walked-checkout.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')
const TEMPLATES = join(PLUGIN_ROOT, 'skills', 'feature-sign-off', 'briefs')
const PRINCIPLES = join(PLUGIN_ROOT, 'reference', 'design-principles.md')
const OPENING = '_opening'
const FROM_BRANCH = ['repo', 'checkout', 'base', 'commit', 'diff', 'principles', 'playbooks', 'qualities', 'testNames', 'findings', 'scripts', 'inputDir', 'handedOn', 'decisions']

const RESOLUTIONS = 'resolutions'
const ROUNDS_MAX = 2
/** The judges whose rounds are counted, each with its most; the resolutions pass follows the rounds, and rechecks a row it rejected. */
const ROUNDS = { 'code-reviewer': ROUNDS_MAX, 'design-reviewer': ROUNDS_MAX, 'security-reviewer': ROUNDS_MAX, 'check-adrs': ROUNDS_MAX, 'language-judge': ROUNDS_MAX, 'diagram-auditor': ROUNDS_MAX, 'acceptance-ledger': ROUNDS_MAX, adversary: 1 }
const REVIEWER = 'code-reviewer'
const LEDGER = 'acceptance-ledger'
const TESTER = 'break-it-tester'
const WALKER = 'verify-walker'
/** How many break-it testers of a sign-off have the whole change. */
const WHOLE = 2
/** The agents told the user's rulings besides the judges with rounds. */
const TOLD = [TESTER, WALKER, 'verdict-auditor', 'mutant-triager']
/** The agents whose brief is noted beside the rounds: the verdict auditor's judges what was carried, and the other two make a sign-off an audited one. */
const NOTED = ['verdict-auditor', 'conformance-auditor', 'retro-miner']
/** The slots whose `--slot-file` the brief names for the agent to read, not holds: a long sign-off's are too much text to send as printed. */
const NAMED = { 'retro-miner': ['usage', 'instance', 'rework', 'audit'] }
/** The judges only a sign-off launches: core:check-adrs, a mutation sweep and verify's exploration brief theirs on their own too. */
const JUDGES = new Set(['code-reviewer', 'design-reviewer', 'security-reviewer', 'language-judge', 'diagram-auditor', 'adversary', 'acceptance-ledger', WALKER, RESOLUTIONS])

class Stop extends Error {}

async function main(argv, projectDir) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { slot: { type: 'string', multiple: true }, 'slot-file': { type: 'string', multiple: true }, label: { type: 'string' }, commit: { type: 'string' }, base: { type: 'string' }, issue: { type: 'string' }, closing: { type: 'boolean' } },
  })
  if (positionals.length !== 1) throw new Stop('usage: brief.mjs <agent> [--label <name>] [--commit <sha>] [--base <ref>] [--issue <file>] [--closing] --slot <name>=<value> … --slot-file <name>=<file> …')
  const agent = coreAgent(positionals[0], Stop)
  const name = values.label ? `${agent}-${values.label}` : agent
  const template = templateOf(agent)
  if (Object.hasOwn(LABELLED, agent) && !values.label) throw new Stop(labelNeeded(agent, 'its brief'))
  if (values.label && !briefedAs(name)) throw new Stop(`a label names a file and a source of the pack, so it holds no space, bracket, | or slash, as "${values.label}" does. Name it with letters, digits and dashes, such as --label 2.`)
  const named = NAMED[agent] ?? []
  const given = { ...slotsGiven(values.slot ?? [], '--slot', (value) => value), ...slotsGiven(values['slot-file'] ?? [], '--slot-file', (value, slot) => (named.includes(slot) ? fileSlot : readSlot)(projectDir, slot, value)) }
  const inlined = named.find((slot) => given[slot]?.includes('\n'))
  if (inlined) throw new Stop(`--slot ${inlined}: the ${agent} brief names a file to read there, so it stays small enough to send. Save the text and give it with --slot-file ${inlined}=<file>.`)
  const wanted = [...new Set([...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))]
  const asked = wanted.filter((slot) => !FROM_BRANCH.includes(slot))
  const extra = Object.keys(given).filter((slot) => !asked.includes(slot))
  if (extra.length) throw new Stop(`the ${agent} brief has no slot "${extra[0]}". Its slots: ${asked.join(', ')}.`)
  const missing = asked.filter((slot) => !(slot in given))
  if (missing.length) throw new Stop(`the ${agent} brief needs every slot filled ("none" when it has nothing): ${missing.join(', ')}.`)

  const branch = branchFrom(projectDir, values.base)
  const out = resolve(branch.top, branch.git('rev-parse', '--git-path', 'skrymer-ai/sign-off'))
  // Outside a sign-off nothing counts rounds, as when check-adrs is asked for on its own.
  const counted = Object.hasOwn(ROUNDS, agent) && (JUDGES.has(agent) || runningPlan(projectDir) !== null)
  const rounds = counted ? (roundsOf(projectDir)[agent] ?? []) : []
  const testers = agent === TESTER && runningPlan(projectDir) ? launchesOf(projectDir, agent) : null
  const relaunched = values.commit ? undefined : (testers ?? rounds).find((round) => round.name === name)
  const commit = branch.git('rev-parse', '--verify', `${values.commit ?? relaunched?.commit ?? 'HEAD'}^{commit}`)
  if (agent === WALKER) mustBeCheckedOut(branch, commit)
  if (JUDGES.has(agent)) mustBuild(agent, projectDir, commit, values.base)
  if (agent === RESOLUTIONS) {
    mustBeReviewed(await unreviewed(projectDir, branch, commit))
    const uncopied = copyPack(projectDir, { pack: given.pack, issue: values.issue })
    if (uncopied) process.stderr.write(`${uncopied}\n`)
    mustLint(projectDir, given.pack, values.issue)
    const copied = copyReports(projectDir, given.transcripts)
    if (copied !== null) process.stderr.write(`copied ${copied} of the reports it names into the git dir\n`)
  }
  const tree = branch.git('rev-parse', `${commit}^{tree}`)
  const levels = levelsIn(projectDir, values.issue)
  if (values.closing) mayClose(agent, rounds, levels, values.issue)
  const closing = agent === REVIEWER && counted ? await closingReview(projectDir, branch, commit, rounds, tree, values.closing) : null
  const earlier = counted && !closing ? mustHaveRound(agent, rounds, tree) : []
  const launched = testers?.findIndex((each) => each.name === name) ?? -1
  const before = launched < 0 ? (testers ?? []) : testers.slice(0, launched)
  const last = before.length >= WHOLE ? before.at(-1).commit : null
  const filled = {
    ...given,
    repo: branch.top,
    checkout: resolve(branch.top, branch.git('rev-parse', '--git-dir')) === resolve(branch.top, branch.git('rev-parse', '--git-common-dir')) ? 'the main checkout' : 'a git worktree',
    base: closing?.since ?? last ?? branch.base,
    commit,
  }
  if (wanted.includes('principles')) filled.principles = PRINCIPLES
  if (wanted.includes('scripts')) filled.scripts = dirname(SCRIPT)
  if (wanted.includes('playbooks')) filled.playbooks = await playbooks(projectDir, branch, commit)
  if (wanted.includes('testNames')) filled.testNames = await testNames(projectDir, branch, commit)
  if (wanted.includes('qualities')) filled.qualities = qualities(projectDir, branch, commit)
  if (wanted.includes('findings')) filled.findings = existsSync(join(branch.top, LOGS)) ? join(branch.top, LOGS) : 'none'
  if (wanted.includes('inputDir')) filled.inputDir = emptyDir(relaunched?.inputs)
  if (wanted.includes('handedOn')) filled.handedOn = handOn(given.claims, before, filled.inputDir)
  if (wanted.includes('decisions')) filled.decisions = [decisionsFile(projectDir)].find((file) => file && existsSync(file)) ?? 'none'
  mkdirSync(join(out, 'briefs'), { recursive: true })
  if (wanted.includes('diff')) {
    filled.diff = join(out, `diff-${name}.patch`)
    const excluded = LOCKFILES.map((file) => `:(exclude,glob)**/${file}`)
    writeFileSync(filled.diff, rawDiff(branch.top, filled.base, commit, closing?.paths ?? ['.'], excluded))
  }
  // The ledger's test-name line is left out whole when no touched root names its form.
  const shown = filled.testNames === null ? template.replace(/^.*\{testNames\}.*(?:\n|$)/m, '') : template
  const narrowed = last ? `Earlier testers had the whole change. The diff above holds only what changed since the last of them, at ${last.slice(0, 7)}. Drive each charter you are told to drive again and test each claim, and derive new charters from that diff alone.\n` : ''
  const toClose = closing ? `This is the closing code review. ${closing.after === 1 ? 'One round' : 'Two rounds'} read the change up to ${closing.since.slice(0, 7)}, and the diff above holds only what the branch changed since. Report defects those lines bring or reach; read anything else you want.\n` : ''
  const brief = shown.replace(/\{(\w+)\}/g, (_, slot) => filled[slot]) + narrowed + (agent === RESOLUTIONS ? waiting(projectDir, given.pack) + limits(projectDir) : '') + (Object.hasOwn(ROUNDS, agent) || TOLD.includes(agent) ? settled(projectDir, branch, commit, earlier, values.issue) : '') + marked(agent, levels, last !== null) + toClose
  const saved = join(out, 'briefs', `${name}.txt`)
  writeFileSync(saved, brief)
  if (agent === WALKER) saveCheckout(branch.top, name)
  if (counted || testers || NOTED.includes(agent)) saveRound(projectDir, agent, name, commit, filled.inputDir, closing !== null)
  process.stdout.write(brief)
  process.stderr.write(`saved: ${saved}\n`)
  if (relaunched && relaunched.commit !== branch.git('rev-parse', 'HEAD')) process.stderr.write(`a relaunch of ${name}, so it is briefed on ${commit.slice(0, 7)} as before. A later round takes a label it hasn't had.\n`)
  logEvent('brief', { agent, name, sha256: briefHash(brief) }, { by: 'brief', cwd: projectDir })
}

/** Stops the walker's brief for a [commit] that isn't checked out: verify stamps its results with the code it walks, the checkout's. */
function mustBeCheckedOut({ git }, commit) {
  const head = git('rev-parse', 'HEAD')
  if (commit !== head) throw new Stop(`the verify walker walks the code that is checked out, ${head.slice(0, 7)}, not ${commit.slice(0, 7)}. Check out the commit to walk, then render again without --commit.`)
}

/** An empty folder of its own in the system's temp folder: [dir], what an earlier launch left in it gone, or a new one. */
function emptyDir(dir) {
  if (!dir) return mkdtempSync(join(tmpdir(), 'break-it-inputs-'))
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** Whether [folder] is one, with something in it. */
const holdsFiles = (folder) => existsSync(folder) && statSync(folder).isDirectory() && readdirSync(folder).length > 0

/**
 * Copies into [dir] the steps earlier testers left for each charter [claims] says to drive again, a folder named by its
 * key: the latest's that left any, of [earlier], this sign-off's testers in order. Gives what the brief says [dir] holds.
 */
function handOn(claims, earlier, dir) {
  const again = [...new Set([...claims.matchAll(/Drive again: (EX-\d+\.\d+(?:(?:, | and )EX-\d+\.\d+)*)/g)].flatMap(([, keys]) => keys.split(/, | and /)))]
  const left = again.filter((key) => {
    const from = earlier.map(({ inputs }) => inputs && join(inputs, key)).findLast((folder) => folder && holdsFiles(folder))
    if (from) cpSync(from, join(dir, key), { recursive: true })
    return from
  })
  if (left.length) return `empty but for the steps an earlier tester left for ${left.join(', ')}`
  return again.length ? 'an empty folder, since no earlier tester left steps to run' : 'an empty folder'
}

/**
 * Stops [agent]'s brief unless the branch's last build check passed: a branch that doesn't build is
 * not worth a judge. The resolutions pass judges what ships, so for it the check ran on the code
 * [commit] holds; docs may have changed since.
 */
function mustBuild(agent, projectDir, commit, base) {
  const script = `node ${join(dirname(SCRIPT), 'sign-off.mjs')}`
  const withBase = base === undefined ? '' : ` --base ${base}`
  const run = `${script} check${withBase}`
  const check = lastCheck(projectDir)
  if (!check) throw new Stop(`no build check has run on this branch, and no judge starts before one passes. Run ${script}${withBase} for the plan, then the check it names, and render again.`)
  if (check.beforeSimplify) throw new Stop(`the last build check ran before simplify and left the end-to-end tests out, so it is no pass, and no judge starts before one. Run ${run}, then render again.`)
  if (check.passed === null) throw new Stop(`the build check hasn't finished since the plan or its last start, and no judge starts before it passes. Wait for the one running, or run ${run}, then render again.`)
  if (!check.passed) throw new Stop(`the last build check failed, and a branch that doesn't build is not worth a judge. Fix it, run ${run} until it passes, then render again.`)
  if (agent !== RESOLUTIONS || check.code.trees.includes(treeOf(projectDir, commit, check.roots))) return
  const { untracked } = check.code
  const beside = untracked.length ? ` It read files git doesn't track, which the commit may lack: ${untracked.slice(0, 5).join(', ')}${untracked.length > 5 ? ` and ${untracked.length - 5} more` : ''}. Commit, ignore or delete them.` : ''
  throw new Stop(`the last build check passed on other code than ${commit.slice(0, 7)} holds, so nothing shows that what ships builds.${beside} Commit, run ${run}, then render again.`)
}

/**
 * What the code reviewer's closing brief on [commit] reads, or null when it isn't one: what the branch changed since the last of
 * its two rounds, a source file among it, and how many it comes `after`. After its [rounds] one more is due, once, since no other judge
 * reads a late fix as code. One [asked] for comes after the first round.
 */
async function closingReview(projectDir, branch, commit, rounds, tree, asked) {
  const at = rounds.findIndex((round) => round.tree === tree)
  const after = at < 0 ? rounds.length : at
  if (at < 0 ? rounds.some(({ closing }) => closing) : rounds[at].closing) return at < 0 ? null : { ...(await changedSince(projectDir, branch, rounds[at - 1].commit, commit)), after }
  if (after !== (asked && at < 0 && rounds.length < ROUNDS_MAX ? 1 : ROUNDS_MAX)) return null
  const changed = await changedSince(projectDir, branch, rounds[after - 1].commit, commit)
  return changed.source.length ? { ...changed, after } : null
}

/** The criteria of the [issue] file, by id, for the levels the user marked them with; none without a file. */
function levelsIn(projectDir, issue) {
  if (!issue || !existsSync(resolve(projectDir, issue))) return new Map()
  const { text } = trusted(readFileSync(resolve(projectDir, issue), 'utf8'))
  const criteria = criteriaById(projectDir, text, issue)
  const twice = [...criteria.values()].some(({ marked }) => marked) && forged(text, issue)
  if (twice) throw new Stop(twice)
  return criteria
}

/** Stops a closing review asked of another [agent], or for an [issue] none of whose [levels] is low. */
function mayClose(agent, rounds, levels, issue) {
  if (agent !== REVIEWER) throw new Stop(`--closing is the ${REVIEWER}'s closing review; no other judge has one.`)
  if (rounds.length < ROUNDS_MAX && !ofLevel(levels, 'low').length) throw new Stop(`--closing skips the second round, which only fixes to criteria the user marked low may do, and ${issue ?? 'no --issue file, which'} marks none. Render the second round.`)
}

/** What [agent] is told of the [levels] the user marked the criteria with, nothing where none is marked; a [narrowed] tester has no change to charter the important ones in. */
function marked(agent, levels, narrowed) {
  const list = (level) => ofLevel(levels, level).map(([id, { words }]) => `- ${id}: ${words}\n`).join('')
  const [important, low] = [list('important'), list('low')]
  const told = {
    [LEDGER]: ['', 'so a test of one behaviour of each is enough, as your definition says'],
    [TESTER]: [narrowed ? '' : 'The user marked these criteria important. Register at least one charter on the behaviour or the data behind each, or say under "Not chartered" why none can be driven', 'and none of them needs a charter'],
    [RESOLUTIONS]: ['', 'so a finding on them alone may be filed, as your definition says'],
  }[agent]
  if (!told) return ''
  return (told[0] && important ? `${told[0]}:\n${important}` : '') + (low ? `The user marked these criteria low, ${told[1]}:\n${low}` : '')
}

/** Stops the resolutions brief while the closing code review is due on what [changed] since the last. */
function mustBeReviewed(changed) {
  if (changed?.reviews !== ROUNDS_MAX || changed.closed || !changed.source.length) return
  throw new Stop(`the code reviewer's two rounds are over, and no code reviewer has read ${changed.source.join(', ')} since ${changed.since.slice(0, 7)}. Render its closing review with brief.mjs ${REVIEWER} --label 3, row what it finds, settle it as any late finding, then render again. It runs once.`)
}

/** The commits of [agent]'s [rounds] before the one on [tree], or a Stop when that would be one round too many. */
function mustHaveRound(agent, rounds, tree) {
  const commits = rounds.map(({ commit }) => commit)
  const most = ROUNDS[agent]
  const at = rounds.findIndex((round) => round.tree === tree)
  if (at >= 0) return commits.slice(0, at)
  if (commits.length < most) return commits
  const closed = rounds.some(({ closing }) => closing)
  const ran = closed ? commits.length - 1 : most
  const nth = agent === REVIEWER ? (closed ? ' and the closing review, and there is no other' : ', and no source file changed since the last, so no closing review is due') : ', and there is no third'
  const why = agent === 'adversary' ? 'the adversary runs once in a sign-off, in its first batch' : `the ${agent} has run its ${ran} round${ran === 1 ? '' : 's'}${nth}`
  throw new Stop(`${why} (${commits.map((each) => each.slice(0, 7)).join(', ')}). Decide what is still open and log it for the user's review, as the sign-off's references/decisions.md says. An agent whose transcript was rejected is rendered again under the label it had. If a new sign-off starts here, end the last one first: node ${join(dirname(SCRIPT), 'sign-off.mjs')} done.`)
}

/** What a judge is told beside its slots: the user's rulings in the [issue] file, and in a second round the commits made since the [earlier] one. */
function settled(projectDir, { git, base }, commit, earlier, issue) {
  if (issue && !existsSync(resolve(projectDir, issue))) throw new Stop(`no issue at ${issue}.`)
  const { text, stranger } = trusted(issue ? readFileSync(resolve(projectDir, issue), 'utf8') : '')
  if (stranger) process.stderr.write(`${issue}: read up to the comment by ${stranger}, who can't write to the repo. A ruling after it reaches no judge: put it in the issue's body.\n`)
  const rulings = rulingsIn(text).map((ruling) => `- ${ruling}\n`)
  const since = earlier.at(-1)
  // Less what the default branch holds, which a rebase puts after the first round's commit.
  return [
    rulings.length ? `The user has ruled on these questions. Take each as settled, and don't raise it again:\n${rulings.join('')}` : '',
    since ? `This is the second round. Start from the commits made since the first, at ${since.slice(0, 7)}, and read anything else you want:\n${git('log', '--reverse', '--format=- %h %s', `${since}..${commit}`, `^${base}`)}\n` : '',
  ].join('')
}

/** What the resolutions pass is told of the [pack]'s Ledger rows that name a ledger its Sources don't list yet, as the second round's runs beside the pass; nothing when there is none. */
function waiting(projectDir, pack) {
  const markdown = readFileSync(resolve(projectDir, pack), 'utf8')
  const listed = new Set(tableUnder(markdown, 'Sources', ['agent', 'transcript', 'findings']).map(({ agent }) => agent))
  const rows = ledgerRowsOf(markdown).flatMap(({ ledger, id, red }) => {
    const next = SUPERSEDED.exec(red)?.[1]
    return next && !listed.has(next) ? [`- ${ledger} ${id}, for ${next}\n`] : []
  })
  return rows.length ? `These Ledger rows wait for a ledger that is still to run, which judges their criterion again. Give them no verdict; a later pass does:\n${rows.join('')}` : ''
}

/** What the resolutions pass is told of the files at their limit, where a rare case may be left to a follow-up issue; nothing when there is none. */
function limits(projectDir) {
  const files = filesAtLimit(projectDir)
  if (!files.length) return ''
  const by = ({ cited, ruling }) => (ruling ? `the user's ruling "${ruling}"` : cited.join(', '))
  return `These source files are at their limit of fixes:\n${files.map(({ file, times, past }) => `- ${file}, changed ${times} times since the judging began${past.length ? `, taken past the limit by ${past.map(by).join(', then ')}` : ''}\n`).join('')}`
}

/** Stops the resolutions brief on a [pack] that fails its lint, given the [issue] file its JUSTIFIED cells quote. */
function mustLint(projectDir, pack, issue) {
  const run = spawnSync('node', [join(dirname(SCRIPT), 'pack-lint.mjs'), pack, '--no-log', ...(issue ? ['--issue', issue] : [])], { cwd: projectDir, encoding: 'utf8' })
  if (run.status !== 0) throw new Stop(`a pack that fails its lint starts no judging. Fix it, then render again${issue ? '' : ', with --issue <file> where a cell quotes the issue'}.\n${(run.stdout || run.stderr).trim()}`)
}

/**
 * The SHA-256 of [brief] less its final newlines, which the Bash tool strips from the brief the
 * conductor reads and sends: what a brief event records, so the brief an agent was sent can be
 * matched to its render after a later render saved over the file.
 */
export const briefHash = (brief) => createHash('sha256').update(brief.replace(/\n+$/, '')).digest('hex')

/** The files in [projectDir] that [commit] changed and doesn't delete, from there. */
function changedFiles(projectDir, { top, base, git }, commit) {
  const changed = git('-c', 'core.quotePath=false', 'diff', '--name-only', '--diff-filter=d', base, commit).split('\n').filter(Boolean)
  // A project in a folder of its repo has no stack or rule for what lies outside it.
  return changed.map((file) => relative(projectDir, join(top, file))).filter(insideRoot)
}

/** The playbooks the files [commit] changed follow, from the project's file rules, or "none". Core's skills are process, not playbooks. */
async function playbooks(projectDir, branch, commit) {
  const { config } = await loadConfig(projectDir, PLUGIN_ROOT)
  const skills = requiredSkills(config?.skills.files ?? [], changedFiles(projectDir, branch, commit)).filter((skill) => !skill.startsWith('core:'))
  return skills.join(', ') || 'none'
}

/**
 * How the test command of the stack root each file [commit] changed falls under names one test,
 * `<root> (<pack>): <form>` joined by "; ", so the acceptance ledger names a MET (test) row's test
 * as red-proof runs it. A file under nested roots takes the innermost, as red-proof does, a root
 * with no form says so beside one with a form, and a config with errors says so. With no touched
 * root naming its form, nor a further runner of one (ADR 0063), it is null, and the brief leaves the line out: a "none" beside "MET (test)"
 * reads as though no test could pin a row.
 */
async function testNames(projectDir, branch, commit) {
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) return `unknown: the project's config has errors (${errors.join(' ')})`
  const changed = changedFiles(projectDir, branch, commit)
  const touched = [...new Set(changed.map((file) => stackHolding(config, file)).filter(Boolean))]
  const files = branch.git('-C', projectDir, '-c', 'core.quotePath=false', 'ls-files').split('\n')
  const further = runnersInUse(config, files).filter(({ root }) => changed.some((file) => !root || file.startsWith(`${root}/`)))
  if (!further.length && !touched.some(({ name }) => name)) return null
  const forms = touched.map(({ pack, root, name }) => `${root || '.'} (${pack}): ${name?.form ?? "no form declared, so name it as the stack's test command selects one"}`)
  if (!further.length) return forms.join('; ')
  const apart = further.map(({ label }) => `${label}: <name>`).join(' or ')
  return `${[...forms, ...further.map(({ pack, root, runner, name }) => `${root || '.'} (${pack}), a test ${runner} runs: ${name.form}`)].join('; ')}. A name that tests of two of these runners share takes its runner first, ${apart}${touched.length ? `, or ${DEFAULT_RUNNER}: <name> for the stack's own command` : ''}`
}

/**
 * Where the quality attributes the design reviewer judges against are recorded, as [commit] has
 * them: the architecture ADR's Quality attributes section, by absolute path, or "none recorded"
 * when no folder from [projectDir] up to the repo's top holds an architecture ADR or it records
 * no targets, so the reviewer has none to invent. An ADR that can't be read is named as such.
 */
function qualities(projectDir, { top, git }, commit) {
  for (let dir = relative(top, projectDir); ; dir = dirname(dir)) {
    const at = (path) => join(dir === '.' ? '' : dir, path)
    let adr
    try {
      adr = existingArchitectureAdr(dir, {
        list: (path) => git('ls-tree', '--name-only', `${commit}:${at(path)}`).split('\n').filter(Boolean),
        read: (path) => git('show', `${commit}:${at(path)}`),
      })
    } catch {
      adr = null
    }
    if (adr?.text) {
      if (unrecorded(adr.text).includes('Quality attributes')) break
      return `${join(top, at(adr.path))}, under Quality attributes`
    }
    if (dir === '.' || dir === '') break
  }
  return 'none recorded, so judge against no NFR target'
}

/** The branch [projectDir] is on, measured from [from] when given, or a Stop saying why it can't be measured, with the --base hint only when there is no origin to measure from. */
function branchFrom(projectDir, from) {
  try {
    return branchOf(projectDir, { from })
  } catch (error) {
    throw new Stop(`${error.message.trim().split('\n').at(-1)}${error instanceof NoBaseline ? ' Without an origin, name the base: --base <ref>.' : ''}`)
  }
}

/** [agent]'s template with the shared opening in place of `{opening}`, or a Stop naming the templates there are. */
function templateOf(agent) {
  const names = readdirSync(TEMPLATES).filter((file) => file.endsWith('.txt') && !file.startsWith('_')).map((file) => file.slice(0, -4)).sort()
  if (!names.includes(agent)) throw new Stop(`there is no brief template for "${agent}". Templates: ${names.join(', ')}.`)
  const opening = readFileSync(join(TEMPLATES, `${OPENING}.txt`), 'utf8').replace(/\n$/, '')
  return readFileSync(join(TEMPLATES, `${agent}.txt`), 'utf8').replaceAll('{opening}', opening)
}

/** Each `name=value` of [pairs], given with [option], as an object, each value passed through [read]. */
function slotsGiven(pairs, option, read) {
  return Object.fromEntries(
    pairs.map((pair) => {
      const match = /^(\w+)=([\s\S]*)$/.exec(pair)
      if (!match) throw new Stop(`${option} "${pair}": expected <name>=<value>.`)
      const [, slot, value] = match
      return [slot, read(value, slot)]
    })
  )
}

/** What the brief says of [file] in [projectDir], for [slot], one it names: its path, after a check that it can be read. */
function fileSlot(projectDir, slot, file) {
  readSlot(projectDir, slot, file)
  return `read ${resolve(projectDir, file)}`
}

/** The text of [file] in [projectDir], less its final newline, for [slot]. */
function readSlot(projectDir, slot, file) {
  try {
    return readFileSync(resolve(projectDir, file), 'utf8').replace(/\n$/, '')
  } catch (error) {
    throw new Stop(`--slot-file ${slot}: cannot read ${file} (${error.code}).`)
  }
}

/**
 * Git's own patch of [base]..[commit] in [top] of the [paths] without the [excluded] ones, untrimmed so it
 * still applies, and never a user's external diff tool's rendering of it.
 */
function rawDiff(top, base, commit, paths, excluded) {
  const run = spawnSync('git', ['--glob-pathspecs', 'diff', '--no-ext-diff', '--no-color', base, commit, '--', ...paths, ...excluded], { cwd: top, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (run.error) throw run.error
  if (run.status !== 0) throw new Stop(`git diff: ${run.stderr.trim().split('\n').at(-1)}`)
  return run.stdout
}

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `brief failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
