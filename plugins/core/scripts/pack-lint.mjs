#!/usr/bin/env node
/**
 * Lints a sign-off's resolutions pack before the resolutions pass reads it, so a pack that lost a
 * finding, miscounted, or cites a red that was never recorded goes back before any judging starts.
 *
 *   node pack-lint.mjs <pack.md> [--issue <file>] [--final] [--no-log] [--replace-copy]
 *
 * The pack holds two tables. **Sources**, `| agent | transcript | findings |`, has one row per
 * agent whose findings the pack carries, with its transcript and either the count of findings it
 * returned or, for a mutant triager, `survivors <path>`, its survivors file, or for the test
 * weakening check, `weakened <path>`, the findings file test-weakening.mjs wrote, with its saved
 * output in the transcript column. A re-run is a source
 * of its own, named with its label (`code-reviewer-2`), so two sources never share a name. A judging agent's is named as its
 * brief was saved, `<agent>` or `<agent>-<label>`, so `transcript.mjs check --pack` finds its brief. **Resolutions**,
 * `| id | agent | finding | remedy | resolution | class | step |`, has one row per finding and
 * remedy; a finding split into several remedies shares its id up to a dot (`CR-2.a`, `CR-2.b`).
 * Its class and step come from finding-classes.mjs's fixed lists: what the fix changed, and the
 * earliest implementation step that could have caught it.
 *
 * It fails when a transcript is missing, an agent's finding count or a survivors file's line
 * count doesn't match its rows, a row cites an agent no source lists, a row names two remedies, a
 * row has no resolution or a class or step off its list, or a FIXED cell doesn't read `FIXED: <test> — red <log path>` with a log
 * that exists, as the red-proof recorder prints it. A design reviewer's finding may instead be
 * fixed by a refactor, which keeps behaviour and so has no red: `REFACTORED: <commit> — check <log
 * path>`, the commit holding it and the saved run of the touched tests passing after it. Any other
 * agent's REFACTORED cell fails. A test weakening finding is restored, `RESTORED: <commit> — rerun
 * <log path>`, citing a labelled re-run of the check (`test-weakening-<n>.log`) whose findings file
 * no longer lists the test, or justified by the acceptance criterion that changed the behaviour
 * the test pinned, `JUSTIFIED: "<the criterion, quoted from the issue>" — <why>`, the quote found
 * in the issue's text [--issue] gives; any other cell fails, and so does a test the findings file
 * lists that no row's finding names. Paths are relative to where it runs.
 *
 * Evidence has to prove something, not only exist. A FIXED or MET cell's log ends with the line
 * red-proof writes for a red alone, `red: <test>`, naming the cell's own test, and is one red-proof wrote
 * (red-log.mjs), as it left it, not one written by hand. The Sources hold the
 * test weakening check, the adversary and the acceptance ledger, which every sign-off runs, and the
 * judge of each gate the branch's plan selected (sign-off-state.mjs); an agent that found nothing is a source with 0. A
 * REFACTORED or RESTORED commit is one the branch holds, and a REFACTORED one rewrote no assertion,
 * nor changed the line of one that can't be read (assertion-edits.mjs). With `--final`, as the sign-off's close runs it, no claim is open: a CLAIM cell
 * reads `CLAIM: <the claim> — EX-<issue>.<n>: <the charter>`, as verify registered it, passed
 * everywhere it was driven, on the code that ships.
 *
 * A decision the sign-off took itself (ADR 0060) ends its cell with the entry that logs it, ` — D-<n>`, or
 * with the standing answer that settled it, ` — standing "<the user's words>"`; what comes before is
 * a cell as above, or `DECIDED: <the option>` when nothing was fixed. The entry is in the feature's decisions
 * file, whole, with a commit this branch made (decisions.mjs), and a standing answer stands
 * in the default branch's list, which the branch itself leaves alone, and is listed in that file too. With
 * `--final` the file was published as it stands. Outside a repo the file is `decisions.md` beside the pack. `RULED: "<the
 * user's words>" — <what was done>` is the user's alone, its quote found in the issue. It ends ` — D-<n>` where it
 * settles a decision already published, whose entry then holds those words as the user's answer. The author never
 * eases its own tests: a weakened test takes neither ending, and no criterion marked `(decided by the
 * agent, D-<n>)` justifies it.
 *
 * A finding left to an issue reads `DEFERRED: <issue> — <what is left to it>`, the issue as `#n`, `owner/repo#n`, its URL
 * or, on a local tracker, the path of its file, which exists. Words such as "a
 * follow-up" in any other cell are not linted: the resolutions pass reads those.
 *
 * A third table, **Ledger**, `| ledger | id | red |`, holds the acceptance ledger's MET (test) rows
 * (ADR 0049). For each source whose agent is an acceptance ledger (`acceptance-ledger`,
 * `acceptance-ledger-2`), the lint reads the report from its transcript, and every row it marks
 * `MET (test: <name>)` needs one Ledger row: `MET: <name> — red <log path>` as `red-proof.mjs
 * --ledger` prints it, with a log that exists, or `MISSING → <id>` when its test stayed green under
 * its mutation, citing the Resolutions row of that ledger the row became, or `LEDGER → <ledger>` when
 * red-proof found the row the ledger's error and a later ledger the Sources list re-ran it. Without
 * `--final` it may also name the next ledger, still to run, as the second round's does beside the first resolutions pass. Each
 * Resolutions row a MISSING row became counts among the ledger's findings. A Ledger row for any
 * other row, a ledger source with no report, or a report fault (a MET in none of the ledger's
 * forms, an id two rows share, a mutation that won't read or names no MET (test) row) no later
 * ledger replaced, fails.
 *
 * Each **resolutions pass** is a source too, by its brief's name (`resolutions`, `resolutions-2`), with the number of rows
 * it rejected, read from its transcript (resolutions-report.mjs), as its findings; those rows keep the agent that found
 * them. With `--final`, every pass briefed since the sign-off's plan is listed, by the event log, one at least, but for a
 * small change with nothing fixed, decided or dismissed. Once a pass ran, each row has a verdict from one, also a row
 * added after it, and so has each Ledger row that cites a red, unless a later ledger judged it again. And no row's latest verdict is a rejection, whatever its cell
 * says now: a later pass has to uphold it. A verdict on `CR-2` is one on `CR-2.a` too, and a rejected Ledger row is
 * answered by a later ledger that judged its criterion again, however that ledger split it.
 *
 * A clean lint logs a `findings` event to the issue's workflow event log (events.mjs): each row's
 * id, agent, class, step and outcome (fixed, refactored, restored, justified, claim, ruled, decided, deferred, or other for any
 * other cell: a dismissal, or a change no red pins), and for a survivor or a weakened test its
 * subject, a digest every later run's row of the same one shares,
 * never its text, so rework is counted across issues from what the sign-off already runs.
 * `--no-log` lints without logging, as the conformance check does, since the sign-off logged them.
 *
 * With `--final` a clean lint of a running sign-off also prints each source file changed since the last code review (unreviewed.mjs),
 * and one given the issue each criterion the user marked low. A decision may file a finding on those alone, and never a behaviour the ledger calls MISSING.
 *
 * In a running sign-off each lint first copies the pack and the issue's text into the git dir (pack-copy.mjs), a failing
 * one too, and `--no-log` copies nothing. A pack with fewer rows than its copy leaves the copy alone, unless `--replace-copy`.
 * A pack that is gone is answered with where its copy is.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { assertionEdits } from './assertion-edits.mjs'
import { branchOf } from './branch.mjs'
import { ANSWER, APPLIED, appliedAnswers, decisionProblems, decisionsFile, filedOnLow, misnamed, OUTCOME, publishedAt, publishedState, readDecisions, runningSince, sameWords, STANDING, standingAnswers, unmetIn } from './decisions.mjs'
import { LOGGED, RESOLUTIONS, ruledAnswers, ruling } from './rulings.mjs'
import { criterionOf, ledgerReport, mutationsOf, testRows, verdictIds } from './ledger-report.mjs'
import { cells, Stop, tableUnder } from './markdown-table.mjs'
import { isRecorded } from './red-log.mjs'
import { copyPack, whereCopied } from './pack-copy.mjs'
import { briefedAs, misnamedSource } from './rendered-briefs.mjs'
import { openRejections, verdictsIn, withoutVerdict } from './resolutions-report.mjs'
import { CLASSES, STEPS } from './finding-classes.mjs'
import { eventsFile, logEvent, readEvents } from './events.mjs'
import { lastCheck, lastPlan, unauditedCarries } from './sign-off-state.mjs'
import { unreviewed } from './unreviewed.mjs'
import { issueAt } from './session-ledger.mjs'
import { exploredCharters, staleKeys, walkedKeys } from './verify-result.mjs'
import { criteriaById, judgedRows, ofLevel } from './criterion-levels.mjs'
import { agentsOwnIn, byIssue, criteriaIn, flat, forged, straight, trusted } from './issue-text.mjs'

export { cells, RESOLUTIONS, Stop, tableUnder }

const SCRIPT = fileURLToPath(import.meta.url)
const FIXED = /^FIXED: (.+?) — red (\S+)$/
const REFACTORED = /^REFACTORED: ([0-9a-f]{7,40}) — check (\S+)$/
const MET = /^MET: (.+?) — red (\S+)$/
const DEMOTED = /^MISSING → (\S+)$/
export const SUPERSEDED = /^LEDGER → (\S+)$/
const LEDGER = 'acceptance-ledger'
/** Which run of the acceptance ledger [agent] is: 1 for the first, 2 for `acceptance-ledger-2`, NaN for any other agent. */
const ledgerRun = (agent) => (agent === LEDGER ? 1 : Number(new RegExp(`^${LEDGER}-(\\d+)$`).exec(agent)?.[1] ?? Number.NaN))
const RESTORED = /^RESTORED: ([0-9a-f]{7,40}) — rerun (\S+)$/
const CLAIM = /^CLAIM: .+ — EX-(\d+)\.(\d+): (explore .+)$/i
/** A finding left to a filed issue, by its number, its repo and number, its URL or a comment's, or, first in the match, its file on a local tracker. */
const DEFERRED = /^DEFERRED: (?:(?:[\w.-]+\/[\w.-]+)?#\d+|https?:\/\/\S+\/issues\/\d+(?:#issuecomment-\d+)?|(\.scratch\/[^\s/]+\/issues\/\d+-[^\s/]+\.md))(?:\s|$)/
const JUSTIFIED = /^JUSTIFIED: "([^"]+)" — \S/
/** How a cell ends that a standing answer settled. */
const STANDS = / — standing "([^"]+)"$/
/** A resolutions pass, by its agent and the label it was rendered under. */
const PASS = /^resolutions(?:-.+)?$/
const RERUN = /(?:^|\/)test-weakening-\d+\.log$/
/** The source test-weakening.mjs's findings file is, its re-runs under their labels. */
const WEAKENING = /^test-weakening(?:-\d+)?$/
/** The source that is no judging agent's, so no brief was rendered for it: the weakening check's findings. */
export const UNBRIEFED = /^test-weakening(?:-\d+)?$/
export const DESIGN = 'design-reviewer'
/** The sources every sign-off's pack holds, whatever gates it selects. */
const ALWAYS = ['test-weakening', 'adversary', LEDGER]
/** The judge each gate of the judging message launches, whose source the pack holds when the plan selected the gate. */
export const GATE_JUDGES = { 'code-review': 'code-reviewer', 'design-review': DESIGN, security: 'security-reviewer', 'check-adrs': 'check-adrs', language: 'language-judge', verify: 'verify-walker' }
/** What a resolution cell did with its finding, by the word it starts with. */
const OUTCOMES = { FIXED: 'fixed', REFACTORED: 'refactored', RESTORED: 'restored', JUSTIFIED: 'justified', CLAIM: 'claim', RULED: 'ruled', DECIDED: 'decided', DEFERRED: 'deferred' }
/** The outcomes that leave a finding neither fixed, decided nor dismissed, so a small change with only these runs no resolutions pass. */
export const NOT_RESOLVED = ['justified', 'claim']
/** A remedy cell that names a second remedy: a semicolon, a plus, or "and" or "or" before a second verb. */
const TWO_REMEDIES = /;|\s\+\s|\b(?:and|or)\s+(?:also\s+)?(?:add|fix|rename|remove|write|extract|change|move|delete|update|test|split|drop|call)\b/i

/** The rows of a pack's Ledger table, none when it has no such section. */
export const ledgerRowsOf = (markdown) => (/^#{1,6}\s+Ledger\s*$/im.test(markdown) ? tableUnder(markdown, 'Ledger', ['ledger', 'id', 'red']) : [])

async function main(args, projectDir) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { issue: { type: 'string' }, final: { type: 'boolean' }, 'no-log': { type: 'boolean' }, 'replace-copy': { type: 'boolean' } } })
  const [path] = positionals
  if (!path) throw new Stop('usage: pack-lint.mjs <pack.md> [--issue <file>] [--final] [--no-log] [--replace-copy]')
  // Before the issue: a restart that cleared one cleared both, and this says where the two are.
  if (!existsSync(resolve(projectDir, path))) throw new Stop(`no pack at ${path}${whereCopied(projectDir, path)}`)
  const uncopied = values['no-log'] ? null : copyPack(projectDir, { pack: path, issue: values.issue, replace: values['replace-copy'] })
  if (uncopied) process.stderr.write(`${uncopied}\n`)
  if (values.issue && !existsSync(resolve(projectDir, values.issue))) throw new Stop(`no issue at ${values.issue}.`)
  const issueText = values.issue && readFileSync(resolve(projectDir, values.issue), 'utf8').replaceAll('\r\n', '\n')
  // Words are quoted from what someone who can write to the repo wrote.
  const { text: ownText, stranger } = trusted(issueText ?? '')
  const issue = issueText && flat(ownText)
  const unquoted = stranger ? `${values.issue}, up to its first comment by someone who can't write to the repo (${stranger}),` : values.issue
  const agentsOwn = agentsOwnIn(ownText)
  const markdown = readFileSync(resolve(projectDir, path), 'utf8')
  const sources = tableUnder(markdown, 'Sources', ['agent', 'transcript', 'findings'])
  // A class or step copied from the reference keeps its backticks; the word is what counts.
  const rows = tableUnder(markdown, 'Resolutions', RESOLUTIONS).map((row) => ({ ...row, class: unquote(row.class), step: unquote(row.step) }))
  const ledgerRows = ledgerRowsOf(markdown)
  const exists = (file) => existsSync(resolve(projectDir, file))
  const redFault = (log, test) => faultOf(resolve(projectDir, log), test)
  const problems = []
  // Each ledger's report, read once: the findings count and the Ledger table both need it.
  const reports = new Map(sources.filter(({ agent, transcript }) => agent.startsWith(LEDGER) && exists(transcript)).map(({ agent, transcript }) => [agent, ledgerReport(resolve(projectDir, transcript), { saved: false })]))

  const passes = sources.filter(({ agent }) => PASS.test(agent)).map(({ agent, transcript }) => ({ agent, transcript, verdicts: verdictsIn(resolve(projectDir, transcript)) }))

  const named = new Set()
  const listed = new Map()
  for (const { agent, transcript, findings } of sources) {
    if (named.has(agent)) problems.push(`${agent}: two sources name this agent. A re-run's row names it with its label, ${agent}-2, ${agent}-3 and on.`)
    named.add(agent)
    if (!UNBRIEFED.test(agent) && !briefedAs(agent)) problems.push(misnamedSource(agent))
    if (!exists(transcript)) problems.push(`${agent}: no transcript at ${transcript}.`)
    const mine = rows.filter((row) => row.agent === agent)
    const survivors = /^survivors\s+(\S+)$/.exec(findings)?.[1]
    const weakened = /^weakened\s+(\S+)$/.exec(findings)?.[1]
    if (weakened) {
      if (!exists(weakened)) problems.push(`${agent}: no findings file at ${weakened}.`)
      else {
        const tests = weakenedTests(resolve(projectDir, weakened))
        const about = rowsAbout(tests, mine)
        const restored = (test) => mine.some(({ id, resolution }) => id === about.get(test) && RESTORED.test(resolution))
        // What a re-run may still list beside each: the other rows' tests, less a restored one nothing tells from it.
        for (const [test, id] of about) listed.set(id, { test, others: tests.filter((other) => other !== test && !(sameTest(other, test) && restored(other))) })
        if (tests.length !== mine.length) problems.push(`${agent}: ${weakened} has ${count(tests.length, 'weakened test')}, and the pack rows ${mine.length}.`)
        for (const test of tests) if (!about.has(test)) problems.push(`${agent}: no row names ${test.name}${tests.some((other) => other !== test && other.name === test.name) ? ` of ${test.file}` : ''}, which ${weakened} lists.`)
      }
    } else if (survivors) {
      if (!exists(survivors)) problems.push(`${agent}: no survivors file at ${survivors}.`)
      else {
        const lines = readFileSync(resolve(projectDir, survivors), 'utf8').split('\n').filter(Boolean).length
        if (lines !== mine.length) problems.push(`${agent}: ${survivors} has ${count(lines, 'survivor')}, and the pack rows ${mine.length}.`)
      }
    } else if (PASS.test(agent) && /^\d+$/.test(findings)) problems.push(...miscounted(passes.find((pass) => pass.agent === agent), Number(findings)))
    else if (/^\d+$/.test(findings)) {
      const ids = [...new Set(mine.map((row) => row.id.split('.')[0]))]
      // A MET (test) row its red-proof turned MISSING is the ledger's finding too.
      // Counted by the Resolutions rows they became, so two rows resolved as one count once.
      const report = reports.get(agent)
      const testIds = new Set(report ? testRows(report).rows.map(({ id }) => id) : [])
      const demoted = new Set(ledgerRows.filter((row) => row.ledger === agent && testIds.has(row.id)).flatMap((row) => DEMOTED.exec(row.red)?.[1] ?? [])).size
      const returned = `${count(Number(findings), 'finding')}${demoted ? ` and ${count(demoted, 'MET (test) row')} its red-proof turned MISSING` : ''}`
      if (ids.length !== Number(findings) + demoted) problems.push(`${agent}: returned ${returned}, and the pack rows ${ids.length}${ids.length ? ` (${ids.join(', ')})` : ''}.`)
    } else problems.push(`${agent}: findings reads "${findings}"; it is a count, survivors <path> for a mutant triager, or weakened <path> for test-weakening.mjs.`)
  }
  for (const [agent, report] of reports) {
    const transcript = sources.find((source) => source.agent === agent).transcript
    const later = sources.map((source) => source.agent).filter((other) => ledgerRun(other) > ledgerRun(agent))
    problems.push(...ledgerProblems(agent, transcript, report, { ledgerRows, rows, exists, redFault, later, final: values.final }))
  }
  const agents = new Set(sources.map(({ agent }) => agent))
  problems.push(...missingJudges(projectDir, agents))
  const inRepo = git(projectDir, 'rev-parse', '--git-dir').status === 0
  const base = inRepo && baseOf(projectDir)
  /** What is wrong with the [sha] the [form] cell of [id] cites, or null; outside a repo there is nothing to look it up in. */
  const lostCommit = (id, form, sha) => (!inRepo || onBranch(projectDir, sha, base) ? null : `${id}: the ${form} cell cites commit ${sha}, which is not one this branch made. Cite the commit that holds the change now, as a rebase or a squash gives it a new one.`)
  const logPath = decisionsFile(projectDir) ?? join(dirname(resolve(projectDir, path)), 'decisions.md')
  const decisions = readDecisions(logPath) ?? []
  const published = publishedState(logPath).entries
  const since = inRepo ? runningSince(projectDir) : null
  const applied = appliedAnswers(logPath)
  problems.push(...misnamed(logPath).map((line) => `${logPath}: "${line}" is no entry's heading, which reads "## D-<n>: <the question>".`), ...decisionProblems(decisions, published, since, issueText ? ruledAnswers(rows, issueText) : undefined))
  if (base && changesStanding(projectDir, base)) problems.push(`${STANDING}: this branch changes it, and a merge would make that the user's standing answer. Take it out; a change to it goes in on its own, when the user asks for it.`)
  let standing
  const cited = new Set()
  const seen = new Set()
  for (const { id, agent, finding, remedy, resolution: written, class: kind, step } of rows) {
    const cell = STANDS.test(straight(written)) ? straight(written).replaceAll('\\|', '|') : written
    const logged = LOGGED.exec(cell)?.[1]
    const stands = STANDS.exec(cell)?.[1]
    const resolution = cell.replace(LOGGED, '').replace(STANDS, '')
    if ((logged || stands) && WEAKENING.test(agent)) problems.push(`${id}: a weakened test is no decision of the sign-off's. Restore it, or justify it by a criterion the user gave.`)
    if (logged) {
      cited.add(logged)
      const entry = decisions.find((each) => each.id === logged)
      const commit = entry?.fields.Commit
      if (/^RULED\b/.test(resolution)) problems.push(...unsettled(id, logged, { entry, published, logPath, words: ruling(resolution), write: `decisions.mjs write --pack ${path} --issue ${values.issue ?? '<file>'}` }))
      else if (!entry) problems.push(`${id}: cites ${logged}, which ${logPath} doesn't hold. Log the decision there, so the user can review it.`)
      else if (commit === 'none' && /^(?:FIXED|REFACTORED)\b/.test(resolution)) problems.push(`${id}: ${logged} says it changed nothing, and the cell says it was fixed. Give the decision the commit that holds the fix.`)
      else if (/^[0-9a-f]{7,40}$/.test(commit)) {
        const lost = lostCommit(id, logged, commit)
        if (lost) problems.push(lost)
      }
    }
    if (stands && !(standing ??= standingOf(projectDir, base, inRepo)).includes(stands)) problems.push(`${id}: cites a standing answer "${stands}", which ${STANDING} doesn't hold on the default branch. Only the user gives one; log this as a decision instead, ending " — D-<n>".`)
    else if (stands && !applied.some((each) => each.id === id && each.answer === stands)) problems.push(`${id}: settled by a standing answer that the decisions file doesn't list, so the user can't see where theirs was used. Add "- ${id}: \"${stands}\" — <what was done>" under "## ${APPLIED}" with decisions.mjs write, which keeps it in ${logPath}.`)
    if (seen.has(id)) problems.push(`${id}: two rows share this id.`)
    seen.add(id)
    if (!agents.has(agent)) problems.push(`${id}: cites ${agent}, which no source lists.`)
    if (!Object.hasOwn(CLASSES, kind)) problems.push(`${id}: the class reads "${kind}"; it is one of ${Object.keys(CLASSES).join(', ')}.`)
    if (!Object.hasOwn(STEPS, step)) problems.push(`${id}: the step reads "${step}"; it is one of ${Object.keys(STEPS).join(', ')}.`)
    if (TWO_REMEDIES.test(remedy)) problems.push(`${id}: the remedy names two remedies ("${remedy}"). Split it into one row per remedy.`)
    if (!resolution) problems.push(`${id}: no resolution. Every finding is fixed or carries a reason it isn't.`)
    else if (WEAKENING.test(agent)) {
      const restored = RESTORED.exec(resolution)
      const justified = JUSTIFIED.exec(straight(resolution).replaceAll('\\|', '|'))
      if (restored) {
        const [, sha, log] = restored
        const lost = lostCommit(id, 'RESTORED', sha)
        if (lost) problems.push(lost)
        const rerun = log.replace(/\.log$/, '.tsv')
        if (!exists(log)) problems.push(`${id}: the RESTORED cell cites ${log}, which does not exist.`)
        else if (!RERUN.test(log)) problems.push(`${id}: the RESTORED cell cites ${log}, which is not a labelled re-run, test-weakening-<n>.log.`)
        else if (!exists(rerun)) problems.push(`${id}: the re-run at ${log} has no findings file beside it, ${rerun}.`)
        else for (const test of stillListed(weakenedTests(resolve(projectDir, rerun)), finding, listed.get(id))) problems.push(`${id}: the re-run at ${log} still lists ${test.name}.`)
      } else if (!justified) problems.push(`${id}: a test weakening finding is restored, "RESTORED: <commit> — rerun <log path>", or justified by the criterion that changed the behaviour, "JUSTIFIED: \"<the criterion, quoted from the issue>\" — <why>", not "${resolution}".`)
      else if (!issue) problems.push(`${id}: a JUSTIFIED cell is checked against the issue's text; lint with --issue <file>.`)
      else if (agentsOwn(justified[1])) problems.push(`${id}: the JUSTIFIED cell quotes a criterion the agent wrote itself, and the author never eases its own tests. Restore the test, or have the user give the criterion.`)
      else if (!issue.includes(flat(justified[1]))) problems.push(`${id}: the JUSTIFIED cell quotes "${justified[1]}", which ${unquoted} does not state.`)
    } else if (/^FIXED\b/.test(resolution)) {
      const fixed = FIXED.exec(resolution)
      if (!fixed) problems.push(`${id}: a FIXED cell reads "FIXED: <test> — red <log path>", not "${resolution}".`)
      else if (!exists(fixed[2])) problems.push(`${id}: the FIXED cell cites ${fixed[2]}, which does not exist.`)
      else if (redFault(fixed[2], fixed[1])) problems.push(`${id}: the FIXED cell cites ${fixed[2]}, ${redFault(fixed[2], fixed[1])}`)
    } else if (/^REFACTORED\b/.test(resolution)) {
      const refactored = REFACTORED.exec(resolution)
      if (!agent.startsWith(DESIGN)) problems.push(`${id}: only a design finding is fixed by a refactor; a ${agent} finding is FIXED with a recorded red.`)
      else if (!refactored) problems.push(`${id}: a REFACTORED cell reads "REFACTORED: <commit> — check <log path>", not "${resolution}".`)
      else {
        const [, sha, log] = refactored
        if (!exists(log)) problems.push(`${id}: the REFACTORED cell cites ${log}, which does not exist.`)
        const lost = lostCommit(id, 'REFACTORED', sha)
        if (lost) problems.push(lost)
        else if (inRepo) {
          const { edits, unread } = assertionEdits(projectDir, sha)
          for (const { file, before, after } of edits) problems.push(`${id}: the refactor ${sha} rewrites an assertion in ${file}, from ${before} to ${after}. A refactor keeps behaviour, so its tests expect what they did: put the assertion back, or fix the finding red-first and cite it as FIXED. An assertion that belongs to another change goes in a commit of its own.`)
          for (const { file, line, side } of unread) problems.push(`${id}: the refactor ${sha} changes the line of an assertion whose end can't be found, ${file}:${line}${side === 'removed' ? ' as it was before the commit' : ''}, so nothing shows that it expects what it did. A bracket, quote or backtick on it or above it has no partner this lint can read. Leave that line out of the refactor, or first, in a commit of its own, write what it trips on another way, such as in a constant.`)
        }
      }
    } else if (/^RULED\b/.test(resolution)) {
      const ruled = ruling(resolution)
      if (!ruled) problems.push(`${id}: a RULED cell reads "RULED: \"<the user's words>\" — <what was done>", not "${resolution}". What the sign-off decided itself is DECIDED, ending " — D-<n>".`)
      else if (!issue) problems.push(`${id}: a RULED cell is checked against the issue's text; lint with --issue <file>.`)
      else if (agentsOwn(ruled)) problems.push(`${id}: the RULED cell quotes a criterion the agent wrote itself, which is no ruling of the user's. Log it as a decision.`)
      else if (!issue.includes(flat(ruled))) problems.push(`${id}: the RULED cell quotes "${ruled}", which ${unquoted} does not state. Record the user's words on the issue, or, if they gave none, log it as a decision.`)
    } else if (/^DECIDED\b/.test(resolution)) {
      if (!/^DECIDED: \S/.test(resolution) || !(logged || stands)) problems.push(`${id}: a DECIDED cell reads "DECIDED: <the option> — D-<n>", or ends with the standing answer that settled it, " — standing \"<the user's words>\"", not "${cell}".`)
    } else if (/^DEFERRED\b/.test(resolution)) {
      const deferred = DEFERRED.exec(resolution)
      if (!deferred || (deferred[1] && !exists(deferred[1]))) problems.push(`${id}: a DEFERRED cell names the filed issue that owns the finding, "DEFERRED: <issue> — <what is left to it>", the issue as #n, owner/repo#n, its URL or, on a local tracker, the path of its file, not "${resolution}". File one, or cite the one there is: a deferral nobody filed is lost.`)
    } else if (values.final && /^CLAIM\b/.test(resolution)) {
      const open = openClaim(projectDir, resolution)
      if (open) problems.push(`${id}: ${open}`)
    }
  }
  for (const { id } of decisions) if (!cited.has(id) && !(published[id] && (since === null || Date.parse(published[id].at) < since))) problems.push(`${id}: ${logPath} logs this decision, and no row of the pack cites it. End the cell of the finding it settled with " — ${id}".`)
  if (values.final) problems.push(...unjudgedRows(projectDir, passes, { rows, ledgerRows, reports, since }))
  if (values.final) problems.push(...unprovenVerdicts(projectDir, rows, issueText))
  const unmet = values.final ? unmetIn(decisions) : []
  const asked = issueText ? criteriaById(projectDir, issueText, values.issue) : new Map()
  const low = ofLevel(asked, 'low')
  // An earlier sign-off of the feature may have filed its findings in an issue of its own.
  const filed = filedOnLow(decisions)
  const now = filed.filter(({ id }) => !(published[id] && (since === null || Date.parse(published[id].at) < since)))
  problems.push(...misfiled(now, new Set(low.map(([id]) => id)), Boolean(issueText)), ...undelivered(now, { asked, reports, rows }))
  if (!issueText) problems.push(...[...new Set(unmet.map(({ id }) => id))].map((id) => `${id}: the criteria it leaves unmet are checked against the issue's text; lint with --issue <file>.`))
  else for (const { criterion, id } of unmet) if (!asked.has(criterion)) problems.push(`${id}: leaves ${criterion} unmet, which is no criterion of ${values.issue}. ${asked.size ? `They are ${[...asked.keys()].join(', ')}.` : 'None can be read there: save the text of each issue the branch names, each with a line "number:<tab><n>" above its body, as gh prints it.'}`)
  if (values.final && (decisions.length || applied.length) && !publishedAt(logPath)) problems.push(`${logPath}: not published as it stands, so the user can't review it. Run decisions.mjs publish, and link the issue from the PR.`)
  if (!problems.length) {
    if (!values['no-log']) {
      const subjects = subjectsOf(sources, rows, (file) => resolve(projectDir, file))
      logEvent('findings', { rows: rows.map(({ id, agent, resolution, class: kind, step }) => ({ id, agent, class: kind, step, outcome: outcomeOf(resolution), ...(subjects.has(id) && { subject: subjects.get(id) }) })) }, { by: 'pack-lint', cwd: projectDir })
    }
    process.stdout.write(`pack lint: ${count(rows.length, 'row')} from ${count(sources.length, 'source')}, clean.\n`)
    const unread = values.final && base ? await unreviewed(projectDir) : null
    if (unread) process.stdout.write(`changed since the last code review, for the report and the PR to name: ${unread.source.join(', ') || 'none'}\n`)
    if (unmet.length) process.stdout.write(`left unmet, for the PR to say, each by its id:\n${unmet.map(({ criterion, id, leftTo }) => `- ${criterion}: ${asked.get(criterion).words} (${id}, left to ${leftTo})`).join('\n')}\n`)
    if (values.final && low.length) process.stdout.write(`marked low, for the report and the PR to list, each by its id:\n${low.map(([id, { words }]) => [`- ${id}: ${words}`, ...lacking(id, { asked, reports, filed, rows })].join('\n  ')).join('\n')}\n`)
    return
  }
  process.stdout.write(`pack lint: ${count(problems.length, 'problem')}. Fix the pack before the resolutions pass reads it.\n${problems.map((problem) => `- ${problem}`).join('\n')}\n`)
  process.exitCode = 1
}

/** What is wrong with the decisions that [filed] a finding on criteria marked [low], the issue being [read] or not. */
function misfiled(filed, low, read) {
  if (!filed.length) return []
  if (!read) return [`${filed.map(({ id }) => id).join(', ')}: the low criteria it names are checked against the issue's text; lint with --issue <file>.`]
  const problems = filed.flatMap(({ id, criteria }) => {
    const other = criteria.filter((each) => !low.has(each))
    return other.length ? [`${id}: files its finding on ${other.join(', ')}, which the user didn't mark low. Fix it, or name the low criteria it is about.`] : []
  })
  const issues = [...new Set(filed.map(({ leftTo }) => leftTo))]
  if (issues.length > 1) problems.push(`${filed.map(({ id }) => id).join(', ')}: file findings on low criteria in ${issues.join(' and ')}. All of one sign-off's go in one issue, so the user reads them together.`)
  return problems
}

/**
 * The decisions that [filed] a finding of an acceptance ledger's on a behaviour its report calls MISSING: the rows the finding names, or,
 * where it names none, those of the low criteria it was filed on. A row whose test proved nothing reads MET there, so it is none of these.
 */
function undelivered(filed, { asked, reports, rows }) {
  return filed.flatMap(({ id, criteria }) =>
    rows.filter(({ agent, resolution }) => reports.get(agent) && LOGGED.exec(resolution)?.[1] === id).flatMap((row) => {
      const judged = judgedRows(reports.get(row.agent), asked)
      const named = judged.filter((each) => new RegExp(String.raw`(?<![\w-])${each.id.replace('.', '\\.')}(?!\w|\.\w)`).test(row.finding))
      const missing = (named.length ? named : judged.filter(({ criterion }) => criteria.includes(criterion))).filter(({ verdict }) => /^\W*missing\b/i.test(verdict))
      return missing.length ? [`${id}: files ${row.id}, and the ledger calls ${missing.map((each) => each.id).join(' and ')} MISSING. What nothing delivers is built, whatever its level, and a criterion no test pins gets its one test. Fix it, and take the decision out with decisions.mjs drop ${id}.${named.length ? '' : ' If the finding is of another row, name that row\'s id in it.'}`] : []
    })
  )
}

/** What the close says beside the low criterion [id], of those [asked]: its behaviours with no test, by the last ledger that judged it, and the findings [filed] on it. */
function lacking(id, { asked, reports, filed, rows }) {
  const judged = [...reports.values()].filter(Boolean).map((report) => judgedRows(report, asked).filter(({ criterion }) => criterion === id)).findLast((mine) => mine.length) ?? []
  const untested = judged.flatMap(({ words, verdict }) => {
    const how = /^\**MET \(((?:unpinned|probe): .+)\)\**$/.exec(verdict)?.[1]
    return how ? [`"${unquote(words).replace(/^"(.*)"$/, '$1')}" (${how})`] : []
  })
  const decided = filed.filter(({ criteria }) => criteria.includes(id))
  const findings = decided.flatMap((each) => rows.filter(({ resolution }) => LOGGED.exec(resolution)?.[1] === each.id).map((row) => row.id))
  return [
    ...(untested.length ? [`no test: ${untested.join(', ')}`] : []),
    ...(decided.length ? [`filed, not fixed: ${(findings.length ? findings : decided.map((each) => each.id)).join(' and ')}, to ${[...new Set(decided.map(({ leftTo }) => leftTo))].join(' and ')}`] : []),
  ]
}

/** What keeps the ruling [words] of row [id] from settling the decision [logged]: one the user was never shown, or an [entry] that doesn't hold them as their answer, which [write] puts there. */
function unsettled(id, logged, { entry, published, logPath, words, write }) {
  if (!entry) return [`${id}: rules on ${logged}, which ${logPath} doesn't hold. Name the published decision the ruling settles, or end the cell with what was done.`]
  if (!published[logged]) return [`${id}: rules on ${logged}, which was never published, so there is no decision for the user to overturn. Take the entry out with decisions.mjs drop ${logged}, and end the cell with what was done.`]
  if (!words || sameWords(entry.fields[ANSWER], words)) return []
  return [`${id}: rules on ${logged}, and that entry doesn't hold these words as the user's answer. Give it "- **${ANSWER}:** \"${words}\"" and "- **${OUTCOME}:** kept", or overturned when they ask for any change to it, with ${write}, then publish it with the same two options.`]
}

const outcomeOf = (resolution) => OUTCOMES[/^[A-Z]+\b/.exec(resolution)?.[0]] ?? (LOGGED.test(resolution) ? 'decided' : 'other')

/** What is wrong with a resolutions source that counts [findings]: the rows its pass rejected, which keep the agent that found them. */
function miscounted({ agent, transcript, verdicts }, findings) {
  if (verdicts === null) return [`${agent}: ${transcript} holds no hand-back, so nothing shows what the pass rejected. Launch it again under the label it had.`]
  const rejected = [...new Set((verdicts ?? []).filter(({ upheld }) => !upheld).map(({ id }) => id))]
  if (!verdicts || rejected.length === findings) return []
  return [`${agent}: the pass rejected ${count(rejected.length, 'row')}${rejected.length ? ` (${rejected.join(', ')})` : ''}, and its source counts ${findings}. Give the count its transcript holds.`]
}

/**
 * What the resolutions [passes] leave unjudged at the close: a pass briefed since this sign-off's plan, by the event log, that
 * no source lists ([since] is when that was planned, null when none runs), no pass at all where one is owed, a row no pass gave a verdict on, and a row whose latest
 * verdict is a rejection, both of the Ledger too: one there that became a finding is judged as that finding. The cell can't answer one, a ruling included, since only that pass judges whether it does.
 */
function unjudgedRows(projectDir, passes, { rows, ledgerRows, reports, since }) {
  const at = since === null ? null : issueAt(projectDir)
  const events = at ? readEvents(eventsFile(at.common, at.issues[0])).filter(({ branch }) => branch === at.branch) : []
  const run = events.slice(events.findLastIndex(({ type }) => type === 'sign-off-done') + 1)
  const briefed = [...new Set(run.slice(run.findIndex(({ type }) => type === 'sign-off-plan')).filter(({ type, agent }) => type === 'brief' && agent === 'resolutions').map(({ name }) => name))]
  const problems = briefed
    .filter((name) => !passes.some(({ agent }) => agent === name))
    .map((name) => `${name}: its brief was rendered in this sign-off, and no source lists it. List the pass with its transcript and the number of rows it rejected; launch it if it never ran.`)
  const small = lastPlan(projectDir)?.size === 'small'
  const owed = !small || rows.some(({ resolution }) => !NOT_RESOLVED.includes(outcomeOf(resolution)))
  if (!passes.length && !briefed.length && owed) problems.push(`resolutions: no source, and ${small ? 'a small sign-off runs it once a finding was fixed, decided or dismissed' : 'every sign-off runs it'}. Launch it if it never ran, and list it with the number of rows it rejected.`)
  // In the order they were given: a transcript without times keeps the pack's.
  const verdicts = passes.flatMap((pass) => pass.verdicts ?? []).sort((a, b) => a.at - b.at || 0)
  const judgedBy = [...reports].filter(([, report]) => report).map(([agent, report]) => ({ agent, ids: verdictIds(report) }))
  // A fresh ledger may split a criterion otherwise, so AC-1 answers AC-1.b and the reverse: it judged the criterion whole, and its own rows are held to their reds.
  const replaced = (agent, id) => judgedBy.some((later) => ledgerRun(later.agent) > ledgerRun(agent) && later.ids.some((each) => criterionOf(each) === criterionOf(id)))
  const ledger = [...judgedBy.flatMap(({ agent, ids }) => ids.map((id) => ({ agent, id }))), ...ledgerRows.map(({ ledger: agent, id }) => ({ agent, id }))]
  const judged = [...rows.map(({ id }) => ({ id })), ...ledger.map(({ agent, id }) => ({ id: `${agent} ${id}`, answered: replaced(agent, id) }))]
  const proven = ledgerRows.filter(({ ledger: agent, id, red }) => MET.test(red) && !replaced(agent, id)).map(({ ledger: agent, id }) => ({ id: `${agent} ${id}` }))
  if (passes.length && (rows.length || proven.length) && passes.every(({ verdicts }) => verdicts?.length === 0)) problems.push('resolutions: no pass gave a verdict on any row, "| <id> | UPHELD or REJECTED | <why> |". Launch it again under the label it had.')
  // Where no pass judged anything, that is the problem to name, and not each row.
  const unseen = verdicts.length ? withoutVerdict(verdicts, [...rows, ...proven]) : []
  const { open, lost } = openRejections(verdicts, judged)
  const recheck = (id) => `a pass judge it: render its brief with the next \`--label\` and \`--slot ${id.includes(' ') ? `"rows=${id}"` : `rows=${id}`}\``
  return [
    ...problems,
    ...(unseen.length ? [`${unseen.join(', ')}: no resolutions pass gave a verdict on ${unseen.length === 1 ? 'this row' : 'these rows'}, so ${unseen.length === 1 ? 'its cell is' : 'their cells are'} the author's word alone. Have ${recheck(unseen.join(','))}.`] : []),
    ...[...new Set(open)].map((id) => `${id}: the last resolutions pass to judge this row rejected it, and what its cell says since is the author's word. Fix it, decide it again or have the user rule on it, then have ${recheck(id)}.`),
    ...lost.map((id) => `${id}: a resolutions pass rejected this row, and the pack has none by that id. Put it back, or, where another row took its place, have ${recheck(id)}, its verdict row by that same id.`),
  ]
}

/**
 * What each row of a mutant triager or of the weakening check is about, by its id: a digest that stays the same when
 * a later sweep or run rows the same mutant or test again, so a reader counts it once. A weakened test is its file, how it was weakened and its name. A mutant is its file, mutator and
 * replacement, without the line, which moves, and its place among the same ones in one sweep: once one of them is killed, those after it can't be told from it. A triager's rows are in its
 * survivors file's order. Only a digest is logged, since a replacement holds code. [pathOf] finds a source's file.
 */
function subjectsOf(sources, rows, pathOf) {
  const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12)
  const subjects = new Map()
  for (const { agent, findings } of sources) {
    const [, kind, file] = /^(survivors|weakened)\s+(\S+)$/.exec(findings) ?? []
    const mine = rows.filter((row) => row.agent === agent)
    if (kind === 'weakened') {
      for (const [test, id] of rowsAbout(weakenedTests(pathOf(file)), mine)) subjects.set(id, digest([test.file, test.kind, test.name].join('\t')))
    }
    if (kind !== 'survivors') continue
    const mutants = readFileSync(pathOf(file), 'utf8').split('\n').filter(Boolean).map((line) => line.split('\t').slice(0, 2).join('\t').replace(/:\d+\t/, '\t'))
    mutants.forEach((mutant, i) => subjects.set(mine[i].id, digest(`${mutant}\t${mutants.slice(0, i).filter((other) => other === mutant).length}`)))
  }
  return subjects
}

/**
 * What is wrong with how the pack's Ledger table holds the [agent]'s MET (test) rows, read from
 * its [report]: each row needs one Ledger row, citing the red red-proof recorded for it, the
 * Resolutions row it became when its test stayed green under its mutation, or the [later] ledger
 * re-run because red-proof found the row the ledger's error. What the report gets wrong, a MET in
 * none of its forms, an id two rows share, a mutation that won't read, is a problem until a later
 * ledger replaces it.
 */
function ledgerProblems(agent, transcript, report, { ledgerRows, rows, exists, redFault, later, final }) {
  if (report === null) return [`${agent}: ${transcript} holds no hand-back, so its MET (test) rows can't be held to their reds.`]
  const problems = []
  const { rows: testList, faults } = testRows(report)
  const { mutations, problems: unread } = mutationsOf(report)
  const tests = new Map(testList.map(({ id, test }) => [id, test]))
  if (!later.length) {
    const rerun = `Re-run the ledger as ${LEDGER}-${ledgerRun(agent) + 1}.`
    for (const { id, message } of faults) problems.push(`${agent} ${id}: ${message} ${rerun}`)
    for (const message of unread) problems.push(`${agent}: ${message} ${rerun}`)
    for (const id of mutations.keys()) if (!tests.has(id) && !faults.some((fault) => fault.id === id)) problems.push(`${agent} ${id}: a mutation for no MET (test) row. ${rerun}`)
  }
  const cellForms = '"MET: <test> — red <log path>", "MISSING → <resolutions id>" or "LEDGER → <the re-run ledger>"'
  const mine = ledgerRows.filter((row) => row.ledger === agent)
  // The second round's ledger runs beside the first resolutions pass, so until the last lint a row may wait for it.
  const waits = (ledger) => !final && ledgerRun(ledger) === ledgerRun(agent) + 1
  for (const [id, test] of tests) {
    const row = mine.find((each) => each.id === id)
    if (!row) {
      problems.push(`${agent} ${id}: a MET (test) row with no recorded red. Prove it with red-proof.mjs --ledger, and row what it prints under Ledger.`)
      continue
    }
    const [met, demoted, superseded] = [MET.exec(row.red), DEMOTED.exec(row.red), SUPERSEDED.exec(row.red)]
    if (met && met[1] !== test) problems.push(`${agent} ${id}: the red names "${met[1]}", and the row's test is "${test}".`)
    else if (met && !exists(met[2])) problems.push(`${agent} ${id}: the red cites ${met[2]}, which does not exist.`)
    else if (met && redFault(met[2], test)) problems.push(`${agent} ${id}: the red cites ${met[2]}, ${redFault(met[2], test)}`)
    else if (demoted && !rows.some((each) => each.id.split('.')[0] === demoted[1] && each.agent === agent)) problems.push(`${agent} ${id}: MISSING → ${demoted[1]} cites no Resolutions row of ${agent}.`)
    else if (superseded && !later.includes(superseded[1]) && !waits(superseded[1])) problems.push(`${agent} ${id}: LEDGER → ${superseded[1]} names no later ledger the Sources list.`)
    else if (!met && !demoted && !superseded) problems.push(`${agent} ${id}: a Ledger cell reads ${cellForms}, not "${row.red}".`)
  }
  for (const { id } of mine.filter((row) => !tests.has(row.id))) {
    problems.push(`${agent} ${id}: the ledger has no MET (test) row by this id; a Ledger cell is ${cellForms}, for a MET (test) row only.`)
  }
  return problems
}

/** Why the [log] is no evidence of a red of [test], after its name, or null when red-proof recorded that red in it. */
function faultOf(log, test) {
  if (readFileSync(log, 'utf8').trimEnd().split('\n').at(-1) !== `red: ${test.replaceAll('\\|', '|')}`) return NO_RED(test)
  return isRecorded(log) ? null : 'which red-proof.mjs did not write, or which changed since, so nothing shows what ran. Prove it with red-proof.mjs, and cite the log it prints; a test in a runner it has no command for needs that runner under `testRunners` in the project config.'
}

/** Why a log that doesn't end with red-proof's line for [test] is no evidence, after the log's name. */
const NO_RED = (test) => `which doesn't end "red: ${test}", so it records no red of that test: the proof stopped, or was another test's. Prove it with red-proof.mjs, and cite the log it prints.`

/** The judges missing from [agents], the pack's sources: those every sign-off runs, and those the branch's plan selected. A re-run counts as its agent. */
function missingJudges(projectDir, agents) {
  const has = (judge) => [...agents].some((agent) => agent === judge || new RegExp(`^${judge}-\\d+$`).test(agent))
  const plan = lastPlan(projectDir)
  const selected = Object.entries(GATE_JUDGES).filter(([gate]) => plan?.gates?.includes(gate)).map(([gate, judge]) => [judge, `the plan selected ${gate}`])
  if (plan?.diagrams) selected.push(['diagram-auditor', "the plan names docs for it"])
  const always = plan?.size === 'small' ? ALWAYS.filter((judge) => judge !== 'adversary') : ALWAYS
  return [...always.map((judge) => [judge, `every ${plan?.size === 'small' ? 'small ' : ''}sign-off runs it`]), ...selected]
    .filter(([judge]) => !has(judge))
    .map(([judge, why]) => `${judge}: no source, and ${why}. Launch it if it never ran; one that found nothing is still a source, with 0 findings.`)
}

/**
 * What keeps the branch's walk-through results from standing for what ships, a problem each (ADR 0060): none
 * recorded, one recorded before the code last changed, one carried past a change that no verdict auditor judged,
 * and a fail or a block that none of the pack's [rows] cites.
 */
function unprovenVerdicts(projectDir, rows, issueText = '') {
  if (!lastPlan(projectDir)?.gates?.includes('verify')) return []
  const roots = lastCheck(projectDir)?.roots ?? ['']
  const unaudited = unauditedCarries(projectDir)
  const unread = issueText ? [] : ['--final needs --issue <file>: the plan selected verify, and only the issue says which criteria a walk owes a result.']
  // A branch that names no issue is held by the issues the text is of.
  const parts = byIssue(issueText)
  const named = (issueAt(projectDir)?.issues ?? []).map(String)
  const issues = named.length ? named : [...parts.keys()]
  const twice = forged(issueText, 'the --issue file')
  if (twice) return [twice]
  // One issue's text needs no number; of several, each has to say whose it is. An issue with no checklist has no criterion to walk.
  const textOf = (issue) => parts.get(issue) ?? (issues.length === 1 ? issueText : '')
  const unnamed = !issueText ? [] : issues.length > 1 ? issues.filter((issue) => !parts.has(issue)) : issues.length || !criteriaIn(issueText).length ? [] : ['this branch signs off']
  if (unnamed.length) unread.push(`the --issue file doesn't say which text is of ${issues.length ? `issue ${unnamed.join(' and ')}` : 'which issue'}, so nothing shows what its walk owes. Save the text of each issue the branch names, each with a line "number:<tab><n>" above its body, as gh prints it.`)
  return unread.concat(issues.flatMap((issue) => {
    const stale = staleKeys(projectDir, issue, roots)
    const { walked, carried, failed } = walkedKeys(projectDir, issue)
    const missing = criteriaIn(textOf(issue)).map((_, i) => `AC-${issue}.${i + 1}`).filter((key) => !walked.includes(key))
    const unjudged = carried.filter((key) => unaudited.includes(key))
    const cites = (key) => rows.some((row) => new RegExp(`${key.replace('.', '\\.')}(?!\\d)`).test(Object.values(row).join(' ')))
    const unrowed = failed.filter((key) => !cites(key))
    return [
      ...(missing.length ? [`issue ${issue}: the plan selected verify, and no result of a walk is recorded for ${missing.join(', ')}, so nothing shows ${missing.length === 1 ? 'it holds' : 'they hold'}. Have core:verify-walker walk ${missing.length === 1 ? 'it' : 'them'}.`] : []),
      ...(stale.length ? [`${stale.join(', ')}: walked on code that changed since, so nothing shows they hold on the code that ships. Walk again what a change can reach and carry the rest: verify's \`result check ${issue} --explore\` names the files changed since each.`] : []),
      ...(unjudged.length ? [`${unjudged.join(', ')}: carried past a change, and no verdict auditor has judged the reason since. Spawn core:verdict-auditor with the results file and the diff, or walk them again.`] : []),
      ...(unrowed.length ? [`${unrowed.join(', ')}: recorded as failed or blocked, and no row of the pack cites ${unrowed.length === 1 ? 'it' : 'them'}. Row each under the agent that recorded it, verify-walker or break-it-tester, and resolve it, or walk it again once it is fixed.`] : []),
    ]
  }))
}

/** Why the claim in [resolution] is still open, or null once the charter it names passed everywhere it was driven, on the code that ships. */
function openClaim(projectDir, resolution) {
  const cited = CLAIM.exec(resolution.replaceAll('\\|', '|'))
  if (!cited) return `the claim is still open: "${resolution}" cites no charter. Once the break-it tester has driven it, the cell reads "CLAIM: <the claim> — EX-<issue>.<n>: <the charter>", as verify registered it.`
  const [, issue, n, text] = cited
  const key = `EX-${issue}.${n}`
  const roots = lastCheck(projectDir)?.roots ?? ['']
  const charter = exploredCharters(projectDir, issue, roots).find((each) => each.key === key)
  if (!charter?.rows.length) return `the claim cites charter ${key}, which verify recorded no result for. Have the break-it tester drive it, or fix the finding.`
  if (charter.text !== text) return `the claim cites charter ${key} as "${text}", and verify registered "${charter.text}" under that number. Cite the charter that tested this claim, or have one driven.`
  const failed = charter.rows.find(({ status }) => status !== 'pass')
  if (failed) return `the claim cites charter ${key}, recorded as ${failed.status} at ${failed.target}, so it doesn't hold. The finding is open again: fix it.`
  return charter.current ? null : `the claim cites charter ${key}, driven on other code than ships now. Have it driven again on this code, or carry it with why no change since reaches it (verify's result carry).`
}

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' })

/** Whether the branch checked out at [projectDir] made commit [sha]: HEAD holds it, and the [base] the branch left the default branch at, if known, doesn't. */
const onBranch = (projectDir, sha, base) => holds(projectDir, 'HEAD', sha) && !(base && holds(projectDir, base, sha))

const holds = (projectDir, ref, sha) => git(projectDir, 'merge-base', '--is-ancestor', `${sha}^{commit}`, ref).status === 0

/** Whether the project's standing answers differ from those at [base], committed or not. */
function changesStanding(projectDir, base) {
  const file = resolve(projectDir, STANDING)
  const { status, stdout } = git(projectDir, 'show', `${base}:./${STANDING}`)
  return (status === 0 ? stdout : null) !== (existsSync(file) ? readFileSync(file, 'utf8') : null)
}

/**
 * The user's standing answers: as origin's default branch holds them now, and as [base], where the branch left it,
 * did. In a repo with no origin that is where it left main or master, or its last commit on one; outside a repo, the file as it is.
 */
function standingOf(projectDir, branchBase, inRepo) {
  const base = branchBase ?? (inRepo ? (['main', 'master'].map((name) => git(projectDir, 'merge-base', 'HEAD', name)).find(({ status }) => status === 0)?.stdout.trim() ?? 'HEAD') : null)
  if (!base) return existsSync(resolve(projectDir, STANDING)) ? standingAnswers(readFileSync(resolve(projectDir, STANDING), 'utf8')) : []
  const refs = branchBase ? [base, 'origin/HEAD', 'origin/main', 'origin/master'] : [base]
  return refs.flatMap((ref) => {
    const shown = git(projectDir, 'show', `${ref}:./${STANDING}`)
    return shown.status === 0 ? standingAnswers(shown.stdout) : []
  })
}

/** Where the branch left origin's default branch, or null in a repo without one. */
function baseOf(projectDir) {
  try {
    return branchOf(projectDir).base
  } catch {
    return null
  }
}

/** The test names a test-weakening.mjs findings file at [path] lists, one per line. */
const weakenedTests = (path) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => {
  const [at, kind = '', name = line] = line.split('\t')
  const file = at.replace(/:\d+$/, '')
  return { file, base: basename(file), kind, name }
})

/**
 * The id of the row about each of the weakened [tests], one row a test. Names repeat across files and one may be part
 * of another, so the longest goes first, and a row that names the file and the kind too before one that names less. A row that names only
 * the test is about it when no other test has the name.
 */
function rowsAbout(tests, rows) {
  const about = new Map()
  const longest = [...tests].sort((a, b) => b.name.length - a.name.length || b.file.length - a.file.length)
  const lone = (test) => tests.filter(({ name }) => name === test.name).length === 1
  for (const parts of [['name', 'file', 'kind'], ['name', 'file'], ['name', 'base', 'kind'], ['name', 'base'], ['name']]) {
    for (const test of longest.filter((each) => !about.has(each) && (parts.length > 1 || lone(each)))) {
      const row = rows.find(({ id, finding }) => ![...about.values()].includes(id) && parts.every((part) => finding.includes(test[part])))
      if (row) about.set(test, row.id)
    }
  }
  return about
}

const sameTest = (a, b) => ['file', 'kind', 'name'].every((part) => a[part] === b[part])

/** Those of the [rerun]'s tests that show the one a row's [finding] says was restored still weakened: of its name, each beyond the one entry every other row's test accounts for. */
function stillListed(rerun, finding, listed) {
  if (!listed) return rerun.filter(({ name }) => finding.includes(name))
  const others = [...listed.others]
  return rerun.filter((test) => {
    if (test.name !== listed.test.name) return false
    const at = others.findIndex((other) => sameTest(other, test))
    if (at >= 0) others.splice(at, 1)
    return at < 0
  })
}

const unquote = (cell) => cell.replace(/^`(.*)`$/, '$1')

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `pack-lint failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
