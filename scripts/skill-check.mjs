import { posix } from 'node:path'

/** The longest description a skill may have (https://agentskills.io/specification#description-field). */
const DESCRIPTION_MAX = 1024

/** The line count a SKILL.md body stays under (https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices#token-budgets). */
const BODY_LINES_MAX = 500

/**
 * The most characters a SKILL.md body may have. After a compaction Claude Code re-attaches the
 * start of each invoked skill, with its base-directory line and arguments, cut at 20,000 UTF-16
 * code units in real transcripts (ADR 0057), and the skill gate counts only a skill re-attached
 * whole. Counted as `.length`, the same unit.
 */
const BODY_CHARS_MAX = 18000

/**
 * A skill's `name` must match its directory, its `description` be at most DESCRIPTION_MAX
 * characters, its body after the frontmatter under BODY_LINES_MAX lines and at most
 * BODY_CHARS_MAX characters, and every relative link in a skill or reference file must reach a file.
 */
export function findSkillProblems(files) {
  const paths = new Set(files.map((f) => f.path))
  const resolves = (target) => paths.has(target) || [...paths].some((p) => p.startsWith(target.replace(/\/?$/, '/')))
  const problems = []
  for (const { path, content } of files) {
    const dir = path.match(/\/skills\/([^/]+)\/SKILL\.md$/)?.[1]
    if (dir) {
      const block = content.match(/^---\n([\s\S]*?)\n---[ \t\r]*(?:\n|$)/)
      const frontmatter = block?.[1] ?? ''
      const name = frontmatter.match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^(['"])(.*)\1$/, '$2')
      if (name !== dir) problems.push(`${path}: name "${name}" should be "${dir}"`)
      const description = frontmatter.match(/^description:\s*(.+)$/m)?.[1].trim() ?? ''
      if (description.length > DESCRIPTION_MAX) problems.push(`${path}: description is ${description.length} characters; the most is ${DESCRIPTION_MAX}`)
      const body = content.slice(block?.[0].length ?? 0)
      const lines = body ? body.split('\n').length - (body.endsWith('\n') ? 1 : 0) : 0
      if (lines >= BODY_LINES_MAX) problems.push(`${path}: body is ${lines} lines; keep it under ${BODY_LINES_MAX} and move detail to reference files`)
      if (body.length > BODY_CHARS_MAX) problems.push(`${path}: body is ${body.length} characters; the most is ${BODY_CHARS_MAX}, so a compaction can re-attach it whole; split it by responsibility, or move examples and catalogues to reference files (ADR 0057)`)
    }
    if (!/^plugins\/[^/]+\/(skills|reference)\/.+\.md$/.test(path)) continue
    let fence = null
    content.split('\n').forEach((text, i) => {
      const marker = text.trimStart().match(/^(`{3,}|~{3,})/)?.[1]
      if (marker && !fence) fence = marker
      else if (marker && marker[0] === fence[0] && marker.length >= fence.length && !text.trim().slice(marker.length)) fence = null
      if (fence || marker) return
      for (const [, target] of text.replace(/`[^`]*`/g, '').matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        if (/^([a-z]+:|\/)/.test(target)) continue
        if (!resolves(posix.join(posix.dirname(path), target))) problems.push(`${path}:${i + 1}: link "${target}" points at no file`)
      }
    })
  }
  return problems
}

const WRITING_TOOLS = ['Edit', 'Write', 'NotebookEdit']

/**
 * The agents on a model of their own, each with why. Every other runs on the session's model,
 * since a judge's neutrality comes from its fresh context, not a different model.
 */
const MODELS = {
  'break-it-tester': ['opus', 'exploring for what nobody asked about is where the strongest model earns its cost'],
}

/**
 * Every agent a plugin ships judges, walks or breaks things and reports them, so it is read-only: it
 * lists its tools, none of which writes a file (the walker and the tester record results through a command), and sets no `memory`, which turns writing on. It runs on
 * the session's own model unless MODELS names another. Its `name` matches its file.
 */
export function findAgentProblems(files) {
  return files.flatMap(({ path, content }) => {
    const frontmatter = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
    const field = (key) => frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))?.[1].trim()
    const file = posix.basename(path, '.md')
    const problems = []
    if (field('name') !== file) problems.push(`${path}: name "${field('name')}" should be "${file}"`)
    const tools = field('tools')?.split(',').map((tool) => tool.trim())
    if (!tools) problems.push(`${path}: no tools list, so it inherits Edit and Write; list its tools`)
    for (const tool of tools?.filter((tool) => WRITING_TOOLS.includes(tool)) ?? []) problems.push(`${path}: tools include ${tool}; a judging agent is read-only`)
    if (field('memory')) problems.push(`${path}: memory turns on Write and Edit; a judging agent is read-only`)
    const [model, why] = MODELS[file] ?? ['inherit', 'neutrality comes from a fresh context, not a different model']
    if (field('model') !== model) problems.push(`${path}: model "${field('model')}" should be "${model}"; ${why}`)
    return problems
  })
}
