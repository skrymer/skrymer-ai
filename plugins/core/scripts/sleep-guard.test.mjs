import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOOK = join(HERE, 'sleep-guard.mjs')

/** What the hook prints for [input]. */
function hook(input) {
  const { status, stdout } = spawnSync('node', [HOOK], { input, encoding: 'utf8' })
  assert.equal(status, 0)
  return stdout
}

/** The reason the hook refuses a Bash call of [command] by [agent] with, or null when it lets it through. */
function refusal(command, agent = 'core:code-reviewer') {
  const stdout = hook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...(agent && { agent_id: 'a1', agent_type: agent }) }))
  if (!stdout) return null
  const out = JSON.parse(stdout).hookSpecificOutput
  assert.equal(out.permissionDecision, 'deny')
  return out.permissionDecisionReason
}

test('a reviewer that waits with a sleep is refused, however it is written, and told to end its turn', () => {
  // Given a wait written plainly, before and after other commands, in a loop, with a unit, in parts, and behind other words
  const waits = ['sleep 240', 'sleep 240; git status --short', 'git status && sleep 60', 'for i in 1 2; do sleep 45; done', 'sleep 4m', 'sleep 20 20', 'timeout 300 sleep 240', '(sleep 90)', 'bash -c "sleep 90"', 'echo "$(sleep 90)"', 'sleep infinity', '/usr/bin/sleep 30']

  // When each reviewer runs it
  const reasons = ['core:code-reviewer', 'core:security-reviewer'].flatMap((agent) => waits.map((command) => [command, refusal(command, agent)]))

  // Then it is refused, with what to do instead
  for (const [command, reason] of reasons) assert.match(reason ?? '', /end your turn/i, command)
})

test('a short sleep, one the shell alone knows, and the word in text are let through', () => {
  // Given a probe of a process the reviewer started, and commands that only name a sleep
  const commands = ['node server.mjs & sleep 1.5; curl localhost:1', 'sleep 29.9', 'sleep "$wait"', 'sleep', 'grep -rn "sleep 240" src', 'cat sleep.test.mjs', "echo 'sleep 240'", 'git log --grep sleep']

  // When the code reviewer runs each
  const refused = commands.filter((command) => refusal(command))

  // Then none is refused
  assert.deepEqual(refused, [])
})

test('any other agent and the main session may sleep', () => {
  // Given a wait
  // When the main session, a tester and a project's own agent run it
  const reasons = [null, 'core:break-it-tester', 'code-reviewer'].map((agent) => refusal('sleep 240', agent))

  // Then none is refused
  assert.deepEqual(reasons, [null, null, null])
})

test('input the sleep guard cannot read lets the command through', () => {
  // Given input that is no JSON, no object, or has no command
  // When the hook reads it
  const outputs = ['not json', 'null', '{"agent_type":"core:code-reviewer"}'].map(hook)

  // Then it says nothing
  assert.deepEqual(outputs, ['', '', ''])
})

test('core runs the sleep guard before each Bash call', () => {
  // Given core's hooks.json
  const { hooks } = JSON.parse(readFileSync(join(HERE, '..', 'hooks', 'hooks.json'), 'utf8'))

  // When its Bash hooks are read
  const commands = hooks.PreToolUse.filter(({ matcher }) => matcher === '^Bash$').flatMap((entry) => entry.hooks).map(({ command }) => command)

  // Then the guard is one
  assert.equal(commands.filter((command) => command.includes('/scripts/sleep-guard.mjs')).length, 1)
})
