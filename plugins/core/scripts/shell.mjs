/**
 * Reads a Bash command the way the Bash guards need it: as the commands it runs. Each line is
 * split on its separators outside quotes. A heredoc's body is left out, since it is text the
 * command reads, unless a shell reads it as a script. Each command is `{ text, code }`: `text`
 * as written, and `code` the same text with the inside of each quoted string blanked, so a
 * guard reads operators and command words from `code` and paths from `text` at the same index.
 * A string a shell runs (`sh -c '…'`, `eval '…'`) stays in `code`, since it is a command.
 *
 * A quote never runs past the end of its line, so an unclosed one cannot hide a later line.
 */

const SHELLS = String.raw`(?:sh|bash|zsh|dash|ksh)`
/** Text before a quote that makes the quoted string a script a shell runs. */
const RUNS_STRING = new RegExp(String.raw`(?:\b${SHELLS}(?:\s+-\w+)*\s+-\w*c\w*|\beval)\s*$`)
/** A command whose first word is a shell, reading a heredoc as its script. */
const READS_SCRIPT = new RegExp(String.raw`^\s*(?:\w+=\S*\s+)*${SHELLS}\b(?!.*\s-\w*c)`)
/** The separators between commands: `;`, `&&`, `||`, and with [pipes] a `|` that isn't `>|`. */
const SEPARATORS = /;|&&|\|\|/g
const SEPARATORS_AND_PIPES = /;|&&|\|\||(?<!>)\|/g

/**
 * The commands [command] runs, as `{ text, code }`, split on `;`, `&&`, `||` and newlines, and on
 * pipes too unless [pipes] is false.
 */
export function commandsOf(command, { pipes = true } = {}) {
  const separators = pipes ? SEPARATORS_AND_PIPES : SEPARATORS
  return scriptLines(command.split('\n')).flatMap(({ text, code }) => {
    const commands = []
    let start = 0
    for (const match of code.matchAll(separators)) {
      commands.push({ text: text.slice(start, match.index), code: code.slice(start, match.index) })
      start = match.index + match[0].length
    }
    return [...commands, { text: text.slice(start), code: code.slice(start) }]
  })
}

/** The [lines] a shell runs as `{ text, code }`, each heredoc body left out unless a shell reads it. */
function scriptLines(lines) {
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const { code, heredocs } = scan(lines[i])
    out.push({ text: lines[i], code })
    for (const { delimiter, tabs, script } of heredocs) {
      const body = []
      while (++i < lines.length && (tabs ? lines[i].replace(/^\t+/, '') : lines[i]) !== delimiter) body.push(lines[i])
      if (script) out.push(...scriptLines(body))
    }
  }
  return out
}

/**
 * One [line] with the inside of its quoted strings blanked, and each heredoc it opens:
 * its delimiter, whether `<<-` strips leading tabs, and whether a shell reads it as a script.
 */
function scan(line) {
  let code = ''
  const heredocs = []
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '\\') {
      code += line.slice(i, i + 2)
      i++
    } else if (char === "'" || char === '"') {
      const end = closing(line, i)
      const inside = line.slice(i + 1, end)
      const keep = RUNS_STRING.test(code)
      code += char + (keep ? inside : ' '.repeat(inside.length)) + (end < line.length ? char : '')
      i = end
    } else if (line.startsWith('<<', i) && line[i + 2] !== '<' && line[i - 1] !== '<') {
      const opener = /^<<(-?)\s*(['"]?)([\w.-]+)\2/.exec(line.slice(i))
      if (!opener) {
        code += char
        continue
      }
      const before = code.split(/;|&&|\|\||\|/).at(-1)
      heredocs.push({ delimiter: opener[3], tabs: opener[1] === '-', script: READS_SCRIPT.test(before) })
      code += opener[0]
      i += opener[0].length - 1
    } else code += char
  }
  return { code, heredocs }
}

/** The index of the quote closing the one at [start] in [line], or the line's length when it isn't closed. */
function closing(line, start) {
  const quote = line[start]
  for (let i = start + 1; i < line.length; i++) {
    if (quote === '"' && line[i] === '\\') i++
    else if (line[i] === quote) return i
  }
  return line.length
}
