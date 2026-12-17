#!/usr/bin/env node
/**
 * The one entrypoint `/desktop:verify` runs, so the skill never has to know where `core` is
 * installed:
 *
 *   node verify.mjs result …   core's verify-result.mjs
 *   node verify.mjs app …      this pack's verify-app.mjs, which starts and drives the Electron app
 *   node verify.mjs brief …    core's brief.mjs, which renders the break-it tester's brief
 *
 * Each runs in the current directory with the remaining arguments, and its exit status is this
 * script's. There is no `stack` or `api`: the shell spawns its own backend, and the app is seeded
 * through its own window (ADR 0041).
 */

import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { coreScript } from './core.mjs'

const [command, ...args] = process.argv.slice(2)
let script
try {
  if (command === 'app') script = join(dirname(fileURLToPath(import.meta.url)), 'verify-app.mjs')
  else if (command === 'result') script = coreScript('verify-result.mjs')
  else if (command === 'brief') script = coreScript('brief.mjs')
  else throw new Error('usage: verify.mjs result|app|brief <arguments…>')
} catch (error) {
  process.stdout.write(`STOP: ${error.message}\n`)
  process.exit(1)
}
// Core's scripts learn whose walk this is, so a result is recorded at this pack's targets alone.
const run = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', env: { ...process.env, SKRYMER_AI_VERIFY_PACK: 'desktop' } })
process.exitCode = run.status ?? 1
