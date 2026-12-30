/**
 * When the computer was asleep, from the system's own log. A transcript can't show it: a call that ran through a sleep
 * ends as any other. On Linux the kernel writes a line to the journal as it goes to sleep and one as it wakes. Elsewhere
 * nothing is read, and sleep is unknown. `SKRYMER_AI_JOURNAL` names another command to run in place of journalctl.
 */

import { spawnSync } from 'node:child_process'
import { iso } from './activity.mjs'

/** The kernel's lines as a sleep begins and ends, an older kernel's without the state in brackets, and its first line of a boot. */
const LINES = '^(PM: (suspend|hibernation: hibernation) (entry|exit)|Linux version )'

/**
 * The spans the computer was asleep from [since] on, in ms, and a `note` on what of it isn't known, or null. A sleep it
 * never woke from, as when the battery ran out, ends as the next boot begins.
 */
export function sleepsSince(since) {
  const args = [...(process.env.SKRYMER_AI_JOURNAL ?? 'journalctl').split(/\s+/).filter(Boolean), '-q', '--no-pager', '-o', 'json', '--output-fields=MESSAGE', '_TRANSPORT=kernel']
  // A user who may not read the system's journal is shown no kernel line, and no error.
  const [first] = linesOf(spawnSync('sh', ['-c', '"$@" | head -n 1', 'sh', ...args], { encoding: 'utf8' }))
  const found = first && spawnSync(args[0], [...args.slice(1), `--since=@${Math.floor(since / 1000)}`, '-g', LINES], { encoding: 'utf8', maxBuffer: Infinity })
  // A search that finds nothing fails too, but without an error.
  if (!found || found.error || (found.status !== 0 && found.stderr)) return { spans: [], note: "sleep: unknown, since the system's log can't be read here, so any time the computer was asleep during a call or a response counts as active" }
  const spans = []
  let asleep = null
  for (const { at, boot, message } of linesOf(found)) {
    if (asleep && (boot !== asleep.boot || message.endsWith(' exit'))) {
      spans.push([asleep.at, at])
      asleep = null
    }
    if (message.includes(' entry')) asleep = { at, boot }
  }
  return { spans, note: first.at > since ? `sleep: unknown up to ${iso(first.at)}, where the system's log begins, so any before it during a call or a response counts as active` : null }
}

const linesOf = ({ stdout }) =>
  (stdout ?? '')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .map(({ __REALTIME_TIMESTAMP: at, _BOOT_ID: boot, MESSAGE: message }) => ({ at: Number(at) / 1000, boot, message: String(message) }))
