import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tempDir } from './temp-dir.mjs'
import { git } from './git-fixture.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'gated-write-guard.mjs')

/** A temp project gating `acme-api/src/**\/*.kt` through kotlin-spring and `acme-web/src/**\/*.tsx` itself. */
function acmeProject() {
  const dir = tempDir('gated-write-guard-project-')
  mkdirSync(join(dir, 'acme-api'))
  mkdirSync(join(dir, '.claude'))
  writeFileSync(
    join(dir, '.claude', 'skrymer-ai.config.mjs'),
    `import { defineConfig } from 'skrymer-ai'
export default defineConfig({
  stacks: { 'kotlin-spring': { roots: ['acme-api'] } },
  tdd: { files: ['acme-web/src/**/*.tsx'] },
})
`
  )
  return dir
}

/** Runs the hook on a Bash call of [command] run from [cwd], a directory in [project], which the session opened as [opened]. */
function runHook(project, command, cwd = '.', opened = project) {
  const result = spawnSync('node', [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command },
      cwd: join(project, cwd),
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: opened },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout }
}

const denied = (project, command, cwd) => runHook(project, command, cwd).stdout.includes('"deny"')

test('sed -i on a gated file is denied with a reason naming the file and Edit/Write', () => {
  // Given
  const project = acmeProject()

  // When
  const { status, stdout } = runHook(project, "sed -i '70,87d' acme-api/src/main/kotlin/Invoice.kt")

  // Then
  assert.equal(status, 0)
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.hookEventName, 'PreToolUse')
  assert.equal(out.permissionDecision, 'deny')
  assert.match(out.permissionDecisionReason, /acme-api\/src\/main\/kotlin\/Invoice\.kt/)
  assert.match(out.permissionDecisionReason, /Edit\/Write/)
  assert.match(out.permissionDecisionReason, /\n\nIf this refusal from core's gated-write-guard is wrong, the user can run \/core:report to send it to skrymer-ai as an issue\.$/)
})

test('a gated path is recognised relative to the shell’s directory and to a cd within the command', () => {
  // Given
  const project = acmeProject()

  // When
  const fromRoot = denied(project, "sed -i 's/a/b/' src/main/kotlin/Invoice.kt", 'acme-api')
  const afterCd = denied(project, "cd acme-api && sed -i 's/a/b/' src/main/kotlin/Invoice.kt")

  // Then
  assert.equal(fromRoot, true)
  assert.equal(afterCd, true)
})

for (const command of [
  'cat > acme-api/src/main/kotlin/Invoice.kt <<EOF\nclass Invoice\nEOF',
  'echo y >> acme-api/src/main/kotlin/Invoice.kt',
  'printf x | tee acme-web/src/components/InvoiceRow.tsx',
  'echo y >| acme-api/src/main/kotlin/Invoice.kt',
  'printf x | tee --append acme-api/src/main/kotlin/Invoice.kt',
]) {
  test(`a redirect or tee onto a gated file is denied: \`${command.split('\n')[0]}\``, () => {
    // Given
    const project = acmeProject()

    // When
    const result = denied(project, command)

    // Then
    assert.equal(result, true)
  })
}

for (const command of [
  'sed -n 1,40p acme-api/src/main/kotlin/Invoice.kt',
  'grep -n total acme-web/src/components/InvoiceRow.tsx | head',
  'cat acme-api/src/main/kotlin/Invoice.kt > /tmp/Invoice.kt',
  "cat acme-api/src/main/kotlin/Invoice.kt && sed -i 's/a/b/' docs/acme-notes.md",
  "python3 -c \"print(open('acme-api/src/main/kotlin/Invoice.kt').read())\"",
]) {
  test(`a read of a gated file is allowed: \`${command}\``, () => {
    // Given
    const project = acmeProject()

    // When
    const result = denied(project, command)

    // Then
    assert.equal(result, false)
  })
}

test('a sed -i whose quoted script holds several ;-separated expressions is denied', () => {
  // Given
  const project = acmeProject()

  // When
  const single = denied(project, "sed -i 's/a/b/g; s/c/d/' acme-web/src/components/InvoiceRow.tsx")
  const double = denied(project, 'sed -i "s/a/b/; s/c/d/" acme-api/src/main/kotlin/Invoice.kt')

  // Then
  assert.equal(single, true)
  assert.equal(double, true)
})

test('cp or mv onto a gated file is denied, and off one is allowed', () => {
  // Given
  const project = acmeProject()

  // When
  const onto = denied(project, 'cp /tmp/InvoiceRow.tsx acme-web/src/components/InvoiceRow.tsx')
  const moved = denied(project, 'mv /tmp/Invoice.kt acme-api/src/main/kotlin/Invoice.kt')
  const off = denied(project, 'cp acme-web/src/components/InvoiceRow.tsx /tmp/acme/InvoiceRow.tsx')

  // Then
  assert.equal(onto, true)
  assert.equal(moved, true)
  assert.equal(off, false)
})

for (const command of [
  "python3 - <<'PY'\np='acme-web/src/components/InvoiceRow.tsx'\nopen(p,'w').write(s)\nPY",
  "node -e \"require('fs').writeFileSync('acme-api/src/main/kotlin/Invoice.kt', s)\"",
  "python3 - <<'PY'\np='acme-api/src/main/kotlin/Invoice.kt'\nopen(root + '/tmp/Invoice.kt','w').write(s)\nPY",
]) {
  test(`an inline script that may write a gated file is denied: \`${command.split('\n').slice(0, 2).join(' ')}\``, () => {
    // Given
    const project = acmeProject()

    // When
    const result = denied(project, command)

    // Then
    assert.equal(result, true)
  })
}

test('an inline script that reads a gated file and writes a literal ungated copy is allowed', () => {
  // Given
  const project = acmeProject()

  // When
  const result = denied(
    project,
    "python3 - <<'PY'\ns=open('acme-api/src/main/kotlin/Invoice.kt').read()\nopen('/tmp/acme/Invoice.kt','w').write(s)\nPY"
  )

  // Then
  assert.equal(result, false)
})

for (const command of [
  'echo x > acme-api/build/generated/InvoiceRecord.kt',
  "sed -i 's/a/b/' docs/acme-notes.md",
  "sed -i 's/a/b/' acme-web/.stryker-tmp/sandbox-1/src/components/InvoiceRow.tsx",
  'git checkout -- acme-api/src/main/kotlin/Invoice.kt',
]) {
  test(`a write outside the gated trees is allowed: \`${command}\``, () => {
    // Given
    const project = acmeProject()

    // When
    const result = denied(project, command)

    // Then
    assert.equal(result, false)
  })
}

test('the deny says how to change a copy or read the file from a script instead', () => {
  // Given
  const project = acmeProject()

  // When
  const { stdout } = runHook(project, 'echo y >> acme-api/src/main/kotlin/Invoice.kt')

  // Then
  const reason = JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason
  assert.match(reason, /\/tmp\//)
  assert.match(reason, /script file/)
})

test('a project without a config is left alone', () => {
  // Given
  const project = tempDir('gated-write-guard-bare-')

  // When
  const { stdout } = runHook(project, 'echo y >> src/main/kotlin/Invoice.kt')

  // Then
  assert.equal(stdout, '')
})

test('an invalid config lets the command through and says the guard is off', () => {
  // Given
  const project = acmeProject()
  writeFileSync(join(project, '.claude', 'skrymer-ai.config.mjs'), `export default { tdd: { files: 'globex/**' } }`)

  // When
  const { stdout } = runHook(project, 'echo y >> acme-api/src/main/kotlin/Invoice.kt')

  // Then
  const out = JSON.parse(stdout)
  assert.equal(out.hookSpecificOutput, undefined)
  assert.match(out.systemMessage, /gated-write guard is off[\s\S]*tdd\.files/)
})

test('input that is not JSON is let through', () => {
  // Given
  const project = acmeProject()

  // When
  const result = spawnSync('node', [HOOK], {
    input: 'not json',
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  })

  // Then
  assert.equal(result.status, 0)
  assert.equal(result.stdout, '')
})

for (const command of [
  "sed -Ei 's/a/b/' acme-api/src/main/kotlin/Invoice.kt",
  "sed -i.bak 's/a/b/' acme-api/src/main/kotlin/Invoice.kt",
  "sed --in-place 's/a/b/' acme-api/src/main/kotlin/Invoice.kt",
  "perl -pi -e 's/a/b/' acme-api/src/main/kotlin/Invoice.kt",
]) {
  test(`an in-place edit with any spelling of the flag is denied: \`${command}\``, () => {
    // Given
    const project = acmeProject()

    // When
    const result = denied(project, command)

    // Then
    assert.equal(result, true)
  })
}

test('a redirect to a backup beside a gated file is allowed', () => {
  // Given
  const project = acmeProject()

  // When
  const result = denied(project, 'cat acme-api/src/main/kotlin/Invoice.kt > acme-api/src/main/kotlin/Invoice.kt.bak')

  // Then
  assert.equal(result, false)
})

for (const command of [
  'cp /tmp/Invoice.kt acme-api/src/main/kotlin/Invoice.kt 2>/dev/null',
  'cp /tmp/Invoice.kt acme-api/src/main/kotlin/',
  'mv /tmp/acme/Invoice.kt acme-api/src/main/kotlin',
  'cp -t acme-api/src/main/kotlin /tmp/Invoice.kt',
]) {
  test(`a copy that lands on a gated file is denied: \`${command}\``, () => {
    // Given
    const project = acmeProject()

    // When
    const result = denied(project, command)

    // Then
    assert.equal(result, true)
  })
}

test('a copy of a gated file into an ungated directory is allowed', () => {
  // Given
  const project = acmeProject()

  // When
  const result = denied(project, 'cp acme-api/src/main/kotlin/Invoice.kt /tmp/acme/ 2>&1')

  // Then
  assert.equal(result, false)
})

for (const command of [
  `python3 -c "open('acme-api/src/main/kotlin/Invoice.kt','wb').write(b'x')"`,
  `python3 -c "open('acme-api/src/main/kotlin/Invoice.kt', 'r+').write('x')"`,
  `python3 -c "import pathlib; pathlib.Path('acme-api/src/main/kotlin/Invoice.kt').write_bytes(b'x')"`,
  `python3 -c "import shutil; shutil.copy('/tmp/Invoice.kt', 'acme-api/src/main/kotlin/Invoice.kt')"`,
  `node -e "require('fs').appendFileSync('acme-api/src/main/kotlin/Invoice.kt', 'x')"`,
  `node -e "require('fs').createWriteStream('acme-api/src/main/kotlin/Invoice.kt').end('x')"`,
  `node -e "require('fs').renameSync('/tmp/Invoice.kt', 'acme-api/src/main/kotlin/Invoice.kt')"`,
]) {
  test(`an inline script write in another mode or call is denied: \`${command}\``, () => {
    // Given
    const project = acmeProject()

    // When
    const result = denied(project, command)

    // Then
    assert.equal(result, true)
  })
}

/** A temp project with a react root at `acme-web`, whose `src/` is gated. */
function reactProject() {
  const dir = tempDir('gated-write-guard-project-')
  mkdirSync(join(dir, 'acme-web'))
  mkdirSync(join(dir, '.claude'))
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), "export default { stacks: { react: { roots: ['acme-web'] } } }\n")
  return dir
}

for (const command of [
  "sed -i 's/a/b/' 'acme-web/src/app/blog/[slug]/page.tsx'",
  "echo x > 'acme-web/src/routes/posts.$postId.tsx'",
  "sed -i 's/a/b/' 'acme-web/src/app/(marketing)/about/page.tsx'",
  "echo x > 'acme-web/src/routes/{-$locale}/about.tsx'",
  "sed -i 's/a/b/' 'acme-web/src/routes/posts.{-$category}.tsx'",
  "echo x > 'acme-web/src/components/Order Line.tsx'",
  'echo x > "acme-web/src/routes/caf%C3%A9.tsx"',
]) {
  test(`\`${command}\` is denied, its route characters and all`, () => {
    // Given a project with a react root
    const project = reactProject()

    // When a shell command writes a gated route file whose name holds brackets, a dollar, parentheses, braces, a space or a % escape
    const found = denied(project, command)

    // Then it is denied like any other gated file
    assert.equal(found, true)
  })
}

test('a shell write to a file under a Next.js app/ outside src/ is denied', () => {
  // Given a project with a react root, laid out without src/
  const project = reactProject()

  // When a shell command writes a page, a component and a hook
  const found = ['app/page.tsx', 'components/Cart.tsx', 'hooks/useCart.ts'].map((file) => denied(project, `echo x > acme-web/${file}`))

  // Then each is denied
  assert.deepEqual(found, [true, true, true])
})

test('a write to a story, a generated file or a test helper under a react root is not gated', () => {
  // Given a project with a react root that also ignores its generated API schema
  const dir = tempDir('gated-write-guard-project-')
  mkdirSync(join(dir, 'acme-web'))
  mkdirSync(join(dir, '.claude'))
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), "export default { stacks: { react: { roots: ['acme-web'] } }, tdd: { ignore: ['acme-web/src/api/schema.ts'] } }\n")

  // When a shell command writes each of them
  const found = [
    'pnpm exec openapi-typescript spec.yaml > acme-web/src/api/schema.ts',
    'echo x > acme-web/src/components/Button.stories.tsx',
    'echo x > acme-web/src/routeTree.gen.ts',
    'echo x > acme-web/src/vite-env.d.ts',
    'echo x > acme-web/src/setupTests.ts',
    'echo x > acme-web/src/test/test-utils.tsx',
  ].map((command) => denied(dir, command))

  // Then none is denied
  assert.deepEqual(found, [false, false, false, false, false, false])
})

for (const command of [
  'git commit -F - <<EOF\nGate shell writes\n\nA command like echo x > acme-api/src/main/kotlin/Invoice.kt now goes past Probity.\nEOF',
  'git commit -m "refuse echo x > acme-api/src/main/kotlin/Invoice.kt and cp a.kt acme-api/src/main/kotlin/Invoice.kt"',
]) {
  test(`a write named in a commit message is allowed: \`${command.split('\n')[0]}\``, () => {
    // Given
    const project = acmeProject()

    // When the write is only text in a heredoc body or a quoted message
    const result = denied(project, command)

    // Then it passes
    assert.equal(result, false)
  })
}

for (const command of [
  'git commit -m "it\'s" && echo x > acme-api/src/main/kotlin/Invoice.kt && git commit -m "won\'t"',
  'bash <<EOF\necho x > acme-api/src/main/kotlin/Invoice.kt\nEOF',
  'echo x > "acme-api/src/main/kotlin/Invoice.kt"',
  "sh -c 'echo x > acme-api/src/main/kotlin/Invoice.kt'",
]) {
  test(`a write outside quoted text is still denied: \`${command.replaceAll('\n', '\\n')}\``, () => {
    // Given
    const project = acmeProject()

    // When a gated file is written between quoted messages, in a heredoc or string a shell runs, or at a quoted path
    const result = denied(project, command)

    // Then it is denied
    assert.equal(result, true)
  })
}

test('a shell write to a gated file inside a worktree of the project is denied', () => {
  // Given a project in git with a worktree that doesn't hold the untracked config
  const project = acmeProject()
  writeFileSync(join(project, '.gitignore'), '.claude/\n')
  mkdirSync(join(project, 'acme-api', 'src'), { recursive: true })
  writeFileSync(join(project, 'acme-api', 'build.gradle.kts'), '')
  git(project, 'init', '-q', '-b', 'main')
  git(project, 'add', '-A')
  git(project, 'commit', '-qm', 'base')
  git(project, 'worktree', 'add', '-q', '-b', 'w1', join(project, '.claude', 'worktrees', 'w1'))

  // When commands write a gated file in it: run from the worktree, through a cd, and by its path from the project
  const fromWorktree = denied(project, 'echo x > acme-api/src/main/kotlin/Invoice.kt', '.claude/worktrees/w1')
  const throughCd = denied(project, 'cd .claude/worktrees/w1/acme-api && echo x > src/main/kotlin/Invoice.kt')
  const byPath = denied(project, 'echo x > .claude/worktrees/w1/acme-api/src/main/kotlin/Invoice.kt')

  // Then each is denied
  assert.deepEqual([fromWorktree, throughCd, byPath], [true, true, true])
})

test('the guard still refuses when the plugin is reached through a symlinked path', () => {
  // Given a project gating a Kotlin file, and the guard's scripts folder reached through a symlink
  const project = acmeProject()
  const link = join(tempDir('gated-write-guard-link-'), 'scripts')
  symlinkSync(dirname(HOOK), link)

  // When the hook runs from the symlinked path on an in-place edit of the gated file
  const result = spawnSync('node', [join(link, 'gated-write-guard.mjs')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: "sed -i '1d' acme-api/src/main/kotlin/Invoice.kt" }, cwd: project }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  })

  // Then it refuses as it does from the real path
  assert.match(result.stdout, /"permissionDecision":"deny"/)
})

test('a gated file is refused in a project opened through a symlink, when the shell stands at its real path', () => {
  // Given a project opened through a symlink
  const project = acmeProject()
  const link = join(tempDir('gated-write-guard-link-'), 'acme')
  symlinkSync(project, link)

  // When commands run from its real path write a gated file, and one that isn't
  const [source, readme] = ['echo x > acme-api/src/main/kotlin/Order.kt', 'echo x > README.md'].map((command) => runHook(project, command, '.', link).stdout.includes('"deny"'))

  // Then only the gated file is refused
  assert.deepEqual([source, readme], [true, false])
})
