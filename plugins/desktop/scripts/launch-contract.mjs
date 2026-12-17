/**
 * The launch contract the desktop verify engine starts the app through (skrymer-ai ADR 0041), as
 * setup's step by hand and verify's STOP both name it: one source for its path, the installed
 * pack's starter and the copy that adds it to a shell created before it.
 */

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The contract, from the shell's root. */
export const LAUNCH = 'scripts/launch.ts'

/** The installed pack's starter contract, which an existing shell copies. */
export const STARTER_LAUNCH = join(dirname(fileURLToPath(import.meta.url)), '..', 'create', LAUNCH)

/**
 * [text] as one word to bash and fish alike: single-quoted, each quote and backslash closed out and
 * escaped between quotes, since fish reads `\'` and `\\` inside single quotes and bash reads neither.
 */
export const shellQuote = (text) => `'${text.replace(/[\\']/g, (char) => `'\\${char}'`)}'`

/** The copy of the starter contract to [target], a path from where it runs, each path quoted. */
export const copyCommand = (target) => `cp ${shellQuote(STARTER_LAUNCH)} ${shellQuote(target)}`
