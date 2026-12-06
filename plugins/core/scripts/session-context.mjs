#!/usr/bin/env node
/**
 * SessionStart hook: tells the session which issue tracker the project uses, its label for
 * each triage role, and where its domain docs live, or nudges toward `/core:setup` when the
 * project has no config. The process skills read this block; the conventions for each
 * tracker, and for reading domain docs, are core's reference files.
 *
 * Fails open on any error: a session always starts.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONFIG_PATH, contextPartOf, loadConfig } from './config.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const TRACKERS = {
  github: 'GitHub Issues, through the gh CLI',
  local: 'local markdown files under .scratch/',
}

/**
 * The context block, with each part in [withheld] (`tracker`, `domain`) replaced by a line saying
 * it is withheld, so a skill reading it doesn't take what is left for the whole. Null when every
 * part is withheld.
 */
function render({ tracker, domain }, withheld) {
  if (withheld.has('tracker') && withheld.has('domain')) return null
  const reference = (file) => join(PLUGIN_ROOT, 'reference', file)
  const trackerLines = () => {
    const labels = Object.entries(tracker.labels).map(([role, label]) => `${role} → ${label}`)
    return [`- Issue tracker: ${TRACKERS[tracker.kind]}. How to use it: ${reference(`issue-tracker-${tracker.kind}.md`)}`, `- Triage labels (role → label): ${labels.join(', ')}`]
  }
  const domainLine = () => `- Domain contexts: ${domain.contexts.map((context) => `\`${context}\``).join(', ')}. Each holds a CONTEXT.md glossary and a docs/adr/. How to read them: ${reference('domain-docs.md')}`
  return [
    '## skrymer-ai project context',
    '',
    ...(withheld.has('tracker') ? ["- Issue tracker and triage labels: withheld until the project config's tracker block is fixed."] : trackerLines()),
    withheld.has('domain') ? "- Domain contexts: withheld until the project config's domain block is fixed." : domainLine(),
  ].join('\n')
}

async function main() {
  JSON.parse(readFileSync(0, 'utf8'))
  const { config, errors } = await loadConfig(process.env.CLAUDE_PROJECT_DIR, PLUGIN_ROOT)
  if (errors) {
    const message = 'skrymer-ai: the project config has errors, so skills get no tracker or domain context until it is fixed:\n' + errors.join('\n')
    process.stdout.write(JSON.stringify({ systemMessage: message }))
    return
  }
  if (!config) {
    const message = `skrymer-ai: this project has no ${CONFIG_PATH}, so its gates are off. Run /core:setup to adopt the workflow.`
    process.stdout.write(JSON.stringify({ systemMessage: message }))
    return
  }
  // A context error withholds only the part it is about; the rest are named and withhold nothing.
  const withheld = new Set(config.contextErrors.map(contextPartOf).filter(Boolean))
  const lost = [...withheld].map((part) => `no ${part} context`).join(' and ')
  const systemMessage = config.contextErrors.length
    ? `skrymer-ai: the project config has errors${lost ? `, so skills get ${lost} until it is fixed` : ''}:\n${config.contextErrors.join('\n')}`
    : undefined
  const block = render(config, withheld)
  const context = block ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: block } } : {}
  process.stdout.write(JSON.stringify({ ...(systemMessage && { systemMessage }), ...context }))
}

try {
  await main()
} catch {
  // Fail open: a session must start even when this hook cannot.
}
