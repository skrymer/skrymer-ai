/**
 * Which red logs the red-proof recorder wrote. It lists each red it records, by the log's hash, in
 * `recorded.sha256` beside the logs, in sha256sum's format, and the pack lint takes only a listed log:
 * one written by hand can end `red: <test>` too, and nothing shows what ran for it.
 */

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const listBeside = (log) => join(dirname(log), 'recorded.sha256')
const hashOf = (log) => createHash('sha256').update(readFileSync(log)).digest('hex')

/** Lists the red at [log], once it is whole. */
export const recordRed = (log) => appendFileSync(listBeside(log), `${hashOf(log)}  ${basename(log)}\n`)

/** Whether the red-proof recorder wrote [log] as it stands. */
export function isRecorded(log) {
  const list = listBeside(log)
  return existsSync(list) && readFileSync(list, 'utf8').split('\n').includes(`${hashOf(log)}  ${basename(log)}`)
}
