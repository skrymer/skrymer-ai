#!/usr/bin/env node
/**
 * PreToolUse hook (Bash): refuses a wait by `sleep` from a reviewer that runs a skill. The skill runs
 * in the background and its result wakes the reviewer once it has ended its turn, while a timer
 * outlives its report, and wakes it and the session that spawned it for nothing.
 *
 * Only a sleep of LONG_SECONDS or more is a wait: a reviewer also sleeps a second or two for a process
 * it started to probe. One whose length only the shell knows goes through, and so does a loop of
 * short ones.
 *
 * Fails open on any error: a gate that cannot read its input never blocks.
 */

import { readFileSync } from 'node:fs'
import { denyAs } from './config.mjs'
import { programsIn, stepsOf } from './shell-words.mjs'

/** The agents that wait for a skill they invoked. */
const REVIEWERS = new Set(['core:code-reviewer', 'core:security-reviewer'])
/** In the sessions measured, a reviewer's probes slept under 2 seconds and its waits 60 or more. */
const LONG_SECONDS = 30
const UNITS = { '': 1, s: 1, m: 60, h: 3600, d: 86400 }

/** How many seconds `sleep` with [args] takes, the sum of them as GNU's adds them up; NaN for one that can't be read. */
const secondsOf = (args) =>
  args.reduce((total, { value, known }) => {
    if (known && /^inf(?:inity)?$/i.test(value)) return Infinity
    const [, number, unit] = (known && /^(\d+\.?\d*|\.\d+)([smhd]?)$/.exec(value)) || []
    return total + Number(number) * UNITS[unit]
  }, 0)

function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const command = payload?.tool_input?.command
  if (!REVIEWERS.has(payload?.agent_type) || typeof command !== 'string' || !/\bsleep\b/.test(command)) return
  const waits = programsIn(stepsOf(command)).some(([program, ...args]) => program.value.split('/').at(-1) === 'sleep' && secondsOf(args) >= LONG_SECONDS)
  if (!waits) return
  process.stdout.write(
    JSON.stringify(
      denyAs(
        'sleep-guard',
        `This sleep waits ${LONG_SECONDS} seconds or more. A skill that still runs wakes you with its result once your turn ends, while a timer goes on after your report and wakes you and your caller for nothing. ` +
          'If you wait for a skill, end your turn now, without a report. If nothing runs, go on with your own review.'
      )
    )
  )
}

try {
  main()
} catch {
  // Fail open: a gate that cannot read its input must not block a command.
}
