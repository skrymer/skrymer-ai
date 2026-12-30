/**
 * A journal for the tests, so none reads this computer's own: a command to name in `SKRYMER_AI_JOURNAL`.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './temp-dir.mjs'

/**
 * A stand-in for journalctl over [lines], each `[time, message, boot]` in time order, answering `--since @<seconds>`, `-g`
 * and, as journalctl does with `-k` or `-b`, the last boot alone. It logs the arguments of each call to `<stub>.log`. With
 * no lines given its journal begins in 1970 and holds no sleep.
 */
export function fakeJournal(lines = [['1970-01-01T00:00:00Z', 'Linux version 6.17.0', 'b0']]) {
  const stub = join(tempDir('journal-'), 'journal.mjs')
  writeFileSync(
    stub,
    `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(`${stub}.log`)}, JSON.stringify(args) + '\\n')
const lines = ${JSON.stringify(lines)}
const since = Number(args.find((arg) => arg.startsWith('--since=@'))?.slice(9) ?? 0) * 1000
const pattern = new RegExp(args.includes('-g') ? args[args.indexOf('-g') + 1] : '')
const last = args.some((arg) => arg === '-k' || arg.startsWith('-b')) ? lines.at(-1)[2] : null
const shown = lines.filter(([time, message, boot]) => Date.parse(time) >= since && pattern.test(message) && (!last || boot === last))
for (const [time, message, boot] of shown) console.log(JSON.stringify({ __REALTIME_TIMESTAMP: String(Date.parse(time) * 1000), _BOOT_ID: boot, MESSAGE: message }))
process.exitCode = shown.length ? 0 : 1
`
  )
  return `node ${stub}`
}
