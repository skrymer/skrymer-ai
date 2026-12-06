#!/usr/bin/env node
/**
 * PostToolUse hook: formats a file Claude has just written or edited with the formatter of the
 * stack whose root holds it, so the output matches the project's own style config. Which files
 * get which commands comes from the merged project config: each format group whose globs match
 * the file, relative to the root, runs its commands in turn, in the root, with the file's path
 * appended.
 *
 * Best-effort: a formatter that fails or is missing is skipped, and the hook never blocks. The
 * enforced gates are the project's own pre-commit hook and CI. In a group with `report`, the last
 * command is a fixing linter (`eslint --fix`), and the errors it couldn't fix go to Claude as
 * context, so they are seen now rather than at the commit. They never block, since a red step's
 * stub breaks lint rules on purpose. A test whose import doesn't resolve gets a hint to write the
 * stub first. A linter that isn't installed, or can't run, gets a system message and no block,
 * since a root may not be installed yet.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, matchesGlob, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { recordWrite } from './bash-write-check.mjs'
import { loadConfigFor } from './config.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const COMMAND_TIMEOUT_MS = 25_000
/** How much of a lint report reaches Claude. */
const LINT_LINES = 40
/** A linter's own exit codes: clean, and errors left. Anything else means it didn't lint. */
const LINTED = [0, 1]
/** What a package manager prints when the command it was asked to run isn't installed. */
const NOT_INSTALLED = /Command "[^"]+" not found|npx canceled due to missing packages|could not determine executable to run|command not found/i

/** [file] relative to [dir], or null when it lies outside it. */
function inside(dir, file) {
  const path = relative(dir, file)
  return path.startsWith('..') || isAbsolute(path) ? null : path
}

async function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const filePath = payload?.tool_input?.file_path
  if (typeof filePath !== 'string' || !existsSync(filePath)) return
  const { dir: projectDir, config } = await loadConfigFor(process.env.CLAUDE_PROJECT_DIR, filePath, PLUGIN_ROOT)
  if (!config) return
  // Before and after formatting, so a Bash call that overlaps either keeps the approved bytes.
  recordWrite(projectDir, filePath)
  const context = []
  const messages = []
  for (const { root, tests, groups } of config.format) {
    const rootDir = join(projectDir, root)
    const inRoot = inside(rootDir, filePath)
    if (inRoot === null) continue
    for (const group of groups) {
      if (!group.files.some((glob) => matchesGlob(inRoot, glob))) continue
      const last = group.run.length - 1
      group.run.forEach(([command, ...args], i) => {
        const reporting = group.report && i === last
        const run = spawnSync(command, [...args, filePath], { cwd: rootDir, encoding: 'utf8', stdio: reporting ? 'pipe' : 'ignore', timeout: COMMAND_TIMEOUT_MS })
        if (!reporting) return
        const report = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim()
        const where = root || '.'
        if (run.error?.code === 'ENOENT' || run.status === 127 || NOT_INSTALLED.test(report)) {
          messages.push(`${report.match(/Command "([^"]+)"|\["([^"]+)"\]/)?.slice(1).find(Boolean) ?? command} is not installed in ${where}, so lint errors in edited files aren't reported until it is`)
        } else if (!LINTED.includes(run.status)) {
          messages.push(`${[command, ...args].join(' ')} could not lint in ${where} (${run.status === null ? 'timed out' : `exit ${run.status}`})${report ? `: ${report.split('\n')[0]}` : ''}`)
        } else if (run.status === 1 && report) {
          const lines = report.split('\n')
          const shown = lines.length > LINT_LINES ? [...lines.slice(0, LINT_LINES), `… ${lines.length - LINT_LINES} more lines`] : lines
          context.push(`skrymer-ai: lint errors are left in ${inRoot} after the formatter. They don't block; fix them in a later Edit, once the code they need exists.\n${shown.join('\n')}`)
          if (tests.some((glob) => matchesGlob(inRoot, glob)) && group.unresolved?.test(report)) {
            context.push('This test imports a module that does not exist yet: write the stub it imports first (the exported name, with a placeholder body), so the test fails on its assertion rather than its import.')
          }
        }
      })
    }
  }
  const output = {
    ...(messages.length && { systemMessage: messages.map((message) => `skrymer-ai: ${message}.`).join('\n') }),
    ...(context.length && { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: context.join('\n\n') } }),
  }
  if (Object.keys(output).length) process.stdout.write(JSON.stringify(output))
  recordWrite(projectDir, filePath)
}

try {
  await main()
} catch {
  // Best-effort: a formatter hook that cannot read its input leaves the file as written.
}
