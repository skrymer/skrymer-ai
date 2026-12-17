import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { copyCommand, LAUNCH, shellQuote, STARTER_LAUNCH } from './launch-contract.mjs'

const SHELLS = ['bash', 'fish'].filter((shell) => spawnSync(shell, ['-c', 'true']).status === 0)

test('a path quoted for the shell reaches bash and fish as written, spaces, quotes, backslashes and dollar signs kept', () => {
  // Given paths a home directory or project name may hold
  const paths = ["/home/a b/it's/launch.ts", '/opt/$HOME/`x`/*.ts', '/srv/back\\slash\\\'/quote.ts']

  // When each is quoted and echoed back by each shell present
  const echoed = SHELLS.flatMap((shell) => paths.map((path) => spawnSync(shell, ['-c', `printf %s ${shellQuote(path)}`], { encoding: 'utf8' }).stdout))

  // Then every shell prints each path unchanged
  assert.ok(SHELLS.includes('bash'))
  assert.deepEqual(echoed, SHELLS.flatMap(() => paths))
})

test('the copy names the installed starter and the target, each quoted', () => {
  // Given the desktop pack's own starter launch contract
  const starter = join(dirname(fileURLToPath(import.meta.url)), '..', 'create', 'scripts', 'launch.ts')

  // When the copy into a root is written
  const copy = copyCommand(`desktop/${LAUNCH}`)

  // Then it copies that starter there
  assert.equal(STARTER_LAUNCH, starter)
  assert.equal(copy, `cp '${starter}' 'desktop/scripts/launch.ts'`)
})
