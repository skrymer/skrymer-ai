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
  // Given a sign-off with only its judging loaded, and pushes written plainly, after a commit, behind other words, from other folders of the repo, and from ones only the shell knows
  const dir = gitProject({ 'web/a.txt': 'a\n' })
  const worktree = join(tempDir('push-guard-worktree-'), 'w')
  git(dir, 'worktree', 'add', '-q', worktree)
  const commands = [
    'git push',
    'git commit -qm "Fix it" && git push -u origin HEAD',
    'git commit -m "Fix\n\nBody" && git push',
    `git commit -m "$(cat <<'EOF'\nFix the "total"\n\nIt's right now.\nEOF\n)" && git push`,
    'GIT_TRACE=1 git -c push.default=current push',
    'GIT_SSH_COMMAND="ssh -i k" git push',
    'timeout 60 git push',
    'if ! git push; then echo failed; fi',
    '/usr/bin/git push',
    'bash -c "git push"',
    'git \\\n  push',
    `cd ${join(dir, 'web')} 2>/dev/null && git push`,
    '(cd /tmp && ls); git push',
    `git -C "${worktree}" push`,
    'cd "$(git rev-parse --show-toplevel)" && git push',
    'git -C "$CLAUDE_PROJECT_DIR" push',
    `git -C "${dir}"/web push`,
    'git -c user.name="A B" push',
    "# it's ready, ship it\ngit push",
    'out="$(git push 2>&1)"; echo "$out"',
    'echo `git push`',
    'echo "`date`"; git push',
    'cd `pwd` && git push',
    "bash <<'EOF'\ngit push\nEOF",
    'cd /tmp && ls; cd - && git push',
    'cd nope || true; git push',
    'git push origin $(tail -n 1 branch.txt)',
    'git push origin HEAD # -n',
  ]

  // When each is judged
  const reasons = commands.map((command) => refusal(SIGNING, command, { dir }))

  // Then every one is refused, saying why, what to do and how a work-in-progress push goes through
  for (const [i, reason] of reasons.entries()) assert.match(reason ?? '', /^A sign-off is running and its close is not loaded, .* load core:sign-off-close .* Only when the user asked for a work-in-progress push, say so in the command: WIP_PUSH=1 git push\./, commands[i])
})

test('a push the command says is the user’s work in progress goes through, that one alone', () => {
  // Given a running sign-off, a marked push, one with a second assignment, one after a commit, one in a shell of its own, and a marked push followed by a plain one
  const commands = ['WIP_PUSH=1 git push', 'WIP_PUSH=1 CI=1 git push', 'git commit -qm "WIP" && WIP_PUSH=1 git push -u origin HEAD', 'bash -c "WIP_PUSH=1 git push"', 'WIP_PUSH=1 git push; git push origin main']

  // When each is judged
  const reasons = commands.map((command) => refusal(SIGNING, command))

  // Then only the plain one is refused
  assert.deepEqual(reasons.map((reason) => reason === null), [true, true, true, true, false])
})

test('a push goes through with no sign-off running, or once the close is loaded', () => {
  // Given a session with none, one whose close is loaded, by its full or bare name, one that loaded the sign-off again after its close, one that finished with its report, one given up, one left for another plugin's report, and one whose check failed and was left for rework
  const sessions = [
    [typed('fix the cart')],
    [...SIGNING, ...skill('core:sign-off-close')],
    [...SIGNING, ...skill('sign-off-close')],
    [...SIGNING, ...skill('core:sign-off-close'), ...skill('core:feature-sign-off'), ...skill('core:sign-off-close')],
    [...SIGNING, slash('acme:report')],
    [...SIGNING, ...tool('Bash', { command: 'node /p/scripts/sign-off.mjs done' })],
    [...SIGNING, ...tool('Bash', { command: 'cd /p && X=1 node "/p/scripts/sign-off.mjs" done' })],
    [...SIGNING, ...skill('core:sign-off-close'), { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '## Feature sign-off\n' }] } }, typed('thanks')],
    [...SIGNING, ...tool('Bash', { command: 'node /p/scripts/sign-off.mjs check' }, true), typed('fix the build first')],
  ]

  // When a push is judged in each
  const reasons = sessions.map((entries) => refusal(entries, 'git push'))

  // Then none is refused
  assert.deepEqual(reasons, sessions.map(() => null))
})

test('a push is refused in a sign-off taken up in a new session, after a report, and when the close failed to load', () => {
  // Given sessions that start at the judging, after another skill or not, one that filed a report midway, one whose user reviewed decisions midway, one paused, one whose done failed, one that only quoted done, one whose pause failed, one whose close call errored, one back from rework, one started by its bare name, and a second sign-off after a close that never reported
  const sessions = [
    [typed('go on with the sign-off from the handoff'), ...skill('core:sign-off-judging')],
    [slash('core:tdd'), typed('now the sign-off again'), ...skill('core:sign-off-judging')],
    [...SIGNING, slash('core:report')],
    [...SIGNING, slash('core:review-decisions'), typed('D-2: no, round it')],
    [...SIGNING, ...tool('Bash', { command: 'node /p/scripts/sign-off.mjs pause "why"' }), typed('go on')],
    [...SIGNING, ...tool('Bash', { command: 'node /p/scripts/sign-off.mjs done' }, true), typed('go on')],
    [...SIGNING, ...tool('Bash', { command: 'git commit -m "run node /p/scripts/sign-off.mjs done at the end"' })],
    [...SIGNING, ...tool('Bash', { command: 'node /p/scripts/sign-off.mjs pause ""' }, true), typed('go on')],
    [slash('core:feature-sign-off'), ...tool('Bash', { command: 'node /p/scripts/sign-off.mjs check' }, true), typed('go on'), ...skill('core:sign-off-judging')],
    [...skill('feature-sign-off')],
    [...SIGNING, ...skill('core:sign-off-close'), typed('skip the retro, also fix the total'), slash('core:feature-sign-off')],
    [...SIGNING, ...tool('Skill', { skill: 'core:sign-off-close' }, true)],
  ]

  // When a push is judged in each
  const reasons = sessions.map((entries) => refusal(entries, 'git push'))

  // Then each is refused
  assert.deepEqual(reasons.map((reason) => reason === null), sessions.map(() => false))
})

test('a command that pushes nothing of this repo passes while the sign-off runs', () => {
  // Given a running sign-off, and commits whose messages name a push, a dry run, a stash, text, and pushes of another repo
  const dir = gitProject({ 'a.txt': 'a\n' })
  const other = gitProject({ 'b.txt': 'b\n' })
  const commands = [
    'git commit -qm "Before the git push"',
    'git commit -m "Fix\n\ngit push is now refused"',
    "git commit -F - <<'EOF'\nFix\n\ngit push is now refused\nEOF",
    'git push --dry-run',
    'git push -n origin HEAD',
    'git stash push -m wip',
    'git log --oneline push-guard',
    "echo 'git push'",
    'echo git push',
    'grep -rn git push docs',
    '# then git push\nls',
    'out=$(git push --dry-run)',
    'bash -c "git push --dry-run"',
    'cat <<\\EOF > notes.md\ngit push\nEOF',
    'cat <<"E O" > notes.md\ngit push\nE O',
    `bash -c "cd ${other} && git push"`,
    `cd "${other}"/. && git push`,
    `git -C ${other} push`,
    `git -c push.default=current -C ${other} push`,
    `cd ${other} 2>/dev/null && git push`,
  ]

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
