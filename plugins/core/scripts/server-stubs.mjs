/** Test fixture: a PATH whose language servers a test chooses, so what setup names doesn't hang on this machine. */

import { spawnSync } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './temp-dir.mjs'

/** Writes an executable [name] in [bin] running [script]. */
function stub(bin, name, script) {
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}`)
  chmodSync(join(bin, name), 0o755)
}

/**
 * A PATH with a stub of each of [servers]: this machine's PATH after them, or with [isolated], only
 * node, git and sh beside them, so no other language server is found.
 */
export function pathWith(servers, { isolated = false } = {}) {
  const bin = tempDir('skrymer-ai-bin-')
  for (const server of servers) stub(bin, server, '')
  if (!isolated) return `${bin}:${process.env.PATH}`
  for (const command of ['node', 'git', 'sh']) stub(bin, command, `exec ${spawnSync('sh', ['-c', `command -v ${command}`], { encoding: 'utf8' }).stdout.trim()} "$@"\n`)
  return bin
}
