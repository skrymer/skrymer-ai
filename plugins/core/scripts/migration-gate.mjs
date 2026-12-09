#!/usr/bin/env node
/**
 * PreToolUse hook (Write, Edit): refuses a write to a database migration that is already on
 * origin's default branch, since a migration there stands for one some database has applied.
 * Editing it changes its checksum, and the tool that applied it then refuses to start, or the
 * databases that ran the old version drift from the ones that run the new. A migration still only
 * on the branch can be edited freely.
 *
 * A write is refused when its path is on the default branch, or, for a pack that says how to read
 * a migration's version, when another migration there under the same root holds that version, so
 * renaming an applied migration or reusing its version is refused too.
 *
 * Core knows no migration tool. Each pack declares `migrations: { files, version?, remedy }` (and a
 * `scaffold` setup reads, which this gate doesn't see): globs
 * relative to its roots, the version a file name gives, and the way forward to print, so the deny
 * words it in that pack's terms. The default branch is read as this clone last fetched it, so a
 * migration merged since then counts as the branch's.
 *
 * Fails open, and says so: when git can't name the default branch, the write goes through with
 * "migration-gate skipped: …" to the user and the agent, as the duplication gate does (ADR 0008).
 * With config errors it says so only for a write to a file any installed pack's migration globs
 * match, wherever it sits, since the session start already names the errors.
 */

import { readFileSync } from 'node:fs'
import { basename, dirname, join, matchesGlob } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultBranch, filesOn } from './branch.mjs'
import { denyAs, fromEveryPack, inside, loadConfigFor, tails } from './config.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
/** Each git call's limit: the five a write can take stay inside the hook's 10-second timeout, so a slow repo ends in a skip that says so. */
const TIMEOUT_MS = 2000

async function main() {
  const input = JSON.parse(readFileSync(0, 'utf8'))?.tool_input ?? {}
  if (typeof input.file_path !== 'string') return
  const { dir: projectDir, config, errors } = await loadConfigFor(process.env.CLAUDE_PROJECT_DIR, input.file_path, PLUGIN_ROOT)
  if (!config && !errors) return
  const file = inside(projectDir, input.file_path)
  if (file === null) return
  const stacks = errors ? await anyPackMigrations() : config.migrations
  const matches = (path, { files, anyDepth }) => files.some((glob) => (anyDepth ? tails(path) : [path]).some((each) => matchesGlob(each, glob)))
  const owner = stacks.find((stack) => matches(file, stack))
  if (!owner) return
  if (errors) throw new Error('the project config has errors; the session start names them')
  // Read from the project's own directory, so a project reached through a symlink names the same paths.
  const branch = defaultBranch(projectDir, { timeout: TIMEOUT_MS })
  const applied = filesOn(projectDir, branch, owner.root, { timeout: TIMEOUT_MS }).filter((path) => matches(path, owner))
  const version = owner.version?.(basename(file))
  const holder = applied.find((path) => path === file) ?? (version === undefined ? undefined : applied.find((path) => owner.version(basename(path)) === version))
  if (holder) process.stdout.write(JSON.stringify(refusal(file, holder, branch, owner.remedy)))
}

/** Every installed pack's migration globs, to be matched at any depth, for a config with errors. */
const anyPackMigrations = () => fromEveryPack(PLUGIN_ROOT, ({ migrations }) => Array.isArray(migrations?.files) && { ...migrations, anyDepth: true })

/** The deny naming [file], the applied migration on [branch] it would change ([holder], itself or one holding its version), and the way forward. */
const refusal = (file, holder, branch, remedy) =>
  denyAs(
    'migration-gate',
    `${holder === file ? `${file} is on ${branch}` : `${file} takes the version of ${holder}, which is on ${branch}`}, ` +
      `so a database may already have applied it: an applied migration is never edited, renamed or replaced. ${remedy}`
  )

/**
 * Lets the write through but says the check did not run, to the user and to the agent. No
 * permission decision is given: `allow` would also skip the user's permission prompt.
 */
function skipped(error) {
  const message = `migration-gate skipped: ${String(error?.message ?? error).trim().split('\n').at(-1)}`
  process.stdout.write(JSON.stringify({ systemMessage: message, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: message } }))
}

try {
  await main()
} catch (error) {
  skipped(error)
}
