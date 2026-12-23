#!/usr/bin/env node
/**
 * The decisions a sign-off took itself instead of waiting for the user (ADR 0060): one file for the
 * feature, published as one issue on the project's tracker, which the user reviews once it is done.
 *
 *   node decisions.mjs path                                        the feature's file, its folder made
 *   node decisions.mjs publish --title "<the feature>" [--to <path or issue link>]
 *
 * The file is the feature's own, `<git common dir>/skrymer-ai/decisions/<issue or branch>.md`, so a
 * later round, session or worktree adds to it and two features never share one. The resolutions pack's
 * rows cite its entries. An entry is
 * a heading, `## D-<n>: <the question>`, and one line for each of FIELDS, `- **Finding:** …`.
 * `Commit` is the commit that holds the decision, its own, or `none` when it changed nothing.
 * `Your answer` is added once the user has reviewed it, in their words, so never before it was published.
 * What standing answers settled is listed apart, under APPLIED, a line for each row of the pack:
 * `- <row id>: "<the answer>" — <what was done>`.
 *
 * `publish` checks the entries, then creates the issue on GitHub, or updates the one it created before,
 * and prints its link with how many decisions still wait for review. On a local tracker it writes the
 * file at the path `--to` names; on GitHub `--to` is the link of an issue created before, for a clone that
 * doesn't know it. What it published is kept beside the file, in `<name>.published.json`, so
 * pack-lint.mjs can hold the close to it. `SKRYMER_AI_GH` names another command to run in place of gh.
 *
 * Standing answers are the user's own, for every feature: `docs/standing-answers.md`, one a line,
 * `- <yyyy-mm-dd>: "<their words>"`. Only what the default branch holds counts, so a sign-off can't
 * write the answer it then cites.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gitIn, loadConfig } from './config.mjs'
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

class Stop extends Error {}

/** The entries of the decisions file at [path], each `{ id, question, fields }`, or null when there is none. */
export function readDecisions(path) {
  if (!existsSync(path)) return null
  const entries = []
  for (const line of linesOf(path)) {
    const heading = HEADING.exec(line)
    if (heading) entries.push({ id: heading[1], question: heading[2].trim(), fields: {} })
    const field = /^[-*]\s+\*\*([^*:]+)(?::\*\*|\*\*:)\s*(.*)$/.exec(line)
    if (field && entries.length) entries.at(-1).fields[field[1]] = field[2].trim()
  }
  return entries
}

const HEADING = /^##\s+(D-\d+):?\s*(.*)$/

/** The lines of the file at [path], less those of a code block, whose entries are examples. */
function linesOf(path) {
  let inCode = false
  return readFileSync(path, 'utf8')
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

/**
 * What is wrong with [entries]: an id used twice, an empty question or field, a commit two of them share, or
 * an answer of the user's to one not yet [published], given as its id, that they can't have seen.
 */
export function decisionProblems(entries, published = []) {
  const problems = []
  const seen = new Set()
  const commits = new Map()
  for (const { id, question, fields } of entries) {
    if (seen.has(id)) problems.push(`${id}: two decisions share this id.`)
    seen.add(id)
    const missing = [...(question ? [] : ['question']), ...FIELDS.filter((name) => !fields[name])]
    if (missing.length) problems.push(`${id}: the decision has no ${missing.join(', ')}, and the user can't review it without. The entry gives each on a line of its own, "- **Undo:** …".`)
    if (fields[ANSWER] && !published.includes(id)) problems.push(`${id}: holds an answer of the user's, and was never published for them to see. Drop it, publish, and add their words once they have looked.`)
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

/** What was last published of the decisions at [path]: its `link`, the file's `hash` and the `ids` of its entries; empty when nothing was, or the record can't be read. */
export function publishedState(path) {
  try {
    return { ids: [], ...JSON.parse(readFileSync(publishedFile(path), 'utf8')) }
  } catch {
    return { ids: [] }
  }
}

/** The standing answers in [text], the words of each. */
export const standingAnswers = (text) => [...straight(text).matchAll(/^[-*] \d{4}-\d{2}-\d{2}: "([^"]+)"\.?\s*$/gm)].map((match) => match[1])

const INTRO = `The sign-off took these decisions itself, so it didn't have to wait. None of them is approved until you have looked at it.

Each says what was decided, the other options, and how to undo it. To change one, say so in a session on this repo, or in a comment here: the change is made test-first, and your words go into its entry. Edits to this text are lost, as it is written anew each time.
`

const USAGE = 'usage: decisions.mjs path, or decisions.mjs publish --title "<the feature>" [--to <path or issue link>]'
const LINK = /^https?:\/\/\S+$/

async function main(args, projectDir) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { title: { type: 'string' }, to: { type: 'string' } } })
  if (positionals.length !== 1 || !['path', 'publish'].includes(positionals[0])) throw new Stop(USAGE)
  const path = decisionsFile(projectDir)
  if (!path) throw new Stop('this checkout is on no branch, and the decisions are kept for the one the feature is on. Switch to it.')
  if (positionals[0] === 'publish') return publish(path, values, projectDir)
  mkdirSync(dirname(path), { recursive: true })
  process.stdout.write(`${path}\n`)
}

async function publish(path, { title: feature, to }, projectDir) {
  if (!feature) throw new Stop(USAGE)
  const entries = readDecisions(path)
  if (!entries) throw new Stop(`no decisions at ${path}.`)
  if (!entries.length && !appliedAnswers(path).length) throw new Stop(`${path} holds no decision. An entry starts with a heading, "## D-1: <the question>". With nothing decided there is nothing to publish.`)
  const before = publishedState(path)
  const problems = decisionProblems(entries, before.ids)
  if (problems.length) throw new Stop(`the decisions can't be reviewed as they stand:\n${problems.map((each) => `- ${each}`).join('\n')}`)
  const { config } = await loadConfig(projectDir, PLUGIN_ROOT)
  const title = `${TITLE}${feature}`
  const text = readFileSync(path, 'utf8')
  const body = `${INTRO}\n${text.slice(text.search(/^##\s/m))}`
  const link = config?.tracker.kind === 'local' ? inFile(projectDir, { title, body, at: to ?? before.link }) : onGitHub(projectDir, { title, body, before: to ?? before.link })
  writeFileSync(publishedFile(path), `${JSON.stringify({ link, hash: hashOf(path), ids: entries.map(({ id }) => id) })}\n`)
  const waiting = entries.filter(({ fields }) => !fields[ANSWER]).length
  process.stdout.write(`${waiting} of ${entries.length} ${entries.length === 1 ? 'decision' : 'decisions'} ${waiting === 1 ? 'waits' : 'wait'} for the user's review: ${link}\n`)
}

const TITLE = 'Decisions to review: '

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
  if (before && !LINK.test(before)) throw new Stop(`on GitHub the decisions are an issue: --to is the link of the one created before, not "${before}".`)
  const [gh, ...ghArgs] = (process.env.SKRYMER_AI_GH ?? 'gh').split(/\s+/).filter(Boolean)
  const action = before ? ['edit', before] : ['create']
  const run = spawnSync(gh, [...ghArgs, 'issue', ...action, '--title', title, '--body-file', '-'], { cwd: projectDir, input: body, encoding: 'utf8', timeout: GH_TIMEOUT_MS })
  if (run.status !== 0) throw new Stop(`gh couldn't ${before ? 'update' : 'create'} the decisions issue: ${(run.stderr || run.error?.message || 'no output').trim()}${before ? `. If ${before} is gone, delete ${publishedFile(decisionsFile(projectDir))} and publish again` : ''}`)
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
