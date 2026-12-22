import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { GRADLE_RETRIES } from './gradle-retries.mjs'
import { tempDir } from './temp-dir.mjs'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))

/** The retry properties [text] sets, however it passes them, as `name=value`, sorted. */
const retries = (text) => [...text.matchAll(/org\.gradle\.internal\.repository\.[\w.]+=\d+/g)].map(([property]) => property).sort()

test('the step adds the retry properties to the Gradle user home, made when missing, keeping what it holds', () => {
  // Given a home with no .gradle, and a Gradle user home elsewhere whose gradle.properties holds a line with no newline after it
  const [home, elsewhere] = [tempDir('gradle-home-'), tempDir('gradle-user-home-')]
  writeFileSync(join(elsewhere, 'gradle.properties'), 'org.gradle.caching=true')

  // When the step runs with each
  const { GRADLE_USER_HOME: _, ...env } = process.env
  const runs = [{ HOME: home }, { HOME: home, GRADLE_USER_HOME: elsewhere }].map((set) => spawnSync('bash', ['-e', '-c', GRADLE_RETRIES.run], { env: { ...env, ...set }, encoding: 'utf8' }))

  // Then each holds both as system properties, one a line, after what it held
  const added = '\nsystemProp.org.gradle.internal.repository.max.tentatives=6\nsystemProp.org.gradle.internal.repository.initial.backoff=2000\n'
  assert.deepEqual(runs.map(({ status, stderr }) => [status, stderr]), [[0, ''], [0, '']])
  assert.equal(readFileSync(join(home, '.gradle/gradle.properties'), 'utf8'), added)
  assert.equal(readFileSync(join(elsewhere, 'gradle.properties'), 'utf8'), `org.gradle.caching=true${added}`)
})

test('the scaffold check and the kotlin-spring image retry as the step does', () => {
  // Given this repo's scaffold workflow and the pack's Dockerfile, which can't import the step
  const copies = ['.github/workflows/scaffold.yml', 'plugins/kotlin-spring/container/Dockerfile'].map((path) => readFileSync(join(REPO, path), 'utf8'))

  // When the retry properties each sets are read
  const found = copies.map(retries)

  // Then both are the step's
  assert.deepEqual(found, [retries(GRADLE_RETRIES.run), retries(GRADLE_RETRIES.run)])
})
