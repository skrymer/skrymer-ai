import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../plugins/core/scripts/temp-dir.mjs'
import { bump, releaseVersion } from './release.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const RELEASE = join(REPO, 'scripts', 'release.mjs')

/** A repo holding package.json and a plugin manifest per plugin in [plugins], each at its version. */
function fixture(plugins, packageVersion = '0.1.0') {
  const dir = tempDir('release-')
  writeFileSync(join(dir, 'package.json'), `{\n  "name": "skrymer-ai",\n  "version": "${packageVersion}",\n  "private": true\n}\n`)
  for (const [name, version] of Object.entries(plugins)) {
    mkdirSync(join(dir, 'plugins', name, '.claude-plugin'), { recursive: true })
    const versionLine = version ? `  "version": "${version}",\n` : ''
    writeFileSync(join(dir, 'plugins', name, '.claude-plugin', 'plugin.json'), `{\n  "name": "${name}",\n${versionLine}  "description": "The ${name} plugin.",\n  "dependencies": ["core"]\n}\n`)
  }
  return dir
}

test('this repo\'s plugins and package.json are all on one release version', () => {
  // Given this repo
  // When its release version is read
  const version = releaseVersion(REPO)

  // Then every manifest agrees on a version of three numbers
  assert.match(version, /^\d+\.\d+\.\d+$/)
})

test('manifests that disagree, or one without a version, are refused with each named', () => {
  // Given a plugin on another version, then one with none
  const apart = fixture({ core: '0.1.0', react: '0.2.0' })
  const missing = fixture({ core: '0.1.0', react: null })

  // When each release version is read
  // Then each is refused, naming the manifest that differs
  assert.throws(() => releaseVersion(apart), /plugins\/react\/\.claude-plugin\/plugin\.json: 0\.2\.0/)
  assert.throws(() => releaseVersion(missing), /plugins\/react\/\.claude-plugin\/plugin\.json: no version/)
})

test('a bump sets the new version in every manifest, keeping the rest of each file as written', () => {
  // Given a repo on 0.1.0
  const dir = fixture({ core: '0.1.0', react: '0.1.0' })

  // When it is bumped to 0.2.0
  bump('0.2.0', dir)

  // Then every manifest says 0.2.0, and only the version line changed
  assert.equal(releaseVersion(dir), '0.2.0')
  assert.equal(readFileSync(join(dir, 'plugins', 'react', '.claude-plugin', 'plugin.json'), 'utf8'), '{\n  "name": "react",\n  "version": "0.2.0",\n  "description": "The react plugin.",\n  "dependencies": ["core"]\n}\n')
})

test('a bump refuses a version that isn\'t three numbers or isn\'t newer, and changes nothing', () => {
  // Given a repo on 0.2.0
  const dir = fixture({ core: '0.2.0' }, '0.2.0')

  // When it is bumped to a malformed, an equal and an older version
  // Then each is refused, and the repo stays on 0.2.0
  assert.throws(() => bump('0.3', dir), /"0\.3" is not a version of three numbers/)
  assert.throws(() => bump('0.2.0', dir), /0\.2\.0 is not newer than 0\.2\.0/)
  assert.throws(() => bump('0.1.9', dir), /0\.1\.9 is not newer than 0\.2\.0/)
  assert.equal(releaseVersion(dir), '0.2.0')
})

test('a bump refuses a manifest whose top-level version it can\'t set by its line, and writes no manifest', () => {
  // Given a repo whose react manifest is on one line, and one whose react manifest has a nested version first
  const oneLine = fixture({ core: '0.1.0', react: '0.1.0' })
  writeFileSync(join(oneLine, 'plugins', 'react', '.claude-plugin', 'plugin.json'), '{"name":"react","version":"0.1.0"}\n')
  const nested = fixture({ core: '0.1.0', react: '0.1.0' })
  writeFileSync(join(nested, 'plugins', 'react', '.claude-plugin', 'plugin.json'), '{\n  "engine": {\n    "version": "1.0.0"\n  },\n  "version": "0.1.0"\n}\n')

  // When each is bumped to 0.2.0
  // Then each is refused naming the react manifest, and every manifest stays on 0.1.0
  for (const dir of [oneLine, nested]) {
    assert.throws(() => bump('0.2.0', dir), /plugins\/react\/\.claude-plugin\/plugin\.json: set its version to 0\.2\.0 by hand/)
    assert.equal(releaseVersion(dir), '0.1.0')
  }
})

test('the script bumps from the command line and prints the version it verifies', () => {
  // Given a repo on 0.1.0
  const dir = fixture({ core: '0.1.0' })

  // When it is bumped, then verified, from the command line
  const bumped = spawnSync('node', [RELEASE, '0.1.1', dir], { encoding: 'utf8' })
  const verified = spawnSync('node', [RELEASE, '--verify', dir], { encoding: 'utf8' })

  // Then the bump succeeds and the check prints the new version
  assert.equal(bumped.status, 0, bumped.stderr)
  assert.equal(verified.stdout, '0.1.1\n')
})

test('the notes give the steps that load the release at each scope, and CI puts them in the release', () => {
  // Given a repo on 0.1.0, and this repo's release job and README
  const dir = fixture({ core: '0.1.0' })
  const [ci, readme] = ['.github/workflows/ci.yml', 'README.md'].map((file) => readFileSync(join(dirname(RELEASE), '..', file), 'utf8'))

  // When the notes are printed
  const { stdout, status } = spawnSync('node', [RELEASE, '--notes', dir], { encoding: 'utf8' })

  // Then they name the tag in both ways' commands, the job passes them to the release, and the README gives the same commands
  assert.equal(status, 0)
  for (const scope of ['project', 'user']) {
    assert.ok(stdout.includes(`\`claude plugin marketplace add skrymer/skrymer-ai#v0.1.0 --scope ${scope}\``), stdout)
    assert.ok(stdout.includes(`\`claude plugin update <plugin>@skrymer-ai --scope ${scope}\`, once for each`), stdout)
  }
  assert.match(ci, /notes="\$\(node scripts\/release\.mjs --notes\)"[\s\S]*gh release create [^\n]*--notes "\$notes" --generate-notes/)
  for (const command of ['claude plugin marketplace add skrymer/skrymer-ai#<tag> --scope project', 'claude plugin update <plugin>@skrymer-ai --scope project']) assert.ok(readme.includes(`\`${command}\``), command)
})
