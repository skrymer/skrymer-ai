/**
 * Whether a blind arbiter stayed in the export it was briefed with (#390). Its brief names a tree,
 * `arbiter-tree.mjs`'s export of the commit both positions were judged on, and anything past that
 * commit (a later commit, the sign-off folder, the resolutions pack, the checkout as it now
 * stands) can tell it which position the branch went on to take.
 *
 * A call breaches when it:
 * - runs git: the export has no history, so a git command can only reach the repo's;
 * - runs a Bash command whose working directory isn't in the tree. A subagent's working directory
 *   is reset to the session's own before each Bash call, so only a `cd` earlier in the same call
 *   moves it;
 * - names a path outside the tree in a Bash command: an absolute path whose top directory exists
 *   on this machine and isn't a system directory (so neither a pattern such as `/api/v1` nor
 *   `/usr/bin/env` is taken for one), a home path, or a relative path climbing out with `..`;
 * - reads with Read, or searches with Grep or Glob, outside the tree, with no path (which
 *   searches the session's own directory), or with a pattern or glob climbing out with `..`.
 *   A Read of a tool result Claude Code saved for the arbiter's own call is its own output, and
 *   passes.
 *
 * Commands are split by shell.mjs, as the Bash guards split them, so a string a shell runs
 * (`bash -c '…'`) is read as commands too. That is enough for the commands a judge writes, not for
 * one written to slip past it.
 */

import { existsSync } from 'node:fs'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { commandsOf } from './shell.mjs'

/** What a tree's brief line looks like: `Tree: <dir>, a plain export of commit <sha>, with no history.` */
const TREE_LINE = /^Tree: (\/.*?), a plain export of commit ([0-9a-f]{40}), with no history\./m

/** The prefix of the directory `arbiter-tree.mjs` exports [commit] into. */
export const treePrefix = (commit) => `skrymer-ai-arbiter-${commit.slice(0, 12)}-`

/** The tree and commit the blind arbiter [brief] names, or null when it names none. */
export function treeOf(brief) {
  const match = TREE_LINE.exec(brief)
  return match ? { tree: resolve(match[1]), commit: match[2] } : null
}

/**
 * Why [tree] is no plain export of [commit] for the repo at [top] with git dir [common], or null:
 * the repo or its git dir lies in it or holds it, it holds a git dir, or it isn't the directory
 * `arbiter-tree.mjs` exports that commit into.
 */
export function notAnExport(tree, commit, { top, common }) {
  if ([top, common].some((dir) => within(dir, tree) || within(tree, dir)) || existsSync(join(tree, '.git'))) return 'which is the repo or holds a git dir'
  if (!basename(tree).startsWith(treePrefix(commit))) return 'which arbiter-tree.mjs did not export from that commit'
  return null
}

/**
 * Each of the tool calls [uses] that reached past [tree], as `{ use, why }`, in call order, a call
 * breaching more than one way once per way.
 */
export function breaches(uses, tree) {
  const out = []
  for (const use of uses) {
    const input = use.input ?? {}
    const add = (why) => out.some((each) => each.use === use && each.why === why) || out.push({ use, why })
    if (use.name === 'Read') {
      if (!inTree(input.file_path, tree) && !savedResult(input.file_path)) add('outside its tree')
    } else if (use.name === 'Grep' || use.name === 'Glob') {
      if (typeof input.path !== 'string' || !input.path) add('searched no path in its tree, so the session’s own directory')
      else if (!inTree(input.path, tree)) add('outside its tree')
      for (const pattern of [use.name === 'Glob' && input.pattern, input.glob].filter((each) => typeof each === 'string')) {
        if ((isAbsolute(pattern) && !inTree(pattern, tree)) || climbs(pattern)) add(`searched ${pattern}, outside its tree`)
      }
    } else if (use.name === 'Bash') {
      let cwd = null
      for (const { text, code } of commandsOf(String(input.command ?? ''))) {
        const words = wordsOf(text)
        if (!words.length) continue
        if (words[0] === 'cd') cwd = words[1] === undefined || words[1] === '-' ? null : isAbsolute(words[1]) ? resolve(words[1]) : cwd && resolve(cwd, words[1])
        else {
          if (runsGit(code)) add('ran git, which reaches the history past that commit')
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

/** The words that run the command after them, and the shells that run a string. */
const WRAPPERS = ['env', 'command', 'exec', 'xargs', 'time', 'timeout', 'nice', 'nohup', 'sudo', 'stdbuf', 'eval', 'sh', 'bash', 'zsh', 'dash', 'ksh']

/** Whether a command's [code], quotes blanked, runs git, directly or through a wrapper. */
function runsGit(code) {
  for (const word of code.trim().split(/\s+/).map((each) => each.replace(/^[('"`]+|['"`)]+$/g, ''))) {
    if (!word || /^[A-Za-z_]\w*=/.test(word) || word.startsWith('-') || /^\d+[smhd]?$/.test(word)) continue
    if (word === 'git' || word.endsWith('/git')) return true
    if (!WRAPPERS.includes(word)) return false
  }
  return false
}

/** The directories that hold the system, never a repo, a pack or a session's files. */
const SYSTEM = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc', '/opt', '/proc', '/sys', '/System', '/Library', '/Applications', '/private/etc']

/** The path a Bash [word] names, resolved from [cwd], when it can name one outside a tree; null otherwise. */
function pathOf(word, cwd) {
  if (word === '~' || word.startsWith('~/')) return word
  if (isAbsolute(word)) {
    const path = resolve(word)
    if (path.startsWith('/dev/') || SYSTEM.some((dir) => within(path, dir))) return null
    return existsSync(`/${path.split(sep)[1]}`) ? path : null
  }
  if (climbs(word)) return cwd ? resolve(cwd, word) : word
  return null
}

/** Whether a relative [path] or pattern has a `..` segment. */
const climbs = (path) => path.split('/').includes('..')

/** Whether [path] is a tool result Claude Code saved under a session's directory for the agent to read. */
const savedResult = (path) => typeof path === 'string' && isAbsolute(path) && !climbs(path) && /\/projects\/[^/]+\/[^/]+\/(?:subagents\/[^/]+\/)?tool-results\/[^/]+$/.test(path)

/** Whether [path] is the absolute [tree] or lies in it. */
const inTree = (path, tree) => typeof path === 'string' && isAbsolute(path) && within(resolve(path), tree)

const within = (path, dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`)

/** The words of one command's [text], quotes removed, a redirection's operator left out but not its file. */
function wordsOf(text) {
  const words = []
  let word = null
  let quote = null
  const end = () => {
    if (word !== null) words.push(word)
    word = null
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"' && i + 1 < text.length) word += text[++i]
      else word += char
    } else if (char === '"' || char === "'") {
      quote = char
      word ??= ''
    } else if (char === '\\' && i + 1 < text.length) word = (word ?? '') + text[++i]
    else if (char === '>' || char === '<') {
      if (/^\d+$/.test(word ?? '')) word = null
      end()
      // A duplication such as `2>&1` names a descriptor, not a file.
      if (text[i + 1] === '&') for (i++; /[\d-]/.test(text[i + 1] ?? ''); i++);
    } else if (/[\s&]/.test(char)) end()
    else word = (word ?? '') + char
  }
  end()
  return words
}
