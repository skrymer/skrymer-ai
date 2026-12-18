#!/usr/bin/env node
/**
 * The browser a verify walk-through drives: one headless playwright-cli session per target in
 * the project's verify config, each emulating its target, so no window needs a person to fix
 * it (ADR 0012).
 *
 *   node verify-browser.mjs open [--headed] <url>
 *       opens a session per target at url, headless unless --headed, and prints the command
 *       that drives each one and where its screenshots go. A target narrower than 1024px is
 *       emulated as a touch device (scale 3 under 600px, else 2); a wider one as a desktop at
 *       scale 1. A session that can't start stops `open`, and the ones it opened are closed.
 *   node verify-browser.mjs layout <target>
 *       runs the layout checks (`layout-check.js`) on the target's current page and prints each
 *       finding: page overflow, overlapping controls, a control offscreen or covered, a tap
 *       target under 44px on a touch target, focus that can't be seen. Fails on any finding.
 *   node verify-browser.mjs close
 *       closes every session `open` opened.
 *
 * Each session's config, snapshots and screenshots sit in `skrymer-ai/verify/browser/` in the
 * repo's git dir, and its name carries the worktree, so two worktrees walk side by side.
 * playwright-cli runs as core's playwright-cli.mjs runs it.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { playwrightCli, verifyCommon } from './core.mjs'

const { removeAtomicTemps, runAsScript, Stop, verifyConfig, verifyDir } = await verifyCommon()
const { BROWSER, cli, driveCommand, lastLine, layout: layoutChecks, saveSessions: save, sessionsFile, sessionsOf } = await playwrightCli()
const SCRIPT = fileURLToPath(import.meta.url)

async function main(argv, projectDir) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { headed: { type: 'boolean' } } })
  const [command, ...args] = positionals
  if (values.headed && command !== 'open') throw new Stop('--headed is an option of open.')
  if (command === 'open' && args.length === 1) return open(projectDir, args[0], values)
  if (command === 'layout' && args.length === 1) return layout(projectDir, args[0])
  if (command === 'close' && !args.length) return close(projectDir)
  throw new Stop('usage: verify-browser.mjs open [--headed] <url> | layout <target> | close')
}

async function open(projectDir, url, { headed = false }) {
  // The browser walks the web-e2e stacks alone: another pack's verify, a desktop app's window, drives its own (ADR 0041).
  const targets = Object.entries((await verifyConfig(projectDir, 'web-e2e')).targets)
  const dir = verifyDir(projectDir, 'browser')
  close(projectDir, { quiet: true })
  mkdirSync(dir, { recursive: true })
  const prefix = `verify-${createHash('sha256').update(dir).digest('hex').slice(0, 6)}`
  const opened = {}
  const lines = []
  for (const [target, [width, height]] of targets) {
    const session = `${prefix}-${target}`
    const touch = width < 1024
    const file = join(dir, `${target}.json`)
    const contextOptions = { viewport: { width, height }, deviceScaleFactor: touch ? (width < 600 ? 3 : 2) : 1, isMobile: touch, hasTouch: touch }
    writeFileSync(file, `${JSON.stringify({ outputDir: join(dir, target), browser: { ...BROWSER, contextOptions } }, null, 2)}\n`)
    const run = cli(projectDir, [`-s=${session}`, 'open', `--config=${file}`, ...(headed ? ['--headed'] : []), url])
    if (run.status !== 0) {
      save(dir, opened)
      close(projectDir, { quiet: true })
      throw new Stop(`the browser for "${target}" did not start: ${lastLine(run)}`)
    }
    opened[target] = session
    lines.push(`${target} ${width}x${height}: ${driveCommand(session)} <command>`)
  }
  save(dir, opened)
  lines.push(`Save screenshots under ${dir}/<target>/: a relative --filename lands in the project.`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

function layout(projectDir, target) {
  const session = sessionsOf(verifyDir(projectDir, 'browser'))[target]
  if (!session) throw new Stop(`no browser is open for "${target}". Open one first: node ${SCRIPT} open <url>`)
  layoutChecks(projectDir, session, target)
}

function close(projectDir, { quiet = false } = {}) {
  const dir = verifyDir(projectDir, 'browser')
  const sessions = Object.entries(sessionsOf(dir))
  for (const [, session] of sessions) cli(projectDir, [`-s=${session}`, 'close'])
  rmSync(sessionsFile(dir), { force: true })
  removeAtomicTemps(sessionsFile(dir))
  if (quiet) return
  process.stdout.write(sessions.length ? `closed ${sessions.map(([target]) => target).join(', ')}\n` : 'no browser is open\n')
}

runAsScript(SCRIPT, 'verify-browser', main)
