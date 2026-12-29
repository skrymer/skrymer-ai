/**
 * What Prettier would reformat in a root, as its ignore files say. Core owns the one reader of them
 * (skrymer-ai ADR 0066): setup names what the workflow writes in a root at the project's top that
 * Prettier would reformat into drift, and hands each pack's `hand` a `reformats` to ask the same of a
 * file setup copies in for it, as a pack can't import core.
 */

import { matchesGlob, posix } from 'node:path'
import { escapeRegex } from './config.mjs'

/**
 * What a root's Prettier leaves to the workflow, in a root at the project's top: what setup writes
 * and keeps under .claude/, CLAUDE.md and the CI workflows, whose blocks setup keeps as it writes them.
 */
export const WORKFLOW_FILES = ['.claude/', 'CLAUDE.md', '.github/workflows/skrymer-ai*.yml']

/**
 * For each of the [WORKFLOW_FILES] lines, the files setup writes that it stands for, each of which
 * Prettier must leave alone: under .claude/ a skill stands for any skill setup installs, by a name no
 * skill has, so ignoring the skills one by one doesn't count.
 */
const WORKFLOW_FILE_PATHS = {
  '.claude/': ['.claude/skrymer-ai.config.mjs', '.claude/settings.json', '.claude/skrymer-ai.answers.json', '.claude/skills/any-installed-skill/references/page.md'],
  'CLAUDE.md': ['CLAUDE.md'],
  '.github/workflows/skrymer-ai*.yml': ['.github/workflows/skrymer-ai.yml', '.github/workflows/skrymer-ai.release.yml'],
}

/** The package.json in the folder [at] of the root [read] reads, or null when it has none; one that doesn't parse is a SyntaxError naming it. */
function manifestIn(read, at) {
  const text = read(`${at}package.json`)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new SyntaxError(`${at}package.json is not valid JSON (${error.message}).`)
  }
}

/** The range [manifest], a package.json or null, declares Prettier in, or undefined. */
const prettierRange = (manifest) => [manifest?.devDependencies?.prettier, manifest?.dependencies?.prettier].find((range) => typeof range === 'string')

/**
 * The lowest Prettier major [range] can resolve to: the first number in it, as in `3.6.2`, `^3`,
 * `~3.1` or `>=3.0.0`. A range naming no number, such as `latest` or `*`, resolves to the newest, so
 * it counts as current.
 */
const prettierMajor = (range) => Number(/\d+/.exec(range)?.[0] ?? Infinity)

/** A gitignore-style [glob], as a regex source matching a path in full. */
const globSource = (glob) =>
  glob
    .split(/(\*\*\/|\/\*\*$|\*\*|\*|\?)/)
    .map((part) => ({ '**/': '(?:.*/)?', '/**': '/.*', '**': '.*', '*': '[^/]*', '?': '[^/]' })[part] ?? escapeRegex(part))
    .join('')

/**
 * Whether [text], an ignore file in .gitignore's syntax, as Prettier reads .prettierignore
 * (https://prettier.io/docs/ignore), ignores [path], from the file's folder. Each folder above the
 * path, then the path itself, is judged by the last line matching it, a `!` line un-ignoring and a
 * line ending in `/` matching a folder only. A folder found ignored ignores everything under it,
 * whatever a later `!` line says, as "it is not possible to re-include a file if a parent directory
 * of that file is excluded" (https://git-scm.com/docs/gitignore#_pattern_format).
 */
export function ignoresPath(text, path) {
  const rules = text.split(/\r?\n/).flatMap((raw) => {
    let line = raw.replace(/(?<!\\)\s+$/, '')
    if (!line || line.startsWith('#')) return []
    const negated = line.startsWith('!')
    line = (negated ? line.slice(1) : line).replace(/^\\/, '')
    const folder = line.endsWith('/')
    if (folder) line = line.slice(0, -1)
    const anchored = line.includes('/')
    return [{ negated, folder, pattern: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${globSource(line.replace(/^\//, ''))}$`) }]
  })
  const parts = path.split('/')
  return parts.some((_, at) => {
    const prefix = parts.slice(0, at + 1).join('/')
    const isFolder = at < parts.length - 1
    const last = rules.findLast(({ folder, pattern }) => (isFolder || !folder) && pattern.test(prefix))
    return Boolean(last && !last.negated)
  })
}

/**
 * For the root at [root] from the project's top, read by [read], whether Prettier would reformat the
 * file [path] of it, or of the root in [dir], a folder from it such as `../frontend/`: that root or a
 * package.json above it in the project declares Prettier, and no .prettierignore there leaves the file out.
 */
export const reformatsIn = (read, root) => (path, dir = '') => {
  const parts = posix.join(root, dir).split('/').filter((part) => part && part !== '.')
  // Each folder from the file's root up to the project's top, as [read] names it, with the file's path from there.
  const folders = parts.reduceRight((above, name) => [...above, { at: `${above.at(-1).at}../`, path: `${name}/${above.at(-1).path}` }], [{ at: dir, path }])
  return folders.some(({ at }) => prettierRange(manifestIn(read, at))) && !folders.some((folder) => ignoresPath(read(`${folder.at}.prettierignore`) ?? '', folder.path))
}

/** Whether [groups], a root's format rules, run Prettier on Markdown or YAML, which the workflow's files are. */
const formatsWorkflowFiles = (groups) =>
  groups.some(({ files, run }) => ['a.md', 'a.yml', 'a.yaml'].some((file) => files.some((glob) => matchesGlob(file, glob))) && run.some((command) => command.some((word) => posix.basename(word) === 'prettier')))

/**
 * The step by hand for a root at the project's top that [read] reads, whose format rules, [groups],
 * run Prettier on Markdown or YAML, while its ignores leave out some of the [WORKFLOW_FILES]: there
 * the format-on-edit hook's Prettier reaches CLAUDE.md, the CI workflows and .claude/, and reformats
 * setup's CLAUDE.md block (it pads the markers with blank lines, and rewraps the lines under
 * `proseWrap: "always"`) into drift that `--check` reports. Prettier 3 reads ./.gitignore and
 * ./.prettierignore from the folder it runs in (https://prettier.io/docs/cli#--ignore-path); Prettier 2
 * read .prettierignore alone
 * (https://prettier.io/blog/2023/07/05/3.0.0#ignore-gitignored-files-by-default-14731-by-fisker), so
 * .gitignore counts only on a Prettier range that can't resolve below 3. Either file ignoring a path is
 * enough, and a `!` line in one doesn't re-include what the other ignores, as Prettier 3.10.1 shows. In
 * a project sitting in a folder of its repo, [inRepoFolder], setup writes the CI workflows at the
 * repo's top, out of the root's Prettier, so that line isn't asked for.
 */
export function workflowIgnoreSteps(read, groups, inRepoFolder) {
  const range = formatsWorkflowFiles(groups) && prettierRange(manifestIn(read, ''))
  if (!range) return []
  const files = [...(prettierMajor(range) >= 3 ? ['.gitignore'] : []), '.prettierignore'].map((file) => read(file) ?? '')
  const ignored = (path) => files.some((text) => ignoresPath(text, path))
  const asked = inRepoFolder ? WORKFLOW_FILES.filter((line) => !line.startsWith('.github/')) : WORKFLOW_FILES
  const missing = asked.filter((line) => !WORKFLOW_FILE_PATHS[line].every(ignored))
  if (!missing.length) return []
  return [
    {
      path: '.prettierignore',
      todo: `leaves out ${missing.join(', ')}, which setup keeps as it writes them: add ${missing.length === 1 ? 'it' : 'them, each a line'}, so the format-on-edit hook's Prettier never reformats setup's CLAUDE.md block, its CI workflows or what it keeps under .claude/ into drift that /core:setup --check reports.`,
    },
  ]
}
