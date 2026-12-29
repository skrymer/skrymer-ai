import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { git, gitProject, writeFiles } from './git-fixture.mjs'
import { endSignOff, savePlan } from './sign-off-state.mjs'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'judge-brief-guard.mjs')
const BRIEF = 'You are the adversary.\nCommit: 1a2b3c4\n'
const POINTER = 'Your brief is the file .git/skrymer-ai/sign-off/briefs/adversary.txt. Read it and follow it.'

/** A project on a branch whose sign-off runs, with the briefs rendered for its adversary and its code reviewer's second round. */
function signing() {
  const dir = gitProject({ 'a.txt': 'a\n' })
  git(dir, 'switch', '-qc', '12-cart')
  savePlan(dir, { gates: ['code-review'], size: 'full' })
  writeFiles(dir, { '.git/skrymer-ai/sign-off/briefs/adversary.txt': BRIEF, '.git/skrymer-ai/sign-off/briefs/code-reviewer-2.txt': 'Review the cart.\n' })
  return dir
}

/** What the hook, given [input] as its stdin in the project at [dir], leaves: its reason to refuse, or null, and its stderr. */
function hook(dir, input) {
  const { status, stdout, stderr } = spawnSync('node', [HOOK], { input, cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: 'utf8' })
  assert.equal(status, 0)
  if (!stdout) return { reason: null, stderr }
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.permissionDecision, 'deny')
  return { reason: out.permissionDecisionReason, stderr }
}

/** The hook's answer to a launch of [type] with [prompt] from [dir]; [extra] is added to the payload. */
const launch = (dir, type, prompt, extra = {}) =>
  hook(dir, JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: 's1', cwd: dir, tool_input: { subagent_type: type, description: 'Judge', prompt }, ...extra }))

test('a judge sent a pointer to its brief, a retyped one or another judge’s is refused while a sign-off runs, saying what to send', () => {
  // Given a running sign-off with its adversary's brief rendered
  const dir = signing()

  // When the adversary is launched with a pointer to that file, with words of the conductor's added, and as another judge with its brief
  const answers = [launch(dir, 'core:adversary', POINTER), launch(dir, 'core:adversary', `${BRIEF}The change is right.`), launch(dir, 'core:security-reviewer', BRIEF)]

  // Then each is refused, naming the renderer, and saying a path is not the brief
  for (const { reason } of answers) {
    assert.match(reason, /brief\.mjs/)
    assert.match(reason, /exactly as printed/)
    assert.match(reason, /A path to the brief's file is not the brief/)
  }
  assert.match(answers[0].reason, /core:adversary/)
})

test('a judge sent its brief as rendered goes through, a labelled one and one without its final newline included, and nothing is printed', () => {
  // Given a running sign-off with its briefs rendered
  const dir = signing()

  // When each is launched with its brief, whole and as the Bash tool gives it back
  const answers = [launch(dir, 'core:adversary', BRIEF), launch(dir, 'core:adversary', BRIEF.trimEnd()), launch(dir, 'core:code-reviewer', 'Review the cart.')]

  // Then none is refused
  assert.deepEqual(answers, Array(3).fill({ reason: null, stderr: '' }))
})

test('a launch that is no judge’s of a running sign-off goes through whatever it is sent', () => {
  // Given a running sign-off, a project with none, and one whose sign-off is over
  const dir = signing()
  const idle = gitProject({ 'a.txt': 'a\n' })
  const over = signing()
  endSignOff(over)

  // When an agent with no brief template, one a judge spawned, and a judge outside any sign-off are launched
  const answers = [launch(dir, 'general-purpose', POINTER), launch(dir, undefined, POINTER), launch(dir, 'other:adversary', POINTER), launch(dir, 'core:adversary', POINTER, { agent_id: 'a1' }), launch(idle, 'core:adversary', POINTER), launch(over, 'core:adversary', POINTER)]

  // Then none is refused
  assert.deepEqual(answers, Array(6).fill({ reason: null, stderr: '' }))
})

test('the sign-off is the one of the checkout the session works in, from any folder of it', () => {
  // Given a sign-off running in a worktree of the project and none in the project itself
  const dir = gitProject({ 'a.txt': 'a\n' })
  const worktree = join(tempDir('judge-brief-'), 'cart')
  git(dir, 'worktree', 'add', '-q', '-b', '12-cart', worktree)
  savePlan(worktree, { gates: ['code-review'], size: 'full' })
  const signed = signing()
  mkdirSync(join(signed, 'web'))

  // When a judge is launched with a pointer in the worktree, in the project, and from a folder of a project signing off
  const [inWorktree, inProject, inFolder] = [launch(dir, 'core:adversary', POINTER, { cwd: worktree }), launch(dir, 'core:adversary', POINTER), launch(signed, 'core:adversary', POINTER, { cwd: join(signed, 'web') })]

  // Then only the project with no sign-off lets it through
  assert.notEqual(inWorktree.reason, null)
  assert.equal(inProject.reason, null)
  assert.notEqual(inFolder.reason, null)
})

test('a hook that can’t read its input or the repo lets the launch through and says so on stderr', () => {
  // Given a folder outside any repo
  const outside = tempDir('judge-brief-outside-')

  // When the hook gets input that is no JSON, and a judge's launch from that folder
  const answers = [hook(signing(), 'not json'), launch(outside, 'core:adversary', POINTER)]

  // Then neither is refused, and each says why it wasn't checked
  for (const { reason, stderr } of answers) {
    assert.equal(reason, null)
    assert.match(stderr, /^judge-brief-guard: the launch was not checked: /)
  }
})
