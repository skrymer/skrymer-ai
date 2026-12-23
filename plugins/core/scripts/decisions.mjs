#!/usr/bin/env node
/**
 * The decisions a sign-off took itself instead of waiting for the user (ADR 0060): one file for the
 * feature, published as one issue on the project's tracker, which the user reviews once it is done.
 *
 *   node decisions.mjs publish <decisions.md> --title "<the feature>" [--to <path>]
 *
 * `decisions.md` lies beside the resolutions pack, and the pack's rows cite its entries. An entry is
 * a heading, `## D-<n>: <the question>`, and one line for each of FIELDS, `- **Finding:** …`.
 * `Commit` is the commit that holds the decision, its own, or `none` when it changed nothing.
 * `Your answer` is added once the user has reviewed it, in their words.
 *
 * `publish` checks the entries, then creates the issue on GitHub, or updates the one it created before,
 * and prints its link with how many decisions still wait for review. On a local tracker, or with
 * `--to`, it writes the file at that path. What it published is kept beside the file, in
 * `decisions.published.json`, so pack-lint.mjs can hold the close to it. `SKRYMER_AI_GH` names another
 * command to run in place of gh.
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
import { loadConfig } from './config.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')
const GH_TIMEOUT_MS = 30_000

/** The file of a sign-off's decisions, beside its resolutions pack. */
export const DECISIONS = 'decisions.md'
const PUBLISHED = 'decisions.published.json'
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
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const heading = /^##\s+(D-\d+):?\s*(.*)$/.exec(line)
    if (heading) entries.push({ id: heading[1], question: heading[2].trim(), fields: {} })
    const field = /^- \*\*([^*]+):\*\*\s*(.*)$/.exec(line)
    if (field && entries.length) entries.at(-1).fields[field[1]] = field[2].trim()
  }
  return entries
}

/** What is wrong with [entries]: an id used twice, an empty question or field, or a commit two of them share. */
export function decisionProblems(entries) {
  const problems = []
  const seen = new Set()
  const commits = new Map()
  for (const { id, question, fields } of entries) {
    if (seen.has(id)) problems.push(`${id}: two decisions share this id.`)
    seen.add(id)
    const missing = [...(question ? [] : ['question']), ...FIELDS.filter((name) => !fields[name])]
    if (missing.length) problems.push(`${id}: the decision has no ${missing.join(', ')}, and the user can't review it without. ${DECISIONS} gives each on a line of its own, "- **Undo:** …".`)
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
  try {
    const { link, hash } = JSON.parse(readFileSync(join(dirname(path), PUBLISHED), 'utf8'))
    return hash === hashOf(path) ? link : null
  } catch {
    return null
  }
}

/** The standing answers in [text], the words of each. */
export const standingAnswers = (text) => [...text.matchAll(/^- \d{4}-\d{2}-\d{2}: "([^"]+)"\s*$/gm)].map((match) => match[1])

const INTRO = `The sign-off took these decisions itself, so it didn't have to wait. None of them is approved until you have looked at it.

Each says what was decided, the other options, and how to undo it. To change one, say so in a session on this repo: the change is made test-first, and your words go into its entry.
`

async function publish(args, projectDir) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { title: { type: 'string' }, to: { type: 'string' } } })
  const [command, file] = positionals
  if (command !== 'publish' || !file || !values.title) throw new Stop('usage: decisions.mjs publish <decisions.md> --title "<the feature>" [--to <path>]')
  const path = resolve(projectDir, file)
  const entries = readDecisions(path)
  if (!entries) throw new Stop(`no decisions at ${file}.`)
  if (!entries.length) throw new Stop(`${file} holds no decision. An entry starts with a heading, "## D-1: <the question>". With nothing decided there is nothing to publish.`)
  const problems = decisionProblems(entries)
  if (problems.length) throw new Stop(`the decisions can't be reviewed as they stand:\n${problems.map((each) => `- ${each}`).join('\n')}`)
  const { config } = await loadConfig(projectDir, PLUGIN_ROOT)
  const title = `Decisions to review: ${values.title}`
  const body = `${INTRO}\n${readFileSync(path, 'utf8').slice(readFileSync(path, 'utf8').search(/^## /m))}`
  const state = join(dirname(path), PUBLISHED)
  const before = existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')).link : null
  let link
  if (values.to || config?.tracker.kind === 'local') {
    link = values.to ?? before
    if (!link) throw new Stop('a local tracker keeps its issues as files: name this one with --to <path>, beside the feature\'s own.')
    mkdirSync(dirname(resolve(projectDir, link)), { recursive: true })
    writeFileSync(resolve(projectDir, link), `# ${title}\n\n${body}`)
  } else link = onGitHub(projectDir, { title, body, before })
  writeFileSync(state, `${JSON.stringify({ link, hash: hashOf(path) })}\n`)
  const waiting = entries.filter(({ fields }) => !fields[ANSWER]).length
  process.stdout.write(`${waiting} of ${entries.length} ${entries.length === 1 ? 'decision' : 'decisions'} ${waiting === 1 ? 'waits' : 'wait'} for the user's review: ${link}\n`)
}

/** Creates the issue, or edits the one published [before], with [body] on gh's stdin, and gives its link. */
function onGitHub(projectDir, { title, body, before }) {
  const [gh, ...ghArgs] = (process.env.SKRYMER_AI_GH ?? 'gh').split(/\s+/).filter(Boolean)
  const action = before ? ['edit', before] : ['create']
  const run = spawnSync(gh, [...ghArgs, 'issue', ...action, '--title', title, '--body-file', '-'], { cwd: projectDir, input: body, encoding: 'utf8', timeout: GH_TIMEOUT_MS })
  if (run.status !== 0) throw new Stop(`gh couldn't ${before ? 'update' : 'create'} the decisions issue: ${(run.stderr || run.error?.message || 'no output').trim()}`)
  const link = before ?? run.stdout.trim().split('\n').at(-1)
  if (!link) throw new Stop('gh created the decisions issue and printed no link. Find it on the tracker before publishing again.')
  return link
}

if (process.argv[1] === SCRIPT) {
  try {
    await publish(process.argv.slice(2), process.cwd())
  } catch (error) {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `decisions failed: ${error.stack}\n`)
    process.exitCode = 1
  }
}
