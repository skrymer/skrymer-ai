/** Shell quoting for the lines setup bakes into the hook, the CI workflow and the justfile. */

/** [word] as the shell reads it back: bare when it is safe, else single-quoted. */
export const sh = (word) => (/^[\w./=:@%+,-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`)

/** [command], a list of words, as one shell line. */
export const words = (command) => command.map(sh).join(' ')
