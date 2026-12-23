import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runScript } from '../plugins/core/scripts/git-fixture.mjs'
import { shortOf } from './free-space.mjs'

const disk = (fields) => ({ bsize: 4096, bavail: 100 * 256, files: 1000, ffree: 500, ...fields })

test('a disk with room for the run is short of nothing, one that doesn’t count files included', () => {
  // Given a disk with exactly what is asked, and one with no fixed number of files
  // When each is asked for 100 MB and 500 files
  // Then neither is short
  assert.equal(shortOf('/t', { megabytes: 100, files: 500 }, disk()), null)
  assert.equal(shortOf('/t', { megabytes: 100, files: 500 }, disk({ files: 0, ffree: 0 })), null)
})

test('a disk short of bytes or of files says which, and how to find what fills it', () => {
  // Given disks one MB and one file short
  // When each is asked for 100 MB and 500 files
  // Then each says what it lacks
  assert.match(shortOf('/t', { megabytes: 100, files: 500 }, disk({ bavail: 99 * 256 })), /^\/t has 99 MB free, and it takes 100\. Remove what you no longer need there \(`du -xh/)
  assert.match(shortOf('/t', { megabytes: 100, files: 500 }, disk({ ffree: 499 })), /^\/t has room for 499 more files, and it takes 500\./)
})

test('the script exits 1 where the disk is short, and 0 where it isn’t', () => {
  // Given more megabytes than any disk has, and none
  // When the script is asked for each
  const [short, enough] = ['1e12', '0'].map((megabytes) => runScript(join(import.meta.dirname, 'free-space.mjs'), tmpdir(), [tmpdir(), megabytes, '0']))

  // Then only the first fails, and says why
  assert.deepEqual([short.status, enough.status], [1, 0])
  assert.match(short.out, /MB free, and it takes 1000000000000/)
})
