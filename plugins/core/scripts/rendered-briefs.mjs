/**
 * The briefs the renderer (brief.mjs) saved, and the name each goes by, `<agent>` or `<agent>-<label>`: the one reading of
 * it that the pack lint, the transcript check, the conformance check and the hook on a judge's launch share.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LABELLED } from './labelled-agents.mjs'

const TEMPLATES = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'feature-sign-off', 'briefs')

/** The agents with a brief template: the ones a sign-off launches to judge. */
export const briefedAgents = () => readdirSync(TEMPLATES).filter((file) => file.endsWith('.txt') && !file.startsWith('_')).map((file) => file.slice(0, -4)).sort()

/** The agent [name] gives, with or without its `core:`; another plugin's is an error of [Stop], the caller's own. */
export function coreAgent(name, Stop) {
  const agent = name.replace(/^core:/, '')
  if (agent.includes(':')) throw new Stop(`"${name}" isn't one of core's agents, and only those have a brief template. Name one as core:<agent> or <agent>, such as core:adversary.`)
  return agent
}

/** The agent whose brief goes by [name], and the label it was rendered with, or null when no brief can go by it. */
export function briefedAs(name) {
  const agent = briefedAgents().filter((each) => name === each || name.startsWith(`${each}-`)).sort((a, b) => b.length - a.length)[0]
  const label = agent && name.slice(agent.length + 1)
  return !agent || /[\s()|/\\]/.test(label) || (!label && Object.hasOwn(LABELLED, agent)) ? null : { agent, label: label || undefined }
}

/** What is wrong with [name], a source no brief goes by, and the name it takes. */
export function misnamedSource(name) {
  const agents = briefedAgents()
  const meant = agents.find((agent) => new RegExp(`^(?:core:)?${agent}(?![\\w])`).test(name))
  const form = !meant ? `<agent> or <agent>-<label>, for one of ${agents.join(', ')}` : Object.hasOwn(LABELLED, meant) ? `${meant}-<label>, the label ${LABELLED[meant].label}` : `${meant}, or ${meant}-<label> with the label it was rendered with`
  return `${name}: a source is named as its brief was saved, ${form}.`
}

/** The path git keeps [path] at for the checkout at [projectDir], or null outside a repo. */
export function gitPath(projectDir, path) {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: projectDir, encoding: 'utf8' })
  const out = top.status === 0 && spawnSync('git', ['rev-parse', '--git-path', path], { cwd: top.stdout.trim(), encoding: 'utf8' })
  return out && out.status === 0 ? resolve(top.stdout.trim(), out.stdout.trim()) : null
}

/** [brief] less its final newlines, which the Bash tool strips from the one the conductor reads and sends. */
export const asSent = (brief) => brief.replace(/\n+$/, '')

/** The name each brief the renderer saved in the repo's git dir goes by, keyed by its text `asSent`, or none outside a repo. */
export function briefNames(projectDir) {
  const sign = gitPath(projectDir, 'skrymer-ai/sign-off')
  if (!sign) return new Map()
  const dir = join(sign, 'briefs')
  if (!existsSync(dir)) return new Map()
  return new Map(readdirSync(dir).filter((file) => file.endsWith('.txt')).map((file) => [asSent(readFileSync(join(dir, file), 'utf8')), file.replace(/\.txt$/, '')]))
}
