/**
 * How much sign-off a change needs (ADR 0060): `small` for at most LINES changed source lines in one
 * stack with nothing on the risk list, else `full`, and why. A script decides, so the agent can't
 * choose the short one, and whatever it can't read or place is full, as is a change measured from another
 * base than where the branch left the default branch, which may leave out most of it.
 *
 * Changed lines are those added plus those removed since the branch left the default branch, committed
 * or not, less tests and docs, so a line reworded counts twice. The risk list is core's own, each pack's
 * `risky` (`files`, globs under its root, and `lines`, a pattern over the changed lines) and the
 * project's `signOff.risky` globs. It holds what a small edit can break badly: a migration,
 * authentication, a security setting, an API's contract, a dependency, a build, deploy or release
 * file, and the config of the checks themselves.
 *
 * The levels the user marked the issues' criteria with count too. One important criterion makes any change full. When all the user gave
 * are low, the limits on lines and stacks count for nothing, and every other reason does, the lines on the risk list at any size.
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, matchesGlob, relative } from 'node:path'
import { defaultBranch } from './branch.mjs'
import { criteriaOfAll } from './issue-source.mjs'

/** The most changed source lines of a small change. */
export const LINES = 100
/** How much of a criterion a reason quotes. */
const SHOWN = 120

/** The gates a small change keeps, of those the project selects. */
export const SMALL_GATES = ['code-review', 'verify']

/** The steps of a full sign-off a small one leaves out besides its gates. */
export const SMALL_SKIPS = ['adversary', 'break-it tester', 'verdict auditor']

/** What a path may be that makes any change to it risky, whatever the stack. */
const RISKY_PATHS = [
  { what: 'a migration', path: /(?:^|\/)(?:migrations?|changelogs?)\/|(?:^|\/)[^/]*changelog[^/]*\.(?:xml|ya?ml|json)$|\.sql$|\.prisma$/i },
  { what: 'authentication, authorisation or security', path: /^(?!.*\.(?:css|scss|svg)$).*(?:^|\/)(?:[^/]*(?:auth(?!or(?!i[sz]))|security|csp(?!ell)|cors|csrf|login|session|passw|credential|secret(?!ar)|rbac|middleware|(?<!design-)(?<!themes?\/(?=tokens?[./-]))token(?!i[sz])|permission|crypto|jwt|api-?key)[^/]*(?:\/|$)|_headers$)/i },
  { what: 'authentication, authorisation or security', path: /(?:Acl|Sso)(?![a-z])|(?<![A-Z])(?:ACL|SSO)(?![A-Z](?![a-z]))|(?:^|[^a-zA-Z])(?:acl|sso)(?![a-z])/ },
  { what: "an API's contract", path: /(?:^|\/)[^/]*(?:openapi|swagger)[^/]*\.(?:json|ya?ml|[cm]?[jt]s)$|\.(?:proto|graphqls?|avsc)$/i },
  // Those a test folder holds too, such as an e2e package's own dependencies.
  { what: 'a dependency list', tests: true, path: /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|deno\.(?:jsonc?|lock)|pnpm-(?:lock|workspace)\.yaml|yarn\.lock|bun\.lockb?|[^/]*\.gradle(?:\.kts)?|gradle\.lockfile|[^/]*\.versions\.toml|pom\.xml|requirements[^/]*\.txt|pyproject\.toml|Cargo\.(?:toml|lock)|go\.(?:mod|sum)|Gemfile(?:\.lock)?|\.npmrc|\.yarnrc[^/]*)$/ },
  { what: 'a build, deploy or release file', tests: true, path: /(?:^|\/)(?:\.github|\.gitlab|\.husky|\.githooks|gradle|buildSrc|build-logic|deploy(?:ment)?|k8s|helm|terraform|infra)\/|(?:^|\/)(?:[^/]*Dockerfile[^/]*|\.dockerignore|(?:docker-)?compose[^/]*\.ya?ml|\.gitlab-ci\.yml|Jenkinsfile|justfile|Makefile|Caddyfile|Procfile|lefthook\.ya?ml|(?:vercel|firebase|now)\.json|(?:netlify|fly|wrangler)\.toml|gradle\.properties|gradlew(?:\.bat)?|mise\.toml|\.tool-versions|\.nvmrc|\.node-version|\.env[^/]*|electron-builder[^/]*|[^/]*\.(?:sh|tf|service|conf))$/i },
  { what: "the config of the project's checks", tests: true, path: /(?:^|\/)\.claude\/|(?:^|\/)(?!.*\.d\.ts$)(?:[^/]*[^a-z/])?(?:eslint|prettier|stryker|detekt|jscpd|tsconfig|vite|vitest|playwright|stylelint|tailwind|postcss|babel)(?:[^a-z/][^/]*)?\.(?:json|ya?ml|toml|[cm]?[jt]s)$|(?:^|\/)\.(?:eslint|prettier|stylelint|babel|swc|nyc)(?:rc|ignore)(?:\.[^/]*)?$|(?:^|\/)\.editorconfig$|\.config\.[cm]?[jt]s$|(?:^|\/)biome\.jsonc?$/i },
]

/** What a changed line may hold that makes it risky, wherever it is, as part of a longer name too. */
const RISKY_LINES = /Content-Security-Policy|Access-Control-|Strict-Transport|X-Frame-Options|allowedOrigins?|<script\b[^>]*\bsrc=|passw(?:or)?d|secret(?!ar)|credential|api[-_]?key|\brole\s*[!=]==?|\b(?:DELETE\s+FROM|INSERT\s+INTO\s+[\w."`]+\s*(?:\(|VALUES\b|SELECT\b|DEFAULT\b|$)|UPDATE\s+[\w."`]+\s+SET\s*$|UPDATE\s+[\w."`]+(?:\s+(?:AS\s+)?\w+)?\s+SET\b\s*(?:[\w."`]+\s*=|\()|TRUNCATE\s+(?:TABLE\s|[\w.]+\s*;))|\b(?:exec|query|update|sql)\w*\(\s*["'`]\s*TRUNCATE\b|authenticat|authori[sz]|\bis_?admin\b|\b(?:roles?|permissions?)\??\.(?:includes|has|some|indexOf)\b|jwt|\b(?:ALTER|DROP|CREATE)\s+(?:TABLE|INDEX|COLUMN)\b/i

/** In capitals alone: `truncate` is a class name too. */
const TRUNCATE = /\bTRUNCATE\s+[\w"`]/

/** A test by its path, in any stack; each stack's own globs add to it. */
const TEST = /(?:^|\/)(?:__tests__|e2e|src\/(?:test|integrationTest))\/|\.(?:test|spec|stories)\.[cm]?[jt]sx?$|\.snap$/

/**
 * The size of the change on [branch], as sign-off.mjs measures it, in the project at [projectDir]
 * with [config], for the [issues] it delivers, each `{ issue, criteria }`, null for one that can't be read: `{ size, lines, stacks,
 * lifted, reasons }`, the reasons those that make it full, none when it is small, its lines null where they can't be counted or may be
 * only some of the change's, the number of stacks its source is in, and `lifted` when it is past a limit that low criteria lift.
 */
export function sizeOf(projectDir, branch, config, issues = []) {
  const reasons = criteriaOfAll(issues).filter(({ level }) => level === 'important').map(({ id, words }) => `${id} is marked important: "${words.slice(0, SHOWN)}"`)
  const low = allLow(issues)
  const left = whereItLeft(projectDir, branch.git)
  const other = left.find((commit) => commit !== branch.base)
  if (!left.length) reasons.push('nothing tells which branch is the default one, so neither how much of the change was measured')
  if (other) reasons.push(`it was measured from ${branch.base.slice(0, 7)}, and the branch left the default branch at ${other.slice(0, 7)}`)
  const changed = changedFiles(projectDir, branch)
  const outside = changed.find((file) => file.startsWith('../') && !DOC_AT_TOP.test(relative(branch.top, join(projectDir, file))))
  if (outside) reasons.push(`${outside} is outside the project, which may build on it`)
  const files = changed.filter((file) => !file.startsWith('../'))
  for (const file of files) {
    const what = riskOf(file, config, isTest(file, config))
    if (what) reasons.push(`${file} is ${what}`)
  }
  const source = files.filter((file) => isSource(file, config))
  const stacks = [...new Set(config.stacks.map(({ root }) => root))].sort((a, b) => b.length - a.length)
  const roots = new Set(source.map((file) => stacks.find((root) => !root || file.startsWith(`${root}/`)) ?? null))
  if (roots.has(null)) reasons.push(`${source.find((file) => !stacks.some((root) => !root || file.startsWith(`${root}/`)))} is in no stack, so any of them may build on it`)
  else if (roots.size > 1 && !low) reasons.push(`it changes source in ${roots.size} stacks: ${[...roots].map((root) => root || '.').join(', ')}`)
  let lines = null
  try {
    const changed = changedLines(projectDir, branch, source)
    if (left.length && !other) lines = changed.length
    if (changed.length > LINES && !low) reasons.push(`it changes ${changed.length} source lines, over ${LINES}`)
    else {
      const risky = changed.find(({ file, text }) => RISKY_LINES.test(text) || TRUNCATE.test(text) || config.risky.some(({ root, lines: pattern }) => pattern && (!root || file.startsWith(`${root}/`)) && pattern.test(text)))
      if (risky) reasons.push(`${risky.file} changes a line on the risk list: ${risky.text.trim().slice(0, 80)}`)
    }
  } catch (error) {
    reasons.push(`its lines can't be counted: ${error.message}`)
  }
  const size = reasons.length ? 'full' : 'small'
  return { size, lines, reasons, stacks: roots.size, lifted: size === 'small' && (roots.size > 1 || lines > LINES) }
}

/** Whether each of [issues] has a criterion the user gave and all those are low. The agent's own can't lift a limit. */
const allLow = (issues) =>
  issues.length > 0 &&
  issues.every(({ criteria }) => {
    const given = (criteria ?? []).filter(({ own }) => !own)
    return given.length > 0 && given.every(({ level }) => level === 'low')
  })

/** The commit where the branch left the default branch, or in a repo with no origin where it left main and master, each there is; none where it can't be told. */
function whereItLeft(projectDir, git) {
  const from = (ref) => {
    try {
      return [git('merge-base', 'HEAD', ref)]
    } catch {
      return []
    }
  }
  try {
    return from(defaultBranch(projectDir))
  } catch {
    return ['main', 'master'].flatMap(from)
  }
}

/** Whether [file] is source, which is neither a test nor a doc. */
export const isSource = (file, config) => !isTest(file, config) && !isDoc(file, config)

const isTest = (file, { duplication }) => TEST.test(file) || duplication.some(({ tests }) => tests.some((glob) => matchesGlob(file, glob)))

/** Every path the branch changed, a moved file's old one too, relative to the project, those outside it included. */
function changedFiles(projectDir, { top, base, git, untracked }) {
  const paths = git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '--no-ext-diff', base).split('\n').concat(untracked())
  return [...new Set(paths.filter(Boolean))].map((file) => relative(projectDir, join(top, file))).sort()
}

const DOC_AT_TOP = /^(?:docs|\.scratch)\/|\.md$|^(?:LICENSE|\.gitignore|\.gitattributes)$/

/** Whether [file] is read and not built: Markdown, or in a docs folder at the project's top that is no stack's. A `docs` folder within a stack is its source. */
const isDoc = (file, { stacks }) => /\.md$/.test(file) || (DOC_AT_TOP.test(file) && !stacks.some(({ root }) => root && file.startsWith(`${root}/`)))

/** What makes the path [file] risky, or undefined. A [test] is so only as a file of a kind that is risky in a test folder too, or on the project's own list. */
function riskOf(file, { risky, signOff }, test) {
  // Markdown says what is so, and makes nothing so by its name.
  const known = RISKY_PATHS.find(({ path, tests }) => (tests || !(test || file.endsWith('.md'))) && path.test(file))
  if (known) return known.what
  if (signOff.risky.some((glob) => matchesGlob(file, glob) || file.startsWith(`${glob.replace(/\/+$/, '')}/`))) return "on the project's risk list (signOff.risky)"
  const pack = !test && risky.find(({ files }) => files.some((glob) => matchesGlob(file, glob)))?.pack
  return pack ? `on the ${pack} pack's risk list` : undefined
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
