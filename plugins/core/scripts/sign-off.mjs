#!/usr/bin/env node
/**
 * The sign-off's bookkeeping, scripted so the conductor reads its plan rather than working it out.
 *
 *   node sign-off.mjs          the plan: the selected gates in core's order, the stacks each
 *                              engine gate runs over, the fixed core with the test weakening
 *                              check's command, the docs the diagram auditor checks, and the
 *                              check each touched stack runs
 *   node sign-off.mjs --audit  the same plan, with the conformance auditor and the retro in it,
 *                              which otherwise run in the first full sign-off after the project
 *                              takes a new skrymer-ai release
 *   node sign-off.mjs --issue <n | path>
 *                              the same plan, naming an issue the change delivers, one --issue each,
 *                              beside those the branch names. The levels their criteria are marked with
 *                              count for the size, now and at each check. With neither, a change to a stack a user sees
 *                              has the plan say to offer them one, while no judge was briefed
 *   node sign-off.mjs check [--why "<answer>"] [--ruling "<the user's words>" --issue <file>]
 *                              each touched stack's check commands, run in its root, the one its
 *                              pack marks as its end-to-end one for the tests related to the change
 *                              alone (related-tests.mjs), since CI runs them all
 *   node sign-off.mjs check --before-simplify
 *                              the same without the end-to-end tests, which is no pass for a judge
 *   node sign-off.mjs pause "<why>"
 *                              records that the sign-off waits for the user, so the turn may end
 *                              with nothing running (turn-end.mjs)
 *   node sign-off.mjs done     records that the sign-off is over, passed or given up
 *
 * Core fixes the order of the gates; the project config's `signOff.gates` selects among them
 * and cannot reorder them. The fixed core runs whatever is selected. An engine gate runs once
 * per stack root whose pack provides the engine. A stack is touched when the branch changed a
 * file under its root, or any file outside every root, since its merge base with origin's default
 * branch, committed or not.
 *
 * A project that still holds prototype code, by the config's `tdd.prototypes`, stops both,
 * whether the branch added it or the base already had it: the gates leave a prototype ungated
 * only until it is deleted or rewritten under TDD.
 *
 * The check runs before any agent is spawned, so a branch that doesn't build stops before it
 * costs anything. Each stack's commands run in turn and stop at the first that fails; every
 * touched stack is checked, so one run names every broken build. The full output of each stack
 * goes to a log in the repo's git dir, under `skrymer-ai/sign-off/`. The commands run with
 * `SKRYMER_AI_SIGN_OFF=1`, so a pack's check can hold the sign-off to what must be committed.
 * It stops before it builds once a source file has changed for the third time since the first judge
 * was briefed (repeated-fixes.mjs), and each time that file changes after: a fix after a fix is mostly
 * one that treats a symptom. `--why` gives the root cause and how this fix takes another approach, or
 * the logged decision that leaves the problem to an issue, which goes to the event log and lets it run.
 * From the fifth change on a root cause no longer does: the file goes back to a version that passed, or `--why` cites, once
 * for each file, a new decision saying which ordinary case is broken, or `--ruling` quotes a Ruling line of the issue.
 * The plan logs its gates, and the check each command's exit and duration, to the issue's
 * workflow event log (events.mjs). Both also leave what they found, the check with the code it ran
 * on, for brief.mjs and pack-lint.mjs to hold the sign-off to (sign-off-state.mjs).
 */

import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { changedOnBranch } from './branch.mjs'
import { FIXED_WITH_ENGINE, GATES, TESTS, ignores, loadConfig, loadPack, packDir } from './config.mjs'
import { relatedTests, sharedNow } from './related-tests.mjs'
import { branchProblems } from './branch-check.mjs'
import { defaultBranch, NoBaseline } from './branch.mjs'
import { logEvent } from './events.mjs'
import { issueAt } from './session-ledger.mjs'
import { sh } from './shell-quote.mjs'
import { SMALL_GATES, SMALL_SKIPS, isSource, sizeOf } from './change-size.mjs'
import { decisionsFile, readDecisions } from './decisions.mjs'
import { calledIssue, criteriaOfAll, issueText, issuesOf, levelsOf } from './issue-source.mjs'
import { flat, rulingsIn, trusted } from './issue-text.mjs'
import { ISSUE_OFFER } from './sign-off-phases.mjs'
import { LIMIT, repeatedFixes, WAYS } from './repeated-fixes.mjs'
import { auditedAt, codeNow, DOC, endSignOff, lastWholeRun, roundsOf, runningPlan, saveAnswered, saveAsked, saveAudited, saveCheck, savePlan, saveVersions, saveWholeRun, wasAsked } from './sign-off-state.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')
const FIXED_CORE = ['test weakening', 'adversary', 'acceptance ledger', 'resolutions pass', 'conformance check']
const RELEASE = JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version
const TAIL_LINES = 20
const WHY_CHARS = 300

/** origin's default branch, or [base] in a repo without one. */
function defaultBranchOr(projectDir, base) {
  try {
    return defaultBranch(projectDir)
  } catch (error) {
    if (error instanceof NoBaseline) return base
    throw error
  }
}

class Stop extends Error {}

/** Records that the sign-off waits for the user, on [why]. */
function pause(why, projectDir) {
  if (!why) throw new Stop('pause needs what the sign-off waits for: sign-off.mjs pause "<why>".')
  mark('sign-off-pause', { why: why.slice(0, WHY_CHARS) }, 'the sign-off is paused: this turn may end. Tell the user what it waits for and which step is next.', projectDir)
}

/** Logs a [type] event with [fields], and says [recorded], or that nothing was. */
function mark(type, fields, recorded, projectDir) {
  const at = issueAt(projectDir)
  logEvent(type, fields, { by: 'sign-off', cwd: projectDir, at })
  process.stdout.write(`${at ? recorded : "nothing was recorded: this checkout is on no branch that names an issue. If the sign-off ran on another branch, run this there."}\n`)
}

async function main(args, projectDir) {
  // Read before the options are, since why may start with a dash.
  if (args[0] === 'pause') return pause(args.slice(1).join(' ').trim(), projectDir)
  if (args[0] === 'done') {
    const { 'conformance-auditor': audited, 'retro-miner': mined } = roundsOf(projectDir)
    const plan = runningPlan(projectDir)
    // A small one is no sample of the workflow, so its audit isn't the release's.
    if (audited && mined && plan?.size !== 'small') saveAudited(projectDir, RELEASE)
    const due = plan?.audit === true && !(audited && mined)
    if (due) process.stdout.write(`the plan made the ${[audited ? [] : 'conformance auditor', mined ? [] : 'retro'].flat().join(' and the ')} due, and this sign-off ran without: the next one owes both. Say so in the report.\n`)
    endSignOff(projectDir)
    return mark('sign-off-done', {}, 'the sign-off is recorded as over.', projectDir)
  }
  const { values, positionals: [command] } = parseArgs({ args, allowPositionals: true, options: { base: { type: 'string' }, audit: { type: 'boolean' }, full: { type: 'boolean' }, 'before-simplify': { type: 'boolean' }, why: { type: 'string' }, ruling: { type: 'string' }, issue: { type: 'string', multiple: true } } })
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config has errors:\n${errors.map((error) => `  ${error}`).join('\n')}`)
  if (!config) throw new Stop('the project has no skrymer-ai config. /core:setup writes one.')
  const missingDoc = config.contextErrors.find((error) => error.startsWith('signOff.diagrams:'))
  if (missingDoc) throw new Stop(`${missingDoc} Fix the path or drop it from the config.`)
  const branch = measure(projectDir, config.stacks, undefined, { from: values.base })
  const roots = config.stacks.map(({ root }) => root)
  const prototypes = branch.git('-C', projectDir, '-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '--deduplicate').split('\n')
    // A file deleted but not yet staged is still in the index, and is gone.
    .filter((file) => file && ignores(file, config.tdd.prototypes) && existsSync(join(projectDir, file)))
  if (prototypes.length) throw new Stop(`the branch still holds prototype code: ${prototypes.join(', ')}. Delete it, or rewrite what it settled under TDD, before signing off.`)
  const problems = branchProblems(projectDir, defaultBranchOr(projectDir, branch.base))
  if (problems.length) throw new Stop(`the branch check fails, and a judge would only find the same. Fix each, then run this again:\n${problems.map((each) => `  - ${each}`).join('\n')}`)
  if (command === undefined) {
    if (values.full && !wasAsked(projectDir)) saveAsked(projectDir)
    const issues = levelsNow(projectDir, config, values.issue)
    const { size, reasons, lines, stacks, lifted } = sizeNow(projectDir, branch, config, issues)
    const gates = gatesOf(config, size)
    const audited = auditedAt(projectDir)
    // A plan run again in the sign-off that audits keeps it, though the retro has recorded the release by then. A small one is no sample of the workflow.
    const audit = Boolean(values.audit) || (size === 'full' && audited !== RELEASE) || runningPlan(projectDir)?.audit === true
    const briefed = Object.entries(roundsOf(projectDir)).map(([judge, rounds]) => `${judge} at ${rounds.map(({ commit }) => commit.slice(0, 7)).join(', ')}`)
    if (briefed.length) process.stdout.write(`a sign-off of this branch is still open, with rounds used: ${briefed.join('; ')}. If this is a new one, end that first, or its judges start in their second round: node ${SCRIPT} done, then plan again.\n`)
    const grew = size === 'full' && runningPlan(projectDir)?.size === 'small'
    logEvent('sign-off-plan', { gates, size, ...(lines !== null && { lines }), audit, ends: true, ...(grew && { grown: true }) }, { by: 'sign-off', cwd: projectDir })
    savePlan(projectDir, { gates, size, diagrams: size === 'full' && config.signOff.diagrams.length > 0, audit, issues })
    // A sign-off trusts no check from before it; with nothing to build, its plan stands for the pass.
    saveCheck(projectDir, { passed: config.check.some(branch.touches) ? null : true, roots, code: codeNow(projectDir, roots) })
    const seen = briefed.length || values.issue || issueAt(projectDir) ? [] : await seenByUsers(projectDir, branch, config)
    if (seen.length) process.stdout.write(`${noIssue(seen)}\n`)
    return plan(config, branch, values.base, { audit, size, reasons, lines, stacks, lifted, gates, issues })
  }
  if (command === 'check') grown(projectDir, branch, config)
  if (command === 'check') return check(config, branch, projectDir, roots, { versions: mustNameTheCause(projectDir, branch, config, roots, values), beforeSimplify: values['before-simplify'] })
  throw new Stop(`unknown command "${command}". Usage: sign-off.mjs [--base <ref>] [--issue <n | path>]... [--full] [--audit], sign-off.mjs check [--base <ref>] [--before-simplify] [--why "<answer>"] [--ruling "<the user's words>" --issue <file>], sign-off.mjs pause "<why>" or sign-off.mjs done`)
}

/** The issues the change delivers now, as `levelsOf` gives them: those [given] or the running plan's, and the branch's. */
function levelsNow(projectDir, { tracker }, given) {
  const plan = runningPlan(projectDir)?.issues
  return levelsOf(issuesOf(projectDir, { given, plan }), (issue) => issueText(projectDir, issue, tracker, { comments: false }), plan)
}

/**
 * The change's size now for the [issues] it delivers, as `sizeOf` gives it. It is full when the user asked for that, and stays
 * full for the rest of a sign-off that was, so a fix that shrinks it drops no gate. What the user asked for holds for the branch.
 */
function sizeNow(projectDir, branch, config, issues) {
  const now = sizeOf(projectDir, branch, config, issues)
  if (now.size === 'full') return now
  if (wasAsked(projectDir)) return { ...now, size: 'full', reasons: ['the full sign-off was asked for'] }
  return runningPlan(projectDir)?.size === 'full' ? { ...now, size: 'full', reasons: ['this sign-off was full before'] } : now
}

/** The stacks whose app a user sees, by their packs' `userFacing`, and whose source the [branch] changed. */
async function seenByUsers(projectDir, branch, config) {
  const seen = []
  for (const stack of config.stacks) {
    const { userFacing } = await loadPack(packDir(PLUGIN_ROOT, stack.pack))
    const inStack = (file) => isSource(file, config) && (!stack.root || file.startsWith(`${stack.root}/`))
    if (userFacing && branch.changed.some((file) => inStack(relative(projectDir, join(branch.top, file))))) seen.push(label(stack))
  }
  return seen
}

/** What the plan says of a change to the [stacks] a user sees that no issue describes. */
const noIssue = (stacks) =>
  `no issue: neither the branch nor --issue names one, and the change touches ${stacks.join(' and ')}, which a user sees, so the acceptance ledger would have no criteria to judge it by. ` +
  `If you know its issue, plan again with --issue <n | path>. Else ask the user now, before anything else runs, "${ISSUE_OFFER}", as the sign-off's references/no-issue.md says. On a no, or with nobody there to answer, go on: the ledger comes back SKIPPED.`

/** What the plan says of the marks on the criteria of [issues], every important and low one named, so the user sees one that is missing or mistyped. */
function marksOn(issues) {
  const criteria = criteriaOfAll(issues)
  const unread = issues.filter((each) => each.criteria === null).map(({ issue }) => `  ${calledIssue(issue)} could not be read, so its marks count for nothing here: name it with --issue <n | path>`)
  const named = (level) => criteria.filter((each) => each.level === level).map(({ id, words }) => `${id} "${words}"`).join(', ') || 'none'
  const refused = criteria.filter(({ marked, level }) => marked === 'low' && level !== 'low').map(({ id }) => id)
  if (!criteria.length && !unread.length) return []
  const on = `marks on the ${criteria.length} criteri${criteria.length === 1 ? 'on' : 'a'}:`
  if (!criteria.some(({ marked }) => marked)) return [`${on} none`, ...unread]
  return [on, `  important: ${named('important')}`, `  low: ${named('low')}`, ...(refused.length ? [`  marked low but counted as normal, as the agent added it or nobody confirmed the list: ${refused.join(', ')}`] : []), ...unread]
}

/** The gates of a sign-off of [size]. */
const gatesOf = ({ signOff }, size) => (size === 'full' ? signOff.gates : signOff.gates.filter((gate) => SMALL_GATES.includes(gate)))

/** Makes a small sign-off whose change is no longer small full, and says which gates that adds. */
function grown(projectDir, branch, config) {
  const before = runningPlan(projectDir)
  if (before?.size !== 'small') return
  const issues = levelsNow(projectDir, config)
  const { size, reasons, lines } = sizeNow(projectDir, branch, config, issues)
  if (size === 'small') return
  const gates = gatesOf(config, size)
  const audit = before.audit || auditedAt(projectDir) !== RELEASE
  logEvent('sign-off-plan', { gates, size, ...(lines !== null && { lines }), audit, ends: true, grown: true }, { by: 'sign-off', cwd: projectDir })
  savePlan(projectDir, { gates, size, diagrams: config.signOff.diagrams.length > 0, audit, issues })
  const added = [...gates.filter((gate) => !before.gates.includes(gate)), ...SMALL_SKIPS.filter((step) => step === 'adversary' || gates.includes('verify')), 'resolutions pass', ...(config.signOff.diagrams.length ? ['diagram auditor'] : []), ...(audit ? ['conformance auditor and retro, once the change is pushed'] : [])]
  process.stdout.write(`the change is no longer small, so the sign-off is full from here: ${reasons.join('; ')}. Now also due: ${added.join(', ')}. Say so in the report, and run them now: ${gates.includes('simplify') ? 'simplify first, on a commit of its own, then the rest' : 'all'} beside the second round of the judges that ran. \`node ${SCRIPT}\` prints the whole plan.\n`)
}

/**
 * Stops the check, before anything is built, while a source file that keeps changing has no answer that lets it through, and
 * logs what does. Returns the versions of the source files, for the check to record once it passed on them.
 */
function mustNameTheCause(projectDir, branch, config, roots, { why = '', ruling, issue: issues, base }) {
  const issue = issues?.at(-1)
  const { versions, repeated } = repeatedFixes(projectDir, branch, config)
  const undone = repeated.filter((each) => each.undone)
  const asked = repeated.filter((each) => !each.undone)
  const past = asked.filter((each) => each.past)
  const logAnswer = (files) => logEvent('repeated-fix', { files: files.map(({ file, times, way }) => ({ file, times, way })), why: why.trim(), ...(ruling && { ruling }) }, { by: 'sign-off', cwd: projectDir })
  const goneBack = undone.map((each) => ({ ...each, way: WAYS.undone }))
  if (!asked.length) {
    if (why || ruling) process.stdout.write('no source file changed for the third time since the judging began in a way that needs an answer, so what was given was not needed, nor logged.\n')
    why = ''
    ruling = undefined
    if (goneBack.length) logAnswer(goneBack)
    return versions
  }
  const stop = (message) => {
    // An earlier pass stands for nothing: the code changed since.
    saveCheck(projectDir, { passed: null, roots, code: codeNow(projectDir, roots) })
    throw new Stop(message)
  }
  const run = `node ${SCRIPT} check${base === undefined ? '' : ` --base ${sh(base)}`}`
  const listed = (files) => files.map(({ file, times, commits, uncommitted }) => [`${file}, changed at ${times} checks:`, ...commits.map((commit) => `  ${commit}`), ...(uncommitted ? ['  and what is not committed yet'] : [])].map((line) => `  ${line}`).join('\n')).join('\n')
  if (ruling !== undefined) mustBeRuled(projectDir, ruling, issue, stop)
  if (!why.trim() && ruling === undefined) {
    const cause = past.length < asked.length ? `\nRead those changes together and find what they have in common before you fix again. Then run this once more with what you found:\n  ${run} --why "<the root cause, and how this fix takes another approach>"\nWhere the problem is left to an issue instead, log that decision, as the sign-off's references/decisions.md says, and give --why "D-<n>: <what is left>". Where the changes have nothing to do with each other, say so there.` : ''
    stop(`nothing was built: ${asked.length === 1 ? 'a source file has' : 'source files have'} changed for the third time or more since the judging began. When each fix leads to another, they treat symptoms.\n${listed(asked)}${cause}${past.length ? `\n${waysPast(past, run)}` : ''}`)
  }
  const cited = [...new Set(why.match(/\bD-\d+\b/g))]
  const path = cited.length && decisionsFile(projectDir)
  const logged = path ? (readDecisions(path) ?? []).map(({ id }) => id) : []
  const unknown = cited.filter((id) => !logged.includes(id))
  if (unknown.length) stop(`--why names ${unknown.join(', ')}, which is no logged decision, so the user would never see it. Log it with decisions.mjs write, then run this again.`)
  if (ruling === undefined) {
    const refused = past.filter((each) => each.decided || !cited.some((id) => !each.cited.includes(id)))
    const reasonOf = (each) => (each.decided ? 'a decision took it past its limit once already' : cited.length ? `${cited.join(', ')} was given for it before` : 'a root cause lets no change through past its limit')
    if (refused.length) stop(`nothing was built, as --why doesn't let this through:\n${refused.map((each) => `  ${each.file}, changed at ${each.times} checks: ${reasonOf(each)}`).join('\n')}\n${waysPast(refused, run)}`)
  }
  const answered = asked.map((each) => ({ ...each, way: ruling !== undefined ? WAYS.ruling : each.past ? WAYS.decision : WAYS.cause }))
  logAnswer([...answered, ...goneBack])
  for (const way of new Set(answered.map((each) => each.way))) saveAnswered(projectDir, answered.filter((each) => each.way === way).map(({ file }) => file), { way, cited, ruling })
  return versions
}

/** What may still let the [files] past their limit, the one to take first ahead; [run] is the check's command. */
function waysPast(files, run) {
  const names = files.map(({ file }) => file).join(', ')
  const ways = [
    `Leave it, which is what to do unless an ordinary case is broken. Put the file back at a version a check passed on: the one before the last fix, where that fix brought the fault in. File what was found as a follow-up issue, and log that decision with \`Left to\`, and \`Unmet\` for a criterion it leaves unmet, as the sign-off's references/decisions.md says. Then run ${run}`,
    ...(files.some(({ decided }) => !decided) ? [`Where an ordinary case is broken, log a new decision that says which and why it can't wait, and run ${run} --why "D-<n>: <the case>". This works once for each file.`] : []),
    `Where the user ruled that the fixing goes on, or that a change which fixes nothing may go in, such as a merge of the default branch, quote their Ruling line of the issue: ${run} --ruling "<their words>" --issue <the issue's saved text>. Ask them only for such a change, or where an ordinary case is still broken: "Only you can answer this: a file at its limit still breaks an ordinary case".`,
  ]
  return `After ${LIMIT} changes, what is still found in ${names} goes to a follow-up issue. ${ways.length === 2 ? 'Two' : 'Three'} ways are left:\n${ways.map((way, i) => `${i + 1}. ${way}`).join('\n')}`
}

/** Calls [stop] unless a Ruling line of the [issue] file ends in the user's words, [ruling], quoted whole: a part, or the question, may say something else. */
function mustBeRuled(projectDir, ruling, issue, stop) {
  if (!issue) stop("a ruling is checked against the issue's text: give its saved file too, --issue <file>.")
  if (!existsSync(resolve(projectDir, issue))) stop(`no issue at ${issue}.`)
  const { text } = trusted(readFileSync(resolve(projectDir, issue), 'utf8').replaceAll('\r\n', '\n'))
  const words = flat(ruling).trim()
  if (!words || !rulingsIn(text).some((line) => flat(line).replace(/[\s.]+$/, '').endsWith(`"${words}"`))) stop(`no Ruling line of ${issue} ends in "${ruling}", the user's words whole. The user's answer goes on the issue first, on a line "- **Ruling (<yyyy-mm-dd>):** <the question> \"<their words>\"", then into the file.`)
}

/**
 * The branch as `changedOnBranch` measures it, plus whether it touched a stack root, or a file its
 * check `reads` from outside it. A file
 * outside every root of [stacks] that isn't a doc, such as the lockfile or a shared package,
 * touches them all, since any of them may build on it. So does such a file at the top of the
 * repo, for a project in a folder of it: a monorepo's lockfile or workspace config.
 */
export function measure(projectDir, stacks, warn = (warning) => process.stdout.write(`warning: ${warning}\n`), options = {}) {
  let branch
  try {
    branch = changedOnBranch(projectDir, warn, options)
  } catch (error) {
    throw new Stop(`the base is unresolved: ${error.message}`)
  }
  const { base, changed, top, git, untracked } = branch
  const atTop = relative(top, projectDir) ? [...git('-c', 'core.quotePath=false', 'diff', '--name-only', base).split('\n'), ...untracked()].filter((file) => file && !file.includes('/') && !DOC.test(file)) : []
  if (!changed.length && !atTop.length) throw new Stop(`the branch holds no change since ${base.slice(0, 7)}, so there is nothing to sign off.`)
  const under = (file, root) => !root || file.startsWith(`${root}/`)
  const shared = atTop.length > 0 || changed.some((file) => !DOC.test(file) && !stacks.some(({ root }) => under(file, root)))
  // A check reading a file outside its root, such as the OpenAPI document a frontend's client generates from, is touched by it too.
  const touches = ({ root, reads = [] }) => shared || changed.some((file) => under(file, root) || reads.includes(file))
  return { ...branch, changed: [...changed, ...atTop.map((file) => relative(projectDir, join(top, file)))], touches }
}

function plan({ signOff, mutation, verify, check: stacks }, { base, changed, touches }, from, { audit, size, reasons, lines: changedLines, stacks: inStacks, lifted, gates, issues }) {
  const withBase = from === undefined ? '' : ` --base ${sh(from)}`
  const engines = { mutation, verify }
  const lines = [`base ${base.slice(0, 7)}: ${changed.length} file${changed.length === 1 ? '' : 's'} changed on the branch`, size === 'full' ? `size: full, since ${reasons.join('; ')}` : `size: small${lifted ? ', since every criterion is marked low' : ''} (${changedLines} changed source line${changedLines === 1 ? '' : 's'} in ${inStacks > 1 ? `${inStacks} stacks` : 'one stack'}, nothing on the risk list); the user can ask for the full sign-off (--full)`, ...marksOn(issues), "gates, in core's order, those from code-review to verify side by side on one commit:"]
  gates.forEach((gate, i) => {
    // One agent walks every stack (ADR 0067), each by its pack's own verify skill, which drives that platform: a browser, or the Electron app.
    const over = engines[gate]?.map((stack) => (gate === 'verify' ? `${label(stack)} by core:verify-walker with /${stack.pack}:verify` : label(stack))).join(', ')
    const fixed = FIXED_WITH_ENGINE.includes(gate) ? " — fixed: an app's acceptance criteria are walked in the running app" : ''
    lines.push(`  ${i + 1}. ${over ? `${gate.padEnd(14)}${over}` : gate}${fixed}`)
  })
  const unselected = GATES.filter((gate) => !signOff.gates.includes(gate))
  if (unselected.length) lines.push(`  not selected: ${unselected.join(', ')}`)
  const skipped = size === 'small' ? [...signOff.gates.filter((gate) => !gates.includes(gate)), ...SMALL_SKIPS.filter((step) => step === 'adversary' || gates.includes('verify')), ...(signOff.diagrams.length ? ['diagram auditor'] : [])] : []
  if (skipped.length) lines.push(`  not run, since the change is small: ${skipped.join(', ')}`)
  lines.push(size === 'small' ? 'fixed core of a small sign-off: test weakening, acceptance ledger, conformance check, and the resolutions pass once a finding was fixed, decided or dismissed' : `fixed core, in every sign-off: ${FIXED_CORE.join(', ')}`)
  lines.push(audit ? 'conformance auditor and retro: due, once the change is pushed' : `conformance auditor and retro: not due, ${size === 'small' ? 'as the change is small' : `this project was audited at skrymer-ai ${RELEASE}`} (--audit runs them anyway)`)
  lines.push(`test weakening, before the judging message: node ${join(dirname(SCRIPT), 'test-weakening.mjs')}${withBase}`)
  if (size === 'full') lines.push(signOff.diagrams.length ? `diagram auditor, in the judging message: ${signOff.diagrams.join(', ')}` : 'diagram auditor: off (signOff.diagrams names no doc)')
  lines.push('check, before any agent:')
  if (!stacks.length) lines.push('  no enabled stack has a check command')
  for (const stack of stacks) {
    lines.push(`  ${label(stack)}: ${touches(stack) ? stack.run.map((words) => words.join(' ')).join(' && ') : `SKIP — the branch changed nothing under ${stack.root}`}`)
  }
  if (stacks.some((stack) => touches(stack) && stack.endToEnd)) lines.push("  a marked end-to-end command runs for the tests related to the change alone, and CI runs them all")
  if (gates.includes('simplify') && stacks.some((stack) => touches(stack) && stack.endToEnd)) lines.push(`  run: node ${SCRIPT} check --before-simplify${withBase}`, `  and after simplify, before the judges: node ${SCRIPT} check${withBase}`)
  else if (stacks.some(touches)) lines.push(`  run: node ${SCRIPT} check${withBase}`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

/**
 * Runs the check of each touched stack, and records the [versions] of the source files it passed on, null before the first judge.
 * [beforeSimplify] leaves the end-to-end tests out, and a run that did is no pass.
 */
function check(config, branch, projectDir, roots, { versions, beforeSimplify }) {
  const { top, git, touches } = branch
  const touched = config.check.filter(touches)
  // Read before the commands run, so an edit made while they do is no part of what they checked.
  const code = codeNow(projectDir, roots)
  const partial = beforeSimplify && touched.some(({ endToEnd }) => endToEnd)
  const save = (outcome) => {
    const passed = outcome && partial ? null : outcome
    saveCheck(projectDir, { passed, roots, code, beforeSimplify: outcome && partial })
    if (passed && versions) saveVersions(projectDir, versions)
  }
  // An earlier pass stands for nothing while this one runs, or if it is killed.
  save(null)
  if (!touched.length) {
    save(true)
    process.stdout.write('no touched stack has a check command, so there is nothing to build.\n')
    return
  }
  const out = resolve(top, git('rev-parse', '--git-path', 'skrymer-ai/sign-off'))
  mkdirSync(out, { recursive: true })
  const failed = touched.filter((stack) => !build(stack, out, branch, projectDir, { config, beforeSimplify }))
  save(!failed.length)
  if (failed.length) throw new Stop(`the build fails for ${failed.map(label).join(', ')}. Fix it before the sign-off spawns any agent.`)
}

/** What to run of [stack]'s end-to-end tests: `{ said }`, how the check tells it, with the related ones' `run`, `whole` for all of them, or why they are `left` out. */
function endToEndRun(stack, branch, projectDir, { config, beforeSimplify }) {
  if (stack.endToEnd === null) return { whole: true, said: 'all of them, since the project gives this stack its own `check`, where no command is marked as the end-to-end one' }
  if (beforeSimplify) return { left: 'before simplify', said: 'not before simplify, which changes the code they would run on' }
  const { whole, tests, pattern } = relatedTests(projectDir, branch, stack, { config, passedOn: lastWholeRun(projectDir, label(stack)) })
  if (whole) return { whole: true, said: `all of them, since ${whole}` }
  if (!tests.length) return { left: 'none related', said: 'none is related to the change, so none ran; CI runs them all' }
  const run = stack.endToEnd.related.map((word) => word.replace(TESTS, () => pattern))
  return { run, picked: tests.length, said: [`${tests.length} related to the change, and CI runs the rest`, ...tests.map((each) => `    ${each}`)].join('\n') }
}

/** Runs [stack]'s check commands in its root until one fails, logging to [out]. Whether all passed. */
function build(stack, out, branch, projectDir, options) {
  const { git } = branch
  const endToEnd = stack.endToEnd === undefined ? null : endToEndRun(stack, branch, projectDir, options)
  const isEndToEnd = (words) => Boolean(stack.endToEnd) && words.join(' ') === stack.endToEnd.command.join(' ')
  const logPath = join(out, `check-${[stack.pack, stack.root.replaceAll('/', '-')].filter(Boolean).join('-')}.log`)
  const log = openSync(logPath, 'w')
  writeSync(log, `${label(stack)} check, ${new Date().toISOString()}\nHEAD: ${git('rev-parse', 'HEAD')}\ngit status:\n${git('status', '--short', '--branch')}\n\n`)
  let failure
  for (const command of stack.run) {
    const marked = isEndToEnd(command)
    if (marked && endToEnd.left) {
      logEvent('check', { stack: label(stack), command: command.join(' '), tests: endToEnd.left }, { by: 'sign-off', cwd: projectDir })
      continue
    }
    const words = (marked && endToEnd.run) || command
    // Read before the suite runs, so an edit made while it does isn't taken for one it passed on.
    const shared = marked && endToEnd.whole && sharedNow(projectDir, branch, stack, { config: options.config, passedOn: lastWholeRun(projectDir, label(stack)) })
    writeSync(log, `$ ${words.join(' ')}\n`)
    const start = readFileSync(logPath).length
    const began = performance.now()
    // Playwright's HTML reporter otherwise serves a failed run's report and waits for Ctrl+C.
    // SKRYMER_AI_SIGN_OFF tells a pack's check it signs off what CI will see, such as kotlin-spring's
    // failing on generated jOOQ classes not committed, which `just check` only warns about.
    const run = spawnSync(words[0], words.slice(1), { cwd: join(projectDir, stack.root), env: { ...process.env, PLAYWRIGHT_HTML_OPEN: 'never', SKRYMER_AI_SIGN_OFF: '1' }, stdio: ['ignore', log, log] })
    const exit = run.error?.message ?? run.status ?? run.signal
    writeSync(log, `exit: ${exit}\n\n`)
    logEvent('check', { stack: label(stack), command: command.join(' '), ...(marked && { tests: endToEnd.run ? 'related' : 'whole' }), ...(marked && endToEnd.run && { picked: endToEnd.picked }), exit, ms: Math.round(performance.now() - began) }, { by: 'sign-off', cwd: projectDir })
    if (run.status !== 0) {
      failure = { words, exit, output: readFileSync(logPath, 'utf8').slice(start) }
      break
    }
    if (shared) saveWholeRun(projectDir, label(stack), shared)
  }
  closeSync(log)
  const said = endToEnd ? `  end-to-end tests: ${endToEnd.said}\n` : ''
  if (!failure) {
    const ran = stack.run.some((words) => !isEndToEnd(words) || !endToEnd.left)
    process.stdout.write(`${label(stack)}: ${ran ? 'passed' : 'left out, nothing ran'}\n${said}  log: ${logPath}\n`)
    return true
  }
  const tail = failure.output.split('\n').filter((line) => line && !line.startsWith('exit: ')).slice(-TAIL_LINES)
  process.stdout.write(`${label(stack)}: FAILED, exit ${failure.exit}: ${failure.words.join(' ')}\n${tail.map((line) => `    ${line}`).join('\n')}\n${said}  log: ${logPath}\n`)
  return false
}

const label = (stack) => `${stack.pack} (${stack.root || '.'})`

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `sign-off failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
