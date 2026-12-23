#!/usr/bin/env node
/**
 * Stops a test or eval run that would run out of room halfway, where each test fails for a reason
 * of its own and none says that the disk is full. `/tmp` is often a RAM disk, and it runs out of
 * files before it runs out of bytes.
 *
 *   node scripts/free-space.mjs <dir> <MB> <files>    exits 1, saying what is short, when <dir>'s disk has less
 */

import { existsSync, statfsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** What is short on the disk [dir] is on for [megabytes] and [files], or null when it has both. */
export function shortOf(dir, { megabytes, files }, stat) {
  if (!stat && !existsSync(dir)) return `${dir} doesn't exist, so there is no telling what room it has.`
  stat ??= statfsSync(dir)
  const free = Math.floor((stat.bavail * stat.bsize) / 2 ** 20)
  const short = [
    ...(free < megabytes ? [`${free} MB free, and it takes ${megabytes}`] : []),
    // A file system with no fixed number of files, such as btrfs, says it has 0 of 0.
    ...(stat.files > 0 && stat.ffree < files ? [`room for ${stat.ffree} more files, and it takes ${files}`] : []),
  ]
  return short.length ? `${dir} has ${short.join('; ')}. Remove what you no longer need there (\`du -xh --max-depth 2 ${dir} | sort -h | tail\`, with --inodes for the files), or wait for another run to end.` : null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, megabytes, files] = process.argv.slice(2)
  if (![megabytes, files].every((each) => /^\d+(?:e\d+)?$/.test(each ?? ''))) {
    console.error('usage: node scripts/free-space.mjs <dir> <MB> <files>')
    process.exit(1)
  }
  const short = shortOf(dir, { megabytes: Number(megabytes), files: Number(files) })
  if (short) {
    console.error(short)
    process.exitCode = 1
  }
}
