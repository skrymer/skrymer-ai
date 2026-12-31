import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nodeToolchain } from './toolchains.mjs'
import { tempDir } from './temp-dir.mjs'

/** A temp directory holding [files], a map of file name to content. */
function dirOf(files = {}) {
  const dir = tempDir('toolchain-')
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content)
  return dir
}

const pin = (packageManager) => JSON.stringify({ packageManager })

test('an npm root runs the pack’s commands through npm', () => {
  // Given a root holding a package-lock.json
  const toolchain = nodeToolchain('', dirOf({ 'package.json': '{}', 'package-lock.json': '{}' }), dirOf({ 'package.json': '{}', 'package-lock.json': '{}' }))

  // When its commands are computed
  const commands = [['pnpm', 'lint'], ['pnpm', 'exec', 'vitest', 'run', '-t', '{test}'], ['./gradlew', 'build']].map(toolchain.command)

  // Then a script runs through npm run, a binary through npm exec, and a non-pnpm command is left alone
  assert.deepEqual(commands, [['npm', 'run', 'lint'], ['npm', 'exec', '--no', '--', 'vitest', 'run', '-t', '{test}'], ['./gradlew', 'build']])
})

test('a yarn root runs a binary through yarn exec, never a script of the same name', () => {
  // Given a root on Yarn 4 with a yarn.lock
  const berry = nodeToolchain('web', dirOf({ 'package.json': pin('yarn@4.5.0'), 'yarn.lock': '' }), dirOf())

  // When a command is computed
  const command = berry.command(['pnpm', 'exec', 'eslint', '--fix'])

  // Then it runs through yarn exec
  assert.deepEqual(command, ['yarn', 'exec', 'eslint', '--fix'])
})

test('a bun root runs a binary only if it is installed', () => {
  // Given a root holding a bun.lock
  const toolchain = nodeToolchain('web', dirOf({ 'package.json': '{}', 'bun.lock': '' }), dirOf())

  // When its commands are computed
  const found = [toolchain.command(['pnpm', 'exec', 'prettier', '--write']), toolchain.command(['pnpm', 'test'])]

  // Then a binary runs through npm exec --no, which never fetches one, and a script through bun run
  assert.deepEqual(found, [
    ['npm', 'exec', '--no', '--', 'prettier', '--write'],
    ['bun', 'run', 'test'],
  ])
})

test('a root’s CI steps install no tool, and cache its manager’s store on its lockfile’s exact hash', () => {
  // Given a pnpm, an npm, a Yarn 4, a Yarn classic and a bun root, each with its lockfile
  const roots = [
    nodeToolchain('web', dirOf({ 'package.json': pin('pnpm@10.4.1'), 'pnpm-lock.yaml': '' }), dirOf()),
    nodeToolchain('', dirOf({ 'package.json': '{}', 'package-lock.json': '{}' }), dirOf({ 'package.json': '{}', 'package-lock.json': '{}' })),
    nodeToolchain('web', dirOf({ 'package.json': pin('yarn@4.5.0'), 'yarn.lock': '' }), dirOf()),
    nodeToolchain('web', dirOf({ 'package.json': '{}', 'yarn.lock': '' }), dirOf()),
    nodeToolchain('web', dirOf({ 'package.json': '{}', 'bun.lock': '' }), dirOf()),
  ]

  // When their CI steps are computed, for a job whose mise step has installed the tools
  const [pnpm, npm, berry, classic, bun] = roots.map((toolchain) => toolchain.ci())

  // Then each reads its store's folder from its manager, failing the step when that fails, caches it on the lockfile's hash alone, and installs from the lockfile; bun's folder is fixed, and Yarn 2+ reads the global cache it uses by default
  const cache = (manager, lockfile, path = '${{ steps.store.outputs.dir }}') => ({ uses: 'actions/cache', with: { path, key: `\${{ runner.os }}-${manager}-\${{ hashFiles('${lockfile}') }}` } })
  const store = (dir) => ({ id: 'store', run: `${dir}\necho "dir=$dir" >> "$GITHUB_OUTPUT"` })
  assert.deepEqual(pnpm, [store('dir=$(pnpm store path --silent)'), cache('pnpm', 'web/pnpm-lock.yaml'), { run: 'pnpm install --frozen-lockfile' }])
  assert.deepEqual(npm, [store('dir=$(npm config get cache)'), cache('npm', 'package-lock.json'), { run: 'npm ci' }])
  assert.deepEqual(berry, [
    store('if [ "$(yarn config get enableGlobalCache)" = true ]; then dir="$(yarn config get globalFolder)/cache"; else dir=$(yarn config get cacheFolder); fi'),
    cache('yarn', 'web/yarn.lock'),
    { run: 'yarn install --immutable' },
  ])
  assert.deepEqual(classic, [store('dir=$(yarn cache dir)'), cache('yarn', 'web/yarn.lock'), { run: 'yarn install --frozen-lockfile' }])
  assert.deepEqual(bun, [cache('bun', 'web/bun.lock', '~/.bun/install/cache'), { run: 'bun install --frozen-lockfile' }])
})

test('a root with no lockfile gets no cache, and a plain install, since a frozen one needs the lockfile', () => {
  // Given a pnpm, an npm, a Yarn 4 and a bun root, none with a lockfile
  const roots = ['pnpm@10.4.1', 'npm@10.9.0', 'yarn@4.5.0', 'bun@1.1.38'].map((manager) => nodeToolchain('web', dirOf({ 'package.json': pin(manager) }), dirOf()))

  // When their CI steps are computed
  const steps = roots.map((toolchain) => toolchain.ci())

  // Then each only installs, without freezing a lockfile it doesn't have
  assert.deepEqual(steps, [[{ run: 'pnpm install' }], [{ run: 'npm install' }], [{ run: 'yarn install' }], [{ run: 'bun install' }]])
})

test('a root’s own pin beats a lockfile, and its own lockfile beats the workspace’s pin', () => {
  // Given a root pinning npm beside a pnpm lockfile, and one with an npm lockfile in a workspace pinning pnpm
  const pinnedRoot = nodeToolchain('web', dirOf({ 'package.json': pin('npm@10.9.0'), 'pnpm-lock.yaml': '' }), dirOf())
  const lockedRoot = nodeToolchain('web', dirOf({ 'package.json': '{}', 'package-lock.json': '{}' }), dirOf({ 'package.json': pin('pnpm@10.4.1') }))

  // When their package managers are read
  const found = [pinnedRoot.manager, lockedRoot.manager]

  // Then each is npm
  assert.deepEqual(found, ['npm', 'npm'])
})

test('the pre-commit lint is lint-staged when the root configures it, else the pack’s lint for the root’s manager', () => {
  // Given an npm root with a lint-staged config file, and one without
  const staged = nodeToolchain('web', dirOf({ 'package.json': '{}', 'package-lock.json': '{}', '.lintstagedrc.json': '{}' }), dirOf())
  const plain = nodeToolchain('web', dirOf({ 'package.json': '{}', 'package-lock.json': '{}' }), dirOf())
  const lint = [['pnpm', 'exec', 'eslint', '--no-warn-ignored', '{staged}']]

  // When their lints are computed
  const found = [staged.lint(lint), plain.lint(lint)]

  // Then the first runs lint-staged and the second the pack's ESLint, each through npm
  assert.deepEqual(found, [[['npm', 'exec', '--no', '--', 'lint-staged']], [['npm', 'exec', '--no', '--', 'eslint', '--no-warn-ignored', '{staged}']]])
})

test("a script's own arguments reach it through npm, which else takes them for its own", () => {
  // Given a root on npm
  const npm = nodeToolchain('', dirOf({ 'package.json': '{}', 'package-lock.json': '{}' }), dirOf())

  // When a script is run with a flag
  const run = npm.command(['pnpm', 'test:e2e', '-g', '{tests}'])

  // Then `--` stands before it
  assert.deepEqual(run, ['npm', 'run', 'test:e2e', '--', '-g', '{tests}'])
})

test('a script named through pnpm run, and a binary fetched through pnpm dlx, translate to each manager’s own', () => {
  // Given an npm root, a Yarn 4 root and a bun root
  const npm = nodeToolchain('web', dirOf({ 'package.json': '{}', 'package-lock.json': '{}' }), dirOf())
  const yarn = nodeToolchain('web', dirOf({ 'package.json': pin('yarn@4.5.0'), 'yarn.lock': '' }), dirOf())
  const bun = nodeToolchain('web', dirOf({ 'package.json': '{}', 'bun.lock': '' }), dirOf())

  // When pnpm run and pnpm dlx commands are translated
  const found = [npm, yarn, bun].flatMap((root) => [root.command(['pnpm', 'run', 'build']), root.command(['pnpm', 'dlx', 'jscpd'])])

  // Then the script runs once, not as `run run`, and the fetched binary runs through npx, yarn dlx or bun x
  assert.deepEqual(found, [
    ['npm', 'run', 'build'],
    ['npx', '--yes', 'jscpd'],
    ['yarn', 'run', 'build'],
    ['yarn', 'dlx', 'jscpd'],
    ['bun', 'run', 'build'],
    ['bun', 'x', 'jscpd'],
  ])
})

test('a dlx a manager can’t run falls back to npx: on Yarn 1, which has no dlx, and on bun given more than one package', () => {
  // Given a Yarn 1 root, unpinned as Yarn classic is, and a bun root
  const yarn = nodeToolchain('web', dirOf({ 'package.json': '{}', 'yarn.lock': '' }), dirOf())
  const bun = nodeToolchain('web', dirOf({ 'package.json': '{}', 'bun.lock': '' }), dirOf())

  // When a dlx is translated for Yarn 1, and one fetching two packages for bun
  const found = [yarn.command(['pnpm', 'dlx', 'jscpd']), bun.command(['pnpm', 'dlx', '--package', 'a@1', '--package', 'b@2', 'a'])]

  // Then both run through npx, which fetches every package named
  assert.deepEqual(found, [
    ['npx', '--yes', 'jscpd'],
    ['npx', '--yes', '--package', 'a@1', '--package', 'b@2', 'a'],
  ])
})

test('a pin to a package manager the toolchain does not know is passed over for the lockfile', () => {
  // Given a root pinning deno beside an npm lockfile, and one pinning deno alone
  const locked = nodeToolchain('web', dirOf({ 'package.json': pin('deno@2.1.4'), 'package-lock.json': '{}' }), dirOf())
  const bare = nodeToolchain('web', dirOf({ 'package.json': pin('deno@2.1.4') }), dirOf())

  // When their managers and a command are read
  const found = [locked.manager, bare.manager, bare.command(['pnpm', 'lint'])]

  // Then the lockfile decides, and with none the default pnpm runs the command
  assert.deepEqual(found, ['npm', 'pnpm', ['pnpm', 'lint']])
})

test('a root inside a workspace below the project top takes that workspace’s manager, lockfile and .nvmrc', () => {
  // Given a project top with no package.json, an npm workspace at web/, and a root at web/apps/shop
  const top = dirOf()
  mkdirSync(join(top, 'web', 'apps', 'shop'), { recursive: true })
  writeFileSync(join(top, 'web', 'package.json'), JSON.stringify({ workspaces: ['apps/*'] }))
  writeFileSync(join(top, 'web', 'package-lock.json'), '{}')
  writeFileSync(join(top, 'web', '.nvmrc'), '22\n')
  writeFileSync(join(top, 'web', 'apps', 'shop', 'package.json'), '{}')
  const toolchain = nodeToolchain('web/apps/shop', join(top, 'web', 'apps', 'shop'), top)

  // When its manager, lockfile and Node file are read
  const found = [toolchain.manager, toolchain.lockfile, toolchain.nodeFile]

  // Then it is npm, with web/package-lock.json and Node from web/.nvmrc
  assert.deepEqual(found, ['npm', 'web/package-lock.json', 'web/.nvmrc'])
})

test('Node comes from a version file before a volta pin, at any level, and never from an engines range', () => {
  // Given roots pinning Node each way, and one whose workspace top holds an .nvmrc beside its own volta pin
  const roots = [
    nodeToolchain('web', dirOf({ 'package.json': '{}', '.node-version': '22\n' }), dirOf()),
    nodeToolchain('web', dirOf({ 'package.json': '{}', '.tool-versions': 'node 22.11.0\npython 3.12\n' }), dirOf()),
    nodeToolchain('web', dirOf({ 'package.json': JSON.stringify({ volta: { node: '22.11.0' } }) }), dirOf()),
    nodeToolchain('web', dirOf({ 'package.json': JSON.stringify({ volta: { node: '22.11.0' } }) }), dirOf({ '.nvmrc': '24\n' })),
    nodeToolchain('web', dirOf({ 'package.json': JSON.stringify({ engines: { node: '>=18' } }) }), dirOf()),
  ]

  // When each one's Node file is read
  const files = roots.map((toolchain) => toolchain.nodeFile)

  // Then each takes the file that pins it exactly, and an engines range pins nothing
  assert.deepEqual(files, ['web/.node-version', 'web/.tool-versions', 'web/package.json', '.nvmrc', undefined])
})

test('a devEngines pin names the manager and its major, beats the legacy field, and pins mise.toml to its major unless it is exact', () => {
  // Given roots pinning pnpm through devEngines by a caret range, by a two-sided range in an array, exactly, and beside a legacy packageManager it overrides
  const devEngines = (packageManager, extra = {}) => JSON.stringify({ devEngines: { packageManager }, ...extra })
  const roots = [
    devEngines({ name: 'pnpm', version: '^12', onFail: 'download' }),
    devEngines([{ name: 'pnpm', version: '>=12 <13' }]),
    devEngines({ name: 'pnpm', version: '12.29.0' }),
    devEngines({ name: 'pnpm', version: '^12' }, { packageManager: 'yarn@4.5.0' }),
  ].map((pkg) => nodeToolchain('web', dirOf({ 'package.json': pkg }), dirOf()))

  // When each root's manager, major and mise tools are read
  const found = roots.map((toolchain) => [toolchain.manager, toolchain.major, toolchain.tools()[1]])

  // Then each is pnpm 12, a range pinning mise to its line and carrying the range for --check, and the exact pin to its version
  const tool = (version, range) => ({ name: 'pnpm', version, pin: { file: 'web/package.json', version, ...(range && { range }) } })
  assert.deepEqual(found, [
    ['pnpm', 12, tool('12', '^12')],
    ['pnpm', 12, tool('12', '>=12 <13')],
    ['pnpm', 12, tool('12.29.0')],
    ['pnpm', 12, tool('12', '^12')],
  ])
})

test('a root pinning no package manager gets pnpm 12 in mise.toml', () => {
  // Given a root with no pin and no lockfile
  const toolchain = nodeToolchain('web', dirOf({ 'package.json': '{}' }), dirOf())

  // When its mise tools are read
  const [, pnpm] = toolchain.tools()

  // Then pnpm is at the default major, with nothing pinning it
  assert.deepEqual(pnpm, { name: 'pnpm', version: '12' })
})

test('a range keeps the minor it names, a legacy partial pin too, and a range bounded above only gives the highest major it admits', () => {
  // Given roots pinning pnpm at ~12.29.0 and <13 through devEngines, and at 10.4 the legacy way
  const roots = [
    JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '~12.29.0' } } }),
    JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '<13' } } }),
    JSON.stringify({ packageManager: 'pnpm@10.4' }),
  ].map((pkg) => nodeToolchain('web', dirOf({ 'package.json': pkg }), dirOf()))

  // When each root's major and mise version are read
  const found = roots.map((toolchain) => [toolchain.major, toolchain.tools()[1].version])

  // Then ~12.29.0 keeps 12.29, <13 is 12, and 10.4 stays 10.4
  assert.deepEqual(found, [[12, '12.29'], [12, '12'], [10, '10.4']])
})

test('a devEngines entry naming a manager but no version takes the legacy field\'s version for that manager', () => {
  // Given a Yarn root whose devEngines names yarn alone, beside packageManager yarn@4.5.0 and a yarn.lock
  const toolchain = nodeToolchain('web', dirOf({ 'package.json': JSON.stringify({ devEngines: { packageManager: { name: 'yarn' } }, packageManager: 'yarn@4.5.0' }), 'yarn.lock': '' }), dirOf())

  // When its major, mise tool and CI install are read
  const found = [toolchain.major, toolchain.tools()[1].version, toolchain.ci().at(-1).run]

  // Then it is Yarn 4, pinned exactly, installing without changing the lockfile
  assert.deepEqual(found, [4, '4.5.0', 'yarn install --immutable'])
})

test('the first devEngines entry naming a known manager wins, and one naming none leaves the legacy field to pin', () => {
  // Given a devEngines array naming deno before pnpm, and a devEngines naming deno alone beside packageManager pnpm@10.4.1
  const roots = [
    JSON.stringify({ devEngines: { packageManager: [{ name: 'deno', version: '^2' }, { name: 'pnpm', version: '^12' }] } }),
    JSON.stringify({ devEngines: { packageManager: { name: 'deno', version: '^2' } }, packageManager: 'pnpm@10.4.1' }),
  ].map((pkg) => nodeToolchain('web', dirOf({ 'package.json': pkg }), dirOf()))

  // When each root's manager and mise version are read
  const found = roots.map((toolchain) => [toolchain.manager, toolchain.tools()[1].version])

  // Then the array gives pnpm 12, and the legacy field gives pnpm 10.4.1
  assert.deepEqual(found, [['pnpm', '12'], ['pnpm', '10.4.1']])
})

test('a pnpm lockfile recording the pnpm that resolved a devEngines range pins mise.toml to it, unless the range no longer admits it', () => {
  // Given roots pinning ^12 and ^13 through devEngines, each with a lockfile whose first document records pnpm 12.28.0
  const lock = "---\nlockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    configDependencies: {}\n    packageManagerDependencies:\n      pnpm:\n        specifier: ^12\n        version: 12.28.0\n\n---\nlockfileVersion: '9.0'\n"
  const root = (range) => nodeToolchain('web', dirOf({ 'package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: range } } }), 'pnpm-lock.yaml': lock }), dirOf())

  // When each root's mise tool is read
  const [locked, stale] = ['^12', '^13'].map((range) => root(range).tools()[1])

  // Then ^12 takes the lockfile's 12.28.0, pinned by the lockfile and still carrying the range, and ^13 falls back to its line
  assert.deepEqual(locked, { name: 'pnpm', version: '12.28.0', pin: { file: 'web/pnpm-lock.yaml', version: '12.28.0', range: '^12' } })
  assert.deepEqual(stale, { name: 'pnpm', version: '13', pin: { file: 'web/package.json', version: '13', range: '^13' } })
})

test('a devEngines pin reads alike whatever its onFail, which says what a manager of another name does, not what is pinned', () => {
  // Given roots pinning pnpm ^12 with each onFail npm and pnpm take, and none
  const roots = ['ignore', 'warn', 'error', 'download', undefined].map((onFail) => nodeToolchain('web', dirOf({ 'package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '^12', ...(onFail && { onFail }) } } }) }), dirOf()))

  // When each root's manager, major and mise tool are read
  const found = roots.map((toolchain) => [toolchain.manager, toolchain.major, toolchain.tools()[1].version])

  // Then all are pnpm 12
  assert.deepEqual(new Set(found.map(String)), new Set(['pnpm,12,12']))
})
