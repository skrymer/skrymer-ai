#!/usr/bin/env node
/**
 * PreToolUse hook (Agent): refuses the launch of one of a running sign-off's judges, an agent of core's with a brief
 * template, unless its prompt is a brief the renderer saved for that agent, less final newlines (ADR 0064). A judge sent
 * a pointer to the file or a retyped brief would run to its end before the transcript check rejects it. An agent a judge
 * spawns is that judge's own, and with no sign-off running every launch goes through.
 *
 * Fails open: what it can't read is said on stderr, and the resolutions step's transcript check still holds.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { denyAs, gitIn } from './config.mjs'
import { asSent, briefedAgents, briefedAs, briefNames } from './rendered-briefs.mjs'
import { sh } from './shell-quote.mjs'
import { runningPlan } from './sign-off-state.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const BRIEF = join(HERE, 'brief.mjs')
const SIGN_OFF = join(HERE, 'sign-off.mjs')

/** Whether a sign-off runs in the checkout at [cwd], which it is started in or, from a folder below, at [projectDir]. */
function isSigning(cwd, projectDir) {
  const top = gitIn(cwd, ['rev-parse', '--show-toplevel'])
  if (top === null) throw new Error(`${cwd} is in no git repo`)
  return runningPlan(cwd) !== null || (projectDir !== cwd && gitIn(projectDir, ['rev-parse', '--show-toplevel']) === top && runningPlan(projectDir) !== null)
}

function main() {
  const payload = JSON.parse(readFileSync(0, 'utf8'))
  const { subagent_type: type, prompt } = payload.tool_input
  const agent = type?.startsWith('core:') ? type.slice('core:'.length) : null
  if (payload.agent_id || !briefedAgents().includes(agent)) return
  const cwd = payload.cwd ?? process.cwd()
  if (!isSigning(cwd, process.env.CLAUDE_PROJECT_DIR ?? cwd)) return
  const name = briefNames(cwd).get(asSent(prompt))
  if (name !== undefined && briefedAs(name)?.agent === agent) return
  process.stdout.write(
    JSON.stringify(
      denyAs(
        'judge-brief-guard',
        `A sign-off is running, and this prompt is no brief rendered for ${type}, so its verdict would be rejected and its run lost. ` +
          `Render it with \`node ${sh(BRIEF)} ${agent}\` and its slots, and send the output exactly as printed, with nothing added. ` +
          "A path to the brief's file is not the brief: nothing shows the agent read it. " +
          `Only where that sign-off was given up, end it first: \`node ${sh(SIGN_OFF)} done\`.`
      )
    )
  )
}

try {
  main()
} catch (error) {
  process.stderr.write(`judge-brief-guard: the launch was not checked: ${error.message}\n`)
}
