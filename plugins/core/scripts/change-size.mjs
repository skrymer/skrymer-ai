/**
 * How much sign-off a change needs (ADR 0060): `small` for at most LINES changed source lines in one
 * stack with nothing on the risk list, else `full`, and why. A script decides, so the agent can't
 * choose the short one, and whatever it can't read or place is full.
 *
 * Changed lines are those added plus those removed since the branch left the default branch, committed
 * or not, less tests and docs, so a line reworded counts twice. The risk list is core's own, each pack's
 * `risky` (`files`, globs under its root, and `lines`, a pattern over the changed lines) and the
 * project's `signOff.risky` globs. It holds what a small edit can break badly: a migration,
 * authentication, a security setting, an API's contract, a dependency, a build, deploy or release
 * file, and the config of the checks themselves.
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, matchesGlob, relative } from 'node:path'
import { DOC } from './sign-off-state.mjs'

/** The most changed source lines of a small change. */
export const LINES = 100

/** The gates a small change keeps, of those the project selects. */
export const SMALL_GATES = ['code-review', 'verify']

/** The steps of a full sign-off a small one leaves out besides its gates. */
export const SMALL_SKIPS = ['adversary', 'break-it tester', 'verdict auditor']

/** What a path may be that makes any change to it risky, whatever the stack. */
const RISKY_PATHS = [
  ['a migration', /(?:^|\/)(?:migrations?|changelogs?)\/|\.sql$/i],
  ['authentication, authorisation or security', /(?:^|\/)[^/]*(?:auth|security|csp|cors|csrf|login|session|password|credential|secret|token|permission|crypto)[^/]*(?:\/|$)/i],
  ["an API's contract", /(?:^|\/)[^/]*(?:openapi|swagger)[^/]*\.(?:json|ya?ml|[cm]?[jt]s)$|\.(?:proto|graphqls?|avsc)$/i],
  ['a dependency list', /(?:^|\/)(?:package\.json|package-lock\.json|pnpm-(?:lock|workspace)\.yaml|yarn\.lock|bun\.lockb?|[^/]*\.gradle(?:\.kts)?|gradle\.lockfile|[^/]*\.versions\.toml|pom\.xml|requirements[^/]*\.txt|pyproject\.toml|Cargo\.(?:toml|lock)|go\.(?:mod|sum)|Gemfile(?:\.lock)?|\.npmrc|\.yarnrc[^/]*)$/],
  ['a build, deploy or release file', /(?:^|\/)(?:\.github|\.gitlab|\.husky|\.githooks|gradle|deploy(?:ment)?|k8s|helm|terraform|infra)\/|(?:^|\/)(?:[^/]*Dockerfile[^/]*|\.dockerignore|(?:docker-)?compose[^/]*\.ya?ml|\.gitlab-ci\.yml|Jenkinsfile|justfile|Makefile|lefthook\.ya?ml|gradle\.properties|gradlew(?:\.bat)?|mise\.toml|\.tool-versions|\.env[^/]*|electron-builder[^/]*|[^/]*\.(?:sh|tf|service))$/i],
  ["the config of the project's checks", /(?:^|\/)\.claude\/|(?:^|\/)[^/]*(?:eslint|prettier|stryker|detekt|jscpd|tsconfig|vite|vitest|playwright|stylelint|tailwind|postcss|babel)[^/]*\.(?:json|ya?ml|[cm]?[jt]s|rc)$/i],
]

/** What a changed line may hold that makes it risky, wherever it is. */
const RISKY_LINES = /Content-Security-Policy|Access-Control-|Strict-Transport|\bpassw(?:or)?d\b|\bsecrets?\b|credentials?\b|\bauth(?:enticat|ori[sz])|\bauthorization\b|\b(?:ALTER|DROP|CREATE)\s+(?:TABLE|INDEX|COLUMN)\b/i

/** A test by its path, in any stack; each stack's own globs add to it. */
const TEST = /(?:^|\/)(?:__tests__|e2e|src\/(?:test|integrationTest))\/|\.(?:test|spec)\.[cm]?[jt]sx?$/

/**
 * The size of the change on [branch], as sign-off.mjs measures it, in the project at [projectDir]
 * with [config]: `{ size, lines, reasons }`, the reasons those that make it full, none when it is small.
 */
export function sizeOf(projectDir, branch, config) {
  const reasons = []
  const isTest = (file) => TEST.test(file) || config.duplication.some(({ tests }) => tests.some((glob) => matchesGlob(file, glob)))
  const files = branch.changed.filter((file) => !isTest(file) || riskOf(file, config)?.what === RISKY_PATHS.at(-1)[0])
  for (const file of files) {
    const risk = riskOf(file, config)
    if (risk) reasons.push(`${file} is ${risk.what}`)
  }
  const source = files.filter((file) => !DOC.test(file))
  const stacks = [...new Set(config.stacks.map(({ root }) => root))].sort((a, b) => b.length - a.length)
  const roots = new Set(source.map((file) => stacks.find((root) => !root || file.startsWith(`${root}/`)) ?? null))
  if (roots.has(null)) reasons.push(`${source.find((file) => !stacks.some((root) => !root || file.startsWith(`${root}/`)))} is in no stack, so any of them may build on it`)
  else if (roots.size > 1) reasons.push(`it changes source in ${roots.size} stacks: ${[...roots].map((root) => root || '.').join(', ')}`)
  let lines = 0
  try {
    const changed = changedLines(projectDir, branch, source)
    lines = changed.length
    if (lines > LINES) reasons.push(`it changes ${lines} source lines, over ${LINES}`)
    else {
      const risky = changed.find(({ file, text }) => RISKY_LINES.test(text) || config.risky.some(({ root, lines: pattern }) => pattern && (!root || file.startsWith(`${root}/`)) && pattern.test(text)))
      if (risky) reasons.push(`${risky.file} changes a line on the risk list: ${risky.text.trim().slice(0, 80)}`)
    }
  } catch (error) {
    reasons.push(`its lines can't be counted: ${error.message}`)
  }
  return { size: reasons.length ? 'full' : 'small', lines, reasons }
}

/** What makes the path [file] risky, or undefined. */
function riskOf(file, { risky, signOff }) {
  const [what] = RISKY_PATHS.find(([, pattern]) => pattern.test(file)) ?? []
  if (what) return { what }
  if (signOff.risky.some((glob) => matchesGlob(file, glob))) return { what: "on the project's risk list (signOff.risky)" }
  const pack = risky.find(({ files }) => files.some((glob) => matchesGlob(file, glob)))?.pack
  return pack && { what: `on the ${pack} pack's risk list` }
}

/** Each line of [files] added or removed since the branch's base, `{ file, text }`; throws for one git can't show as text. */
function changedLines(projectDir, { top, base, untracked }, files) {
  if (!files.length) return []
  const fresh = new Set(untracked().map((file) => relative(projectDir, join(top, file))))
  const lines = files.filter((file) => fresh.has(file)).flatMap((file) => {
    const text = readFileSync(join(projectDir, file), 'utf8')
    if (text.includes('\0')) throw new Error(`${file} is binary`)
    return text.replace(/\n$/, '').split('\n').map((line) => ({ file, text: line }))
  })
  // One file at a time, so no path has to be read back out of a diff's header.
  for (const file of files.filter((each) => !fresh.has(each))) {
    const { status, stdout, stderr, error } = spawnSync('git', ['diff', '-U0', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', base, '--', `:(literal)${file}`], { cwd: projectDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    if (error || status !== 0) throw new Error(error?.message ?? stderr.trim())
    const at = stdout.search(/^@@ /m)
    if (at < 0 && /^Binary files /m.test(stdout)) throw new Error(`${file} is binary`)
    if (at >= 0) lines.push(...stdout.slice(at).split('\n').filter((line) => /^[-+]/.test(line)).map((line) => ({ file, text: line.slice(1) })))
  }
  return lines
}
