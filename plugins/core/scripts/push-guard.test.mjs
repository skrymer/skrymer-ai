import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { git, gitProject } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'push-guard.mjs')

const typed = (text) => ({ type: 'user', message: { role: 'user', content: text } })
const slash = (skill) => typed(`<command-name>/${skill}</command-name>`)
let calls = 0
const tool = (name, input, failed) => {
  const id = `t${++calls}`
  return [
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ran', ...(failed && { is_error: true }) }] } },
  ]
}
const skill = (name) => tool('Skill', { skill: name })

const SIGNING = [slash('core:feature-sign-off'), ...skill('core:sign-off-judging')]

/** What the hook answers a Bash call of [command] in [dir] after [entries], its refusal's reason or null; [extra] is added to the payload. */
function refusal(entries, command, { dir = gitProject({ 'a.txt': 'a\n' }), cwd = dir, ...extra } = {}) {
  const transcript = join(tempDir('push-guard-session-'), 'session.jsonl')
  writeFileSync(transcript, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''))
  const { status, stdout } = spawnSync('node', [HOOK], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd, transcript_path: transcript, ...extra }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    encoding: 'utf8',
  })
  assert.equal(status, 0)
  if (!stdout) return null
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.permissionDecision, 'deny')
  return out.permissionDecisionReason
}

test('a push while the sign-off runs and its close is not loaded is refused, however it is written', () => {
  // Given a sign-off with only its judging loaded, and pushes written plainly, after a commit, with options, from another folder and from a worktree
  const dir = gitProject({ 'web/a.txt': 'a\n' })
  const worktree = join(tempDir('push-guard-worktree-'), 'w')
  git(dir, 'worktree', 'add', '-q', worktree)
  const commands = ['git push', 'git commit -qm "Fix it" && git push -u origin HEAD', 'GIT_TRACE=1 git -c push.default=current push', `cd ${join(dir, 'web')} && git push`, `git -C "${worktree}" push`]

  // When each is judged
  const reasons = commands.map((command) => refusal(SIGNING, command, { dir }))

  // Then every one is refused, saying why, what to do and how a work-in-progress push goes through
  for (const [i, reason] of reasons.entries()) assert.match(reason ?? '', /^A sign-off is running and its close has not begun, .* load core:sign-off-close .* For a work-in-progress push, ask the user: /, commands[i])
})

test('a push goes through with no sign-off running, or once the close has begun', () => {
  // Given a session with none, one whose close is loaded, one that finished with its report, and one whose check failed and was left for rework
  const sessions = [
    [typed('fix the cart')],
    [...SIGNING, ...skill('core:sign-off-close')],
    [...SIGNING, ...skill('core:sign-off-close'), { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '## Feature sign-off\n' }] } }, typed('thanks')],
    [...SIGNING, ...tool('Bash', { command: 'node /p/scripts/sign-off.mjs check' }, true), typed('fix the build first')],
  ]

  // When a push is judged in each
  const reasons = sessions.map((entries) => refusal(entries, 'git push'))

  // Then none is refused
  assert.deepEqual(reasons, [null, null, null, null])
})

test('a push the user asked for since the sign-off began goes through, and one asked for before it, or told to wait, does not', () => {
  // Given a sign-off whose user asked for a push midway, one started by a prompt asking for its push, and one told not to push yet
  const midway = [...SIGNING, typed('push what you have, I want to see it on the PR')]
  const before = [typed('sign this off and push it'), ...skill('core:feature-sign-off')]
  const wait = [...SIGNING, typed("fix the nit too, but don't push yet")]

  // When a push is judged in each
  const reasons = [midway, before, wait].map((entries) => refusal(entries, 'git push'))

  // Then only the first goes through
  assert.deepEqual(reasons.map((reason) => reason === null), [true, false, false])
})

test('a command that pushes nothing of this repo passes while the sign-off runs', () => {
  // Given a running sign-off, and a commit, a dry run, a stash, text naming a push, and a push of another repo
  const dir = gitProject({ 'a.txt': 'a\n' })
  const other = gitProject({ 'b.txt': 'b\n' })
  const commands = ['git commit -qm "Before the git push"', 'git push --dry-run', 'git push -n origin HEAD', 'git stash push -m wip', "echo 'git push'", `git -C ${other} push`, `cd ${other} && git push`]

  // When each is judged
  const reasons = commands.map((command) => refusal(SIGNING, command, { dir }))

  // Then none is refused
  assert.deepEqual(reasons, commands.map(() => null))
})

test('a subagent, or a transcript that cannot be read, is never refused', () => {
  // Given a subagent's push during the sign-off, and a push whose transcript is gone

  // When each is judged
  const reasons = [refusal(SIGNING, 'git push', { agent_id: 'a1' }), refusal(SIGNING, 'git push', { transcript_path: '/no/such.jsonl' })]

  // Then both go through
  assert.deepEqual(reasons, [null, null])
})
