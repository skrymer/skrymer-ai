import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GIT_ENV, git, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const HOOK = join(SCRIPTS, 'bash-write-check.mjs')

const CONFIG = `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['web'] } } })\n`

/** A committed project with a react root at web/, holding [files] on top of a gated source file and its test. */
function project(files = {}) {
  const dir = tempDir('bash-write-check-')
  writeFiles(dir, {
    '.claude/skrymer-ai.config.mjs': CONFIG,
    'web/package.json': '{ "dependencies": { "react": "^19.0.0" } }\n',
    'web/src/cart.ts': 'export const total = 0\n',
    'web/src/cart.test.ts': "import { total } from './cart'\n",
    'web/README.md': 'Cart\n',
    ...files,
  })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  return dir
}

let calls = 0

/** Runs the hook for [event] of a Bash call of [command] in [dir], as tool call [id]. */
function hook(dir, event, command, id, env = {}) {
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({ hook_event_name: event, session_id: 'session-1', tool_use_id: id, tool_name: 'Bash', tool_input: { command }, cwd: dir }),
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: dir, ...env },
  })
  return { status: result.status, stdout: result.stdout, out: result.stdout + result.stderr }
}

/**
 * A Bash call of [command] in [dir] as Claude Code would run it: the Pre hook, the command, then
 * the Post hook, or the failure hook when the command exits non-zero. Returns the Post hook's run.
 */
function bash(dir, command) {
  const id = `toolu_${++calls}`
  const pre = hook(dir, 'PreToolUse', command, id)
  assert.equal(pre.status, 0, pre.out)
  const run = spawnSync('sh', ['-c', command], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })
  return hook(dir, run.status === 0 ? 'PostToolUse' : 'PostToolUseFailure', command, id)
}

const read = (dir, file) => readFileSync(join(dir, file), 'utf8')

test('a command that writes a gated file by an idiom the guard misses is undone, and the file is named', () => {
  // Given a committed gated source file
  const dir = project()

  // When dd overwrites it
  const { status, stdout } = bash(dir, 'printf "export const total = 1\\n" | dd of=web/src/cart.ts status=none')

  // Then the file is back as it was, and Claude is told which file and why
  assert.equal(status, 0)
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 0\n')
  const output = JSON.parse(stdout)
  assert.equal(output.decision, 'block')
  assert.match(output.reason, /web\/src\/cart\.ts/)
  assert.match(output.reason, /TDD-gated/)
  assert.match(output.reason, /\n\nIf this refusal from core's bash-write-check is wrong, the user can run \/core:report to send it to skrymer-ai as an issue\.$/)
  assert.match(output.reason, /Edit\/Write/)
})

test('a gated file already changed before the command is put back to its changed bytes, even when the command fails', () => {
  // Given a gated file with uncommitted work, and a patch to it
  const dir = project()
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 2\n')
  writeFileSync(join(dir, 'fix.patch'), '--- a/web/src/cart.ts\n+++ b/web/src/cart.ts\n@@ -1 +1 @@\n-export const total = 2\n+export const total = 3\n')

  // When the patch is applied by a command that then exits non-zero
  const { stdout } = bash(dir, 'patch -p1 -s < fix.patch; false')

  // Then the uncommitted work is back and the file is named
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 2\n')
  assert.match(JSON.parse(stdout).reason, /web\/src\/cart\.ts/)
})

test('a command that changes no gated file, or nothing, is silent', () => {
  // Given a project
  const dir = project()

  // When one command writes an ungated file and another only reads
  const results = [bash(dir, 'echo more >> web/README.md'), bash(dir, 'cat web/src/cart.ts')]

  // Then neither says anything, and the ungated change stands
  assert.deepEqual(results.map(({ stdout }) => stdout), ['', ''])
  assert.equal(read(dir, 'web/README.md'), 'Cart\nmore\n')
})

test('a new gated file a command creates is removed', () => {
  // Given a project
  const dir = project()

  // When a script file writes a new gated source file
  writeFileSync(join(dir, 'gen.mjs'), "require('node:fs').writeFileSync('web/src/tax.ts', 'export const rate = 0\\n')".replace('require', 'process.getBuiltinModule'))
  const { stdout } = bash(dir, 'node gen.mjs')

  // Then the file is gone and named, with the command's version kept
  assert.equal(existsSync(join(dir, 'web/src/tax.ts')), false)
  assert.match(JSON.parse(stdout).reason, /web\/src\/tax\.ts \(the command's version: git cat-file -p [0-9a-f]{40}\)/)
})

test('shadcn adding the sidebar keeps the component and the hook it copies in, and a hand-written hook beside them is removed', () => {
  // Given a react root on shadcn
  const dir = project({ 'web/components.json': '{ "aliases": { "ui": "@/components/ui", "hooks": "@/hooks" } }\n' })

  // When a command writes what `shadcn add sidebar` writes, the sidebar and the registry's use-mobile hook, and a hook of its own
  const { stdout } = bash(
    dir,
    'mkdir -p web/src/components/ui web/src/hooks && echo "export const Sidebar = 0" > web/src/components/ui/sidebar.tsx && echo "export const useIsMobile = 0" > web/src/hooks/use-mobile.ts && echo "export const useCart = 0" > web/src/hooks/use-cart.ts'
  )

  // Then the sidebar and use-mobile stand, and only the hand-written hook is removed and named
  assert.equal(read(dir, 'web/src/components/ui/sidebar.tsx'), 'export const Sidebar = 0\n')
  assert.equal(read(dir, 'web/src/hooks/use-mobile.ts'), 'export const useIsMobile = 0\n')
  assert.equal(existsSync(join(dir, 'web/src/hooks/use-cart.ts')), false)
  const { reason } = JSON.parse(stdout)
  assert.match(reason, /web\/src\/hooks\/use-cart\.ts/)
  assert.doesNotMatch(reason, /use-mobile|sidebar/)
})

test('shadcn init keeps the utils file it writes', () => {
  // Given a react root on shadcn with no lib/utils yet
  const dir = project({ 'web/components.json': '{ "aliases": { "components": "@/components", "utils": "@/lib/utils" } }\n' })

  // When a command writes what `shadcn init` writes: lib/utils with cn
  const { stdout } = bash(dir, 'mkdir -p web/src/lib && echo "export function cn() {}" > web/src/lib/utils.ts')

  // Then the file stands and the guard says nothing
  assert.equal(stdout, '')
  assert.equal(read(dir, 'web/src/lib/utils.ts'), 'export function cn() {}\n')
})

test('a git command that only puts files back as HEAD has them stands', () => {
  // Given uncommitted work on a gated file, and a branch whose gated file differs
  const dir = project()
  git(dir, 'switch', '-qc', 'other')
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 5\n')
  git(dir, 'commit', '-qam', 'other total')
  git(dir, 'switch', '-q', 'main')
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 2\n')

  // When the work is thrown away, and then the other branch is checked out
  const results = [bash(dir, 'git checkout -- web/src/cart.ts'), bash(dir, 'git switch -q other')]

  // Then both stand, silently
  assert.deepEqual(results.map(({ stdout }) => stdout), ['', ''])
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 5\n')
})

test('removing a gated test is undone, and removing gated source alone stands', () => {
  // Given a gated source file and its test
  const dir = project()

  // When each is removed, the test both from the work tree and through git
  const test = bash(dir, 'rm web/src/cart.test.ts')
  const gitRm = bash(dir, 'git rm -q web/src/cart.test.ts')
  const source = bash(dir, 'git rm -q web/src/cart.ts')

  // Then the test is back and named, and the source stays gone without a word
  assert.equal(read(dir, 'web/src/cart.test.ts'), "import { total } from './cart'\n")
  for (const { stdout } of [test, gitRm]) assert.match(JSON.parse(stdout).reason, /web\/src\/cart\.test\.ts \(the command's version: deleted\)/)
  assert.equal(git(dir, 'status', '--porcelain', '--', 'web/src/cart.test.ts'), '')
  assert.equal(source.stdout, '')
  assert.equal(existsSync(join(dir, 'web/src/cart.ts')), false)
})

test('a merge that stops on a conflict in a gated file stands', () => {
  // Given two branches that change the gated file differently
  const dir = project()
  git(dir, 'switch', '-qc', 'other')
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 5\n')
  git(dir, 'commit', '-qam', 'five')
  git(dir, 'switch', '-q', 'main')
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 6\n')
  git(dir, 'commit', '-qam', 'six')

  // When the other branch is merged and stops on the conflict
  const { stdout } = bash(dir, 'git -c user.email=dev@acme.test -c user.name=dev merge -q other')

  // Then the conflicted file is left for the merge to resolve
  assert.equal(stdout, '')
  assert.match(read(dir, 'web/src/cart.ts'), /^<<<<<<< /m)
})

/** Runs the formatter hook after an Edit of [file] in [dir], as Claude Code does once Probity allowed it. */
function edited(dir, file) {
  const run = spawnSync('node', [join(SCRIPTS, 'format.mjs')], {
    input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: join(dir, file) } }),
    encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: dir, PATH: `${dirname(process.execPath)}:${dirname(execSync('command -v git', { encoding: 'utf8' }).trim())}` },
  })
  assert.equal(run.status, 0, run.stderr)
}

test('an Edit that lands while a command runs is not rolled back', () => {
  // Given a Bash call under way
  const dir = project()
  const id = 'toolu_overlap'
  hook(dir, 'PreToolUse', 'sleep 1', id)

  // When an approved Edit changes a gated file before the Bash call ends
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 7\n')
  edited(dir, 'web/src/cart.ts')
  const { stdout } = hook(dir, 'PostToolUse', 'sleep 1', id)

  // Then the Edit stands
  assert.equal(stdout, '')
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 7\n')
})

test('an Edit that lands while a command runs stands in a project opened through a symlink', () => {
  // Given a Bash call under way in a project opened through a symlink
  const link = join(tempDir('bash-write-check-link-'), 'shop')
  symlinkSync(project(), link)
  const id = 'toolu_overlap_link'
  hook(link, 'PreToolUse', 'sleep 1', id)

  // When an approved Edit changes a gated file before the Bash call ends
  writeFileSync(join(link, 'web/src/cart.ts'), 'export const total = 7\n')
  edited(link, 'web/src/cart.ts')
  const { stdout } = hook(link, 'PostToolUse', 'sleep 1', id)

  // Then the Edit stands
  assert.equal(stdout, '')
  assert.equal(read(link, 'web/src/cart.ts'), 'export const total = 7\n')
})

test('a command that runs a pack’s formatter may rewrite the files it formats', () => {
  // Given a gated file
  const dir = project()
  const id = 'toolu_prettier'
  hook(dir, 'PreToolUse', 'pnpm exec prettier --write web/src/cart.ts', id)

  // When the pack's formatter rewrites it
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 0;\n')
  const { stdout } = hook(dir, 'PostToolUse', 'pnpm exec prettier --write web/src/cart.ts', id)

  // Then the rewrite stands
  assert.equal(stdout, '')
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 0;\n')
})

test('a file is put back byte for byte with core.autocrlf on', () => {
  // Given CRLF work in progress on a gated file, in a repo that converts line endings
  const dir = project()
  git(dir, 'config', 'core.autocrlf', 'true')
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 2\r\nexport const tax = 0\r\n')

  // When a command overwrites it
  bash(dir, 'printf "x\\n" | dd of=web/src/cart.ts status=none')

  // Then its CRLF bytes are back exactly
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 2\r\nexport const tax = 0\r\n')
})

test('the snapshot and the check take under a second together on about 5,000 gated files', () => {
  // Given a project of 5,000 committed gated files, a few with work in progress
  const files = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`web/src/module${Math.floor(i / 100)}/file${i}.ts`, `export const value${i} = ${i}\n`]))
  const dir = project(files)
  for (let i = 0; i < 20; i++) writeFileSync(join(dir, `web/src/module0/file${i}.ts`), `export const value${i} = -1\n`)

  // When a command that writes nothing runs between the two hooks
  const start = performance.now()
  hook(dir, 'PreToolUse', 'true', 'toolu_big')
  const { stdout } = hook(dir, 'PostToolUse', 'true', 'toolu_big')
  const elapsed = performance.now() - start

  // Then nothing is reported, inside the budget
  assert.equal(stdout, '')
  assert.ok(elapsed < 1000, `took ${Math.round(elapsed)} ms`)
})

const COMMIT = 'git -c user.email=dev@acme.test -c user.name=dev commit -qam x'

test('a write the command commits is named with the reset that undoes it, and committing approved work stands', () => {
  // Given a gated file, and another with approved work not yet committed
  const dir = project({ 'web/src/tax.ts': 'export const rate = 0\n' })
  writeFileSync(join(dir, 'web/src/tax.ts'), 'export const rate = 1\n')
  edited(dir, 'web/src/tax.ts')
  const base = git(dir, 'rev-parse', 'HEAD')

  // When one command commits the approved work alone, and another writes the first file and commits it
  const work = bash(dir, COMMIT)
  const committed = bash(dir, `printf "export const total = 9\\n" | dd of=web/src/cart.ts status=none && ${COMMIT}`)

  // Then the approved commit stands, and the written one is named with its reset
  assert.equal(work.stdout, '')
  const { reason } = JSON.parse(committed.stdout)
  assert.match(reason, /web\/src\/cart\.ts was committed in [0-9a-f]{12} while the command ran/)
  assert.match(reason, new RegExp(`git reset --soft ${git(dir, 'rev-parse', 'HEAD~1').slice(0, 12)}`))
  assert.notEqual(base, git(dir, 'rev-parse', 'HEAD~1'))
})

/** A wait of [dir]'s other agent: the Pre hook, [work] done by this session meanwhile, then the Post hook, whose run it returns. */
function whileWaiting(dir, work, command = 'until [ -f x ]; do sleep 10; done') {
  const id = `toolu_wait_${++calls}`
  hook(dir, 'PreToolUse', command, id)
  work()
  return hook(dir, 'PostToolUse', command, id)
}

test('an approved Edit another agent commits while a command runs stands, and the next Edit after it, with converted line endings too', () => {
  // Given a project, and one whose repo converts line endings
  const converting = project()
  git(converting, 'config', 'core.autocrlf', 'true')
  for (const [dir, text] of [[project(), 'export const total = 7\n'], [converting, 'export const total = 7\r\n']]) {
    // When an approved Edit is made and committed while another agent's command waits
    const { stdout } = whileWaiting(dir, () => {
      writeFileSync(join(dir, 'web/src/cart.ts'), text)
      edited(dir, 'web/src/cart.ts')
      git(dir, 'commit', '-qam', 'the other session')
      writeFileSync(join(dir, 'web/src/cart.ts'), text.replace('7', '8'))
      edited(dir, 'web/src/cart.ts')
    })

    // Then the waiting agent is told nothing
    assert.equal(stdout, '')
  }
})

test('work in progress a commit leaves out, and a file it only stops tracking, stay on disk', () => {
  // Given a gated file with one change staged and another not
  const dir = project()
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 1\n')
  git(dir, 'add', '-A')
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 1\nexport const wip = 2\n')

  // When a command commits what is staged, and another stops tracking the file
  bash(dir, COMMIT.replace('-qam', '-qm'))
  const partly = read(dir, 'web/src/cart.ts')
  const untracked = bash(dir, `git rm -q --cached web/src/cart.ts && ${COMMIT.replace('-qam', '-qm')}`)

  // Then the file holds its work in progress after both, and isn't said to have changed
  assert.doesNotMatch(untracked.stdout, /was changed/)
  assert.equal(partly, 'export const total = 1\nexport const wip = 2\n')
  assert.equal(read(dir, 'web/src/cart.ts'), partly)
})

test('a commit of 1,000 gated files made while a command runs, and changed after, is checked in well under the hook’s ten seconds', () => {
  // Given a project of 1,000 gated files
  const names = Array.from({ length: 1000 }, (_, i) => `web/src/file${i}.ts`)
  const dir = project(Object.fromEntries(names.map((name) => [name, 'export const a = 0\n'])))
  const id = 'toolu_codemod'
  hook(dir, 'PreToolUse', 'node codemod.mjs', id)

  // When all of them are committed changed, and written over
  names.forEach((name, i) => writeFileSync(join(dir, name), `export const a = ${i + 1}\n`))
  git(dir, 'commit', '-qam', 'codemod')
  for (const name of names) writeFileSync(join(dir, name), 'x\n')
  const start = performance.now()
  const { stdout } = hook(dir, 'PostToolUse', 'node codemod.mjs', id)
  const elapsed = performance.now() - start

  // Then they are named, in time
  assert.match(JSON.parse(stdout).reason, /file999\.ts/)
  assert.ok(elapsed < 3000, `took ${Math.round(elapsed)} ms`)
})

test('a conflict another agent’s merge leaves in a file it just committed, and a formatter’s rewrite of one, stand', () => {
  // Given a project with a branch that changes a gated file, and one to format
  const dir = project()
  const formatted = project()
  git(dir, 'checkout', '-qb', 'other')
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 1\n')
  git(dir, 'commit', '-qam', 'theirs')
  git(dir, 'checkout', '-q', 'main')
  const commit = (at) => {
    writeFileSync(join(at, 'web/src/cart.ts'), 'export const total = 7\n')
    edited(at, 'web/src/cart.ts')
    git(at, 'commit', '-qam', 'the other session')
  }

  // When the other agent commits an approved Edit, and then a merge stops, or this command's formatter rewrites the file
  const merged = whileWaiting(dir, () => {
    commit(dir)
    spawnSync('git', ['-c', 'user.email=dev@acme.test', '-c', 'user.name=dev', 'merge', 'other'], { cwd: dir, env: { ...process.env, ...GIT_ENV } })
  })
  const rewritten = whileWaiting(formatted, () => {
    commit(formatted)
    writeFileSync(join(formatted, 'web/src/cart.ts'), 'export const total = 7;\n')
  }, 'pnpm exec prettier --write web/src')

  // Then neither is touched
  assert.equal(merged.stdout, '')
  assert.match(read(dir, 'web/src/cart.ts'), /<<<<<<<[\s\S]*>>>>>>>/)
  assert.equal(rewritten.stdout, '')
  assert.equal(read(formatted, 'web/src/cart.ts'), 'export const total = 7;\n')
})

test('a file another agent committed, which the command then changes, is named and left as it is', () => {
  // Given what a command may do to a file whose approved version was committed while it ran
  const [test, added] = ['web/src/cart.test.ts', 'web/src/[id].test.ts']
  const approved = "import { total } from './cart'\n\n// approved\n"
  const original = "import { total } from './cart'\n"
  const breaches = {
    'writes over it': [test, (dir) => writeFileSync(join(dir, test), 'x\n'), 'x\n'],
    'writes its old bytes back': [test, (dir) => writeFileSync(join(dir, test), original), original],
    'removes it': [test, (dir) => rmSync(join(dir, test)), null],
    'removes a new one': [added, (dir) => rmSync(join(dir, added)), null],
    'removes a new one from the index too': [added, (dir) => git(dir, 'rm', '-q', '-f', '--', `:(literal)${added}`), null],
    'takes it out of the index': [test, (dir) => git(dir, 'rm', '-q', '--cached', test), approved],
    'stages other bytes under a later approved Edit': [
      test,
      (dir) => {
        writeFileSync(join(dir, 'x'), 'x\n')
        git(dir, 'update-index', '--cacheinfo', `100644,${git(dir, 'hash-object', '-w', 'x')},${test}`)
        writeFileSync(join(dir, test), `${approved}// later\n`)
        edited(dir, test)
      },
      `${approved}// later\n`,
    ],
  }
  for (const [name, [file, breach, left]] of Object.entries(breaches)) {
    const dir = project()

    // When the approved Edit is committed and the command then changes the file
    const { stdout } = whileWaiting(dir, () => {
      writeFileSync(join(dir, file), approved)
      edited(dir, file)
      git(dir, 'add', '-A')
      git(dir, 'commit', '-qm', 'the other session')
      breach(dir)
    })

    // Then the file is named, nothing is undone, and no reset is suggested
    const { decision, reason } = JSON.parse(stdout || '{}')
    assert.equal(decision, 'block', name)
    assert.ok(reason.includes(`${file} was changed, in the work tree or the index, after being committed in`), name)
    assert.doesNotMatch(reason, /git reset/, name)
    assert.equal(existsSync(join(dir, file)) ? read(dir, file) : null, left, name)
    assert.equal(git(dir, 'log', '-1', '--format=%s'), 'the other session', name)
  }
})

test('what a file held before the command does not pass once an approved version of it was committed', () => {
  // Given a gated file with work in progress staged, or stopped in a conflict
  const wip = 'export const wip = 2\n'
  const starts = {
    staged: (dir) => {
      writeFileSync(join(dir, 'web/src/cart.ts'), wip)
      git(dir, 'add', '-A')
    },
    conflicted: (dir) => {
      git(dir, 'checkout', '-qb', 'other')
      writeFileSync(join(dir, 'web/src/cart.ts'), wip)
      git(dir, 'commit', '-qam', 'theirs')
      git(dir, 'checkout', '-q', 'main')
      writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 1\n')
      git(dir, 'commit', '-qam', 'ours')
      spawnSync('git', ['-c', 'user.email=dev@acme.test', '-c', 'user.name=dev', 'cherry-pick', 'other'], { cwd: dir, env: { ...process.env, ...GIT_ENV } })
    },
  }
  const breaches = {
    'writes it back': (dir) => writeFileSync(join(dir, 'web/src/cart.ts'), wip),
    'stages it again': (dir) => git(dir, 'update-index', '--cacheinfo', `100644,${git(dir, 'hash-object', '-w', 'wip')},web/src/cart.ts`),
  }
  for (const [start, begin] of Object.entries(starts)) {
    for (const [name, breach] of Object.entries(breaches)) {
      const dir = project({ wip })
      begin(dir)

      // When an approved Edit replaces it and is committed, and the command brings it back
      const { stdout } = whileWaiting(dir, () => {
        writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 7\n')
        edited(dir, 'web/src/cart.ts')
        git(dir, 'commit', '-qam', 'the other session')
        breach(dir)
      })

      // Then the file is named
      assert.match(JSON.parse(stdout || '{}').reason ?? '', /cart\.ts was changed, in the work tree or the index, after being committed/, `${start}: ${name}`)
    }
  }
})

test('a file another agent removes in a commit and writes again with an approved Write stands', () => {
  // Given a project
  const dir = project()

  // When that happens while a command waits
  const { stdout } = whileWaiting(dir, () => {
    git(dir, 'rm', '-q', 'web/src/cart.ts')
    git(dir, 'commit', '-qm', 'the other session')
    writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 7\n')
    edited(dir, 'web/src/cart.ts')
  })

  // Then only the removal is named, and the new file is left
  assert.doesNotMatch(stdout, /was changed|The command changed/)
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 7\n')
})

test('a file committed unapproved and then written over is named for both, with the blob it holds now', () => {
  // Given a project
  const dir = project()

  // When the user commits a hand edit while a command runs, and the command overwrites it
  const { stdout } = whileWaiting(dir, () => {
    writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 7\n')
    git(dir, 'commit', '-qam', 'by hand')
    writeFileSync(join(dir, 'web/src/cart.ts'), 'x\n')
  })

  // Then the commit and the write are each named
  const { reason } = JSON.parse(stdout)
  assert.match(reason, /cart\.ts was committed in [0-9a-f]{12} while the command ran.*cart\.ts was changed.*cart\.ts \(as it is now: git cat-file -p [0-9a-f]{40}\)/)
})

test('bytes approved for another file, or before the command began, do not let it commit them', () => {
  // Given an approved Write that left another file empty, and an approved version since replaced
  const dir = project({ 'web/src/empty.ts': 'export {}\n' })
  writeFileSync(join(dir, 'web/src/empty.ts'), '')
  edited(dir, 'web/src/empty.ts')
  for (const total of [7, 8]) {
    writeFileSync(join(dir, 'web/src/cart.ts'), `export const total = ${total}\n`)
    edited(dir, 'web/src/cart.ts')
    git(dir, 'commit', '-qam', `total ${total}`)
  }

  // When one command commits an emptied test, and another the older version
  const emptied = bash(dir, `: > web/src/cart.test.ts; ${COMMIT}`)
  const older = bash(dir, `git checkout -q HEAD~2 -- web/src/cart.ts && ${COMMIT}`)

  // Then each is named with the reset that undoes it
  for (const [{ stdout }, file] of [[emptied, 'cart.test.ts'], [older, 'cart.ts']]) assert.match(JSON.parse(stdout || '{}').reason ?? '', new RegExp(`web/src/${file.replaceAll('.', '\\.')} was committed in [0-9a-f]{12} .*undo it with`), file)
})

test('a commit made while a command runs that commits nothing itself is named without an order to reset it', () => {
  // Given a project whose gated file is written by no approved Edit, beside one that is
  const dir = project({ 'web/src/tax.ts': 'export const rate = 0\n' })

  // When both are committed elsewhere while a command that runs no git commit waits
  const { stdout } = whileWaiting(dir, () => {
    writeFileSync(join(dir, 'web/src/tax.ts'), 'export const rate = 1\n')
    edited(dir, 'web/src/tax.ts')
    writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 7\n')
    git(dir, 'commit', '-qam', 'the other session')
  })

  // Then the unapproved file alone is named, the commit left alone unless this command made it, and it still stands
  const { decision, reason } = JSON.parse(stdout)
  assert.equal(decision, 'block')
  assert.match(reason, /web\/src\/cart\.ts was committed in [0-9a-f]{12} while the command ran/)
  assert.doesNotMatch(reason, /tax\.ts/)
  assert.match(reason, /If the command made that commit, undo it with .*If it didn't, another agent or the user did: leave the commit as it is/)
  assert.doesNotMatch(reason, /The command changed/)
  assert.equal(git(dir, 'log', '-1', '--format=%s').trim(), 'the other session')
})

test('bytes a command writes and stages are taken out of the index too', () => {
  // Given uncommitted work on a gated file
  const dir = project()
  writeFileSync(join(dir, 'web/src/cart.ts'), 'export const total = 2\n')

  // When a command overwrites it and stages the result
  bash(dir, 'printf "export const total = 9\\n" | dd of=web/src/cart.ts status=none && git add web/src/cart.ts')

  // Then neither the work tree nor the index holds the command's bytes
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 2\n')
  assert.equal(git(dir, 'show', ':web/src/cart.ts'), 'export const total = 0')
})

test('a formatter named beside another command does not let that command write', () => {
  // Given a gated file
  const dir = project()

  // When a command echoes the formatter's name and writes the file
  const { stdout } = bash(dir, 'echo prettier; printf "x\\n" | dd of=web/src/cart.ts status=none')

  // Then the write is undone
  assert.match(JSON.parse(stdout).reason, /web\/src\/cart\.ts/)
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 0\n')
})

test('a new red test a command deletes is put back', () => {
  // Given a new, uncommitted test
  const dir = project()
  writeFileSync(join(dir, 'web/src/tax.test.ts'), "import { rate } from './tax'\n")

  // When git clean removes it
  const { stdout } = bash(dir, 'git clean -fq web/src')

  // Then it is back
  assert.equal(read(dir, 'web/src/tax.test.ts'), "import { rate } from './tax'\n")
  assert.match(JSON.parse(stdout).reason, /web\/src\/tax\.test\.ts/)
})

test('while a merge is stopped, a gated file it did not leave unmerged is still checked', () => {
  // Given a merge stopped on a conflict in the test, and a gated source file it didn't touch
  const dir = project()
  git(dir, 'switch', '-qc', 'other')
  writeFileSync(join(dir, 'web/src/cart.test.ts'), '// other\n')
  git(dir, 'commit', '-qam', 'other')
  git(dir, 'switch', '-q', 'main')
  writeFileSync(join(dir, 'web/src/cart.test.ts'), '// main\n')
  git(dir, 'commit', '-qam', 'main')
  spawnSync('git', ['-c', 'user.email=dev@acme.test', '-c', 'user.name=dev', 'merge', '-q', 'other'], { cwd: dir, env: { ...process.env, ...GIT_ENV } })

  // When a command rewrites the source file and stages it
  const { stdout } = bash(dir, 'printf "x\\n" | dd of=web/src/cart.ts status=none && git add web/src/cart.ts')

  // Then the rewrite is undone
  assert.match(JSON.parse(stdout).reason, /web\/src\/cart\.ts/)
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 0\n')
})

test('a command run in a worktree of the project has its gated writes put back there', () => {
  // Given a worktree of the project, where Bash runs
  const dir = project()
  const worktree = join(tempDir('bash-write-check-sibling-'), 'w1')
  git(dir, 'worktree', 'add', '-q', '-b', 'w1', worktree)
  const id = 'toolu_worktree'
  const run = (event) =>
    spawnSync('node', [HOOK], {
      input: JSON.stringify({ hook_event_name: event, session_id: 'session-1', tool_use_id: id, tool_name: 'Bash', tool_input: { command: 'dd' }, cwd: worktree }),
      encoding: 'utf8',
      env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: dir },
    }).stdout

  // When a command there overwrites a gated file
  run('PreToolUse')
  writeFileSync(join(worktree, 'web/src/cart.ts'), 'x\n')
  const stdout = run('PostToolUse')

  // Then the worktree's file is put back and named
  assert.equal(read(worktree, 'web/src/cart.ts'), 'export const total = 0\n')
  assert.match(JSON.parse(stdout).reason, /web\/src\/cart\.ts/)
})

/** A project with a kotlin-spring root on Konsist, for which setup plans a gated test file, CodeRulesTest. */
const unsetUp = () =>
  project({
    '.claude/skrymer-ai.config.mjs': CONFIG.replace("react: { roots: ['web'] }", "'kotlin-spring': { roots: ['backend'] }"),
    'backend/build.gradle.kts': 'plugins { id("org.springframework.boot") version "4.0.0" }\ndependencies { testImplementation("com.lemonappdev:konsist:0.17.3") }\n',
    'backend/src/main/kotlin/Shop.kt': 'package shop\n',
    'backend/src/test/kotlin/ShopTest.kt': 'package shop\nimport com.lemonappdev.konsist.api.Konsist\n',
  })

test('setup applied in a worktree keeps its gated file and leaves nothing of the check in the checkout', () => {
  // Given a worktree of a project setup has a gated test file to write in
  const worktree = join(tempDir('bash-write-check-worktree-'), 'w1')
  git(unsetUp(), 'worktree', 'add', '-q', '-b', 'w1', worktree)

  // When setup applies its plan there
  const { stdout } = bash(worktree, APPLY)

  // Then its file stands, and the ledger is in the git directory, not a tree of its own in the checkout
  assert.equal(stdout, '')
  assert.match(read(worktree, RULES), /class CodeRulesTest/)
  assert.deepEqual(readdirSync(worktree, { recursive: true }).filter((path) => /bash-write-check/.test(path)), [])
})

test('a gated file is put back when the shell stands in a folder that is gone, or the plugin is reached through a symlink', () => {
  // Given a project, a folder of it that no longer exists, and the hook's scripts behind a symlink
  const dir = project()
  const scripts = join(tempDir('bash-write-check-plugin-'), 'scripts')
  symlinkSync(SCRIPTS, scripts)
  const run = (script, cwd, id) => {
    const at = (event) =>
      spawnSync('node', [script], {
        input: JSON.stringify({ hook_event_name: event, tool_use_id: id, tool_name: 'Bash', tool_input: { command: 'dd' }, cwd }),
        encoding: 'utf8',
        env: { ...process.env, ...GIT_ENV, CLAUDE_PROJECT_DIR: dir },
      }).stdout
    at('PreToolUse')
    writeFileSync(join(dir, 'web/src/cart.ts'), 'x\n')
    const stdout = at('PostToolUse')
    return { stdout, source: read(dir, 'web/src/cart.ts') }
  }

  // When a command overwrites a gated file in each case
  const runs = [run(HOOK, join(dir, 'gone'), 'toolu_gone'), run(join(scripts, 'bash-write-check.mjs'), dir, 'toolu_linked')]

  // Then it is put back and named each time
  for (const { stdout, source } of runs) {
    assert.equal(source, 'export const total = 0\n')
    assert.match(stdout, /web\/src\/cart\.ts/)
  }
})

const RULES = 'backend/src/test/kotlin/CodeRulesTest.kt'
const APPLY = `node "${join(SCRIPTS, 'setup.mjs')}" apply`

test('a gated file setup writes stands, in a project reached through a symlink too', () => {
  // Given a project setup has a gated test file to write in, and another opened through a symlink
  const dir = unsetUp()
  const link = join(tempDir('bash-write-check-link-'), 'shop')
  symlinkSync(unsetUp(), link)

  // When setup applies its plan in each
  const outputs = [dir, link].map((project) => bash(project, APPLY).stdout)

  // Then the files are there and nothing is said
  for (const project of [dir, link]) assert.match(read(project, RULES), /class CodeRulesTest/)
  assert.deepEqual(outputs, ['', ''])
})

test('a gated file a command changes is put back in a project opened through a symlink', () => {
  // Given a project opened through a symlink
  const dir = project()
  const link = join(tempDir('bash-write-check-link-'), 'shop')
  symlinkSync(dir, link)

  // When a command there overwrites a gated file
  const { stdout } = bash(link, 'printf "x\\n" | dd of=web/src/cart.ts status=none')

  // Then it is put back and named
  assert.equal(read(dir, 'web/src/cart.ts'), 'export const total = 0\n')
  assert.match(JSON.parse(stdout).reason, /web\/src\/cart\.ts/)
})

test('a gated file written beside setup, or changed after it wrote it, is put back', () => {
  // Given two projects setup has a gated test file to write in
  const [beside, after] = [unsetUp(), unsetUp()]

  // When the command that applies the plan also writes a source file, and in the other changes setup's own file
  const other = bash(beside, `${APPLY} && echo "val rate = 0" > backend/src/main/kotlin/Tax.kt`)
  const changed = bash(after, `${APPLY} && echo "// off" > ${RULES}`)

  // Then the source file is removed and named alone, and the changed file is removed
  assert.equal(existsSync(join(beside, 'backend/src/main/kotlin/Tax.kt')), false)
  assert.match(read(beside, RULES), /class CodeRulesTest/)
  const { reason } = JSON.parse(other.stdout)
  assert.match(reason, /Tax\.kt/)
  assert.doesNotMatch(reason, /CodeRulesTest/)
  assert.equal(existsSync(join(after, RULES)), false)
  assert.match(JSON.parse(changed.stdout).reason, /CodeRulesTest/)
})
