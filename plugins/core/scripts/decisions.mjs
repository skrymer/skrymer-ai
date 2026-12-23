#!/usr/bin/env node
/**
 * The decisions a sign-off took itself instead of waiting for the user (ADR 0060): one file for the
 * feature, published as one issue on the project's tracker, which the user reviews once it is done.
 *
 *   node decisions.mjs path [--of <decisions issue>]               the feature's file, its folder made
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
 * while the sign-off that first published it runs. A published entry stays, and one answered keeps what was decided.
 * What standing answers settled is listed apart, under APPLIED, a line for each row of the pack:
 * `- <row id>: "<the answer>" — <what was done>`.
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
 *
 * `answered` lists each decision with the user's answer, for the review to see which kind they settled the same
 * way in two features: from the tracker, the issues the signed-in user created, or on a local one from the files
 * beside this one. One nobody answered isn't listed. An entry's `Standing answer` line keeps what came of a proposal.
 *
 * Standing answers are the user's own, for every feature: `docs/standing-answers.md`, one a line,
 * `- <yyyy-mm-dd>: "<their words>"`. Only what the default branch holds counts, so a sign-off can't
 * write the answer it then cites.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { defaultBranch } from './branch.mjs'
import { gitIn, loadConfig } from './config.mjs'
import { eventsFile, readEvents } from './events.mjs'
import { issueAt } from './session-ledger.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')
const GH_TIMEOUT_MS = 30_000

/** The heading what standing answers settled is listed under. */
export const APPLIED = 'Settled by your standing answers'

/** The decisions file of the feature the repo at [dir] works on, or null outside a repo or on no branch. */
export function decisionsFile(dir) {
  const at = issueAt(dir)
  const common = at?.common ?? gitIn(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const branch = at?.issues[0] ?? gitIn(dir, ['symbolic-ref', '-q', '--short', 'HEAD'])
  return common && branch ? join(common, 'skrymer-ai', 'decisions', `${String(branch).replaceAll(/[^\w.-]+/g, '-')}.md`) : null
}

const publishedFile = (path) => path.replace(/\.md$/, '.published.json')
/** Where a project keeps the user's standing answers. */
export const STANDING = 'docs/standing-answers.md'
/** What each entry says, in the order it is read. */
export const FIELDS = ['Finding', 'Decided', 'Why', 'Other options', 'Commit', 'Undo']
const ANSWER = 'Your answer'
/** What came of proposing a standing answer from an entry: `declined: "<the wording>"`, or `added: "…"`. */
const PROPOSED = 'Standing answer'

class Stop extends Error {}

/** The entries of the decisions file at [path], each `{ id, question, fields }`, or null when there is none. */
export function readDecisions(path) {
  return existsSync(path) ? entriesOf(linesOf(path)) : null
}

function entriesOf(lines) {
  const entries = []
  for (const line of lines) {
    const heading = HEADING.exec(line)
    if (heading) entries.push({ id: heading[1], question: heading[2].trim(), fields: {} })
    const field = /^[-*]\s+\*\*([^*:]+)(?::\*\*|\*\*:)\s*(.*)$/.exec(line)
    if (field && entries.length) entries.at(-1).fields[field[1]] = field[2].trim()
  }
  return entries
}

const HEADING = /^##\s+(D-\d+):?\s*(.*)$/
/** A heading meant as an entry's that HEADING doesn't read, whose fields would fall to the entry above. */
const ALMOST = /^#{1,6}\s+[*_]*D-?\s?\d+/i

/** The headings of the file at [path] that name a decision in another form than an entry's. */
export const misnamed = (path) => (existsSync(path) ? linesOf(path).filter((line) => ALMOST.test(line) && !HEADING.test(line)) : [])

/** The lines of the file at [path], less those of a code block, whose entries are examples. */
const linesOf = (path) => withoutCode(readFileSync(path, 'utf8'))

function withoutCode(text) {
  let inCode = false
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const fence = /^\s{0,3}(?:```|~~~)/.test(line)
      if (fence) inCode = !inCode
      return !fence && !inCode
    })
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
    const [, id, answer] = /^[-*]\s+(\S+):\s+"([^"]+)"/.exec(straight(line)) ?? []
    return id ? [{ id, answer }] : []
  })
}

/** [text] with straight quotes and no emphasis, as two copies of the same words may differ in both. */
export const straight = (text) => text.replaceAll(/[“”]/g, '"').replaceAll(/[‘’]/g, "'").replaceAll('**', '')

/** When the sign-off running on the branch at [dir] was first planned, or null when none runs. */
export function runningSince(dir) {
  const at = issueAt(dir)
  if (!at) return null
  const events = readEvents(eventsFile(at.common, at.issues[0])).filter((event) => event?.branch === at.branch)
  const plan = events.slice(events.findLastIndex(({ type }) => type === 'sign-off-done') + 1).find(({ type, ends }) => type === 'sign-off-plan' && ends)
  return plan ? Date.parse(plan.at) : null
}

/**
 * What is wrong with [entries]: an id used twice, an empty question or field, a commit two of them share, one
 * that was [published], by its id, and is gone or changed under the user's answer, or an answer they can't have
 * given: to one not published, or first published in the sign-off running [since].
 */
export function decisionProblems(entries, published = {}, since = null) {
  const problems = Object.keys(published)
    .filter((id) => !entries.some((entry) => entry.id === id))
    .map((id) => `${id}: was published for the user's review, and its entry is gone. Put it back: one they overturned keeps its entry, with their words.`)
  const seen = new Set()
  const commits = new Map()
  for (const { id, question, fields } of entries) {
    if (seen.has(id)) problems.push(`${id}: two decisions share this id.`)
    seen.add(id)
    const missing = [...(question ? [] : ['question']), ...FIELDS.filter((name) => !fields[name])]
    if (missing.length) problems.push(`${id}: the decision has no ${missing.join(', ')}, and the user can't review it without. The entry gives each on a line of its own, "- **Undo:** …".`)
    const before = published[id]
    if (fields[ANSWER] && !before) problems.push(`${id}: holds an answer of the user's, and was never published for them to see. Drop it, publish, and add their words once they have looked.`)
    else if (fields[ANSWER] && !before.answer && since !== null && Date.parse(before.at) >= since) problems.push(`${id}: holds an answer of the user's, and the sign-off that decided it still runs. They review it once that is over: one given up is ended with sign-off.mjs done. If they settled the question meanwhile, write their words on the issue and make the cell RULED.`)
    else if (before?.answer && fields[ANSWER] === before.answer && fields.Decided !== before.decided) problems.push(`${id}: what was decided changed under the user's answer, "${before.answer}", which was to "${before.decided}". Put it back, or log the change as a decision of its own.`)
    const commit = fields.Commit
    if (!commit || commit === 'none') continue
    if (!/^[0-9a-f]{7,40}$/.test(commit)) problems.push(`${id}: its Commit reads "${commit}"; it is the commit that holds the decision, or none when it changed nothing.`)
    else if (commits.has(commit.slice(0, 7))) problems.push(`${id}: shares commit ${commit} with ${commits.get(commit.slice(0, 7))}. Each decision that changed code is a commit of its own, so the user can undo one without the other.`)
    else commits.set(commit.slice(0, 7), id)
  }
  return problems
}

const hashOf = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

/** Where the decisions at [path] were published as they stand, or null when they weren't, or changed since. */
export function publishedAt(path) {
  const { link, hash } = publishedState(path)
  return link && existsSync(path) && hash === hashOf(path) ? link : null
}

/**
 * What was last published of the decisions at [path]: its `link`, the file's `hash` and its `entries`, by id, each
 * with when it was first published, what was decided and the user's answer; empty when nothing was, or the record can't be read.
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

Each says what was decided, the other options, and how to undo it. To answer or change them, run /core:review-decisions in a session on this repo, or comment here first: a change is made test-first, and your words go into its entry. Edits to this text are lost, as it is written anew each time.
`

const USAGE = 'usage: decisions.mjs path [--of <decisions issue>], decisions.mjs publish --title "<the feature>" [--to <path or issue link>] [--recreate], decisions.mjs publish --of <decisions issue>, or decisions.mjs answered'
const LINK = /^https?:\/\/\S+$/

async function main(args, projectDir) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { title: { type: 'string' }, to: { type: 'string' }, recreate: { type: 'boolean' }, of: { type: 'string' } } })
  if (positionals.length !== 1 || !['path', 'publish', 'answered'].includes(positionals[0])) throw new Stop(USAGE)
  if (positionals[0] === 'answered') return answered(projectDir)
  const path = values.of ? await fileOf(projectDir, values.of) : decisionsFile(projectDir)
  if (!path) throw new Stop('this checkout is on no branch, and the decisions are kept for the one the feature is on. Switch to it.')
  if (positionals[0] === 'publish') return publish(path, values, projectDir)
  mkdirSync(dirname(path), { recursive: true })
  process.stdout.write(`${path}\n`)
}

async function publish(path, { title: given, to, recreate }, projectDir) {
  const before = publishedState(path)
  const feature = given ?? before.title
  if (!feature) throw new Stop(USAGE)
  const entries = readDecisions(path)
  if (!entries) throw new Stop(`no decisions at ${path}.`)
  if (!entries.length && !appliedAnswers(path).length) throw new Stop(`${path} holds no decision. An entry starts with a heading, "## D-1: <the question>". With nothing decided there is nothing to publish.`)
  const title = `${TITLE}${feature}`
  const local = await isLocal(projectDir)
  const at = recreate ? undefined : (to ?? before.link)
  const known = !local && at && at !== before.link ? decisionsIssue(projectDir, at, title) : {}
  const published = { ...known, ...before.entries }
  const problems = [...misnamed(path).map((line) => `"${line}": an entry's heading reads "## D-<n>: <the question>".`), ...decisionProblems(entries, published, runningSince(projectDir))]
  if (problems.length) throw new Stop(`the decisions can't be reviewed as they stand:\n${problems.map((each) => `- ${each}`).join('\n')}`)
  const body = `${INTRO}\n${fromFirstSection(readFileSync(path, 'utf8'))}`
  const link = local ? inFile(projectDir, { title, body, at }) : onGitHub(projectDir, { title, body, before: at })
  const now = new Date().toISOString()
  const recorded = Object.fromEntries(entries.map(({ id, fields }) => [id, { at: published[id]?.at ?? now, decided: fields.Decided, answer: fields[ANSWER] }]))
  writeFileSync(publishedFile(path), `${JSON.stringify({ link, title: feature, hash: hashOf(path), entries: recorded })}\n`)
  const waiting = entries.filter(({ fields }) => !fields[ANSWER]).length
  process.stdout.write(`${waiting} of ${entries.length} ${entries.length === 1 ? 'decision' : 'decisions'} ${waiting === 1 ? 'waits' : 'wait'} for the user's review: ${link}\n`)
}

const TITLE = 'Decisions to review: '

async function isLocal(projectDir) {
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  // A config that can't be read could name a local tracker, whose findings no public one should hold.
  const unread = errors ?? config?.contextErrors.filter((error) => error.startsWith('tracker.kind:'))
  if (unread?.length) throw new Stop(`the project config has errors, so the tracker isn't known:\n${unread.map((each) => `- ${each}`).join('\n')}`)
  return config?.tracker.kind === 'local'
}

/** The folder that holds every feature's decisions file. */
function folderOf(projectDir) {
  const common = gitIn(projectDir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!common) throw new Stop(`${projectDir} is in no git repository.`)
  return join(common, 'skrymer-ai', 'decisions')
}

/** Every decisions file in [folder]. */
const filesIn = (folder) => (existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.md')).map((name) => join(folder, name)) : [])

/** The decisions file published as [issue], its link, number or path, written from the issue itself where this clone has none. */
async function fileOf(projectDir, issue) {
  const folder = folderOf(projectDir)
  const number = /(?:^#?|\/issues\/)(\d+)$/.exec(issue)?.[1]
  const known = filesIn(folder).find((path) => {
    const { link } = publishedState(path)
    return link && (link === issue || (number && link.endsWith(`/issues/${number}`)))
  })
  if (known) return known
  if (await isLocal(projectDir)) throw new Stop(`no decisions of this repo were published at ${issue}. The files are in ${folder}.`)
  const { title, body, createdAt, url } = viewed(projectDir, number ?? issue)
  if (!title.startsWith(TITLE)) throw new Stop(`${issue} is "${title}", not a decisions issue.`)
  const path = join(folder, `issue-${number ?? basename(url)}.md`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(path, fromFirstSection(body))
  writeFileSync(publishedFile(path), `${JSON.stringify({ link: url, title: title.slice(TITLE.length), hash: hashOf(path), entries: publishedEntries(body, createdAt) })}\n`)
  return path
}

/** Prints every decision the user answered, by feature, and the standing answers there are. */
async function answered(projectDir) {
  const features = (await isLocal(projectDir))
    ? filesIn(folderOf(projectDir)).map((path) => ({ title: publishedState(path).title, url: publishedState(path).link, entries: readDecisions(path) }))
    : listed(projectDir).map(({ title, url, body }) => ({ title: title.slice(TITLE.length), url, entries: entriesOf(withoutCode(body)) }))
  const settled = features.map((feature) => ({ ...feature, entries: feature.entries.filter(({ fields }) => fields[ANSWER]) })).filter(({ url, entries }) => url && entries.length)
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
  try {
    return gitIn(projectDir, ['show', `${defaultBranch(projectDir)}:./${STANDING}`]) ?? ''
  } catch {
    return ''
  }
}

/** The decisions issues of the user gh is signed in as. Anyone may file an issue by that title on a public repo, with answers of their own. */
function listed(projectDir) {
  const run = runGh(projectDir, ['list', '--author', '@me', '--state', 'all', '--limit', '500', '--search', `in:title "${TITLE.trim()}"`, '--json', 'title,body,url'])
  if (run.status !== 0) throw new Stop(`gh couldn't list the decisions issues: ${(run.stderr || run.error?.message || 'no output').trim()}`)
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
  return lines.slice(first).join('\n')
}

/** Runs gh with [args] in [projectDir], [input] on its stdin. */
function runGh(projectDir, args, input) {
  const [gh, ...ghArgs] = (process.env.SKRYMER_AI_GH ?? 'gh').split(/\s+/).filter(Boolean)
  return spawnSync(gh, [...ghArgs, 'issue', ...args], { cwd: projectDir, input, encoding: 'utf8', timeout: GH_TIMEOUT_MS })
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
  if (run.status !== 0) throw new Stop(`gh couldn't read ${link}: ${(run.stderr || run.error?.message || 'no output').trim()}`)
  return JSON.parse(run.stdout)
}

/** The entries in a decisions issue's [body], by id, as published [at]. */
const publishedEntries = (body, at) => Object.fromEntries(entriesOf(withoutCode(body)).map(({ id, fields }) => [id, { at, decided: fields.Decided, answer: fields[ANSWER] }]))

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
  if (run.status !== 0) throw new Stop(`gh couldn't ${before ? 'update' : 'create'} the decisions issue: ${(run.stderr || run.error?.message || 'no output').trim()}${before ? `. If ${before} is gone, publish again with --recreate` : ''}`)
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
