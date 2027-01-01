#!/usr/bin/env node
/**
 * The decisions a sign-off took itself instead of waiting for the user (ADR 0060): one file for the
 * feature, published as one issue on the project's tracker, which the user reviews once it is done.
 *
 *   node decisions.mjs path [--of <decisions issue>]               the feature's file, to read, its folder made
 *   node decisions.mjs write [--of <decisions issue>] <<'END'    adds or changes entries, given on stdin
 *   node decisions.mjs drop [--of <decisions issue>] <id>…       takes out what was logged by mistake
 *   node decisions.mjs publish --title "<the feature>" [--to <path or issue link>] [--recreate]
 *   node decisions.mjs publish --of <decisions issue>              the same, of a feature published before
 *   node decisions.mjs answered                                    what the user settled, feature by feature
 *
 * The file is the feature's own, `<git common dir>/skrymer-ai/decisions/<issue or branch>.md`, so a
 * later round, session or worktree adds to it and two features never share one. The resolutions pack's
 * rows cite its entries. An entry is
 * a heading, `## D-<n>: <the question>`, and one line for each of FIELDS, `- **Finding:** …`.
 * `Commit` is the commit that holds the decision, its own, or `none` when it changed nothing.
 * `Your answer` is added once the user has reviewed it, in their words, so never before it was published, nor
 * while the sign-off that first published it runs, unless they ruled on it meanwhile: `write` and `publish` then take
 * `--pack <pack> --issue <file>`, and an answer that is the words a RULED row on it quotes from the issue (rulings.mjs).
 * `Outcome` beside it says whether the decision is `kept` or `overturned`, which is any change to it, and
 * `Overturned by` names the commit that made the change once there is one. A published entry stays, and one answered keeps what was decided.
 * `Left to` names the follow-up issue a decision leaves its finding to, and `Unmet` the criteria it leaves unmet, `AC-<issue>.<n>`
 * each, which only a file at its limit of fixes allows (repeated-fixes.mjs).
 * What standing answers settled is listed apart, under APPLIED, a line for each row of the pack:
 * `- <row id>: "<the answer>" — <what was done>`.
 *
 * `write` takes sections as the file holds them, so an agent never writes under `.git`, where Claude Code asks
 * the user first or refuses (#536). An entry the file lacks is added whole; of one it has, only the fields given
 * change, and one given empty is taken off. A line under APPLIED takes the place of that row's, and keeps the answer
 * it quotes. `drop` takes out an entry nobody was shown, a row, or an entry whose heading was mistyped. What `publish`
 * would refuse is refused before anything is written.
 *
 * `publish` checks the entries, then creates the issue on GitHub, or updates the one it created before,
 * and prints its link with how many decisions still wait for review. On a local tracker it writes the
 * file at the path `--to` names; on GitHub `--to` is the link of an issue created before, for a clone that
 * doesn't know it, and only a decisions issue is ever edited. `--recreate` makes a new one where the old is gone.
 * What it published is kept beside the file, in `<name>.published.json`, so
 * pack-lint.mjs can hold the close to it. `SKRYMER_AI_GH` names another command to run in place of gh.
 *
 * A review can come after the merge, on another branch, so `--of` finds the feature's file by the link or number
 * of its decisions issue (on a local tracker, its path), and writes it from that issue in a clone that has none.
 * What is published is read first each time: where another clone changed it, the file here takes that in.
 *
 * `answered` lists each decision with the user's answer, for the review to see which kind they settled the same
 * way in two features: from the tracker, the issues the signed-in user created, or on a local one from the files
 * beside this one and those published in the project. One nobody answered isn't listed. An entry's `Standing answer` line keeps what came of a proposal.
 *
 * Standing answers are the user's own, for every feature: `docs/standing-answers.md`, one a line,
 * `- <yyyy-mm-dd>: "<their words>"`. Only what the default branch holds counts, so a sign-off can't
 * write the answer it then cites.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { defaultBranch } from './branch.mjs'
import { gitIn } from './config.mjs'
import { eventsFile, readEvents } from './events.mjs'
import { ghError, runGh, trackerOf } from './gh.mjs'
import { Stop, tableUnder } from './markdown-table.mjs'
import { straight } from './issue-text.mjs'
import { filesAtLimit, LIMIT } from './repeated-fixes.mjs'
import { RESOLUTIONS, ruledAnswers } from './rulings.mjs'
import { issueAt } from './session-ledger.mjs'

const SCRIPT = fileURLToPath(import.meta.url)

/** The heading what standing answers settled is listed under. */
export const APPLIED = 'Settled by your standing answers'

/** The decisions file of the feature the repo at [dir] works on, or null outside a repo or on no branch. */
export function decisionsFile(dir) {
  const at = issueAt(dir)
  const common = at?.common ?? gitIn(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const branch = at?.issues[0] ?? gitIn(dir, ['symbolic-ref', '-q', '--short', 'HEAD'])
  return common && branch ? decisionsIn(common, branch) : null
}

/** The decisions file of the feature [key], an issue or a branch, in the repo whose common git dir is [common]. */
export const decisionsIn = (common, key) => join(common, 'skrymer-ai', 'decisions', `${String(key).replaceAll(/[^\w.-]+/g, '-')}.md`)

const publishedFile = (path) => path.replace(/\.md$/, '.published.json')
/** Where a project keeps the user's standing answers. */
export const STANDING = 'docs/standing-answers.md'
/** What each entry says, in the order it is read. */
export const FIELDS = ['Finding', 'Decided', 'Why', 'Other options', 'Commit', 'Undo']
export const ANSWER = 'Your answer'
/** What their answer made of the decision, one of OUTCOMES. */
export const OUTCOME = 'Outcome'
export const OVERTURNED = 'overturned'
const OUTCOMES = ['kept', OVERTURNED]
/** The commit that changed what they overturned. */
export const OVERTURNED_BY = 'Overturned by'
/** Words of theirs that a later answer replaced, each in quotes. */
const EARLIER = 'Earlier answer'
/** What came of proposing a standing answer from an entry: `declined: "<the wording>"`, or `added: "…"`. */
const PROPOSED = 'Standing answer'
/** The follow-up issue a decision leaves its finding to. */
export const LEFT_TO = 'Left to'
/** The criteria a decision leaves unmet, by id. */
export const UNMET = 'Unmet'
/** The low criteria the finding a decision files is about, by id. */
export const LOW = 'Low'
const CRITERION = /^AC-[^\s,]+\.\d+$/
/** Every field an entry can be given. */
const WRITTEN = [...FIELDS, LEFT_TO, UNMET, LOW, ANSWER, OUTCOME, EARLIER, OVERTURNED_BY, PROPOSED]

/** The ids in an entry's line of criteria. */
const idsIn = (line = '') => [...new Set(line.split(/[\s,]+/).filter(Boolean))]
const unmetIds = (fields) => idsIn(fields[UNMET])

/** Each criterion the [entries] leave unmet, `{ criterion, id, leftTo }`, less those of a decision the user overturned. */
export const unmetIn = (entries) => entries.filter(({ fields }) => fields[OUTCOME] !== OVERTURNED).flatMap(({ id, fields }) => unmetIds(fields).map((criterion) => ({ criterion, id, leftTo: fields[LEFT_TO] })))

/** Each of the [entries] that files its finding on low criteria, `{ id, criteria, leftTo }`, less those of a decision the user overturned. */
export const filedOnLow = (entries) => entries.filter(({ fields }) => fields[LOW] && fields[OUTCOME] !== OVERTURNED).map(({ id, fields }) => ({ id, criteria: idsIn(fields[LOW]), leftTo: fields[LEFT_TO] }))

/** The entries of the decisions file at [path], each `{ id, question, fields }`, or null when there is none. */
export function readDecisions(path) {
  return existsSync(path) ? entriesOf(linesOf(path)) : null
}

function entriesOf(lines) {
  const entries = []
  let open = false
  for (const line of lines) {
    const heading = HEADING.exec(line)
    if (heading) entries.push({ id: heading[1], question: heading[2].trim(), fields: {} })
    // A line under another section, such as what standing answers settled, is no field of the entry above it.
    if (/^##?\s/.test(line)) open = Boolean(heading)
    const field = FIELD.exec(line)
    if (field && open) entries.at(-1).fields[field[1]] = field[2].trim()
  }
  return entries
}

/** An entry's line that gives a field. */
const FIELD = /^[-*]\s+\*\*([^*:]+)(?::\*\*|\*\*:)\s*(.*)$/
/** A line under APPLIED: the row's id and the answer that settled it. */
const ROW = /^[-*]\s+(\S+):\s+"([^"]+)"/
const HEADING = /^##\s+(D-\d+):?\s*(.*)$/
/** A heading meant as an entry's that HEADING doesn't read, whose fields would fall to the entry above. */
const ALMOST = /^#{1,6}\s+[*_]*D-?\s?(\d+)/i
const isMisnamed = (line) => ALMOST.test(line) && !HEADING.test(line)

/** The headings of the file at [path] that name a decision in another form than an entry's. */
export const misnamed = (path) => (existsSync(path) ? linesOf(path).filter(isMisnamed) : [])

/** The lines of the file at [path], less those of a code block, whose entries are examples. */
const linesOf = (path) => withoutCode(readFileSync(path, 'utf8'))

function withoutCode(text) {
  const lines = text.split(/\r?\n/)
  const read = outsideCode(lines)
  return lines.filter((_, i) => read[i])
}

/** What the file at [path] lists as settled by a standing answer: each line's row id and the answer it quotes. */
export function appliedAnswers(path) {
  if (!existsSync(path)) return []
  const lines = linesOf(path)
  const from = lines.indexOf(`## ${APPLIED}`)
  if (from < 0) return []
  const rest = lines.slice(from + 1)
  const end = rest.findIndex((line) => line.startsWith('## '))
  return (end < 0 ? rest : rest.slice(0, end)).flatMap((line) => {
    const [, id, answer] = ROW.exec(straight(line)) ?? []
    return id ? [{ id, answer }] : []
  })
}

/** When the sign-off running on the branch at [dir] was first planned, or null when none runs. */
export function runningSince(dir) {
  const at = issueAt(dir)
  return at && runningOn(readEvents(eventsFile(at.common, at.issues[0])), at.branch)
}

/** When the first of the sign-offs running of the feature whose file is at [path] was planned, on any branch there still is, or null when none runs. */
function runningOf(projectDir, path) {
  const events = readEvents(eventsFile(join(dirname(path), '..', '..'), basename(path, '.md')))
  const branches = [...new Set(events.map((event) => event?.branch).filter(Boolean))].filter((branch) => gitIn(projectDir, ['rev-parse', '-q', '--verify', `refs/heads/${branch}`]))
  const since = branches.map((branch) => runningOn(events, branch)).filter((each) => each !== null)
  return since.length ? Math.min(...since) : null
}

function runningOn(all, branch) {
  const events = all.filter((event) => event?.branch === branch)
  const plan = events.slice(events.findLastIndex(({ type }) => type === 'sign-off-done') + 1).find(({ type, ends }) => type === 'sign-off-plan' && ends)
  return plan ? Date.parse(plan.at) : null
}

/**
 * What is wrong with [entries]: an id used twice, an empty question or field, a commit two of them share, one
 * that was [published], by its id, and is gone, changed under the user's answer or lacks it, an answer they can't have
 * given: to one not published, or first published in the sign-off running [since], unless it is what they [ruled] on
 * it, by its id; or an outcome that is missing or doesn't fit. An answer published by a release from before outcomes owes none, since only the user knows it.
 */
export function decisionProblems(entries, published = {}, since = null, ruled = new Map()) {
  const problems = lostAnswers(entries, published).concat(Object.keys(published)
    .filter((id) => !entries.some((entry) => entry.id === id))
    .map((id) => `${id}: was published for the user's review, and its entry is gone. Put it back: one they overturned keeps its entry, with their words.`))
  const seen = new Set()
  const commits = new Map()
  for (const { id, question, fields } of entries) {
    if (seen.has(id)) problems.push(`${id}: two decisions share this id.`)
    seen.add(id)
    const missing = [...(question ? [] : ['question']), ...FIELDS.filter((name) => !fields[name])]
    if (missing.length) problems.push(`${id}: the decision has no ${missing.join(', ')}, and the user can't review it without. The entry gives each on a line of its own, "- **Undo:** …".`)
    const misread = unmetIds(fields).filter((each) => !CRITERION.test(each))
    if (misread.length) problems.push(`${id}: its ${UNMET} reads "${fields[UNMET]}"; it is the ids of the criteria the decision leaves unmet, "AC-<issue>.<n>", with commas between.`)
    if (fields[UNMET] && !fields[LEFT_TO]) problems.push(`${id}: leaves a criterion unmet, and names no follow-up issue, so nobody would mend it. File one, and add "- **${LEFT_TO}:** #<n>".`)
    if (idsIn(fields[LOW]).some((each) => !CRITERION.test(each))) problems.push(`${id}: its ${LOW} reads "${fields[LOW]}"; it is the ids of the low criteria its finding is about, "AC-<issue>.<n>", with commas between.`)
    if (fields[LOW] && !fields[LEFT_TO]) problems.push(`${id}: files its finding on a low criterion, and names no follow-up issue, so nobody would mend it. File one, and add "- **${LEFT_TO}:** #<n>".`)
    const before = published[id]
    if (fields[ANSWER] && !before) problems.push(`${id}: holds an answer of the user's, and was never published for them to see. Take the answer off, publish, and add their words once they have looked.`)
    else if (fields[ANSWER] && !before.answer && since !== null && Date.parse(before.at) >= since && !ruled.get(id)?.some((each) => sameWords(each, fields[ANSWER]))) problems.push(`${id}: holds an answer of the user's, and the sign-off that decided it still runs. They review it once that is over: one given up is ended with sign-off.mjs done. If they settled the question meanwhile, write their words on the issue, make the cell \`RULED: "<their words>" — <what was done> — ${id}\`, and give write and publish \`--pack <pack> --issue <file>\`, the answer being the words that cell quotes.`)
    const outcome = fields[OUTCOME]
    if (fields[ANSWER] && !outcome && !(sameWords(before?.answer, fields[ANSWER]))) problems.push(`${id}: the user answered it, and its entry doesn't say what became of the decision. Add "- **${OUTCOME}:** ${OVERTURNED}" when their answer asks for any change to it, else "- **${OUTCOME}:** kept". If their words don't say which, ask them.`)
    else if ((outcome || fields[OVERTURNED_BY]) && !fields[ANSWER]) problems.push(`${id}: has an ${OUTCOME} or a commit that overturned it, and no answer of the user's, and only their answer decides that. Take it off until they have answered.`)
    else if (outcome && !OUTCOMES.includes(outcome)) problems.push(`${id}: its ${OUTCOME} reads "${outcome}"; it is ${OUTCOMES.join(' or ')}.`)
    else if (outcome && outcome !== OVERTURNED && fields[OVERTURNED_BY]) problems.push(`${id}: its ${OUTCOME} reads ${outcome}, and it names a commit that overturned it. Make it ${OVERTURNED}, or drop the "${OVERTURNED_BY}" line when that commit changed something else.`)
    const commit = fields.Commit
    if (!commit || commit === 'none') continue
    if (!/^[0-9a-f]{7,40}$/.test(commit)) problems.push(`${id}: its Commit reads "${commit}"; it is the commit that holds the decision, or none when it changed nothing.`)
    else if (commits.has(commit.slice(0, 7))) problems.push(`${id}: shares commit ${commit} with ${commits.get(commit.slice(0, 7))}. Each decision that changed code is a commit of its own, so the user can undo one without the other.`)
    else commits.set(commit.slice(0, 7), id)
  }
  return problems
}

const flat = (text = '') => straight(text).replaceAll(/\s+/g, ' ').trim()
/** The user's words in [text], less the quotes round them. */
const words = (text) => flat(text).replace(/^"(.*)"$/, '$1')
/** What was published of one entry, by the issue it goes to, [theirs], and this clone's record, [own], whose answer another's outcome says nothing of. */
const bothOf = (theirs, own) => (own?.answer && !sameWords(theirs?.answer, own.answer) ? own : { ...theirs, ...own })

/** Whether [one] and [other] are the same words of the user's, however they are set. */
export const sameWords = (one, other) => Boolean(one) && words(one) === words(other)

/** What the [entries] lose of the answers [published], by id: words of the user's that an entry no longer holds, or what was decided when they gave them and what they made of it. */
function lostAnswers(entries, published) {
  return entries.flatMap(({ id, fields }) => {
    const { answer, earlier, decided, outcome } = published[id] ?? {}
    const given = [...(answer ? [words(answer)] : []), ...(flat(earlier).match(/"[^"]+"/g) ?? []).map(words)]
    const lost = given.filter((each) => each !== words(fields[ANSWER]) && !flat(fields[EARLIER]).includes(`"${each}"`))
    if (lost.length) return [`${id}: the user answered it, "${lost.join('", "')}", and the entry here lacks their words. Put them back as "- **${ANSWER}:** "${lost[0]}"", beside what was decided then, "${decided}". Where they have changed their mind since, keep both: the new words there, and the old on "- **${EARLIER}:** "${lost.join('", "')}"". If you can't tell which stands, ask them.`]
    if (answer && fields.Decided !== decided) return [`${id}: what was decided changed under the user's answer, "${answer}", which was to "${decided}". Put it back, or log the change as a decision of its own.`]
    if (outcome && sameWords(answer, fields[ANSWER]) && fields[OUTCOME] !== outcome) return [`${id}: its ${OUTCOME} was ${outcome} under the user's answer, "${words(answer)}". Put it back; where they have changed their mind since, their new words go there too.`]
    return []
  })
}

const hashOf = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

/** Where the decisions at [path] were published as they stand, or null when they weren't, or changed since. */
export function publishedAt(path) {
  const { link, hash } = publishedState(path)
  return link && existsSync(path) && hash === hashOf(path) ? link : null
}

/**
 * What was last published of the decisions at [path]: its `link`, the file's `hash` and its `entries`, by id, each
 * with when it was first published, what was decided, the user's answer and its outcome; empty when nothing was, or the record can't be read.
 */
export function publishedState(path) {
  try {
    return { entries: {}, ...JSON.parse(readFileSync(publishedFile(path), 'utf8')) }
  } catch {
    return { entries: {} }
  }
}

/** The standing answers in [text], the words of each. */
export const standingAnswers = (text) => [...straight(text).matchAll(/^[-*] \d{4}-\d{2}-\d{2}: "([^"]+)"\.?\s*$/gm)].map((match) => match[1])

const INTRO = `The sign-off took these decisions itself, so it didn't have to wait. None of them is approved until you have looked at it.

Each says what was decided, the other options, and how to undo it. To answer or change them, run /core:review-decisions in a session on this repo, or comment here first: a change is made test-first, and your words go into its entry. Comment rather than edit: this text is written anew each time.
`

const USAGE = 'usage: decisions.mjs path [--of <decisions issue>], decisions.mjs write [--of <decisions issue>] with the entries on stdin, decisions.mjs drop [--of <decisions issue>] <id>…, decisions.mjs publish --title "<the feature>" [--to <path or issue link>] [--recreate], decisions.mjs publish --of <decisions issue>, or decisions.mjs answered'
const LINK = /^https?:\/\/\S+$/

async function main(args, projectDir) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { title: { type: 'string' }, to: { type: 'string' }, recreate: { type: 'boolean' }, of: { type: 'string' }, pack: { type: 'string' }, issue: { type: 'string' } } })
  const [command, ...ids] = positionals
  if (!['path', 'write', 'drop', 'publish', 'answered'].includes(command) || (command === 'drop') !== ids.length > 0) throw new Stop(USAGE)
  if (command === 'answered') return answered(projectDir)
  const path = values.of ? await fileOf(projectDir, values.of) : decisionsFile(projectDir)
  if (!path) throw new Stop('this checkout is on no branch, and the decisions are kept for the one the feature is on. Switch to it.')
  if (command === 'publish') return publish(path, values, projectDir)
  mkdirSync(dirname(path), { recursive: true })
  if (command === 'write') return write(path, readFileSync(0, 'utf8'), values, projectDir)
  if (command === 'drop') return drop(path, ids, values, projectDir)
  process.stdout.write(`${path}\n`)
}

/** Adds the sections in [text] to the file at [path], or changes there what they give, unless publishing would refuse it. */
function write(path, text, { of, pack, issue }, projectDir) {
  const { entries, rows } = given(text)
  let lines = existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/) : ['# Decisions', '']
  const there = entriesOf(withoutCode(lines.join('\n')))
  const next = `D-${Math.max(0, ...there.map(({ id }) => Number(id.slice(2)))) + 1}`
  for (const { id, question, fields } of entries) {
    const old = there.find((entry) => entry.id === id)
    if (old && question && flat(question) !== flat(old.question)) throw new Stop(`${id} is "${old.question}" already, and nothing was written. A new decision takes an id of its own: the next free id is ${next}. To change this one, give its heading as it stands.`)
    if (unmetIds(fields).some((each) => !unmetIds(old?.fields ?? {}).includes(each)) && !filesAtLimit(projectDir).length) throw new Stop(`${id} leaves a criterion unmet, and nothing was written: no source file is at its limit of ${LIMIT} fixes in a sign-off running here, and until one is, only the user changes or drops a criterion. Take the option that keeps it.`)
    lines = old ? withFields(lines, id, fields) : withSection(lines, [`## ${id}: ${question}`, '', ...Object.entries(fields).filter(([, value]) => value).map(fieldLine)])
  }
  for (const row of rows) lines = withRow(lines, row)
  save(path, lines, { ids: entries.map(({ id }) => id), of, ruled: ruledIn(projectDir, { pack, issue }), projectDir })
  process.stdout.write(`wrote ${[...entries, ...rows].map(({ id }) => id).join(', ')} to ${path}\n`)
}

/** Takes the entries and the standing answers' rows [ids] out of the file at [path], unless one was published. */
function drop(path, ids, { of }, projectDir) {
  let lines = existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/) : []
  for (const id of ids) {
    // A mistyped heading first: publishing stops at it, and nothing else takes it out.
    const section = sectionOf(lines, (line) => isMisnamed(line) && `D-${ALMOST.exec(line)[1]}` === id) ?? sectionOf(lines, (line) => HEADING.exec(line)?.[1] === id)
    const row = rowAt(lines, id)
    if (!section && row < 0) throw new Stop(`${path} holds no ${id}, and nothing was dropped.`)
    lines = section ? lines.toSpliced(section[0], section[1] - section[0]) : withoutRow(lines, row)
  }
  save(path, lines, { ids, of, projectDir })
  process.stdout.write(`dropped ${ids.join(', ')} from ${path}\n`)
}

/** Writes [lines] to the file at [path], or a Stop with what publishing would refuse of the entries [ids], or of another that this puts in the wrong. */
function save(path, lines, { ids, of, ruled, projectDir }) {
  const { entries: published } = publishedState(path)
  const since = of ? runningOf(projectDir, path) : runningSince(projectDir)
  const problemsIn = (entries) => decisionProblems(entries, published, since, ruled)
  const before = new Set(problemsIn(readDecisions(path) ?? []))
  const problems = problemsIn(entriesOf(withoutCode(lines.join('\n')))).filter((problem) => !before.has(problem) || ids.includes(problem.split(':')[0]))
  if (problems.length) throw new Stop(`nothing was changed in ${path}:\n${[...new Set(problems)].map((each) => `- ${each}`).join('\n')}`)
  // Whole or not at all, as a judge may be reading it.
  writeFileSync(`${path}.tmp`, lines.join('\n'))
  renameSync(`${path}.tmp`, path)
}

/** What the user ruled on published decisions, by id, as the [pack]'s rows quote it from the [issue]; nothing with neither. */
function ruledIn(projectDir, { pack, issue }) {
  if (!pack && !issue) return undefined
  if (!pack || !issue) throw new Stop('a ruling is read from both the pack whose row quotes it and the issue that states it: give --pack <pack> --issue <file>.')
  const [rows, text] = [pack, issue].map((file) => {
    if (!existsSync(resolve(projectDir, file))) throw new Stop(`there is no file at ${file}.`)
    return readFileSync(resolve(projectDir, file), 'utf8')
  })
  return ruledAnswers(tableUnder(rows, 'Resolutions', RESOLUTIONS), text)
}

/** The entries and the standing answers' rows that [text] gives, or a Stop at the first line that is neither. */
function given(text) {
  const entries = []
  const rows = []
  let under = null
  for (const line of text.split(/\r?\n/).map((each) => each.trimEnd())) {
    const heading = HEADING.exec(line)
    const field = FIELD.exec(line)
    const row = under === rows && ROW.exec(straight(line))
    if (heading) entries.push((under = { id: heading[1], question: heading[2].trim(), fields: {} }))
    else if (line === `## ${APPLIED}`) under = rows
    else if (row) rows.push({ id: row[1], line })
    else if (field && under?.fields) {
      const name = field[1]
      if (!WRITTEN.includes(name)) throw new Stop(`"${name}" is no field of an entry, and nothing was written. They are ${WRITTEN.join(', ')}.`)
      under.fields[name] = field[2].trim()
    } else if (line) throw new Stop(`"${line}": this is no part of an entry, and nothing was written. An entry is a heading, "## D-<n>: <the question>", and each field on one line, "- **Why:** …"; what a standing answer settled goes under "## ${APPLIED}", "- <row id>: \"<the answer>\" — <what was done>".`)
  }
  if (!entries.length && !rows.length) throw new Stop("nothing to write: give the entries on stdin, as in decisions.mjs write <<'END'.")
  return { entries, rows }
}

const fieldLine = ([name, value]) => `- **${name}:** ${value}`

/** Whether each of [lines] is outside a code block, whose headings and fields are examples. */
export function outsideCode(lines) {
  let open = null
  return lines.map((line) => {
    const [, fence, rest] = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? []
    // Only a fence of its own kind, as long or longer and with nothing after it, closes a block.
    const closes = open && fence?.startsWith(open) && !rest.trim()
    const read = !fence && !open
    if (closes) open = null
    else if (fence && !open) open = fence
    return read
  })
}

/** Where the section starts and ends in [lines] whose heading [isIt], or null when there is none. */
function sectionOf(lines, isIt) {
  const read = outsideCode(lines)
  const from = lines.findIndex((line, i) => read[i] && isIt(line))
  if (from < 0) return null
  const end = lines.findIndex((line, i) => i > from && read[i] && (/^##?\s/.test(line) || isMisnamed(line)))
  return [from, end < 0 ? lines.length : end]
}

const appliedSection = (lines) => sectionOf(lines, (line) => line === `## ${APPLIED}`)

/** [lines] with [section] after the entries: ahead of what standing answers settled. */
function withSection(lines, section) {
  const at = appliedSection(lines)?.[0] ?? lines.length
  const above = lines.slice(0, at).join('\n').trimEnd()
  return [...(above ? [...above.split('\n'), ''] : []), ...section, '', ...lines.slice(at)]
}

/** [lines] with the [fields] of entry [id] in place of its own, those it lacks after its last, and an empty one taken off. */
function withFields(lines, id, fields) {
  return Object.entries(fields).reduce((all, [name, value]) => {
    const [from, to] = sectionOf(all, (line) => HEADING.exec(line)?.[1] === id)
    const read = outsideCode(all)
    const own = all.slice(from, to).flatMap((line, i) => (read[from + i] && FIELD.test(line) ? [{ at: from + i, name: FIELD.exec(line)[1] }] : []))
    // A field may run on over the lines below it, up to the next one or a blank one.
    const endOf = ({ at }) => all.findIndex((line, i) => i > at && (i >= to || !line.trim() || FIELD.test(line) || !read[i]))
    const spanOf = (field) => [field.at, endOf(field) < 0 ? all.length : endOf(field)]
    const same = own.filter((field) => field.name === name).map(spanOf)
    const put = same[0]?.[0] ?? (own.length ? spanOf(own.at(-1))[1] : from + 1)
    const kept = (i) => !same.some(([start, end]) => i >= start && i < end)
    const line = value ? [fieldLine([name, value])] : []
    return [...all.slice(0, put), ...line, ...all.slice(put).filter((_, i) => kept(put + i))]
  }, lines)
}

/** Where the row [id] is in what standing answers settled, or -1. */
function rowAt(lines, id) {
  const [from, to] = appliedSection(lines) ?? [0, 0]
  return lines.findIndex((line, i) => i > from && i < to && ROW.exec(straight(line))?.[1] === id)
}

/** [lines] less the standing answers' row at [at], and less their section once it holds no other line. */
function withoutRow(lines, at) {
  const left = lines.toSpliced(at, 1)
  const [from, to] = appliedSection(left)
  return left.slice(from + 1, to).some((line) => line.trim()) ? left : left.toSpliced(from, to - from)
}

/** [lines] with the standing answers' row [id] as [line], in place of the one there is. */
function withRow(lines, { id, line }) {
  const at = rowAt(lines, id)
  if (at >= 0) {
    const [was, now] = [lines[at], line].map((each) => ROW.exec(straight(each))[2])
    if (was !== now) throw new Stop(`${id} was settled by "${was}", and nothing was written: its line keeps those words. Give the line as it stands, with what is new after it. If another answer settled it, drop ${id} first.`)
    return lines.with(at, line)
  }
  const section = appliedSection(lines)
  if (!section) return [...lines.join('\n').trimEnd().split('\n'), '', `## ${APPLIED}`, '', line, '']
  const above = lines.slice(0, section[1]).join('\n').trimEnd().split('\n')
  return [...above, ...(above.at(-1).startsWith('## ') ? [''] : []), line, '', ...lines.slice(section[1])]
}

async function publish(path, { title: given, to, recreate, of, pack, issue }, projectDir) {
  const ruled = ruledIn(projectDir, { pack, issue })
  const local = await isLocal(projectDir)
  const was = publishedState(path).link
  // With --of, `fileOf` has read it already.
  const there = was && !of && !recreate && (!to || to === was) ? (local ? fromFile(projectDir, was) : viewed(projectDir, was)) : null
  if (there?.title.startsWith(TITLE)) takeIn(path, { ...there, url: was })
  const before = publishedState(path)
  const feature = given ?? before.title
  if (!feature) throw new Stop(USAGE)
  const entries = readDecisions(path)
  if (!entries) throw new Stop(`no decisions at ${path}.`)
  if (!entries.length && !appliedAnswers(path).length) throw new Stop(`${path} holds no decision. An entry starts with a heading, "## D-1: <the question>". With nothing decided there is nothing to publish.`)
  const title = `${TITLE}${feature}`
  const at = recreate ? undefined : (to ?? before.link)
  const known = !at || at === before.link ? {} : local ? inPublished(fromFile(projectDir, at)) : decisionsIssue(projectDir, at, title)
  const published = Object.fromEntries(Object.keys({ ...known, ...before.entries }).map((id) => [id, bothOf(known[id], before.entries[id])]))
  // What the issue holds counts beside this clone's own record, which may not know of it.
  const problems = [...lostAnswers(entries, known), ...misnamed(path).map((line) => `"${line}": an entry's heading reads "## D-<n>: <the question>". Take this one out with decisions.mjs drop D-${ALMOST.exec(line)[1]}, and give it to write again, whole.`), ...decisionProblems(entries, published, of ? runningOf(projectDir, path) : runningSince(projectDir), ruled)]
  if (problems.length) throw new Stop(`the decisions can't be reviewed as they stand:\n${[...new Set(problems)].map((each) => `- ${each}`).join('\n')}`)
  const body = `${INTRO}\n<!-- feature: ${basename(path, '.md')} -->\n\n${fromFirstSection(readFileSync(path, 'utf8'))}`
  const link = local ? inFile(projectDir, { title, body, at }) : onGitHub(projectDir, { title, body, before: at })
  const now = new Date().toISOString()
  const recorded = Object.fromEntries(entries.map(({ id, fields }) => [id, { at: published[id]?.at ?? now, decided: fields.Decided, answer: fields[ANSWER], outcome: fields[OUTCOME], earlier: fields[EARLIER] }]))
  record(path, { link, title: feature, said: [...(link === before.link ? (before.said ?? []) : []), saidBy(body)], entries: recorded })
  const waiting = entries.filter(({ fields }) => !fields[ANSWER]).length
  process.stdout.write(`${waiting} of ${entries.length} ${entries.length === 1 ? 'decision' : 'decisions'} ${waiting === 1 ? 'waits' : 'wait'} for the user's review: ${link}\n`)
}

const TITLE = 'Decisions to review: '
/** The feature a published text is of, which names its file in every clone. */
const FEATURE = /^<!-- feature: ([\w.-]+) -->\s*$/m

async function isLocal(projectDir) {
  const { kind, errors } = await trackerOf(projectDir)
  if (errors) throw new Stop(`the project config has errors, so the tracker isn't known:\n${errors.map((each) => `- ${each}`).join('\n')}`)
  return kind === 'local'
}

/** The folder that holds every feature's decisions file. */
function folderOf(projectDir) {
  const common = gitIn(projectDir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!common) throw new Stop(`${projectDir} is in no git repository.`)
  return join(common, 'skrymer-ai', 'decisions')
}

/** Every decisions file in [folder]. */
const filesIn = (folder) => (existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.md')).map((name) => join(folder, name)) : [])

/**
 * The decisions file of the feature whose decisions were published as [issue], its link, number or path, brought up to
 * what that holds, and written from it where this clone has none.
 */
async function fileOf(projectDir, issue) {
  const folder = folderOf(projectDir)
  const remote = (await isLocal(projectDir)) ? fromFile(projectDir, issue) : viewed(projectDir, /^#?\d+$/.test(issue) ? issue.replace('#', '') : issue.replace(/[?#].*$/, '').replace(/\/+$/, ''))
  if (!remote) {
    const there = localFeatures(projectDir).flatMap(({ url }) => url ?? [])
    throw new Stop(`there is no decisions file at ${issue}. ${there.length ? `On a local tracker --of takes the path of the published file: ${there.join(', ')}.` : `None was published in this project, and this clone's own are in ${folder}.`}`)
  }
  if (!remote.title.startsWith(TITLE)) throw new Stop(`${issue} is "${remote.title}", not a decisions issue.`)
  const path = filesIn(folder).find((each) => publishedState(each).link === remote.url) ?? join(folder, `${FEATURE.exec(remote.body)?.[1] ?? `issue-${basename(remote.url, '.md')}`}.md`)
  const { link } = publishedState(path)
  if (existsSync(path) && link !== remote.url) throw new Stop(`${path} holds decisions of the same feature, ${link ? `published at ${link}` : 'which were never published'}. On a branch of that feature, write what ${issue} holds and it lacks into it, and publish it with --to ${remote.url}.`)
  mkdirSync(folder, { recursive: true })
  takeIn(path, remote)
  return path
}

/** What [body] says, as two copies of it may differ in line endings and the space at a line's end. */
const saidBy = (body) => createHash('sha256').update(fromFirstSection(body).replaceAll(/[^\S\n]+$/gm, '').trimEnd()).digest('hex')

/**
 * Brings the file at [path] up to [remote], where another clone published there since: this clone's own would write over
 * the user's answers. A file changed since it was published is put aside first, and the Stop names both.
 */
function takeIn(path, { title, body, createdAt, url }) {
  const before = publishedState(path)
  const said = saidBy(body)
  const entriesThere = publishedEntries(body, createdAt)
  if (existsSync(path) && before.said?.includes(said)) return
  // The same text from a record that doesn't know it, so what is added here next is known to be ours.
  if (existsSync(path) && saidBy(readFileSync(path, 'utf8')) === said) return record(path, { ...before, said: [...(before.said ?? []), said] })
  const changed = existsSync(path) && (before.hash !== hashOf(path) || readDecisions(path).some(({ id }) => !entriesThere[id]))
  const aside = changed ? path.replace(/\.md$/, `.${Date.now()}.txt`) : null
  if (aside) renameSync(path, aside)
  writeFileSync(path, fromFirstSection(body))
  const entries = Object.fromEntries(Object.entries(entriesThere).map(([id, entry]) => [id, { ...entry, at: before.entries[id]?.at ?? entry.at }]))
  record(path, { link: url, title: title.slice(TITLE.length), said: [...(before.said ?? []), said], entries })
  if (aside) throw new Stop(`${url} was changed from another clone since this one published it, and the file here holds what that doesn't. ${path} now holds what is published, and this clone's own copy is at ${aside}. Put what only that has into the file, a new decision under the next free id, and publish again.`)
}

const record = (path, state) => writeFileSync(publishedFile(path), `${JSON.stringify({ ...state, hash: hashOf(path) })}\n`)

/** The decisions published at [at] on a local tracker, as `viewed` gives an issue, or null when no file is there. */
function fromFile(projectDir, at) {
  const file = resolve(projectDir, at)
  if (!existsSync(file)) return null
  const text = readFileSync(file, 'utf8')
  return { title: /^# (.*)/.exec(text)?.[1].trim() ?? at, body: text, createdAt: statSync(file).mtime.toISOString(), url: relative(realpathSync(projectDir), realpathSync(file)) }
}

/** Every feature's decisions on a local tracker: this clone's files, and those published in the project that it has none of. */
function localFeatures(projectDir) {
  const own = filesIn(folderOf(projectDir)).map((path) => ({ title: publishedState(path).title, url: publishedState(path).link, key: basename(path, '.md'), entries: readDecisions(path) }))
  const found = (gitIn(projectDir, ['grep', '-lzE', '--untracked', `^# ${TITLE}`, '--', '*.md']) ?? '').split('\0').filter((at) => at && !own.some(({ url }) => url === at))
  const others = found.map((at) => fromFile(projectDir, at)).filter(({ title }) => title.startsWith(TITLE))
  return [...own, ...others.map(({ title, url, body }) => ({ title: title.slice(TITLE.length), url, key: FEATURE.exec(body)?.[1], entries: entriesOf(withoutCode(body)) }))]
}

/** Prints every decision the user answered, by feature, and the standing answers there are. */
async function answered(projectDir) {
  const features = (await isLocal(projectDir))
    ? localFeatures(projectDir)
    : listed(projectDir).map(({ title, url, body }) => ({ title: title.slice(TITLE.length), url, key: FEATURE.exec(body)?.[1], entries: entriesOf(withoutCode(body)) }))
  // One feature's decisions published twice, as after --recreate, are one case. gh lists the newest first.
  const once = features.filter(({ key }, at) => !key || features.findIndex((each) => each.key === key) === at)
  const settled = once.map((feature) => ({ ...feature, entries: feature.entries.filter(({ fields }) => fields[ANSWER]) })).filter(({ url, entries }) => url && entries.length)
  const lines = settled.flatMap(({ title, url, entries }) => [
    `${title} (${url})`,
    ...entries.flatMap(({ id, question, fields }) => [`  ${id}: ${question}`, ...['Decided', ANSWER, PROPOSED].filter((name) => fields[name]).map((name) => `    ${name}: ${fields[name]}`)]),
  ])
  if (settled.length < 2) lines.push(`${settled.length === 1 ? 'Only one feature has' : 'No feature has'} an answered decision, and a standing answer takes two: there is nothing to propose.`)
  const standing = standingAnswers(standingText(projectDir))
  lines.push(standing.length ? 'Standing answers:' : `No standing answers in ${STANDING}.`, ...standing.map((answer) => `  "${answer}"`))
  process.stdout.write(`${lines.join('\n')}\n`)
}

/** What the default branch holds of the standing answers, empty when it has none. */
function standingText(projectDir) {
  const shown = (ref) => gitIn(projectDir, ['show', `${ref}:./${STANDING}`])
  try {
    return shown(defaultBranch(projectDir)) ?? ''
  } catch {
    // No origin, as a project on a local tracker may have none: its own main or master, as pack-lint.mjs reads it.
    return shown('main') ?? shown('master') ?? ''
  }
}

/** The decisions issues of the user gh is signed in as. Anyone may file an issue by that title on a public repo, with answers of their own. */
function listed(projectDir) {
  const run = runGh(projectDir, ['list', '--author', '@me', '--state', 'all', '--limit', '500', '--search', `in:title "${TITLE.trim()}"`, '--json', 'title,body,url'])
  if (run.status !== 0) throw new Stop(`gh couldn't list the decisions issues: ${ghError(run)}`)
  return JSON.parse(run.stdout).filter(({ title }) => title.startsWith(TITLE))
}

/** [text] from its first heading of level two that stands outside a code block. */
function fromFirstSection(text) {
  let fenced = false
  const lines = text.split(/\r?\n/)
  const first = lines.findIndex((line) => {
    if (/^\s{0,3}(?:```|~~~)/.test(line)) fenced = !fenced
    return !fenced && /^##\s/.test(line)
  })
  return first < 0 ? '' : lines.slice(first).join('\n')
}

/** The entries the decisions issue at [link] holds, as published, or a Stop when it is another issue, whose text would be lost. */
function decisionsIssue(projectDir, link, wanted) {
  if (!LINK.test(link)) throw new Stop(`on GitHub the decisions are an issue: --to is the link of the one created before, not "${link}".`)
  const { title, body, createdAt } = viewed(projectDir, link)
  if (!title.startsWith(TITLE)) throw new Stop(`${link} is "${title}", not a decisions issue, and publishing would overwrite it. Leave --to out to create one.`)
  if (title !== wanted) throw new Stop(`${link} is "${title}", and this feature's would be "${wanted}". Publishing would overwrite another feature's decisions: give the --title that issue has if it is this one's, or leave --to out.`)
  return publishedEntries(body, createdAt)
}

/** The issue gh shows at [link], a link or a number. */
function viewed(projectDir, link) {
  const run = runGh(projectDir, ['view', link, '--json', 'title,body,createdAt,url'])
  if (run.status !== 0) throw new Stop(`gh couldn't read ${link}: ${ghError(run)}. If ${link} is gone, publish again with --recreate`)
  return JSON.parse(run.stdout)
}

/** The entries in a decisions issue's [body], by id, as published [at]. */
const publishedEntries = (body, at) => Object.fromEntries(entriesOf(withoutCode(body)).map(({ id, fields }) => [id, { at, decided: fields.Decided, answer: fields[ANSWER], outcome: fields[OUTCOME], earlier: fields[EARLIER] }]))
const inPublished = (there) => (there?.title.startsWith(TITLE) ? publishedEntries(there.body, there.createdAt) : {})

/** Writes the issue as the file [at], and gives its path. */
function inFile(projectDir, { title, body, at }) {
  if (!at) throw new Stop("a local tracker keeps its issues as files: name this one with --to <path>, beside the feature's own.")
  const file = resolve(projectDir, at)
  if (existsSync(file) && !readFileSync(file, 'utf8').startsWith(`# ${TITLE}`)) throw new Stop(`${at} holds something else, which publishing would overwrite. Name a file of the decisions' own.`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `# ${title}\n\n${body}`)
  return at
}

/** Creates the issue, or edits the one published [before], with [body] on gh's stdin, and gives its link. */
function onGitHub(projectDir, { title, body, before }) {
  const run = runGh(projectDir, [...(before ? ['edit', before] : ['create']), '--title', title, '--body-file', '-'], body)
  if (run.status !== 0) throw new Stop(`gh couldn't ${before ? 'update' : 'create'} the decisions issue: ${ghError(run)}${before ? `. If ${before} is gone, publish again with --recreate` : ''}`)
  const link = before ?? run.stdout.trim().split('\n').at(-1)
  if (!LINK.test(link)) throw new Stop('gh created the decisions issue and printed no link. Find it on the tracker and publish again with --to <its link>.')
  return link
}

if (process.argv[1] === SCRIPT) {
  try {
    await main(process.argv.slice(2), process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `decisions failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
