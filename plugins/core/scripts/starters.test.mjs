import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { git, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { ANSWERS_PATH, RELEASE, StarterError, recordedRelease, releaseCheckout, releaseStarters, starterChanges, starterFiles } from './starters.mjs'

/** A write step, as a pack's `create.steps` gives one, in [root] when given. */
const write = (path, content, root) => ({ name: `Write ${path}`, write: path, content: () => content, ...(root && { root }) })

test('starterFiles takes each file a step writes, at its root, with every later edit to it', () => {
  // Given a frontend part writing a file and editing it, and a backend part writing one
  const steps = [
    write('src/app.ts', 'one\n', 'frontend'),
    { name: 'Edit it', edit: 'src/app.ts', change: (text) => `${text}two\n`, root: 'frontend' },
    write('build.gradle.kts', 'gradle\n', 'backend'),
  ]

  // When the starter files are taken from the steps
  const files = starterFiles(steps)

  // Then each sits at its root's path, as the edits left it
  assert.deepEqual(Object.fromEntries(files), { 'frontend/src/app.ts': 'one\ntwo\n', 'backend/build.gradle.kts': 'gradle\n' })
})

test('starterFiles leaves out a file only a scaffolder wrote, though a step edits it', () => {
  // Given an edit to a file no step wrote, such as the build Initializr generated
  const steps = [{ name: 'Add detekt', edit: 'build.gradle.kts', change: (text) => `${text}detekt\n` }, write('gradle.properties', 'memory\n')]

  // When the starter files are taken from the steps
  const files = starterFiles(steps)

  // Then only the written file is a starter
  assert.deepEqual([...files.keys()], ['gradle.properties'])
})

test('starterFiles takes a file an edit makes from its `absent` text when no step wrote it', () => {
  // Given an edit that starts from empty text when the scaffolder left no such file
  const steps = [{ name: 'Wait a day for a new release', edit: 'pnpm-workspace.yaml', absent: '', change: (text) => `${text}minimumReleaseAge: 1440\n` }]

  // When the starter files are taken from the steps
  const files = starterFiles(steps)

  // Then the file is a starter, as the edit makes it from nothing
  assert.deepEqual(Object.fromEntries(files), { 'pnpm-workspace.yaml': 'minimumReleaseAge: 1440\n' })
})

test('starterFiles moves what a hoist moves up, leaving out what it drops', () => {
  // Given files written in the scaffolder's folder, then hoisted into the root
  const steps = [write('shop/src/main.tsx', 'main\n'), write('shop/node_modules/x/index.js', 'x\n'), { name: 'Move the app into the root', hoist: 'shop', drop: ['node_modules'] }, write('vitest.config.ts', 'vitest\n')]

  // When the starter files are taken from the steps
  const files = starterFiles(steps)

  // Then the hoisted file sits in the root, the dropped one is gone, and the later one stays
  assert.deepEqual(Object.fromEntries(files), { 'src/main.tsx': 'main\n', 'vitest.config.ts': 'vitest\n' })
})

test('starterFiles leaves out the answers file the wizard records', () => {
  // Given the wizard's own record of the answers among the steps
  const steps = [write('notes.txt', 'note\n'), write(ANSWERS_PATH, '{}\n')]

  // When the starter files are taken from the steps
  const files = starterFiles(steps)

  // Then the record is no starter
  assert.deepEqual([...files.keys()], ['notes.txt'])
})

test('starterChanges names each starter the release changed, added or dropped, with how the project holds it', () => {
  // Given the starters of the older release and of this one, and the project's files
  const before = new Map([
    ['same.txt', 'same\n'],
    ['untouched.txt', 'old\n'],
    ['edited.txt', 'old\n'],
    ['taken.txt', 'old\n'],
    ['dropped.txt', 'gone\n'],
  ])
  const after = new Map([
    ['same.txt', 'same\n'],
    ['untouched.txt', 'new\n'],
    ['edited.txt', 'new\n'],
    ['taken.txt', 'new\n'],
    ['added.txt', 'added\n'],
  ])
  const project = { 'same.txt': 'mine\n', 'untouched.txt': 'old\n', 'edited.txt': 'mine\n', 'taken.txt': 'new\n', 'dropped.txt': 'gone\n' }

  // When the changes are compared
  const changes = starterChanges(before, after, (path) => project[path] ?? null)

  // Then each change is named, but not a starter the release left alone or one the project already took
  assert.deepEqual(
    changes.map(({ path, change, state }) => [path, change, state]),
    [
      ['added.txt', 'added', 'missing'],
      ['dropped.txt', 'removed', 'untouched'],
      ['edited.txt', 'changed', 'edited'],
      ['untouched.txt', 'changed', 'untouched'],
    ],
  )
  // Then each carries both releases' content, for the starter diff
  assert.deepEqual(changes.find(({ path }) => path === 'edited.txt'), { path: 'edited.txt', change: 'changed', state: 'edited', before: 'old\n', after: 'new\n' })
})

test('starterChanges skips a dropped starter the project no longer holds', () => {
  // Given a starter the release dropped and the project deleted
  const before = new Map([['dropped.txt', 'gone\n']])

  // When the changes are compared
  const changes = starterChanges(before, new Map(), () => null)

  // Then there is nothing to do
  assert.deepEqual(changes, [])
})

/** Settings pinning the skrymer-ai marketplace to [ref]. */
const pinned = (ref) => `${JSON.stringify({ extraKnownMarketplaces: { 'skrymer-ai': { source: { source: 'github', repo: 'skrymer/skrymer-ai', ref } } } })}\n`

/** A project whose wizard commit pinned v0.2.0, later moved on to [bumped]. */
function legacyProject(bumped) {
  const dir = tempDir('starters-legacy-')
  writeFiles(dir, { '.claude/settings.json': pinned('v0.2.0'), [ANSWERS_PATH]: '{ "name": "shop" }\n' })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Start shop')
  writeFiles(dir, { '.claude/settings.json': pinned(bumped) })
  git(dir, 'commit', '-qam', 'Upgrade')
  return dir
}

/** A clone of [dir] holding only its last commit, as CI's default checkout does. */
function shallowClone(dir) {
  const clone = join(tempDir('starters-shallow-'), 'clone')
  git(dir, 'clone', '-q', '--depth', '1', `file://${dir}`, clone)
  return clone
}

test('recordedRelease takes the release the answers record', () => {
  // Given answers that record the release the wizard ran at
  const dir = tempDir('starters-answers-')

  // When the recorded release is read
  const release = recordedRelease(dir, { name: 'shop', release: 'v0.6.0' })

  // Then it is the recorded one
  assert.deepEqual(release, { release: 'v0.6.0' })
})

test('recordedRelease takes the release the answers record in a shallow clone too', () => {
  // Given a shallow clone of a project, and answers that record the release
  const clone = shallowClone(legacyProject('v0.4.0'))

  // When the recorded release is read
  const release = recordedRelease(clone, { name: 'shop', release: 'v0.2.0' })

  // Then it is the recorded one
  assert.deepEqual(release, { release: 'v0.2.0' })
})

test("recordedRelease takes an older project's release from the settings the wizard committed with its answers", () => {
  // Given a project whose wizard commit pinned v0.2.0, later moved on to v0.4.0
  const dir = legacyProject('v0.4.0')

  // When the recorded release is read from answers that record none
  const release = recordedRelease(dir, { name: 'shop' })

  // Then it is the release the wizard pinned
  assert.deepEqual(release, { release: 'v0.2.0' })
})

test('recordedRelease infers nothing in a shallow clone, whose oldest commit may be no wizard commit', () => {
  // Given a shallow clone of a project whose wizard commit is cut off
  const clone = shallowClone(legacyProject('v0.4.0'))

  // When the recorded release is read from answers that record none
  const release = recordedRelease(clone, { name: 'shop' })

  // Then there is none, for the shallow clone
  assert.deepEqual(release, { release: null, why: 'shallow' })
})

/** A project whose only commit adds answers that record no release, with the settings pinned to [ref]. */
function squashedProject(ref) {
  const dir = tempDir('starters-squashed-')
  writeFiles(dir, { '.claude/settings.json': pinned(ref), [ANSWERS_PATH]: '{ "name": "shop" }\n' })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'Start shop')
  return dir
}

test("recordedRelease infers no release equal to setup's own, which a squashed history or a pin bumped with the answers shows", () => {
  // Given a project whose only commit adds the answers with the settings pinned to this release
  const dir = squashedProject(RELEASE)

  // When the recorded release is read from answers that record none
  const release = recordedRelease(dir, { name: 'shop' })

  // Then there is none, for the pin at this release
  assert.deepEqual(release, { release: null, why: 'pinned', pin: RELEASE })
})

test('recordedRelease infers no release whose wizard records it, as every one from v0.6.0 does, older or newer than setup', () => {
  // Given projects whose only commit pins v0.6.0, the first wizard to record its release, or a release newer than setup's
  const [first, newer] = ['v0.6.0', 'v99.0.0'].map(squashedProject)

  // When the recorded release is read from answers that record none
  const releases = [first, newer].map((dir) => recordedRelease(dir, { name: 'shop' }))

  // Then there is none, for a pin no wizard commit of these answers could hold
  assert.deepEqual(releases, [
    { release: null, why: 'pinned', pin: 'v0.6.0' },
    { release: null, why: 'pinned', pin: 'v99.0.0' },
  ])
})

test('recordedRelease in a shallow clone whose answers were never committed says git knows none, not the shallow clone', () => {
  // Given a shallow clone holding an answers file no commit added
  const origin = legacyProject('v0.4.0')
  git(origin, 'rm', '-q', '--cached', ANSWERS_PATH)
  git(origin, 'commit', '-qm', 'Untrack the answers')
  const clone = shallowClone(origin)
  writeFiles(clone, { [ANSWERS_PATH]: '{ "name": "shop" }\n' })

  // When the recorded release is read from answers that record none
  const release = recordedRelease(clone, { name: 'shop' })

  // Then there is none, and fetching the whole history is no fix to offer
  assert.deepEqual(release, { release: null })
})

test('recordedRelease is null when neither the answers nor git name a release', () => {
  // Given a folder that is no git repository, and answers that record no release
  const dir = tempDir('starters-none-')

  // When the recorded release is read
  const release = recordedRelease(dir, { name: 'shop' })

  // Then there is none
  assert.deepEqual(release, { release: null })
})

/** A git repository holding [files] at the tag [tag], standing in for skrymer-ai's. */
function releaseRepo(tag, files) {
  const repo = tempDir('starters-release-')
  writeFiles(repo, files)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Release')
  git(repo, 'tag', tag)
  return repo
}

/** A project in its own git repository, for the release cache in its git dir. */
function gitProject() {
  const dir = tempDir('starters-project-')
  git(dir, 'init', '-q', '-b', 'main')
  return dir
}

/** A stand-in core at an older release: its wizard plans the files [written] for any answers. */
const OLD_CORE = (written) => ({
  'plugins/core/scripts/new.mjs': `export async function creators(root) { return { tiny: { root } } }
export function readAnswers(text) { return JSON.parse(text) }
export function plan(dir, answers) { return ${JSON.stringify(written)}.map(([path, content]) => ({ name: 'Write ' + path, write: path, content: () => content + answers.name })) }
`,
})

test('releaseCheckout clones the release tag into the git dir, and reuses it', () => {
  // Given the marketplace's repository at v0.1.0, and a project
  const repo = releaseRepo('v0.1.0', OLD_CORE([['notes.txt', 'old ']]))
  const dir = gitProject()

  // When the release is checked out twice, the repository gone the second time
  const first = releaseCheckout(dir, { source: 'git', url: repo }, 'v0.1.0')
  git(repo, 'tag', '-d', 'v0.1.0')
  const second = releaseCheckout(dir, { source: 'git', url: repo }, 'v0.1.0')

  // Then its core sits in the project's git dir, cloned once
  assert.equal(first, join(dir, '.git', 'skrymer-ai', 'releases', 'v0.1.0', 'plugins', 'core'))
  assert.ok(existsSync(join(first, 'scripts', 'new.mjs')))
  assert.equal(second, first)
})

test("releaseCheckout names the release it can't fetch, and where from", () => {
  // Given a repository without the tag
  const repo = releaseRepo('v0.1.0', OLD_CORE([]))
  const dir = gitProject()

  // When a missing release is checked out
  // Then it throws, naming the tag and the source, and leaves no half clone
  assert.throws(() => releaseCheckout(dir, { source: 'git', url: repo }, 'v0.0.9'), (error) => error instanceof StarterError && error.message.startsWith(`can't fetch v0.0.9 from ${repo} (`))
  assert.ok(!existsSync(join(dir, '.git', 'skrymer-ai', 'releases', 'v0.0.9')))
})

test('releaseCheckout outside a repository clones into a temp dir removed as the process exits', () => {
  // Given the marketplace's repository at v0.1.0, and a project in no repository
  const repo = releaseRepo('v0.1.0', OLD_CORE([]))
  const dir = tempDir('starters-loose-')
  const script = `import { releaseCheckout } from ${JSON.stringify(new URL('./starters.mjs', import.meta.url).href)}\nconsole.log(releaseCheckout(process.argv[1], { source: 'git', url: process.argv[2] }, 'v0.1.0'))`

  // When a process checks the release out and exits
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script, dir, repo], { encoding: 'utf8' })

  // Then it cloned outside the project, and left nothing behind
  assert.equal(run.status, 0, run.stderr)
  const core = run.stdout.trim()
  assert.ok(core.startsWith(tmpdir()) && !core.startsWith(dir))
  assert.ok(!existsSync(core))
})

test("releaseStarters runs the release's own wizard plan on the answers", async () => {
  // Given a release whose wizard writes one file from the answers
  const root = join(releaseRepo('v0.1.0', OLD_CORE([['notes.txt', 'note for ']])), 'plugins', 'core')

  // When its starters are taken for the answers
  const files = await releaseStarters(root, { name: 'shop', stacks: ['tiny'] })

  // Then they are the files its plan writes for them
  assert.deepEqual(Object.fromEntries(files), { 'notes.txt': 'note for shop' })
})

test('releaseStarters names why the release refuses the answers', async () => {
  // Given a release whose wizard refuses the answers
  const root = tempDir('starters-refusing-')
  mkdirSync(join(root, 'scripts'))
  writeFileSync(join(root, 'scripts', 'new.mjs'), 'export async function creators() { return {} }\nexport function readAnswers() { throw new Error(\'"database" must be one of postgres, sqlite.\') }\n')

  // When its starters are taken
  // Then it throws, marked refused, with the release's reason and no stop of its own
  await assert.rejects(releaseStarters(root, { name: 'shop' }), (error) => error instanceof StarterError && error.refused && error.message === '"database" must be one of postgres, sqlite')
})
