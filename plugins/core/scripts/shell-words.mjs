/**
 * Reads a shell script as the simple commands it runs, for a guard that has to know what a command
 * does and where: quotes, comments, heredocs, redirects, subshells and command substitutions are
 * read as the shell reads them. `shell.mjs` splits a command for the guards that only look for a
 * path or an operator in it.
 *
 * A script is a list of steps in order, each `{ words, inner }`, a simple command with the scripts its
 * substitutions run first, or `{ subshell }`, a script of its own. A word is `{ value, known }`: its
 * text with the quotes taken off, and whether that is all of it, or the shell fills in a variable, a
 * substitution or a glob.
 */

const SHELL = /^(?:.*\/)?(?:sh|bash|zsh|dash|ksh)$/

/** The steps of [text]. */
export const stepsOf = (text) => new Reader(text).script()

/** Whether [word] names a shell. */
export const isShell = (word) => word !== undefined && word.known && SHELL.test(word.value)

class Reader {
  constructor(text) {
    this.text = text
    this.at = 0
    this.heredocs = []
    // Whether the script being read is itself in backticks, which the next one closes.
    this.ticked = false
  }

  /** The steps up to an unmatched `)`, or [end], or the end of the text. */
  script(end = ')') {
    const steps = []
    let step = { words: [], inner: [] }
    const close = () => {
      if (step.words.length || step.inner.length) steps.push(step)
      step = { words: [], inner: [] }
    }
    while (this.at < this.text.length) {
      const char = this.text[this.at]
      if (char === end || (char === '`' && this.ticked)) break
      if (/[ \t\r]/.test(char)) this.at++
      else if (this.text.startsWith('\\\n', this.at)) this.at += 2
      else if (char === '#') this.at = this.next('\n')
      else if (char === '\n') {
        this.at++
        // The bodies follow the line that opens them, whose command may go on after a `|` or end here.
        const bodies = this.heredocs.splice(0).map((heredoc) => ({ heredoc, body: this.body(heredoc) }))
        close()
        for (const { heredoc, body } of bodies) if (isShell(heredoc.step.words[0])) steps.push({ subshell: stepsOf(body) })
      } else if (/[;&|]/.test(char)) {
        this.at++
        close()
      } else if (char === '(') {
        this.at++
        close()
        steps.push({ subshell: this.script() })
        if (this.text[this.at] === ')') this.at++
      } else if (char === '<' || char === '>') this.redirect(step)
      else if (char === ')') this.at++
      else {
        const word = this.word(step.inner)
        // `2>file`: the number is the redirect's.
        if (/^\d+$/.test(word.value) && /[<>]/.test(this.text[this.at] ?? '')) this.redirect(step)
        else step.words.push(word)
      }
    }
    close()
    return steps
  }

  /** Passes a redirect and its target, noting a heredoc for the end of its line. */
  redirect(step) {
    const operator = /^(?:<<<|<<-?|<>|>>|>\||>&|<&|<|>)/.exec(this.text.slice(this.at))[0]
    this.at += operator.length
    while (/[ \t]/.test(this.text[this.at] ?? '')) this.at++
    if (this.text[this.at] === '(') {
      this.at++
      step.inner.push(this.script())
      if (this.text[this.at] === ')') this.at++
      return
    }
    const target = this.word(step.inner)
    if (/^<<-?$/.test(operator)) this.heredocs.push({ step, delimiter: target.value, tabs: operator === '<<-' })
  }

  /** The lines up to the heredoc's delimiter, which are passed. */
  body({ delimiter, tabs }) {
    const lines = []
    while (this.at < this.text.length) {
      const end = this.next('\n')
      const line = this.text.slice(this.at, end)
      this.at = Math.min(end + 1, this.text.length)
      if ((tabs ? line.replace(/^\t+/, '') : line) === delimiter) break
      lines.push(line)
    }
    return lines.join('\n')
  }

  /** The word at the cursor, its substitutions' scripts added to [inner]. */
  word(inner) {
    const word = { value: '', known: true }
    let quoted = false
    while (this.at < this.text.length) {
      const char = this.text[this.at]
      if (char === '\\') {
        if (this.text[this.at + 1] !== '\n') word.value += this.text[this.at + 1] ?? ''
        this.at += 2
      } else if (char === "'" && !quoted) {
        const end = this.next("'", this.at + 1)
        word.value += this.text.slice(this.at + 1, end)
        this.at = end + 1
      } else if (char === '"') {
        quoted = !quoted
        this.at++
      } else if (char === '`' && this.ticked) break
      else if (this.text.startsWith('$(', this.at) || char === '`') {
        word.known = false
        this.at += char === '`' ? 1 : 2
        const outer = this.ticked
        this.ticked = char === '`'
        inner.push(this.script(char === '`' ? '`' : ')'))
        this.ticked = outer
        this.at++
      } else if (!quoted && /[\s;&|()<>`]/.test(char)) break
      else {
        if (char === '$' || (!quoted && /[*?[]/.test(char))) word.known = false
        word.value += char
        this.at++
      }
    }
    return word
  }

  /** Where [char] is next, from [from], or the end of the text. */
  next(char, from = this.at) {
    const at = this.text.indexOf(char, from)
    return at < 0 ? this.text.length : at
  }
}
