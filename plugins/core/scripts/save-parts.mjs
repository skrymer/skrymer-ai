#!/usr/bin/env node
/**
 * Saves the list of the parts of an issue's criteria (criterion-parts.mjs), given on stdin:
 *
 *   node save-parts.mjs <issue> <<'END'
 *
 * from the project's folder, `<issue>` being its number or the path of a local one's file. It works out where
 * the list goes, since that is under `.git`, where Claude Code can refuse the agent's own write, and writes
 * nothing else. A list with a fault is refused with what to correct, and the one saved before stays.
 * It prints where the list is and, once a row has a test, the command that proves it.
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config.mjs'
import { saveParts } from './criterion-parts.mjs'
import { issueText } from './issue-source.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const refuse = (lines) => {
  process.stdout.write(`STOP: nothing was saved.\n${lines.map((line) => `- ${line}\n`).join('')}`)
  process.exitCode = 1
}

async function main([given, ...rest], projectDir) {
  if (!given || rest.length) return refuse(["usage: save-parts.mjs <issue> <<'END', with the list on stdin"])
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (!config) return refuse(errors ?? ["this folder has no skrymer-ai config. Run it from the project's folder."])
  // Without a repo the list has no place, and its path would be the project's own folder.
  if (spawnSync('git', ['rev-parse', '--git-dir'], { cwd: projectDir }).status !== 0) return refuse(['git finds no repo here, and the list is kept in its git dir. Run it in the project\'s checkout.'])
  const issue = given.replace(/^#/, '')
  const { faults, path, rows, answered, prove, warnings } = saveParts(projectDir, issue, issueText(projectDir, issue, config.tracker, { comments: false }), readFileSync(0, 'utf8'))
  if (faults) return refuse(faults)
  process.stdout.write(`Saved ${path}\n${answered} of its ${rows} rows are answered.\n${warnings.map((line) => `warning: ${line}\n`).join('')}${prove ? `Prove the rows with a test: ${prove}\n` : ''}`)
}

await main(process.argv.slice(2), process.cwd())
