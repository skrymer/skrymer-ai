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
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { criteriaIn, flat } from './issue-text.mjs'
import { criterionOf, mutationsOf, testRows } from './ledger-report.mjs'
import { cells } from './markdown-table.mjs'
import { isRecorded } from './red-log.mjs'

const RED_PROOF = join(dirname(fileURLToPath(import.meta.url)), 'red-proof.mjs')
/** An answer as a row gives it; a test's name may hold parentheses of its own. */
const ANSWER = /^\**MET \((test|probe|unpinned): (.+)\)\**$/

const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).stdout.trim()
const inGitDir = (dir, path) => resolve(dir, git(dir, 'rev-parse', '--git-path', `skrymer-ai/${path}`))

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
const plain = (text) => flat(text.replaceAll('\\|', '|')).replace(/["'`*_]/g, '').trim()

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

/**
 * What the sign-off's preflight says of [issue]'s list, its text being [text], or null when it can't be read:
 * `problems` that stop it and `warnings` that don't, each a line naming the issue and the row or criterion.
 * [comments] reads what was said under an issue whose text has no criteria.
 */
export function checkParts(projectDir, issue, text, comments = () => '') {
  const name = /^\d+$/.test(issue) ? `issue #${issue}` : `the issue "${issue}"`
  if (text === null) return { problems: [], warnings: [`${name} could not be read, so the parts of its criteria were not checked.`] }
  const criteria = criteriaIn(text).map((line) => plain(line.replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '')))
  if (!criteria.length) {
    const elsewhere = criteriaIn(comments()).length > 0
    return { problems: [], warnings: elsewhere ? [`${name} has its criteria in a comment, not in its body, so their parts were not checked. Move them to the body, and make their list.`] : [] }
  }
  const path = inGitDir(projectDir, `parts/${nameOf(projectDir, issue)}.md`)
  if (!existsSync(path)) {
    return { problems: [`${name} has no list of its criteria's parts at ${path}, so nothing shows that each part has a test. Make it as the planning step of core:tdd says, and fill it in as its step 5 does.`], warnings: [] }
  }
  const list = readFileSync(path, 'utf8')
  const prove = `node ${RED_PROOF} --ledger ${path} --label parts-${nameOf(projectDir, issue)}`
  const problems = []
  const warnings = []
  const stop = (at, message) => problems.push(`${name}, ${at}: ${message}`)
  const warn = (at, message) => warnings.push(`${name}, ${at}: ${message}`)

  const rows = rowsOf(list)
  const { mutations, problems: unread } = mutationsOf(list)
  for (const problem of unread) stop('Mutations', problem)
  criteria.forEach((criterion, i) => {
    const quotes = rows.filter(({ id }) => criterionOf(id) === `AC-${i + 1}`).map(({ words }) => plain(words))
    if (!quotes.length) return stop(`criterion ${i + 1}`, `no row of the list is of it, so nothing shows it has a test. Add one for each of its parts: "${criterion}"`)
    const left = unquoted(criterion, quotes)
    if (left.length) warn(`criterion ${i + 1}`, `no row quotes ${left.map((words) => `"${words}"`).join(' or ')}. Where that names a part, give it a row.`)
  })

  const faults = new Map(testRows(list).faults.map(({ id, message }) => [id, message]))
  const undone = new Map()
  for (const { id, words, answer } of rows) {
    const n = /^AC-(\d+)$/.exec(criterionOf(id))?.[1]
    const criterion = criteria[n - 1]
    if (criterion === undefined) {
      stop(id, `the issue has no criterion ${n ?? `of that id; a row's is AC-<n>, or AC-<n>.a for one part of several`}. Its rows are numbered as its checklist is.`)
      continue
    }
    const quote = plain(words)
    if (!quote || !criterion.includes(quote)) stop(id, `"${words}" isn't in criterion ${n}, which reads "${criterion}". A row quotes the words of its criterion that name its part, unbroken; when the issue changed, the row is of what it said before.`)
    if (faults.has(id)) {
      stop(id, faults.get(id))
      continue
    }
    const [, kind, said] = ANSWER.exec(answer) ?? []
    if (!kind) stop(id, `it has no answer. Write its test and fill in MET (test: <name>) with its mutation, or, where no test can reach it, MET (probe: <value>) or MET (unpinned: <file:line>).`)
    else if (kind !== 'test') warn(id, `no test pins this part (${kind}: ${said}).`)
    else if (!mutations.has(id)) stop(id, 'it names no mutation under the list\'s "Mutations" heading, so nothing shows that its test fails without the part.')
    else {
      const { find, replace, file: given } = mutations.get(id)
      const file = fileInProject(projectDir, { file: given })
      const same = JSON.stringify([file, find, replace])
      if (undone.has(same)) stop(id, `it has the same mutation as ${undone.get(same)}, so one of the two parts has no proof of its own. Give each the mutation that undoes it alone.`)
      else undone.set(same, id)
      const times = timesIn(projectDir, file, find)
      if (times !== 1) stop(id, `"${find}" is in ${file} ${times} times, and its mutation replaces text that is there exactly once. Name the text that delivers the part now, and prove it again: ${prove}`)
      else if (!redOf(projectDir, { file, find, replace, test: said.trim() })) stop(id, `no red is recorded for "${said}" and its mutation, so nothing shows that the test fails without the part. Prove it: ${prove}`)
    }
  }
  return { problems, warnings }
}
