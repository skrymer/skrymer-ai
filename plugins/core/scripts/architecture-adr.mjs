/**
 * The project's architecture ADR, read as setup, the architecture grill and the sign-off's briefs
 * read it: which ADR it is, which of the app profile and quality attributes it records, and the
 * variant it chooses per pack.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const ADR_DIR = join('docs', 'adr')
export const ADR_FILE = /^(\d+)-(.*)\.md$/

/** An ADR's slug or title that starts with this is the architecture ADR. adr-tools' "record architecture decisions" is not. */
export const ARCHITECTURE = /^(?:the[-\s]+)?architecture\b/i

/** Where the grill writes what the architecture is chosen from; the default ADR marks each not recorded. */
export const RECORDED = ['App profile', 'Quality attributes']
export const NOT_RECORDED = 'Not recorded.'

/**
 * The project's architecture ADR, `{ path, text }`: the newest ADR whose slug or title starts with
 * "architecture", whatever it says. `{ unreadable }` when the ADR directory or that ADR can't be
 * read, and null when there is none.
 */
export function existingArchitectureAdr(projectDir) {
  const dir = join(projectDir, ADR_DIR)
  let path = ADR_DIR
  try {
    const adrs = existsSync(dir) ? readdirSync(dir).filter((file) => ADR_FILE.test(file)) : []
    const numbered = adrs.sort((a, b) => Number(ADR_FILE.exec(a)[1]) - Number(ADR_FILE.exec(b)[1]))
    for (const file of numbered.reverse()) {
      path = join(ADR_DIR, file)
      const text = readFileSync(join(projectDir, path), 'utf8')
      if (isArchitecture(file, text)) return { path, text }
    }
    return null
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes(error.code)) throw error
    return { unreadable: { path, code: error.code } }
  }
}

/** The headings among RECORDED that the architecture ADR [text] lacks, leaves empty or marks not recorded. */
export function unrecorded(text) {
  const sections = adrSections(text)
  return RECORDED.filter((heading) => {
    const content = sections.get(heading.toLowerCase())
    return !content || content.startsWith(NOT_RECORDED)
  })
}

/** The ADR [text]'s sections, by heading in lower case, with fenced blocks skipped. */
export function adrSections(text) {
  const prose = text.replaceAll('\r\n', '\n').replace(/^(```|~~~)[^]*?^\1[ \t]*$/gm, '')
  return new Map(
    prose
      .split(/^##[ \t]+/m)
      .slice(1)
      .map((part) => {
        const [heading, ...body] = part.split('\n')
        return [heading.trim().toLowerCase(), body.join('\n').trim()]
      })
  )
}

/** The variant the architecture ADR [text] chooses per pack, from its Chosen variants lines such as `- <pack>: \`<variant>\``. */
export function chosenVariants(text) {
  const section = adrSections(text).get('chosen variants') ?? ''
  // A list item, bulleted or numbered, naming the pack (bold or not), a colon or dash, then the variant (in backticks or not).
  const line = /^(?:[-*+]|\d+[.)])[ \t]+\**([\w-]+)\**[ \t]*(?::|—|–|-)[ \t]*`?([\w-]+)`?/gm
  return Object.fromEntries([...section.matchAll(line)].map(([, pack, variant]) => [pack.toLowerCase(), variant.toLowerCase()]))
}

/**
 * The step by hand for the architecture ADR at [path] holding [text] when it doesn't record what the
 * architecture is chosen from: a section among RECORDED that is missing, empty or marked not recorded.
 * Null when both are recorded. Headings match in any case, and fenced blocks are skipped.
 */

/** Where a new architecture ADR goes, after the ADR directory's numbered [adrs]. */
export const nextArchitectureAdr = (adrs) => join(ADR_DIR, `${String(Math.max(0, ...adrs.map((file) => Number(ADR_FILE.exec(file)[1]))) + 1).padStart(4, '0')}-architecture.md`)

/** [roots] as the ADR and the grill name them. */

/** The architecture variants [pack] declares among [packs], and its directory. */

/** The numbered ADR files in the project's ADR directory, none when it doesn't exist. */
export const adrFiles = (projectDir) => (existsSync(join(projectDir, ADR_DIR)) ? readdirSync(join(projectDir, ADR_DIR)).filter((file) => ADR_FILE.test(file)) : [])

/** Whether the ADR [file] holding [text] is the architecture ADR, by its slug or by its title less any number. */
export function isArchitecture(file, text) {
  const [, , slug] = ADR_FILE.exec(file)
  if (ARCHITECTURE.test(slug)) return true
  const title = /^#\s+(?:\d+\.\s*)?(.*)$/m.exec(text)?.[1] ?? ''
  return ARCHITECTURE.test(title)
}
