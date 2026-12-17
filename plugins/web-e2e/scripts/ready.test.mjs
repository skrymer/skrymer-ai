import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BROWSER, cliCommand } from '../../core/scripts/playwright-cli.mjs'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import pack from '../skrymer-ai.pack.mjs'
import { installLocation } from './ready.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'ready.mjs')

/** What `install-browser --dry-run chromium` prints for a build kept in [dir], its npx banner included. */
const dryRun = (dir) => `╔══╗\n║ WARNING: It looks like you are running 'npx playwright install' ║\n╚══╝\nChrome for Testing 155.0.8059.12 (playwright chromium v1247)\n  Install location:    ${dir}\n  Download url:        https://cdn.playwright.dev/x.zip\n`

/** A machine whose playwright-cli keeps its Chromium in [dir], and has Google Chrome on the PATH whatever [dir] holds. */
function machine(dir) {
  const bin = tempDir('ready-bin-')
  writeFileSync(join(bin, 'playwright-cli'), `#!/bin/sh\n[ "$*" = "install-browser --dry-run chromium" ] || exit 9\ncat <<'EOF'\n${dryRun(dir)}EOF\n`)
  writeFileSync(join(bin, 'google-chrome'), '#!/bin/sh\necho "Google Chrome 140.0"\n')
  for (const name of ['playwright-cli', 'google-chrome']) chmodSync(join(bin, name), 0o755)
  return { ...process.env, PATH: `${bin}:${process.env.PATH}`, SKRYMER_AI_PLAYWRIGHT_CLI: join(bin, 'playwright-cli') }
}

test('the walk-through drives the Chromium build Playwright bundles, pinned in its config, never the cli’s default Google Chrome', () => {
  // Given the browser config every verify session opens with
  const browser = BROWSER

  // When it is read
  const { browserName, launchOptions } = browser

  // Then it names Chromium and its own channel, so playwright-cli doesn't fall back to channel chrome (https://playwright.dev/docs/browsers#chromium-new-headless-mode)
  assert.deepEqual([browserName, launchOptions.channel], ['chromium', 'chromium'])
})

test('the Chromium build is looked for where the pinned playwright-cli says it installs it', () => {
  // Given what the dry run prints, its banner first
  const printed = dryRun('/home/dev/.cache/ms-playwright/chromium-1247')

  // When its install location is read
  const location = installLocation(printed)

  // Then it is the Chromium build's own folder
  assert.equal(location, '/home/dev/.cache/ms-playwright/chromium-1247')
})

test('a machine with Google Chrome but not the pinned Chromium build is not ready', () => {
  // Given a machine with Google Chrome on the PATH, and another Chromium build than the pinned one installed beside it
  const cache = tempDir('ready-chrome-only-')
  mkdirSync(join(cache, 'chromium-1248'))
  writeFileSync(join(cache, 'chromium-1248', 'INSTALLATION_COMPLETE'), '')

  // When the probe runs
  const { status } = spawnSync('node', [SCRIPT], { env: machine(join(cache, 'chromium-1247')) })

  // Then it isn't ready
  assert.equal(status, 1)
})

test('a machine with the pinned Chromium build fully installed is ready, one left half downloaded is not', () => {
  // Given the pinned build's folder, at first without the marker Playwright writes once it finishes installing
  const cache = tempDir('ready-bundled-')
  const build = join(cache, 'chromium-1247')
  mkdirSync(build)
  const probe = () => spawnSync('node', [SCRIPT], { env: machine(build) }).status

  // When the probe runs before and after the install completes
  const half = probe()
  writeFileSync(join(build, 'INSTALLATION_COMPLETE'), '')
  const whole = probe()

  // Then only the finished install is ready
  assert.deepEqual([half, whole], [1, 0])
})

test('the pack’s one readiness check runs the probe for verify, and installs with the pinned playwright-cli', () => {
  // Given the pack's readiness checks
  const checks = pack.ready

  // When they are read
  const [browsers] = checks

  // Then the one check runs this probe, for the walk-through, and its install runs the cli verify runs
  assert.equal(checks.length, 1)
  assert.deepEqual([browsers.gate, browsers.command, browsers.args], ['verify', 'node', [SCRIPT]])
  assert.equal(browsers.install, [...cliCommand(), 'install-browser', 'chromium'].join(' '))
})
