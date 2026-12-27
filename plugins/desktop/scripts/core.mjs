/**
 * Finds `core` beside this pack, as core's config loader finds packs beside itself (ADR 0004):
 * its sibling when the plugins are loaded in place, else core in the plugin cache
 * (`<marketplace>/<plugin>/<version>/`) at this pack's version or, failing that, the one
 * installed most recently. A core counts only when it has every module and file a pack's verify
 * runs, and every export the packs call that came after the module did, so a stale cached copy under the
 * same version, from before one moved into core or gained that export, is passed over.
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

/** The exports the packs call that a core module gained after it first shipped, by module. */
const EXPORTS = { 'verify-common.mjs': ['writeFileAtomic', 'removeAtomicTemps', 'groupLives'] }

/** The names [source] exports: by declaration, or through an export list, a re-export's included. */
function exportedNames(source) {
  const names = new Set()
  for (const [, name] of source.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\w$]+)/gm)) names.add(name)
  for (const [, list] of source.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const entry of list.split(',')) {
      const name = entry.trim().split(/\s+as\s+/).at(-1)
      if (name) names.add(name)
    }
  }
  return names
}

const hasExports = (dir, module, names) => {
  const exported = exportedNames(readFileSync(join(dir, 'scripts', module), 'utf8'))
  return names.every((name) => exported.has(name))
}

const isCore = (dir) =>
  MODULES.every((module) => existsSync(join(dir, 'scripts', module))) &&
  FILES.every((file) => existsSync(join(dir, file))) &&
  Object.entries(EXPORTS).every(([module, names]) => hasExports(dir, module, names))

/** A plugin's name or version: its manifest's, else its folder's in the plugin cache (`<marketplace>/<plugin>/<version>/`). */
function manifestOf(root, field) {
  const manifest = join(root, '.claude-plugin', 'plugin.json')
  const value = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8'))[field] : undefined
  return value ?? (field === 'name' ? basename(dirname(root)) : basename(root))
}

/**
 * The cores installed beside this pack, the one to take first leading: its sibling when the
 * plugins are loaded in place, else each version in the plugin cache, this pack's own version
 * first and then the one installed most recently.
 */
function cores(packRoot) {
  const sibling = join(packRoot, '..', 'core')
  if (existsSync(join(sibling, '.claude-plugin'))) return [sibling]
  const versions = join(packRoot, '..', '..', 'core')
  if (!existsSync(versions)) return []
  const sameVersion = join(versions, basename(packRoot))
  const others = readdirSync(versions)
    .map((version) => join(versions, version))
    .filter((dir) => dir !== sameVersion)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return [...(existsSync(sameVersion) ? [sameVersion] : []), ...others]
}

/** core's plugin root, or null when no core beside this pack has all it needs. */
export function coreDir(packRoot = PACK_ROOT) {
  return cores(packRoot).find(isCore) ?? null
}

/** The path of core's script [name], or a line saying core is missing, or older than this pack needs. */
export function coreScript(name, packRoot = PACK_ROOT) {
  const dir = coreDir(packRoot)
  if (dir) return join(dir, 'scripts', name)
  const [stale] = cores(packRoot)
  const pack = manifestOf(packRoot, 'name')
  if (stale) throw new Error(`core ${manifestOf(stale, 'version')} is installed but older than ${pack} needs: update the core plugin.`)
  throw new Error(`core is not installed beside ${pack}, and its verify scripts live there. Install the core plugin from the same marketplace.`)
}

/** core's verify-common module. */
export const verifyCommon = () => import(pathToFileURL(coreScript('verify-common.mjs')).href)

/** core's playwright-cli module, which every pack's verify drives through. */
export const playwrightCli = () => import(pathToFileURL(coreScript('playwright-cli.mjs')).href)
