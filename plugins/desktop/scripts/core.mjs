/**
 * Finds `core` beside this pack, as core's config loader finds packs beside itself (ADR 0004):
 * its sibling when the plugins are loaded in place, else core in the plugin cache
 * (`<marketplace>/<plugin>/<version>/`) at this pack's version or, failing that, the one
 * installed most recently. A core counts only when it has every module and file a pack's verify
 * runs, so a stale cached copy under the same version, from before one moved into core, is passed over.
 *
 * Every pack with a verify carries this file unchanged (a test holds them equal): it is what finds
 * core, so it can't live in core, and plugins are cached apart, so no pack can import another's.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PACK_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The core modules the packs' verify scripts import or run. */
const MODULES = ['verify-common.mjs', 'playwright-cli.mjs', 'layout-check.js', 'verify-result.mjs', 'verify-stack.mjs', 'verify-api.mjs', 'brief.mjs', 'events.mjs', 'session-ledger.mjs']

/** The core files besides its modules a pack's verify needs: the break-it tester's brief template, which `verify.mjs brief` renders. */
const FILES = [join('skills', 'feature-sign-off', 'briefs', 'break-it-tester.txt')]

const isCore = (dir) => MODULES.every((module) => existsSync(join(dir, 'scripts', module))) && FILES.every((file) => existsSync(join(dir, file)))

/** This pack's name: its manifest's, else its folder's in the plugin cache. */
function packName(packRoot) {
  const manifest = join(packRoot, '.claude-plugin', 'plugin.json')
  return existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).name : basename(dirname(packRoot))
}

/** core's plugin root, or null when it isn't installed beside this pack. */
export function coreDir(packRoot = PACK_ROOT) {
  const sibling = join(packRoot, '..', 'core')
  if (existsSync(join(packRoot, '..', 'core', '.claude-plugin'))) return isCore(sibling) ? sibling : null
  const versions = join(packRoot, '..', '..', 'core')
  if (!existsSync(versions)) return null
  const sameVersion = join(versions, basename(packRoot))
  if (isCore(sameVersion)) return sameVersion
  return (
    readdirSync(versions)
      .map((version) => join(versions, version))
      .filter(isCore)
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null
  )
}

/** The path of core's script [name], or a line saying core is missing. */
export function coreScript(name) {
  const dir = coreDir()
  if (!dir) throw new Error(`core is not installed beside ${packName(PACK_ROOT)}, and its verify scripts live there. Install the core plugin from the same marketplace.`)
  return join(dir, 'scripts', name)
}

/** core's verify-common module. */
export const verifyCommon = () => import(pathToFileURL(coreScript('verify-common.mjs')).href)

/** core's playwright-cli module, which every pack's verify drives through. */
export const playwrightCli = () => import(pathToFileURL(coreScript('playwright-cli.mjs')).href)
