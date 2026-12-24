/**
 * playwright-cli as every pack's verify drives it (ADR 0012): through a pinned npx unless
 * `SKRYMER_AI_PLAYWRIGHT_CLI` names another command, with its update notice off, since a notice
 * on every call is noise in what an agent reads (`NO_UPDATE_NOTIFIER`, which playwright-cli's
 * `checkForUpdates` honours, https://github.com/microsoft/playwright-cli/blob/main/playwright-cli.js).
 * The sessions a walk opened are kept in a file beside its screenshots, and the layout checks run
 * on a session's current page.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Stop, writeFileAtomic } from './verify-common.mjs'

const CLI = ['npx', '-y', '@playwright/cli@0.1.22']
const QUIET = { NO_UPDATE_NOTIFIER: '1' }
const SESSIONS = 'sessions.json'
const LAYOUT_CHECK = join(dirname(fileURLToPath(import.meta.url)), 'layout-check.js')

/**
 * The browser every verify session opens: the Chromium build Playwright bundles, through its own
 * channel. Without a browserName playwright-cli takes channel chrome, the machine's Google Chrome,
 * which ADR 0012's walk-through never meant; channel chromium runs the full build in the new headless
 * mode, headed or not, so one install serves both (https://playwright.dev/docs/browsers#chromium-new-headless-mode).
 * The web walk-through's readiness probe looks for this build. Playwright hides a headless Chromium's
 * scrollbars, which would make a page that scrolls wider than the user has it, so that flag is left out.
 */
export const BROWSER = { browserName: 'chromium', launchOptions: { channel: 'chromium', ignoreDefaultArgs: ['--hide-scrollbars'] } }

export const cliCommand = () => process.env.SKRYMER_AI_PLAYWRIGHT_CLI?.trim().split(/\s+/) ?? CLI

/** The command line that drives [session], as an agent types it, its update notice off. */
export const driveCommand = (session) => ['NO_UPDATE_NOTIFIER=1', ...cliCommand(), `-s=${session}`].join(' ')

/** playwright-cli run in [cwd] with [args]; its result, never thrown for a failing exit. */
export function cli(cwd, args) {
  const [command, ...prefix] = cliCommand()
  const run = spawnSync(command, [...prefix, ...args], { cwd, encoding: 'utf8', timeout: 120_000, env: { ...process.env, ...QUIET } })
  if (run.error) throw run.error
  return run
}

/** The last line a run printed, its error first, to quote in a STOP. */
export const lastLine = (run) => (run.stderr || run.stdout || `exit ${run.status}`).trim().split('\n').at(-1)

/** The sessions a walk opened, by target, kept in [dir]. */
export const sessionsOf = (dir) => (existsSync(join(dir, SESSIONS)) ? JSON.parse(readFileSync(join(dir, SESSIONS), 'utf8')) : {})

export const saveSessions = (dir, sessions) => writeFileAtomic(join(dir, SESSIONS), `${JSON.stringify(sessions)}\n`)

export const sessionsFile = (dir) => join(dir, SESSIONS)

/**
 * Runs the layout checks (`layout-check.js`) on [session]'s current page, from [cwd], and prints each
 * finding for [target]: page overflow, overlapping controls, a control offscreen or covered, a tap
 * target under 44px on a touch target, focus that can't be seen. Sets a failing exit on any finding.
 */
export function layout(cwd, session, target) {
  const run = cli(cwd, [`-s=${session}`, '--raw', 'run-code', `--filename=${LAYOUT_CHECK}`])
  if (run.status !== 0) throw new Stop(`the layout checks did not run on "${target}": ${lastLine(run)}`)
  let findings
  try {
    findings = JSON.parse(run.stdout)
  } catch {
    throw new Stop(`the layout checks on "${target}" printed no findings list: ${lastLine(run)}`)
  }
  if (!findings.length) return process.stdout.write(`${target}: no layout findings\n`)
  const rows = findings.map(({ check, element, detail }) => `  ${check}  ${element}: ${detail}`)
  process.stdout.write(`${target}: ${findings.length} layout finding${findings.length === 1 ? '' : 's'}\n${rows.join('\n')}\n`)
  process.exitCode = 1
}
