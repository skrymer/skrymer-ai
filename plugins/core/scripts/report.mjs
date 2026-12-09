#!/usr/bin/env node
/**
 * Drafts and files a report of a skrymer-ai problem seen in an adopting project, as an issue on
 * the public skrymer-ai tracker. Run in the project.
 *
 *   node report.mjs draft <draft.json>   the draft `{ title, body, kind, plugin, repro, workaround }`
 *                                        scrubbed, as `{ title, body }`, for the user to approve
 *   node report.mjs file <approved.json>  the approved `{ title, body }`, filed on skrymer-ai with
 *                                        the needs-triage label, exactly as it is
 *
 * The scrub takes out what identifies the project: its directory's name and its repo's; its git remote's groups
 * and repo, a person's user name or a token in it, and a self-hosted host and its company label;
 * the package and Gradle project names in its root and stack roots; the stack roots' names; and
 * the config's `report.redact` terms, case-insensitively. Paths go first: the project's own
 * becomes relative, any person's home directory `~`, and a stack root the name of its pack,
 * so a path keeps its folders and file kind. skrymer-ai's own plugin, skill, agent and script
 * names are never taken out, even where a term is part of one.
 *
 * The approved text is checked again before it is filed, since the user may have edited it, and
 * anything of the project left in it stops the filing. `SKRYMER_AI_GH` names another command to
 * file with than `gh`. When filing fails, the text is printed to be filed by hand.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONFIG_PATH, escapeRegex, loadConfig } from './config.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = resolve(dirname(SCRIPT), '..')
const REDACTED = '<redacted>'
const REPO = 'skrymer/skrymer-ai'
const LABEL = 'needs-triage'
/** A character a user name in a path can't hold: a separator, a space, a quote or punctuation that follows it. */
const NOT_NAME = "[^/\\\\\\s'\"`():,;]"
/** A user name in a path: up to two words, the second only when a folder follows. */
const USER = `(?:${NOT_NAME}+ ${NOT_NAME}+(?=/)|${NOT_NAME}+)`
/** The homes no person owns: GitHub's runner, and the shared folders of macOS and Windows. */
const SHARED = `(?:runner|Shared|Public)(?!${NOT_NAME})`
/** Any user's home on Linux or macOS, under WSL's drive mounts, Silverblue's /var/home or Solaris's /export/home. */
const HOME_PATH = new RegExp(`(?<![\\w.-])(?:/mnt/[a-z])?(?:/var|/export)?/(?:home|Users)/(?!${SHARED})${USER}`, 'g')
/** Any user's home on Windows. */
const WINDOWS_HOME = new RegExp(`(?<![\\w.-])[A-Za-z]:\\\\Users\\\\(?!${SHARED})${USER}`, 'g')
/** The first private-use code point, where held names start. */
const HELD = 0xe000

class Stop extends Error {}

const DRAFT_FIELDS = ['title', 'body', 'kind', 'plugin', 'repro', 'workaround']
const APPROVED_FIELDS = ['title', 'body']

async function main([command, path], cwd) {
  if (!['draft', 'file'].includes(command) || !path) throw new Stop('usage: node report.mjs draft <draft.json> | file <approved.json>')
  const input = JSON.parse(readFileSync(path, 'utf8'))
  const missing = (command === 'draft' ? DRAFT_FIELDS : APPROVED_FIELDS).filter((field) => typeof input?.[field] !== 'string')
  if (missing.length) throw new Stop(`the ${command === 'draft' ? 'draft' : 'approved text'} needs ${missing.join(', ')} as text.`)
  const { dir, top } = projectRoot(cwd)
  const { scrub, leaks } = await scrubberFor(dir, top)
  if (command === 'draft') {
    process.stdout.write(`${JSON.stringify({ title: scrub(input.title), body: scrub(compose(input)) }, null, 2)}\n`)
    return
  }
  const left = [...new Set([...leaks(input.title), ...leaks(input.body)])]
  if (left.length) throw new Stop(`not filed: the approved text still holds ${left.map((leak) => `"${leak}"`).join(', ')}. Take them out and approve the text again.`)
  const [gh, ...ghArgs] = (process.env.SKRYMER_AI_GH ?? 'gh').split(/\s+/).filter(Boolean)
  const run = spawnSync(gh, [...ghArgs, 'issue', 'create', '--repo', REPO, '--label', LABEL, '--title', input.title, '--body', input.body], { encoding: 'utf8' })
  if (run.status === 0) {
    process.stdout.write(`Filed: ${run.stdout.trim()}\n`)
    return
  }
  const why = run.error?.message ?? (`${run.stderr ?? ''}${run.stdout ?? ''}`.trim() || `exit ${run.status}`)
  process.stdout.write(`NOT FILED: ${why}\nFile it by hand at https://github.com/${REPO}/issues/new, with the label ${LABEL}:\n\nTitle: ${input.title}\n\n${input.body}\n`)
  process.exitCode = 2
}

/**
 * The project [cwd] is in: the nearest folder at or above it holding a project config, up to the
 * top of its git repo, so a run from a folder inside a project, or from a project in a folder of
 * its repo, sees that project. Without one there are no terms to scrub with, so it stops.
 */
function projectRoot(cwd) {
  const top = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout?.trim() || cwd
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, CONFIG_PATH))) return { dir, top }
    if (dir === top || dirname(dir) === dir) break
  }
  throw new Stop(`no ${CONFIG_PATH} found from ${cwd} up to ${top}, so the scrub can't know the project's terms. Run it in the project, or run /core:setup there first.`)
}

/** The issue body: the draft's own text, then its repro, its workaround and what it was seen on. */
function compose({ body, repro, workaround, plugin, kind }) {
  return `${body}\n\n## Repro\n\n${repro}\n\n## Workaround\n\n${workaround}\n\n---\nPlugin: ${plugin} (${kind}) · Version: ${version()}\n`
}

/**
 * The version of skrymer-ai the problem was seen on: the commit of the marketplace checkout
 * holding core in place, else its directory's name in the plugin cache, which is the release
 * version in its plugin.json. A cached copy never asks git, since the cache may sit in a repo of its own.
 */
function version() {
  if (basename(PLUGIN_ROOT) !== 'core') return basename(PLUGIN_ROOT)
  const head = spawnSync('git', ['-C', PLUGIN_ROOT, 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' })
  return head.status === 0 ? head.stdout.trim() : 'unknown'
}

/**
 * `{ scrub, leaks }` for [projectDir]: `scrub` takes the project's paths and terms out of a text,
 * and `leaks` names those a text still holds.
 */
async function scrubberFor(projectDir, top) {
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config doesn't load, so the scrub can't know its terms:\n${errors.join('\n')}`)
  const redact = config?.contextErrors.filter((error) => /^report[.:]/.test(error)) ?? []
  if (redact.length) throw new Stop(redact.join('\n'))
  const paths = [
    { label: "the project's own path", pattern: new RegExp(`${escapeRegex(projectDir)}/`, 'g'), to: '' },
    { label: "the project's own path", pattern: new RegExp(`${escapeRegex(projectDir)}(?![\\w.-])`, 'g'), to: '.' },
    { label: 'a home directory', pattern: new RegExp(`${escapeRegex(homedir())}(?![\\w.-])`, 'g'), to: '~' },
    { label: 'a home directory', pattern: HOME_PATH, to: '~' },
    { label: 'a home directory', pattern: WINDOWS_HOME, to: '~' },
    ...(config?.stacks ?? [])
      .filter((stack) => stack.root)
      .sort((a, b) => b.root.length - a.root.length)
      .map((stack) => ({ label: stack.root, pattern: new RegExp(`(?<![\\w./-])${escapeRegex(stack.root)}(?=/)`, 'g'), to: stack.pack })),
  ]
  const terms = projectTerms(projectDir, top, config).map((term) => new RegExp(`(?<![A-Za-z0-9])${escapeRegex(term)}(?![A-Za-z0-9])`, 'gi'))
  const kept = ownNames().map((name) => new RegExp(`(?<![\\w-])${escapeRegex(name)}(?![\\w-])`, 'g'))
  // skrymer-ai's own names are held out of the text while the terms are taken out, then put back.
  // Each is held as one private-use character, which no term can match.
  const held = []
  const hold = (text) => kept.reduce((out, name) => out.replace(name, (match) => String.fromCharCode(HELD + held.push(match) - 1)), text)
  const unhold = (text) => text.replace(/[\uE000-\uF8FF]/g, (char) => held[char.charCodeAt(0) - HELD])
  const relocate = (text) => paths.reduce((out, { pattern, to }) => out.replace(pattern, to), text)
  return {
    scrub: (text) => unhold(terms.reduce((out, term) => out.replace(term, REDACTED), hold(relocate(text)))),
    leaks(text) {
      const found = paths.filter(({ pattern }) => text.match(pattern)).map(({ label }) => label)
      let rest = hold(relocate(text))
      for (const term of terms) {
        found.push(...(rest.match(term) ?? []).map(unhold))
        rest = rest.replace(term, REDACTED)
      }
      return found
    },
  }
}

/** The names of skrymer-ai's plugins and of their skills, agents and scripts, longest first. */
function ownNames() {
  const inPlace = basename(PLUGIN_ROOT) === 'core'
  const plugins = inPlace ? dirname(PLUGIN_ROOT) : dirname(dirname(PLUGIN_ROOT))
  const names = new Set()
  for (const plugin of entries(plugins)) {
    names.add(plugin)
    for (const root of inPlace ? [join(plugins, plugin)] : entries(join(plugins, plugin)).map((version) => join(plugins, plugin, version))) {
      for (const skill of entries(join(root, 'skills'))) names.add(skill)
      for (const file of [...entries(join(root, 'agents')), ...entries(join(root, 'scripts'))]) names.add(file.replace(/\.(md|mjs)$/, ''))
    }
  }
  return [...names].sort((a, b) => b.length - a.length)
}

/** The names in [dir]; none when it can't be read. */
const entries = (dir) => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** The terms that identify the project, longest first so a name is taken out before a part of it. */
function projectTerms(projectDir, top, config) {
  const roots = (config?.stacks ?? []).map((stack) => stack.root).filter(Boolean)
  // The repo's own folder too, which names a monorepo holding the project.
  const terms = [basename(projectDir), basename(top), ...remoteNames(projectDir), ...(config?.report.redact ?? [])]
  for (const root of ['', ...roots]) {
    if (root) terms.push(basename(root))
    terms.push(...packageNames(join(projectDir, root)), ...gradleNames(join(projectDir, root)))
  }
  return [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 1))].sort((a, b) => b.length - a.length)
}

/** The domains anyone can host code on, whose names say nothing about the project. */
const PUBLIC_DOMAINS = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'azure.com', 'visualstudio.com', 'codeberg.org'])

/** The user names a remote URL carries for a service rather than a person. */
const SERVICE_USERS = new Set(['git', 'oauth2', 'x-access-token', 'x-token-auth', 'gitlab-ci-token'])

/** Path segments that are part of a host's URL scheme, not names: Azure DevOps's. */
const SCHEME_SEGMENTS = new Set(['_git', 'v3'])

/**
 * The registrable domain of [host] (`globex-corp.com` from `gitlab.globex-corp.com`, `acme.co.uk` from
 * `git.acme.co.uk`), as `{ domain, label }`, or null for an IP literal.
 */
function registrable(host) {
  if (/^[\d.]+$/.test(host) || host.includes(':')) return null
  const labels = host.toLowerCase().split('.')
  // A two-part public suffix such as co.uk or com.au: a short label before a country code.
  const suffix = labels.length > 2 && labels.at(-1).length === 2 && labels.at(-2).length <= 3 ? 2 : 1
  const label = labels.at(-suffix - 1)
  return label ? { domain: labels.slice(-suffix - 1).join('.'), label } : null
}

/**
 * The names in the project's `origin` remote: each group and the repo of its path (`acme/platform/billing`
 * from a GitLab subgroup), a person's user name or a token it carries, and for a host of the project's
 * own, the host and its registrable label (`globex-corp` in `gitlab.globex-corp.com`).
 */
function remoteNames(projectDir) {
  const url = spawnSync('git', ['-C', projectDir, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).stdout?.trim() ?? ''
  let user = ''
  let secret = ''
  let host = ''
  let path = ''
  if (/^[a-z+]+:\/\//i.test(url)) {
    try {
      const parsed = new URL(url)
      ;[user, secret, host, path] = [decodeURIComponent(parsed.username), decodeURIComponent(parsed.password), parsed.hostname.replace(/^\[|\]$/g, ''), parsed.pathname]
    } catch {
      return []
    }
  } else {
    // scp-like: [user@]host:path
    ;[, user = '', host = '', path = ''] = url.match(/^(?:([^@/]+)@)?([^:/]+):(.+)$/) ?? []
  }
  const names = path.replace(/\.git$/, '').split('/').filter((segment) => segment && !SCHEME_SEGMENTS.has(segment))
  if (user && !SERVICE_USERS.has(user.toLowerCase())) names.push(user)
  if (secret) names.push(secret)
  const own = registrable(host)
  if (own && !PUBLIC_DOMAINS.has(own.domain)) names.push(host, own.label)
  return names
}

/** The `package.json` name in [dir], with its scope and its bare name apart. */
function packageNames(dir) {
  const file = join(dir, 'package.json')
  if (!existsSync(file)) return []
  const name = JSON.parse(readFileSync(file, 'utf8')).name
  if (typeof name !== 'string') return []
  const [, scope, bare] = name.match(/^@([^/]+)\/(.+)$/) ?? [null, null, name]
  return [name, scope, bare].filter(Boolean)
}

/** The `rootProject.name` of a Gradle settings file in [dir]. */
function gradleNames(dir) {
  return ['settings.gradle.kts', 'settings.gradle']
    .map((file) => join(dir, file))
    .filter(existsSync)
    .flatMap((file) => readFileSync(file, 'utf8').match(/rootProject\.name\s*=\s*['"]([^'"]+)['"]/)?.[1] ?? [])
}

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `report failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
