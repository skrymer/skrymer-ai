/**
 * The list of the parts of an issue's criteria (ADR 0049), which `core:tdd` has made before the build and
 * fills in as it goes: `skrymer-ai/parts/<issue>.md` in the repo's git dir, in the form of the acceptance
 * ledger's report (ledger-report.mjs). A row quotes the words of its criterion that name one part, `AC-2.a`
 * being of the issue's second, and is answered by `MET (test: <name>)` with its mutation under `Mutations`,
 * `MET (probe: <value>)` or `MET (unpinned: <file:line>)`.
 *
 * The preflight holds the sign-off to it. It can't tell that one row hides two parts, or that a mutation
 * breaks more than its own, so a list with no problem is no evidence that a criterion is met. The acceptance
 * ledger judges that, and is never told of the list.
 *
 * save-parts.mjs writes the list, since Claude Code can refuse the agent's own write under `.git`.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withoutCode } from './issue-states.mjs'
import { criteriaWithLevels, flat } from './issue-text.mjs'
import { criterionOf, mutationsOf, testRows } from './ledger-report.mjs'
import { cells } from './markdown-table.mjs'
import { isRecorded } from './red-log.mjs'

const RED_PROOF = join(dirname(fileURLToPath(import.meta.url)), 'red-proof.mjs')
/** An answer as a row gives it; a test's name may hold parentheses of its own. */
const ANSWER = /^\**MET \((test|probe|unpinned): (.+)\)\**$/

const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).stdout.trim()
const inGitDir = (dir, path) => resolve(dir, git(dir, 'rev-parse', '--git-path', `skrymer-ai/${path}`))

/** Whether a comment's [association], as GitHub names it, is of someone who can write to the repo. */
const mayWrite = (association) => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(association)

/**
 * Whether a [comment] gives acceptance criteria: a checklist under a heading or a bold label that calls it so,
 * up to the next one. Any other checklist in a comment is a list of things to do.
 */
function givesCriteria(comment) {
  let named = false
  return withoutCode(comment.split(/\r?\n/)).some((line) => {
    if (/^\s*[-*+]\s+\[[ xX]\]\s/.test(line)) return named
    if (/^(?:#{1,6}\s|\*\*)/.test(line)) named = /^(?:#{1,6}\s+|\*\*)acceptance criteria\b/i.test(line)
    return false
  })
}

/** What [issue]'s list is named by: its number, or a local issue's path from the project, less `.md`, with a dash for each sign a file name or a label can't hold. */
const nameOf = (projectDir, issue) => (/^\d+$/.test(issue) ? issue : relative(projectDir, resolve(projectDir, issue)).replace(/\.md$/, '').replace(/[^\w.-]+/g, '-'))

/** Whether [path] is a list of parts of the project at [projectDir], not an acceptance ledger's report. */
export const isPartsList = (projectDir, path) => existsSync(path) && dirname(realpathSync(path)) === inGitDir(realpathSync(projectDir), 'parts')

/** The file a report's [mutation] names from the repo's top, as the project at [projectDir] sees it, which is how red-proof logs it. */
export const fileInProject = (projectDir, { file }) => relative(realpathSync(projectDir), resolve(realpathSync(git(projectDir, 'rev-parse', '--show-toplevel')), file))

/** How often the text [find] is in the project's [file]; a mutation replaces text that is there exactly once. */
function timesIn(projectDir, file, find) {
  try {
    return readFileSync(resolve(projectDir, file), 'utf8').split(find).length - 1
  } catch {
    return 0
  }
}

/**
 * The log of a red the recorder wrote for [test] and the mutation of [file], [find] and [replace], or null.
 * A red proves the row whatever changed since, unless the text its mutation replaces did.
 */
export function redOf(projectDir, { file, find, replace, test }) {
  const reds = inGitDir(projectDir, 'red')
  if (!existsSync(reds) || timesIn(projectDir, file, find) !== 1) return null
  const logs = readdirSync(reds).filter((name) => name.endsWith('.log')).map((name) => join(reds, name))
  return logs.find((log) => {
    const text = readFileSync(log, 'utf8')
    return text.endsWith(`\nred: ${test}\n`) && text.includes(`\nmutation: ${file}: "${find}" → "${replace}"\n`) && isRecorded(log)
  }) ?? null
}

/** [text] as a quote is held against its criterion: on one line, without quotation marks, emphasis, backticks or a pipe's escape. */
export const plain = (text) => flat(text.replaceAll('\\|', '|')).replace(/["'`*_]/g, '').trim()

/**
 * The tests [issue]'s list names as pinning a part, or null when it has no list. An issue given by its number may be a local
 * one, whose list is named by its file, `<folder>/issues/<number>-<title>`.
 */
export function provedTests(projectDir, issue) {
  const folder = inGitDir(projectDir, 'parts')
  const local = new RegExp(`(?:^|-)issues-0*${issue}-.*\\.md$`)
  const file = !existsSync(folder) ? undefined : existsSync(join(folder, `${issue}.md`)) ? `${issue}.md` : readdirSync(folder).find((name) => local.test(name))
  return file ? testRows(readFileSync(join(folder, file), 'utf8')).rows.map(({ test }) => test) : null
}

/** The rows of the [list]'s table, each `{ id, words, answer }`, answered or not. */
const rowsOf = (list) =>
  list
    .split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .map(cells)
    .filter(([id]) => id !== 'id' && !/^:?-+:?$/.test(id))
    .map(([id, words = '', answer = '']) => ({ id, words, answer }))

/** The stretches of [criterion] that none of [quotes] holds, less those that only join two parts. */
function unquoted(criterion, quotes) {
  const held = Array(criterion.length).fill(false)
  for (const quote of quotes) for (let at = criterion.indexOf(quote); quote && at >= 0; at = criterion.indexOf(quote, at + 1)) held.fill(true, at, at + quote.length)
  const left = [...criterion].map((sign, i) => (held[i] ? '\n' : sign)).join('')
  return left.split(/\n+/).map((words) => words.trim()).filter((words) => words.replace(/\b(?:and|or)\b/gi, '').match(/[\p{L}\p{N}]/u))
}

const called = (issue) => (/^\d+$/.test(issue) ? `issue #${issue}` : `the issue "${issue}"`)
const listOf = (projectDir, issue) => inGitDir(projectDir, `parts/${nameOf(projectDir, issue)}.md`)
const proveWith = (projectDir, issue) => `node ${RED_PROOF} --ledger ${listOf(projectDir, issue)} --label parts-${nameOf(projectDir, issue)}`
/** The criteria of an issue's [text], each `{ text, low }`, its text as a quote is held against it. */
const criteriaOf = (text) => criteriaWithLevels(text).map(({ words, level }) => ({ text: plain(words), low: level === 'low' }))

/**
 * What the sign-off's preflight says of [issue]'s list, its text being [text], or null when it can't be read:
 * `problems` that stop it and `warnings` that don't, each a line naming the issue and the row or criterion.
 * [comments] reads what was said under an issue whose text has no criteria, each `{ authorAssociation, body }`.
 */
export function checkParts(projectDir, issue, text, comments = () => []) {
  const name = called(issue)
  if (text === null) return { problems: [], warnings: [`${name} could not be read, so the parts of its criteria were not checked.`] }
  const criteria = criteriaOf(text)
  if (!criteria.length) {
    const giving = comments().filter(({ body }) => givesCriteria(body))
    if (giving.some(({ authorAssociation }) => mayWrite(authorAssociation))) {
      return { problems: [`${name} has its acceptance criteria in a comment, where nothing reads them. Move them to the issue's body, under an "Acceptance criteria" heading, and make the list of their parts as the planning step of core:tdd says.`], warnings: [] }
    }
    return { problems: [], warnings: giving.length ? [`${name} has acceptance criteria in a comment by someone who can't write to the repo, so they count for nothing. If the change should meet them, put them in the issue's body.`] : [] }
  }
  const path = listOf(projectDir, issue)
  if (!existsSync(path)) {
    return { problems: [`${name} has no list of its criteria's parts at ${path}, so nothing shows that each part has a test. Make it as the planning step of core:tdd says, and fill it in as its step 5 does.`], warnings: [] }
  }
  const { faults, open, warnings } = judge(projectDir, issue, criteria, readFileSync(path, 'utf8'))
  return { problems: [...faults, ...open].sort((a, b) => a.at - b.at).map(({ line }) => line), warnings }
}

/**
 * Saves [list] as [issue]'s, whose text is [text], unless it has a fault: `{ faults }`, or where it is and what to do
 * next, `{ path, rows, answered, prove, warnings }`, `prove` being null while no row has a test. What is only still to do, an
 * empty answer or a red, is no fault.
 */
export function saveParts(projectDir, issue, text, list) {
  if (text === null) return { faults: [`${called(issue)} could not be read, so the list can't be held against its criteria. Give a GitHub issue's number, or the path of a local one's file, from the project's folder.`] }
  const criteria = criteriaOf(text)
  if (!criteria.length) return { faults: [`${called(issue)} has no checklist of acceptance criteria in its body, so it has no list of parts.`] }
  const { faults, warnings } = judge(projectDir, issue, criteria, list)
  if (faults.length) return { faults: faults.map(({ line }) => line) }
  const path = listOf(projectDir, issue)
  mkdirSync(dirname(path), { recursive: true })
  // Renamed into place, so a link there is replaced and never written through.
  const written = `${path}.${process.pid}`
  writeFileSync(written, list, { flag: 'wx' })
  renameSync(written, path)
  const answers = rowsOf(list).map(({ answer }) => answer)
  const tested = testRows(list).rows.length > 0
  return { path, rows: answers.length, answered: answers.filter(Boolean).length, prove: tested ? proveWith(projectDir, issue) : null, warnings }
}

/**
 * What is wrong with the [list] of an [issue] with these [criteria]: `faults` in the list itself, what is still `open`, an answer
 * or a proof of it that the build owes, each `{ at, line }` with its place among them all, and `warnings`.
 */
function judge(projectDir, issue, criteria, list) {
  const faults = []
  const open = []
  const warnings = []
  const about = (at, message) => `${called(issue)}, ${at}: ${message}`
  const add = (to) => (at, message) => to.push({ at: faults.length + open.length, line: about(at, message) })
  const fault = add(faults)
  const owe = add(open)
  const warn = (at, message) => warnings.push(about(at, message))
  const prove = proveWith(projectDir, issue)

  const rows = rowsOf(list)
  const { mutations, problems: unread } = mutationsOf(list)
  for (const problem of unread) fault('Mutations', problem)
  /** The low criteria whose parts may go untested, as one of them names a test. */
  const spared = new Set()
  criteria.forEach(({ text: criterion, low }, i) => {
    const mine = rows.filter(({ id }) => criterionOf(id) === `AC-${i + 1}`)
    const quotes = mine.map(({ words }) => plain(words))
    if (!quotes.length) return fault(`criterion ${i + 1}`, `no row of the list is of it, so nothing shows it has a test. Add one for each of its parts: "${criterion}"`)
    const left = unquoted(criterion, quotes)
    if (left.length) warn(`criterion ${i + 1}`, `no row quotes ${left.map((words) => `"${words}"`).join(' or ')}. Where that names a part, give it a row.`)
    if (!low || mine.some(({ answer }) => !answer)) return
    spared.add(`AC-${i + 1}`)
    if (!mine.some(({ answer }) => ANSWER.exec(answer)?.[1] === 'test')) warn(`criterion ${i + 1}`, 'it is marked low, and one of its parts needs a test: none has one.')
  })

  // The ledger's reader skips a row with no verdict, whose id counts here before it is answered.
  const answered = rows.map(({ id, answer }) => `| ${id} |  | ${answer || 'MISSING'} |`).join('\n')
  const misformed = new Map(testRows(answered).faults.map(({ id, message }) => [id, message]))
  const undone = new Map()
  for (const { id, words, answer } of rows) {
    const n = /^AC-(\d+)$/.exec(criterionOf(id))?.[1]
    const criterion = criteria[n - 1]?.text
    if (criterion === undefined) {
      fault(id, `the issue has no criterion ${n ?? `of that id; a row's is AC-<n>, or AC-<n>.a for one part of several`}. Its rows are numbered as its checklist is.`)
      continue
    }
    const quote = plain(words)
    if (!quote || !criterion.includes(quote)) fault(id, `"${words}" isn't in criterion ${n}, which reads "${criterion}". A row quotes the words of its criterion that name its part, unbroken; when the issue changed, the row is of what it said before.`)
    if (misformed.has(id)) {
      fault(id, misformed.get(id))
      continue
    }
    const [, kind, said] = ANSWER.exec(answer) ?? []
    if (!kind) (answer ? fault : owe)(id, `it has no answer. Write its test and fill in MET (test: <name>) with its mutation, or, where no test can reach it, MET (probe: <value>) or MET (unpinned: <file:line>).`)
    else if (kind === 'unpinned' && spared.has(criterionOf(id))) continue
    else if (kind !== 'test') warn(id, `no test pins this part (${kind}: ${said}).`)
    else if (!mutations.has(id)) fault(id, 'it names no mutation under the list\'s "Mutations" heading, so nothing shows that its test fails without the part.')
    else {
      const { find, replace, file: given } = mutations.get(id)
      const file = fileInProject(projectDir, { file: given })
      const same = JSON.stringify([file, find, replace])
      if (undone.has(same)) fault(id, `it has the same mutation as ${undone.get(same)}, so one of the two parts has no proof of its own. Give each the mutation that undoes it alone.`)
      else undone.set(same, id)
      const times = timesIn(projectDir, file, find)
      if (times !== 1) owe(id, `"${find}" is in ${file} ${times} times, and its mutation replaces text that is there exactly once. Name the text that delivers the part now, and prove it again: ${prove}`)
      else if (!redOf(projectDir, { file, find, replace, test: said.trim() })) owe(id, `no red is recorded for "${said}" and its mutation, so nothing shows that the test fails without the part. Prove it: ${prove}`)
    }
  }
  return { faults, open, warnings }
}
