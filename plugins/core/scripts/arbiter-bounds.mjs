/**
 * Whether a blind arbiter stayed in the export it was briefed with (#390). Its brief names a tree,
 * `arbiter-tree.mjs`'s export of the commit both positions were judged on, and anything past that
 * commit (a later commit, the sign-off folder, the resolutions pack, the checkout as it now
 * stands) can tell it which position the branch went on to take.
 *
 * A call breaches when it:
 * - runs git: the export has no history, so a git command can only reach the repo's;
 * - runs a Bash command whose working directory isn't in the tree. The directory carries over
 *   from one Bash call to the next, as Claude Code's does, and starts outside it;
 * - names a path outside the tree in a Bash command: an absolute path whose top directory exists
 *   on this machine (so a pattern such as `/api/v1` is not taken for one), a home path, or a
 *   relative path climbing out with `..`;
 * - reads with Read, or searches with Grep or Glob, outside the tree, or with no path, which
 *   searches the session's own directory.
 *
 * A command's words are split as a shell would split them only roughly: quotes group, and `&&`,
 * `||`, `;`, `|`, `&`, redirections and newlines separate. That is enough for the commands a judge
 * writes, not for one written to slip past it.
 */

import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'

/** What a tree's brief line looks like: `Tree: <dir>, a plain export of commit <sha>, with no history.` */
const TREE_LINE = /^Tree: (\/.*?), a plain export of commit ([0-9a-f]{40}), with no history\./m

/** The tree and commit the blind arbiter [brief] names, or null when it names none. */
export function treeOf(brief) {
  const match = TREE_LINE.exec(brief)
  return match ? { tree: resolve(match[1]), commit: match[2] } : null
}

/** Whether [tree] is no plain export: the repo at [top] or its git dir [common] lies in it, it lies in either, or it holds a git dir. */
export function notAnExport(tree, { top, common }) {
  return [top, common].some((dir) => within(dir, tree) || within(tree, dir)) || existsSync(join(tree, '.git'))
}

/**
 * Each of the tool calls [uses] that reached past [tree], as `{ use, why }`, in call order, a call
 * breaching more than one way once per way.
 */
export function breaches(uses, tree) {
  const out = []
  let cwd = null
  for (const use of uses) {
    const input = use.input ?? {}
    const add = (why) => out.some((each) => each.use === use && each.why === why) || out.push({ use, why })
    if (use.name === 'Read') {
      if (!inTree(input.file_path, tree)) add('outside its tree')
    } else if (use.name === 'Grep' || use.name === 'Glob') {
      if (typeof input.path !== 'string' || !input.path) add('searched no path in its tree, so the session’s own directory')
      else if (!inTree(input.path, tree)) add('outside its tree')
      if (use.name === 'Glob' && typeof input.pattern === 'string' && isAbsolute(input.pattern) && !inTree(input.pattern, tree)) add('outside its tree')
    } else if (use.name === 'Bash') {
      for (const words of segments(String(input.command ?? ''))) {
        const [command, ...args] = words
        if (command === 'cd') cwd = args[0] === undefined || args[0] === '-' ? null : isAbsolute(args[0]) ? resolve(args[0]) : cwd && resolve(cwd, args[0])
        else {
          if (runsGit(words)) add('ran git, which reaches the history past that commit')
          if (!inTree(cwd, tree)) add('ran outside its tree')
        }
        for (const word of words.flatMap((each) => [each, ...(/^--?[\w-]+=(.+)$/.exec(each)?.slice(1) ?? [])])) {
          const path = pathOf(word, cwd)
          if (path && !inTree(path, tree)) add(`named ${word}, outside its tree`)
        }
      }
    }
  }
  return out
}

/** The commands that run the command after them. */
const WRAPPERS = ['env', 'command', 'exec', 'xargs', 'time', 'nice', 'nohup', 'sudo']

/** Whether a command's [words] run git, directly or through a wrapper. */
function runsGit(words) {
  for (const word of words) {
    if (/^[A-Za-z_]\w*=/.test(word) || word.startsWith('-')) continue
    if (word === 'git' || word.endsWith('/git')) return true
    if (!WRAPPERS.includes(word)) return false
  }
  return false
}

/** The path a Bash [word] names, resolved from [cwd], when it can name one outside a tree; null otherwise. */
function pathOf(word, cwd) {
  if (word === '~' || word.startsWith('~/')) return word
  if (isAbsolute(word)) {
    const path = resolve(word)
    if (['/dev/null', '/dev/stdin', '/dev/stdout', '/dev/stderr'].includes(path)) return null
    return existsSync(`/${path.split(sep)[1]}`) ? path : null
  }
  if (word.split('/').includes('..')) return cwd ? resolve(cwd, word) : word
  return null
}

/** Whether [path] is the absolute [tree] or lies in it. */
const inTree = (path, tree) => typeof path === 'string' && isAbsolute(path) && within(resolve(path), tree)

const within = (path, dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`)

/** The commands of a Bash [command], each as its words, quotes removed. */
function segments(command) {
  const out = []
  let words = []
  let word = null
  let quote = null
  const endWord = () => {
    if (word !== null) words.push(word)
    word = null
  }
  const endSegment = () => {
    endWord()
    if (words.length) out.push(words)
    words = []
  }
  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    if (quote) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"' && i + 1 < command.length) word += command[++i]
      else word += char
    } else if (char === '"' || char === "'") {
      quote = char
      word ??= ''
    } else if (char === '\\' && i + 1 < command.length) word = (word ?? '') + command[++i]
    else if (';&|\n'.includes(char)) endSegment()
    else if (char === '>' || char === '<') {
      if (/^\d+$/.test(word ?? '')) word = null
      endWord()
      // A duplication such as `2>&1` names a descriptor, not a file or a background command.
      if (command[i + 1] === '&') for (i++; /[\d-]/.test(command[i + 1] ?? ''); i++);
    } else if (/\s/.test(char)) endWord()
    else word = (word ?? '') + char
  }
  endSegment()
  return out
}
