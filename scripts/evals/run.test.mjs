import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, globSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../../plugins/core/scripts/temp-dir.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'run.sh')

/**
 * Runs a copy of run.sh with [args], in a repo of its own with stub `claude` and `docker`, so the
 * results folder it makes isn't this repo's. The [earlier] packs already have a results folder.
 * The stub leaves a locked run folder, as the eval does, and exits with [status]. Returns the repo, what
 * the script said on stderr, and the arguments `docker run` got, none when it never ran.
 */
function runEvals(args, { earlier = [], status = 0, room = true } = {}) {
  const dir = tempDir('evals-run-')
  const script = join(dir, 'scripts', 'evals', 'run.sh')
  for (const path of ['scripts/evals', 'plugins/core/evals', 'plugins/web-e2e/evals']) mkdirSync(join(dir, path), { recursive: true })
  for (const pack of earlier) mkdirSync(join(dir, 'plugins', pack, 'evals', 'results'))
  copyFileSync(SCRIPT, script)
  writeFileSync(join(dir, 'scripts', 'free-space.mjs'), `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(join(dir, 'room.args'))}, process.argv.slice(2).join(' '))\nprocess.exit(${room ? 0 : 1})\n`)
  writeFileSync(join(dir, '.credentials.json'), '{}')
  writeFileSync(join(dir, 'claude'), '#!/usr/bin/env bash\necho "2.1.280 (Claude Code)"\n')
  writeFileSync(join(dir, 'docker'), `#!/usr/bin/env bash
[[ $1 == run ]] || exit 0
printf '%s\\n' "$@" > ${join(dir, 'run.args')}
for arg in "$@"; do [[ $arg == *:/evaltmp ]] && kept=\${arg%:/evaltmp}/claude-eval-x; done
mkdir -p "$kept/config" "$kept/sealed/home/cwd"
echo '{}' > "$kept/config/.claude.json"
chmod 000 "$kept/sealed"
chmod 500 "$kept"
exit ${status}
`)
  chmodSync(join(dir, 'claude'), 0o755)
  chmodSync(join(dir, 'docker'), 0o755)
  const run = spawnSync('bash', [script, ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: dir } })
  assert.equal(run.status, room ? status : 1, run.stderr)
  const ran = join(dir, 'run.args')
  return { repo: dir, stderr: run.stderr, lines: existsSync(ran) ? readFileSync(ran, 'utf8').trimEnd().split('\n') : [] }
}

/** The `claude plugin eval` arguments the container got from run.sh with [args]. */
function evalArgs(args) {
  const { lines } = runEvals(args)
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

for (const [target, pack] of [[[], 'core'], [['web-e2e'], 'web-e2e']]) {
  test(`${pack}'s runs keep their workspaces and traces on the host, beside the result`, () => {
    // Given an eval run of the pack
    const { repo, lines } = runEvals(target)

    // When the folder its result goes to is found on the host
    const results = join(repo, 'plugins', pack, 'evals', 'results')
    const folder = join(results, readdirSync(results)[0] ?? '')

    // Then the container's TMPDIR is a folder in it, made before Docker would make it as root, and the eval keeps what it writes there
    assert.equal(lines[lines.indexOf('--output-dir') + 1], '/evalresults')
    assert.ok(lines.includes(`${folder}:/evalresults`), lines.join(' '))
    assert.ok(lines.includes(`${folder}/.runs:/evaltmp`), lines.join(' '))
    assert.ok(statSync(join(folder, '.runs')).isDirectory())
    assert.ok(lines.includes('--keep-temp'), lines.join(' '))
  })
}

test('the container sees every pack\'s results folder empty, so a kept run\'s dangling symlink never fails a later eval', () => {
  // Given a repo where web-e2e has results from an earlier run
  const { repo, lines } = runEvals([], { earlier: ['web-e2e'] })

  // When the folders the container gets an empty mount over are read
  const hidden = lines.filter((_, i) => lines[i - 1] === '--tmpfs')

  // Then they are web-e2e's and core's own, and core's exists on the host, or Docker would make it as root
  assert.deepEqual(hidden.filter((path) => path.startsWith('/work/')), ['/work/plugins/core/evals/results', '/work/plugins/web-e2e/evals/results'])
  assert.ok(statSync(join(repo, 'plugins', 'core', 'evals', 'results')).isDirectory())
})

test('a pack without results yet is hidden too, so its own eval, started while this one runs, never fails it', () => {
  // Given a repo where no pack has run its evals
  // When core's evals run
  const { repo, lines } = runEvals([])

  // Then web-e2e's results folder is made and hidden before it holds anything
  assert.ok(lines.includes('/work/plugins/web-e2e/evals/results'), lines.join(' '))
  assert.ok(statSync(join(repo, 'plugins', 'web-e2e', 'evals', 'results')).isDirectory())
})

test('an agent can\'t read the other runs through the results mount, which the eval sandbox does not deny', () => {
  // Given an eval run whose results mount holds the kept runs
  const { lines } = runEvals([])

  // When the empty mounts are read
  const hidden = lines.filter((_, i) => lines[i - 1] === '--tmpfs')

  // Then one covers the kept runs there
  assert.ok(hidden.includes('/evalresults/.runs'), lines.join(' '))
})

test('a failed eval\'s kept runs are unlocked, without the operator\'s account, and its exit code is kept', () => {
  // Given an eval that leaves a locked run folder and exits 2
  const { repo } = runEvals([], { status: 2 })

  // When the run's folder is looked up on the host
  const [kept] = globSync('plugins/core/evals/results/*/.runs/claude-eval-x', { cwd: repo })

  // Then its workspace can be read, and the file naming the account is gone
  assert.deepEqual(readdirSync(join(repo, kept, 'sealed', 'home')), ['cwd'])
  assert.deepEqual(readdirSync(join(repo, kept, 'config')), [])
})

for (const args of [['--output-dir', 'out'], ['--report', 'plugins/core/evals/results/tdd.html'], ['--json=plugins/core/evals/results/tdd.json']]) {
  test(`${args.join(' ')} is refused before anything runs, since what it writes would be lost with the container`, () => {
    // Given an option that sends output where the container's folders are empty mounts, or moves the result
    // When the evals are started with it
    const { stderr, lines } = runEvals(args, { status: 1 })

    // Then the script stops before the container starts, and says where to write instead
    assert.deepEqual(lines, [])
    assert.match(stderr, /outside evals\/results/)
  })
}

test('the kept workspaces are in a folder npm test does not look in, so a test an agent wrote there never runs', () => {
  // Given a test file an agent wrote in a kept workspace
  const { repo, lines } = runEvals([])
  const kept = lines.find((line) => line.endsWith(':/evaltmp')).split(':')[0]
  mkdirSync(join(kept, 'claude-eval-x', 'test'), { recursive: true })
  writeFileSync(join(kept, 'claude-eval-x', 'test', 'planted.test.mjs'), '')

  // When npm test's globs are expanded in that repo
  const { scripts } = JSON.parse(readFileSync(join(dirname(SCRIPT), '..', '..', 'package.json'), 'utf8'))
  const globs = [...scripts.test.matchAll(/'([^']+)'/g)].map(([, glob]) => glob)
  const found = globSync(globs, { cwd: repo })

  // Then the planted test isn't among them
  assert.ok(globs.length, scripts.test)
  assert.deepEqual(found, [])
})

test('the image\'s TMPDIR is a directory outside /tmp, so the eval sandbox\'s /tmp write-deny leaves the run\'s workspace writable', () => {
  // Given the eval image
  const dockerfile = readFileSync(join(dirname(SCRIPT), 'Dockerfile'), 'utf8')

  // When its TMPDIR is read
  const dir = dockerfile.match(/^ENV TMPDIR=(\S+)$/m)?.[1]

  // Then it names a directory outside /tmp that the image makes and any uid can write
  assert.ok(dir, 'the Dockerfile sets no TMPDIR')
  assert.ok(dir !== '/tmp' && !dir.startsWith('/tmp/'), dir)
  assert.match(dockerfile, new RegExp(`^RUN mkdir (?:-p )?-m 1777 ${dir}$`, 'm'))
})

test('no eval starts when the disk hasn’t room for its runs', () => {
  // Given a disk that is short
  // When the evals are started
  const { repo, stderr, lines } = runEvals([], { room: false })

  // Then the container never ran, it says why, and the disk asked about is the one the runs are kept on
  assert.equal(readFileSync(join(repo, 'room.args'), 'utf8'), `${repo} 500 20000`)
  assert.deepEqual(lines, [])
  assert.match(stderr, /evals: not started, for want of room\./)
})
