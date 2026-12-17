#!/usr/bin/env node
/**
 * The web walk-through's readiness probe, which the sign-off's preflight runs (skrymer-ai ADR 0042):
 * exits 0 when the Chromium build verify pins playwright-cli to (core's playwright-cli.mjs `BROWSER`)
 * is fully installed, and 1 when it isn't. Google Chrome on the machine doesn't count: the walk-through
 * never launches it. Where the build goes is the pinned cli's own answer, from
 * `install-browser --dry-run chromium`, so the revision, PLAYWRIGHT_BROWSERS_PATH and the platform's
 * cache are resolved as the cli resolves them. It prints nothing and installs nothing.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { playwrightCli } from './core.mjs'

/** The marker Playwright writes in a browser's folder once its install completes. */
const COMPLETE = 'INSTALLATION_COMPLETE'

/** The install location of the Chromium build in what `install-browser --dry-run chromium` printed, or null. */
export function installLocation(printed) {
  const lines = printed.split('\n')
  const build = lines.findIndex((line) => /\(playwright chromium v\d+\)/.test(line))
  if (build < 0) return null
  return lines.slice(build + 1).map((line) => /^\s*Install location:\s*(.+?)\s*$/.exec(line)?.[1]).find(Boolean) ?? null
}

/** Whether the pinned Chromium build is fully installed, as the cli [command] places it. */
export function chromiumReady(command) {
  const [cli, ...prefix] = command
  const run = spawnSync(cli, [...prefix, 'install-browser', '--dry-run', 'chromium'], { encoding: 'utf8', env: { ...process.env, NO_UPDATE_NOTIFIER: '1' } })
  const location = run.status === 0 ? installLocation(`${run.stdout}`) : null
  return Boolean(location) && existsSync(join(location, COMPLETE))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = chromiumReady((await playwrightCli()).cliCommand()) ? 0 : 1
