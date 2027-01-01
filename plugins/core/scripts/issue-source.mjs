/**
 * The issues a change delivers and where their text is: one on GitHub, read through gh, or a local tracker's file, with the levels
 * their criteria are marked with, which size the sign-off (change-size.mjs).
 */

import { spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { criteriaWithLevels } from './issue-text.mjs'
import { issueAt } from './session-ledger.mjs'

export const ISSUE_NUMBER = /^\d+$/
export const GH_TIMEOUT_MS = 10_000
export const ISSUE_BYTES = 20 * 1024 * 1024

/**
 * Whether [issue] names a file in [projectDir], as an issue on a local tracker does. On GitHub a bare
 * number is always the tracker's, whatever file has that name. A path that can't be looked up is no file.
 */
export function isLocal(projectDir, issue, kind) {
  if (kind === 'github' && ISSUE_NUMBER.test(issue)) return false
  try {
    return statSync(resolve(projectDir, issue)).isFile()
  } catch {
    return false
  }
}

/** The text of [issue], a local file's or the body and, unless [comments] is false, the comments of one on GitHub, or null when it can't be read. */
export function issueText(projectDir, issue, { kind }, { comments = true } = {}) {
  if (isLocal(projectDir, issue, kind)) {
    try {
      return readFileSync(resolve(projectDir, issue), 'utf8')
    } catch {
      return null
    }
  }
  if (kind !== 'github') return null
  const fields = comments ? ['body,comments', '--jq', '[.body, .comments[].body] | join("\n\n")'] : ['body', '--jq', '.body']
  const gh = spawnSync('gh', ['issue', 'view', issue, '--json', ...fields], { cwd: projectDir, encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: ISSUE_BYTES })
  return gh.status === 0 ? gh.stdout : null
}

/** What messages call [issue], a number or a local one's path. */
export const calledIssue = (issue) => (ISSUE_NUMBER.test(issue) ? `issue #${issue}` : `the issue "${issue}"`)

/** The number of [issue], as the ids of its criteria and a branch's name have it: its own, or the one a local one's file starts with. */
export const numberOf = (issue) => /^0*(\d+)(?:$|\D)/.exec(basename(issue))?.[1] ?? basename(issue, '.md')

/**
 * The issues the change at [projectDir] delivers: those [given], or else those of the [plan] before, and each one the branch names
 * beside them, so an issue left out of a command still counts.
 */
export function issuesOf(projectDir, { given = [], plan = [] } = {}) {
  const named = given.length ? [...new Set(given.map((issue) => issue.replace(/^#/, '')))] : plan.map(({ issue }) => issue)
  const numbers = named.map(numberOf)
  return [...named, ...(issueAt(projectDir)?.issues ?? []).filter((issue) => !numbers.includes(issue))]
}

/**
 * Each of [issues] with its criteria and their levels, `{ issue, criteria }`, from what [read] gives of its body. One that can't be
 * read has the criteria the [plan] before had of it, or null.
 */
export const levelsOf = (issues, read, plan = []) =>
  issues.map((issue) => {
    const body = read(issue)
    return { issue, criteria: body === null ? (plan.find((each) => each.issue === issue)?.criteria ?? null) : criteriaWithLevels(body) }
  })

/** Every criterion of [issues], as `levelsOf` gives them, each with its `id`, `AC-<issue>.<n>`. */
export const criteriaOfAll = (issues) => issues.flatMap(({ issue, criteria }) => (criteria ?? []).map((each, i) => ({ ...each, id: `AC-${numberOf(issue)}.${i + 1}` })))
