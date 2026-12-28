#!/usr/bin/env node
/**
 * The release version every plugin and the package ship at, kept in one place by agreement: each
 * `plugins/<name>/.claude-plugin/plugin.json` and `package.json` carry the same `version`. Setup
 * pins a project's marketplace to the tag of that version, `v<version>`, and CI's release job tags
 * it once a change to the manifests reaches main and passes every check.
 *
 * `node scripts/release.mjs <version>` sets the new version in every manifest, editing only its
 * version line, and refuses one that isn't three numbers or isn't newer.
 * `node scripts/release.mjs --verify` prints the version, or fails naming each manifest that
 * disagrees. Each takes the repo's folder last, defaulting to this repo.
 * `node scripts/release.mjs --notes` prints the steps that move a project to this version, which CI's
 * release job puts at the top of the release's notes. Notes
 * written by hand go above them, so no release says the steps by heart (ADR 0042).
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { upgradeSteps } from '../plugins/core/scripts/release-pin.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const VERSION_LINE = /^(\s*"version"\s*:\s*")[^"]*(")/m

/** The manifests carrying the release version in [repo], each from the repo. */
function manifests(repo) {
  const plugins = readdirSync(join(repo, 'plugins'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(repo, 'plugins', entry.name, '.claude-plugin', 'plugin.json')))
    .map((entry) => join('plugins', entry.name, '.claude-plugin', 'plugin.json'))
  return ['package.json', ...plugins.sort()]
}

/** The one version every manifest in [repo] carries; throws naming each that differs from package.json's or has none. */
export function releaseVersion(repo = REPO) {
  const versions = manifests(repo).map((path) => ({ path, version: JSON.parse(readFileSync(join(repo, path), 'utf8')).version }))
  const [{ version }] = versions
  const apart = versions.filter((manifest) => !manifest.version || manifest.version !== version)
  if (!version || apart.length) {
    const named = versions.filter((manifest) => !version || apart.includes(manifest)).map((manifest) => `${manifest.path}: ${manifest.version ?? 'no version'}`)
    throw new Error(`the manifests don't share one version (package.json: ${version ?? 'no version'}):\n${named.map((line) => `  - ${line}`).join('\n')}`)
  }
  return version
}

/** The part of a release's notes that says how a project moves to [version], at either scope its plugins are installed at. */
export function upgradeNotes(version) {
  const tag = `v${version}`
  const steps = (scope) =>
    upgradeSteps(tag, scope, [{ name: '<plugin>', scope }])
      .map((step, i) => `${i + 1}. ${step.startsWith('claude ') ? `\`${step}\`` : step}${step.includes('<plugin>') ? ', once for each skrymer-ai plugin the settings enable' : ''}.`)
      .join('\n')
  return `## Loading this release

Set the \`ref\` of \`extraKnownMarketplaces.skrymer-ai\` in the project's \`.claude/settings.json\` to \`${tag}\` and commit it. Then, on each machine:

**Plugins installed for the project,** as setup installs them:

${steps('project')}

**Plugins installed for the user:**

${steps('user')}

Then run \`/core:setup\`, which plans what the release changes. \`claude plugin marketplace update\` does not load the new release.
`
}

/** Whether version [a] is newer than [b], each three numbers. */
const newer = (a, b) => {
  const [x, y] = [a, b].map((version) => version.split('.').map(Number))
  const at = x.findIndex((part, i) => part !== y[i])
  return at >= 0 && x[at] > y[at]
}

/** Sets [version] in every manifest in [repo], a version of three numbers newer than the current one. */
export function bump(version, repo = REPO) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" is not a version of three numbers, such as 0.2.0.`)
  const current = releaseVersion(repo)
  if (!newer(version, current)) throw new Error(`${version} is not newer than ${current}.`)
  // Every edit is checked before any is written: only the top-level version may change.
  const edits = manifests(repo).map((path) => {
    const text = readFileSync(join(repo, path), 'utf8')
    const edited = text.replace(VERSION_LINE, `$1${version}$2`)
    const expected = JSON.stringify({ ...JSON.parse(text), version })
    if (JSON.stringify(JSON.parse(edited)) !== expected) throw new Error(`${path}: set its version to ${version} by hand, since its version line can't be edited on its own.`)
    return { path, edited }
  })
  for (const { path, edited } of edits) writeFileSync(join(repo, path), edited)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what, repo = REPO] = process.argv.slice(2)
  try {
    if (!what) throw new Error('usage: release.mjs <version> | --verify | --notes [repo]')
    if (what === '--verify') process.stdout.write(`${releaseVersion(repo)}\n`)
    else if (what === '--notes') process.stdout.write(upgradeNotes(releaseVersion(repo)))
    else {
      bump(what, repo)
      process.stdout.write(`Every manifest is on ${what}. Open a pull request; once it merges and passes CI, the release job tags v${what}.\n`)
    }
  } catch (error) {
    process.stderr.write(`release: ${error.message}\n`)
    process.exitCode = 1
  }
}
