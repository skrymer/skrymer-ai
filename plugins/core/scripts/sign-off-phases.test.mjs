import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newPhases, runsBeforeClose, walk } from './sign-off-phases.mjs'
import { briefedAgents } from './rendered-briefs.mjs'

const said = (text) => [{ type: 'user', message: { content: text } }]
const typed = (skill) => said(`<command-name>/${skill}</command-name>`)
const loaded = (skill) => [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: skill, name: 'Skill', input: { skill } }] } }]
let calls = 0
const ran = (command, failed = false) => {
  const id = `b${++calls}`
  return [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'out', is_error: failed }] } },
  ]
}

const CHECK = 'node /p/scripts/sign-off.mjs check --plan /tmp/plan.json'
const BRIEF = 'node /p/scripts/brief.mjs adversary --slot what=cart'
const JUDGING = [...typed('core:feature-sign-off'), ...loaded('core:sign-off-judging')]
/** A sign-off the user left in its judging by typing another skill. */
const LEFT = [...JUDGING, ...typed('core:diagnose')]

/** Where a session of [parts], a minute apart each, stands: its last phase, how often a sign-off was entered, and each run's first and last minute. */
function stand(...parts) {
  const entries = parts.flat().map((entry, i) => ({ ...entry, timestamp: new Date(i * 60_000).toISOString() }))
  const state = newPhases()
  const phases = walk(entries, (name) => name.includes(':'), state).map(({ phase }) => phase)
  return { phases, now: phases.at(-1), entered: state.starts.length, runs: state.runs.map(({ from, to }) => [from / 60_000, to === null ? null : to / 60_000]) }
}

test('a sign-off the user left by typing another skill runs again at the next phase skill, check or brief of one of its judges, as the same run', () => {
  // Given each sign that the judging goes on, the commands as a conductor writes them
  const signs = {
    'the judging': loaded('core:sign-off-judging'),
    'the close': loaded('core:sign-off-close'),
    'a check': ran(CHECK),
    'a check from elsewhere': ran('cd /work && X=1 timeout 600 node "$S/sign-off.mjs" check 2>&1 | tail -5'),
    'a brief': ran(BRIEF),
    'a brief with its prefix, after its options': ran('node "/p/my scripts/brief.mjs" --label 2 --commit abc core:code-reviewer > /tmp/brief.txt'),
    'a brief in a substitution': ran('B=$(node /p/brief.mjs blind-arbiter --label CR-1); echo "$B"'),
  }

  // When the session goes on with each after a prompt of the skill's own
  const stands = Object.entries(signs).map(([name, sign]) => [name, stand(LEFT, said('Found it.'), sign)])

  // Then the sign-off runs from that line on, entered once and with one run that hasn't ended, and what ran between is still rework
  for (const [name, { phases, now, entered, runs }] of stands) {
    assert.deepEqual({ now, entered, runs }, { now: 'signing', entered: 1, runs: [[0, null]] }, name)
    assert.deepEqual(phases.slice(0, 5), ['signing', 'signing', 'left', 'left', 'signing'], name)
  }
})

test('a sign-off taken up again ends at its real end, and one re-entered stays the re-entered one', () => {
  // Given a sign-off left, taken up by a check and closed, and one re-entered after a failed check, then left and taken up by a brief
  const closed = [LEFT, ran(CHECK), ran('node /p/scripts/sign-off.mjs done')]
  const again = [JUDGING, ran(CHECK, true), said('Fix it.'), typed('core:feature-sign-off'), typed('core:diagnose'), ran(BRIEF)]

  // When each is read
  const [one, two] = [closed, again].map((parts) => stand(...parts))

  // Then the first is one run to its done, and the second is in its re-entry, its second run
  assert.deepEqual([one.entered, one.runs], [1, [[0, 6]]])
  assert.deepEqual([two.now, two.entered, two.runs], ['re-entered', 2, [[0, 4], [5, null]]])
})

test('a sign-off typed again after another skill is a second run, which a later check leaves as it is', () => {
  // Given a sign-off the user left by typing another skill and then typed again
  // When a check follows
  const { now, entered, runs } = stand(LEFT, typed('core:feature-sign-off'), ran(CHECK))

  // Then it is in its re-entry, the first run over where it was left
  assert.deepEqual({ now, entered, runs }, { now: 're-entered', entered: 2, runs: [[0, 2], [3, null]] })
})

test('a sign-off left after a failed check stays left until it is started again', () => {
  // Given a failed check followed by a prompt or by another skill, and then a check, a brief or a phase skill
  const lefts = [said('Fix the cart.'), typed('core:diagnose'), loaded('core:tdd')]
  const signs = [ran(CHECK), ran(BRIEF), loaded('core:sign-off-judging')]

  // When each is read, and once with the sign-off typed again at the end
  const stands = lefts.flatMap((left) => signs.map((sign) => stand(JUDGING, ran(CHECK, true), left, sign)))
  const back = stand(JUDGING, ran(CHECK, true), said('Fix the cart.'), ran(CHECK), typed('core:feature-sign-off'))

  // Then each is rework, its run over, and only the sign-off typed again is a re-entry
  assert.deepEqual(stands.map(({ now, entered }) => [now, entered]), stands.map(() => ['left', 1]))
  assert.deepEqual([back.now, back.entered], ['re-entered', 2])
})

test('no other brief, no command that only names one or the check, and no sign outside a left sign-off starts one', () => {
  // Given briefs of the agents other skills launch, commands that name a sign without running it, and signs with no sign-off, or one that is over, its end recorded before or after the user left it
  const naming = [
    'node /p/brief.mjs mutant-triager --label react-web --slot what=adversary',
    'node /p/brief.mjs check-adrs',
    'node /p/brief.mjs break-it-tester --label adversary',
    `git commit -m "Run ${CHECK} and ${BRIEF}"`,
    `git commit -F - <<'EOF'\n${CHECK}\n${BRIEF}\nEOF`,
    `grep -rn "${CHECK}" docs`,
    'grep -n adversary /p/scripts/brief.mjs',
    'node /p/scripts/sign-off.mjs',
  ]
  const over = [...JUDGING, ...ran('node /p/scripts/sign-off.mjs done')]

  // When each is read
  const left = naming.map((command) => stand(LEFT, ran(command)).now)
  const never = [ran(CHECK), ran(BRIEF), loaded('core:sign-off-judging')].map((sign) => stand(typed('core:diagnose'), sign).now)
  const ended = [ran(CHECK), ran(BRIEF)].map((sign) => stand(over, typed('core:diagnose'), sign))
  const endedLeft = [ran(CHECK), ran(BRIEF), loaded('core:sign-off-judging')].map((sign) => stand(LEFT, ran('node /p/scripts/sign-off.mjs done'), sign))
  const notEnded = stand(LEFT, ran('node /p/scripts/sign-off.mjs done', true), ran(CHECK))

  // Then the left ones stay left, none begins where there was none, and an ended one keeps its end, but one whose done failed goes on
  assert.deepEqual(left, naming.map(() => 'left'))
  assert.deepEqual(never, ['before', 'before', 'before'])
  assert.deepEqual(ended.map(({ now, runs }) => [now, runs]), [['left', [[0, 3]]], ['left', [[0, 3]]]])
  assert.deepEqual(endedLeft.map(({ now, runs }) => [now, runs]), endedLeft.map(() => ['left', [[0, 2]]]))
  assert.deepEqual([notEnded.now, notEnded.runs], ['signing', [[0, null]]])
})

test('every agent with a brief is a sign but those another skill briefs on its own', () => {
  // Given every agent brief.mjs renders for
  const agents = briefedAgents()

  // When each is briefed after another skill was typed
  const none = agents.filter((agent) => stand(LEFT, ran(`node /p/brief.mjs ${agent}`)).now === 'left')

  // Then only the three other skills launch are none
  assert.deepEqual(none, ['break-it-tester', 'check-adrs', 'mutant-triager'])
})

test('the guards hold through a review of decisions and from the next sign after another skill, but not once the close was loaded', () => {
  // Given a sign-off's judging with each after it, one that loaded its close before the user typed another skill, and one ended after it
  const isSkill = (name) => name.includes(':')
  const sessions = {
    review: [...JUDGING, ...typed('core:review-decisions'), ...said('D-2: no, round it.')],
    left: LEFT,
    checked: [...LEFT, ...ran(CHECK)],
    briefed: [...LEFT, ...ran(BRIEF)],
    judging: [...LEFT, ...loaded('core:sign-off-judging')],
    closing: [...JUDGING, ...loaded('core:sign-off-close'), ...typed('core:diagnose'), ...ran(CHECK)],
    closeNext: [...LEFT, ...loaded('core:sign-off-close')],
    endedLeft: [...LEFT, ...ran('node /p/scripts/sign-off.mjs done'), ...ran(CHECK)],
    takenUp: [...said('Go on from the handoff.'), ...loaded('core:sign-off-judging')],
    none: [...ran(CHECK), ...ran(BRIEF)],
  }

  // When the guards ask whether it runs before its close
  const holds = Object.fromEntries(Object.entries(sessions).map(([name, entries]) => [name, runsBeforeClose(entries, isSkill)]))

  // Then it does in the review, after each sign, and where a session takes it up
  assert.deepEqual(holds, { review: true, left: false, checked: true, briefed: true, judging: true, closing: false, closeNext: false, endedLeft: false, takenUp: true, none: false })
})
