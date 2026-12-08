import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'run.sh')

/** Runs run.sh with [args] against stub `claude` and `docker`, and returns the `claude plugin eval` arguments the container got. */
function evalArgs(args) {
  const dir = mkdtempSync(join(tmpdir(), 'evals-run-'))
  writeFileSync(join(dir, '.credentials.json'), '{}')
  writeFileSync(join(dir, 'claude'), '#!/usr/bin/env bash\necho "2.1.280 (Claude Code)"\n')
  writeFileSync(join(dir, 'docker'), `#!/usr/bin/env bash\n[[ $1 == run ]] && printf '%s\\n' "$@" > ${join(dir, 'run.args')}\nexit 0\n`)
  chmodSync(join(dir, 'claude'), 0o755)
  chmodSync(join(dir, 'docker'), 0o755)
  const run = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: dir } })
  assert.equal(run.status, 0, run.stderr)
  const lines = readFileSync(join(dir, 'run.args'), 'utf8').trimEnd().split('\n')
  return lines.slice(lines.indexOf('eval') + 1)
}

test('a stray -- is dropped, so a filter after it still filters', () => {
  // Given a case filter behind the extra -- that npm passes through
  const args = ['--', '--case', 'tdd-*']

  // When the evals run
  const forwarded = evalArgs(args)

  // Then claude plugin eval gets the filter, and no -- to end its options before it
  assert.ok(!forwarded.includes('--'), forwarded.join(' '))
  assert.deepEqual(forwarded.slice(-2), ['--case', 'tdd-*'])
})

test('a stray -- after a pack is dropped too, and the pack is still its target', () => {
  // Given a pack, then the extra --, then a tag
  const forwarded = evalArgs(['web-e2e', '--', '--tag', 'msw'])

  // Then the pack's evals are the target and the tag filters them
  assert.deepEqual(forwarded.slice(0, 3), ['/work', '--eval-dir', 'plugins/web-e2e/evals'])
  assert.ok(!forwarded.includes('--'), forwarded.join(' '))
  assert.deepEqual(forwarded.slice(-2), ['--tag', 'msw'])
})

test('runs go three at a time, and a --concurrency given to the script comes after, so it wins', () => {
  // Given no concurrency, then one
  const plain = evalArgs([])
  const given = evalArgs(['-j', '1'])

  // Then the default is 3, and the given one is passed after it
  assert.equal(plain[plain.indexOf('--concurrency') + 1], '3')
  assert.ok(given.lastIndexOf('-j') > given.indexOf('--concurrency'), given.join(' '))
})
