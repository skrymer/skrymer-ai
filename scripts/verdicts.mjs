/**
 * The verdicts this repo's adversaries gave, read from the transcripts Claude Code keeps of them. An
 * adversary (`.claude/agents/adversary.md`) closes its report with `VERDICT: PASS <version>` or
 * `VERDICT: BLOCK <version>`, the version being the full commit or the SHA-256 of the file it judged.
 *
 * An agent's transcript is `<config>/projects/<project>/<session>/subagents/agent-<id>.jsonl`, and
 * its type is in the `.meta.json` beside it. One asked again adds its next report to the same file.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { globSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { HANDBACK, readEntries, toolUses } from '../plugins/core/scripts/transcript-entries.mjs'

const AGENT = 'adversary'
/** The model its agent file names. A `model` given at the launch overrides that, so each report's own is read. */
const MODEL = /^claude-fable-/
const VERDICT = /^VERDICT: (PASS|BLOCK) ([0-9a-f]{64}|[0-9a-f]{40})$/

export const sha256Of = (bytes) => createHash('sha256').update(bytes).digest('hex')

const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })

/** The main checkout of the repo at [dir], which a worktree shares, or [dir] where git can't tell. */
export function mainCheckout(dir) {
  const run = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  return run.status === 0 ? dirname(run.stdout.trim()) : dir
}

/** The transcripts of every adversary a session in [checkout], or in a folder under it, launched. */
export function transcriptsOf(checkout, projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')) {
  const slug = checkout.replaceAll(/[^a-zA-Z0-9]/g, '-')
  return [slug, `${slug}-*`]
    .flatMap((project) => globSync(`${project}/*/subagents/agent-*.meta.json`, { cwd: projects }))
    .map((meta) => join(projects, meta))
    .filter((meta) => {
      try {
        return JSON.parse(readFileSync(meta, 'utf8')).agentType === AGENT
      } catch {
        return false
      }
    })
    .map((meta) => meta.replace(/\.meta\.json$/, '.jsonl'))
}

/** The verdicts in [transcripts], oldest first: `{ verdict, version, at }`. */
export function verdictsIn(transcripts) {
  return transcripts
    .flatMap((path) => {
      try {
        return readEntries(path)
      } catch {
        return []
      }
    })
    .filter((entry) => MODEL.test(entry.message?.model ?? ''))
    .flatMap((entry) => toolUses(entry).filter(({ name }) => name === HANDBACK).flatMap(({ input }) => closing(input?.message).map((found) => ({ ...found, at: entry.timestamp }))))
    .sort((one, other) => Date.parse(one.at) - Date.parse(other.at))
}

/** The verdict lines that close [report], so one it quotes on the way isn't taken for its own. */
function closing(report) {
  const lines = String(report ?? '').trimEnd().split('\n')
  const found = []
  for (const line of lines.reverse()) {
    const [, verdict, version] = VERDICT.exec(line.replaceAll(/[*`]/g, '').trim()) ?? []
    if (!verdict) break
    found.unshift({ verdict, version })
  }
  return found
}

/** The newest of [verdicts] on a version [matches] takes. */
export const newestVerdict = (verdicts, matches) => verdicts.findLast(({ version }) => matches(version))

/**
 * Whether [head] is the change [judged] was, moved by a rebase at most: [judged] replayed onto what
 * [head] left [base] at gives [head]'s very files. A replay that meets a conflict is another change.
 */
export function sameChange(dir, base, judged, head) {
  if (judged === head) return true
  const from = (commit) => git(dir, 'merge-base', base, commit).stdout.trim()
  const [before, onto] = [from(judged), from(head)]
  if (!before || !onto) return false
  const replayed = git(dir, 'merge-tree', '--write-tree', `--merge-base=${before}`, onto, judged)
  return replayed.status === 0 && replayed.stdout.trim() === git(dir, 'rev-parse', `${head}^{tree}`).stdout.trim()
}
