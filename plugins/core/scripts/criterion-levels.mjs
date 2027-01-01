/**
 * The levels the user marked the criteria of a saved issue with (issue-text.mjs), as the judges' briefs, the pack lint and
 * low-survivors.mjs need them beside the acceptance ledger's rows.
 */

import { plain } from './criterion-parts.mjs'
import { numberOf } from './issue-source.mjs'
import { byIssue, criteriaWithLevels } from './issue-text.mjs'
import { verdictsOf } from './ledger-report.mjs'
import { issueAt } from './session-ledger.mjs'

/**
 * Each criterion of the issues the branch at [projectDir] signs off, as `criteriaWithLevels` gives it, by its id, from the saved
 * text of them all, [issueText]. Where the branch and the text name no issue, its number is the one the [file] starts with.
 */
export function criteriaById(projectDir, issueText, file = '') {
  const parts = byIssue(issueText)
  const named = (issueAt(projectDir)?.issues ?? []).map(String)
  const issues = named.length ? named : parts.size ? [...parts.keys()] : [numberOf(file)]
  return new Map(issues.flatMap((issue) => criteriaWithLevels(parts.get(issue) ?? (issues.length === 1 ? issueText : '')).map((each, i) => [`AC-${issue}.${i + 1}`, each])))
}

/** The [criteria], as `criteriaById` gives them, of a [level], each `[id, { words, … }]`. */
export const ofLevel = (criteria, level) => [...criteria].filter(([, each]) => each.level === level)

/**
 * The rows of a ledger's [report], each with the id of the `criterion` it judges, of [criteria], or none where its words don't say. A
 * ledger numbers its rows across every issue, so its number only settles which of several criteria with those words is meant.
 */
export function judgedRows(report, criteria) {
  const all = [...criteria]
  return verdictsOf(report).map((row) => {
    const quote = plain(row.words)
    const holding = all.filter(([, { words }]) => quote && plain(words).includes(quote))
    const nth = all[Number(/^AC-(\d+)/.exec(row.id)?.[1]) - 1]
    return { ...row, criterion: holding.length === 1 ? holding[0][0] : holding.find((each) => each === nth)?.[0] }
  })
}
