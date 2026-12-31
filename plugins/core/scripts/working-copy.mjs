/**
 * Where the workflow's working copies go: a proof's copy, a judge's scratch copy, an arbiter's tree and
 * a break-it tester's inputs. A copy grows by what is built in it, and `/tmp` is often held in memory, so
 * a copy goes to `/var/tmp`, which is on disk (https://systemd.io/TEMPORARY_DIRECTORIES/). `TMPDIR` wins when it is
 * set, since a sandboxed command may write there and not in `/var/tmp`.
 */

import { lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** The folder on disk. Only a test names another, so it never writes to the real one. */
const onDisk = () => resolve(process.env.SKRYMER_AI_VAR_TMP || '/var/tmp')

const PROOF = 'red-proof-'
const DAY_MS = 24 * 60 * 60 * 1000

/** A new folder for a working copy, named [prefix] plus a random ending: in `TMPDIR` when set, else on disk, else, where that can't be written, in the system's temp folder. */
export function workingCopy(prefix) {
  if (!process.env.TMPDIR) {
    try {
      return mkdtempSync(join(onDisk(), prefix))
    } catch {
      // Missing, or not for this user to write.
    }
  }
  return mkdtempSync(join(tmpdir(), prefix))
}

/** A new folder for a proof's copy. The proofs' old copies on disk go first, when that is where it is made. */
export function proofCopy() {
  if (!process.env.TMPDIR || resolve(process.env.TMPDIR) === onDisk()) removeOldProofs(onDisk())
  return workingCopy(PROOF)
}

/**
 * Removes from [dir] each proof's copy a killed run left: a folder, no link to one, that is named and private to its
 * user as mkdtemp makes it, that [uid] owns, and that was last changed over a day ago, longer than any proof runs.
 * A link in a copy goes, and what it leads to stays. The other scripts' copies are never removed by age, since later
 * steps read them.
 */
export function removeOldProofs(dir, { uid = process.getuid() } = {}) {
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    // No such folder, so no copies.
  }
  for (const name of names.filter((each) => each.startsWith(PROOF) && /^[A-Za-z0-9]{6}$/.test(each.slice(PROOF.length)))) {
    const copy = join(dir, name)
    try {
      const stat = lstatSync(copy)
      if (stat.isDirectory() && stat.uid === uid && (stat.mode & 0o777) === 0o700 && Date.now() - stat.mtimeMs > DAY_MS) rmSync(copy, { recursive: true, force: true })
    } catch {
      // Another run took it first, or it holds what can't be removed. Neither stops the proof.
    }
  }
}
