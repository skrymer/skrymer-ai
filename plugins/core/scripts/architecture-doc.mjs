/**
 * The project's architecture doc: its C4 System Context and Container diagrams in Mermaid, each
 * under its own `##` heading (skrymer-ai ADR 0023). Setup writes the doc with both diagrams as
 * placeholders, and `/core:architecture` draws them. A diagram is the first Mermaid block in its
 * heading's section, the heading matched in any case, read as `mermaid-check.mjs` renders it.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mermaidBlocks } from './mermaid-check.mjs'

export const DIAGRAMS_DOC = join('docs', 'architecture.md')

/** The comment a placeholder diagram holds until it is drawn. */
const PLACEHOLDER = '%% skrymer-ai:placeholder'

/** Each diagram the doc keeps: the heading it sits under, and its name. */
const DIAGRAMS = [
  { heading: 'System Context', name: 'System Context' },
  { heading: 'Containers', name: 'Container' },
]

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'reference', 'architecture-diagrams.md')

/** The doc setup writes for the project named [name], both diagrams placeholders. */
export const diagramsDoc = (name) => readFileSync(TEMPLATE, 'utf8').replaceAll('{{name}}', () => name)

/** The project's architecture doc in [projectDir]: one it keeps under `docs/` in any case, else the default path. */
export function diagramsPath(projectDir) {
  let names = []
  try {
    names = readdirSync(join(projectDir, 'docs'))
  } catch {
    // No docs directory, or one setup can't list: the doc goes at the default path, where reading it reports what is wrong.
  }
  const own = names.find((name) => name.toLowerCase() === 'architecture.md')
  return own ? join('docs', own) : DIAGRAMS_DOC
}

/** Whether a diagram's [body] draws something: a diagram type and at least one line more that isn't a comment. */
const draws = (body) => body.split('\n').filter((line) => line.trim() && !line.trim().startsWith('%%')).length > 1

/** Each diagram the doc's [text] keeps, with whether it is drawn, a placeholder, or missing. */
function diagramsIn(text) {
  const blocks = mermaidBlocks(text)
  return DIAGRAMS.map(({ heading, name }) => {
    const block = blocks.find(({ section }) => section?.toLowerCase() === heading.toLowerCase())
    const state = !block ? 'missing' : block.body.split('\n').some((line) => line.trim().startsWith(PLACEHOLDER)) ? 'placeholder' : draws(block.body) ? 'drawn' : 'missing'
    return { heading, name, state }
  })
}

/** Joins [names] as a reader says them: "A", "A and B". */
const both = (names) => names.join(' and ')

/** What the doc at [path], holding [text], still needs, as setup's steps by hand, each `{ path, todo }`. */
export function diagramsTodo(text, path = DIAGRAMS_DOC) {
  const diagrams = diagramsIn(text)
  const missing = diagrams.filter(({ state }) => state === 'missing')
  const placeholders = diagrams.filter(({ state }) => state === 'placeholder')
  const todo = []
  if (missing.length) {
    const where = missing.map(({ heading }) => `"## ${heading}"`)
    todo.push({ path, todo: `draws no ${missing.map(({ name }) => name).join(' or ')} diagram. Add ${missing.length > 1 ? 'each' : 'one'} as a Mermaid block under its ${both(where)} heading${missing.length > 1 ? 's' : ''}.` })
  }
  if (placeholders.length) {
    const names = both(placeholders.map(({ name }) => name))
    todo.push({ path, todo: `the ${names} ${placeholders.length > 1 ? 'diagrams are placeholders' : 'diagram is a placeholder'}. Run /core:architecture to draw ${placeholders.length > 1 ? 'them' : 'it'}.` })
  }
  return todo
}

/** What `/core:architecture` does with the doc at [path], holding [text], or null when there is none. */
export function diagramsLine(text, path = DIAGRAMS_DOC) {
  const names = (diagrams) => both(diagrams.map(({ name }) => name))
  const plural = (diagrams) => (diagrams.length > 1 ? 'diagrams' : 'diagram')
  if (text === null) return `Diagrams: none yet. Write ${path} with the ${names(DIAGRAMS)} diagrams.`
  const diagrams = diagramsIn(text)
  const missing = diagrams.filter(({ state }) => state === 'missing')
  const placeholders = diagrams.filter(({ state }) => state === 'placeholder')
  if (!missing.length && !placeholders.length) return `Diagrams: ${path}, drawn. Redraw what the choice changes.`
  const draw = [
    placeholders.length && `Draw the ${names(placeholders)} ${plural(placeholders)}, now ${placeholders.length > 1 ? 'placeholders' : 'a placeholder'}.`,
    missing.length && `Add the ${names(missing)} ${plural(missing)}, each under its heading.`,
  ].filter(Boolean)
  return `Diagrams: ${path}. ${draw.join(' ')}`
}
