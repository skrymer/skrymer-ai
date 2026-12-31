/**
 * The toolchains a pack names with `toolchain`, keyed by name as the mutation engines are. A
 * toolchain gives the test commands of its package managers, and for each root a `command` that
 * turns a pack's default command into the one the root runs, a `lint` for the pre-commit hook,
 * and the GitHub Actions steps a CI job takes before its `check`, after mise has installed the tools.
 *
 * `node`: a pack writes its commands for pnpm, and they run through the package manager the root
 * uses: the one its package.json pins, else the one its lockfile is for, else the same read at the
 * project top (the workspace of a package inside one), else pnpm. Its pre-commit lint is
 * lint-staged when the root configures it. Nothing is read until a command, lint or step is asked
 * for, and then only what decides it: files are checked to exist, not read, but for the package.json
 * files and, under a pnpm range pin, the lockfile recording the pnpm that resolved it.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { lineOf, overlaps, rangeMajor } from './versions.mjs'

const LOCKFILES = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['package-lock.json', 'npm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
]

const LINT_STAGED_CONFIGS = ['.lintstagedrc', '.lintstagedrc.json', '.lintstagedrc.yaml', '.lintstagedrc.yml', '.lintstagedrc.mjs', '.lintstagedrc.cjs', '.lintstagedrc.js', 'lint-staged.config.js', 'lint-staged.config.mjs', 'lint-staged.config.cjs', 'lint-staged.config.ts']

/** The package managers this toolchain can run. */
const MANAGERS = ['pnpm', 'npm', 'yarn', 'bun']

/** A legacy packageManager pin this toolchain can run: its manager and its version, without Corepack's hash. */
const LEGACY_PIN = /^(pnpm|npm|yarn|bun)@(\d[^+\s]*)/

/** A version naming one release. */
const EXACT = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/

/**
 * The pnpm major mise installs for a root that pins none: the current line
 * (https://pnpm.io/installation). The react pack's own PNPM_MAJOR, which it scaffolds, must match.
 */
export const PNPM_MAJOR = 12

/** The pnpm a pnpm lockfile's first document records under `packageManagerDependencies`, as pnpm 11 on writes it (https://pnpm.io/package_json). */
const LOCKED_PNPM = /^\s+packageManagerDependencies:\n\s+pnpm:\n(?:\s+specifier:.*\n)?\s+version:\s*'?([\w.+-]+)'?$/m

/**
 * The version mise installs each package manager at when the project pins none: pnpm at the
 * default major, Yarn classic, which an unpinned yarn.lock is for, and bun's newest. npm comes with
 * Node, so mise installs none.
 */
const UNPINNED_MANAGER = { pnpm: String(PNPM_MAJOR), yarn: '1', bun: 'latest' }

/**
 * A test run through a package manager: its flags and their values, then the script, optionally
 * through `run` or a yarn workspace, named `test` or `t` or suffixed (`test:unit`, `test-ci`), and
 * ended by a space, a quote or a parenthesis as in `sh -c 'npm test'` or `(cd web && pnpm test)`.
 * A `test` that is only a flag's value, as in `pnpm build --mode test`, is no test run.
 */
const PACKAGE_MANAGER_TEST = /\b(?:pnpm|npm|yarn|bun)\b(?:\s+-{1,2}[\w-]+(?:[= ](?!-)[^\s;&|'"()]+)?)*\s+(?:run\s+|workspace\s+[^\s;&|'"()]+\s+)?(?:t|test(?:[:-][\w:-]*)?)(?=[\s'")]|$)/

export const TOOLCHAINS = {
  node: { testCommands: [PACKAGE_MANAGER_TEST], at: nodeToolchain },
}

/**
 * The files that pin Node exactly, in the order they win, each with whether it does in a folder
 * whose package.json is [pkg]: a version file, or a package.json's volta pin. An `engines` range
 * isn't a pin: it names no one version for mise to install.
 */
const NODE_VERSION_FILES = [
  ['.nvmrc', (dir, file) => existsSync(join(dir, file))],
  ['.node-version', (dir, file) => existsSync(join(dir, file))],
  ['.tool-versions', (dir, file) => existsSync(join(dir, file)) && /^node(?:js)?\s/m.test(readFileSync(join(dir, file), 'utf8'))],
  ['package.json', (dir, file, pkg) => Boolean(pkg?.volta?.node)],
]

/** Each package manager's CI install, given the root's [lockfile] and pinned [major]: from the lockfile, never changing it, where there is one, since a frozen install fails without it. */
const INSTALLS = {
  pnpm: ({ lockfile }) => (lockfile ? 'pnpm install --frozen-lockfile' : 'pnpm install'),
  npm: ({ lockfile }) => (lockfile ? 'npm ci' : 'npm install'),
  yarn: ({ lockfile, major }) => (!lockfile ? 'yarn install' : major >= 2 ? 'yarn install --immutable' : 'yarn install --frozen-lockfile'),
  bun: ({ lockfile }) => (lockfile ? 'bun install --frozen-lockfile' : 'bun install'),
}

/**
 * The shell line setting `dir` to where each package manager keeps the packages it downloads, by
 * its [major] for Yarn; bun's is fixed. Yarn 2+ keeps them in its global folder unless
 * `enableGlobalCache` is off, and only then in its `cacheFolder`
 * (https://yarnpkg.com/configuration/yarnrc#enableGlobalCache).
 */
const STORES = {
  pnpm: () => 'dir=$(pnpm store path --silent)',
  npm: () => 'dir=$(npm config get cache)',
  yarn: (major) =>
    major >= 2
      ? 'if [ "$(yarn config get enableGlobalCache)" = true ]; then dir="$(yarn config get globalFolder)/cache"; else dir=$(yarn config get cacheFolder); fi'
      : 'dir=$(yarn cache dir)',
}

/**
 * The steps that restore [manager]'s download store, and save it after the job, keyed on the
 * [lockfile]'s hash alone, as setup-node's cache was, so a changed lockfile starts a fresh store
 * rather than growing an old one: the store's folder, read from the manager into a step output,
 * its own statement so the step fails when the manager does, then actions/cache.
 */
function storeCache(manager, major, lockfile) {
  const cache = (path) => ({ uses: 'actions/cache', with: { path, key: `\${{ runner.os }}-${manager}-\${{ hashFiles('${lockfile}') }}` } })
  if (manager === 'bun') return [cache('~/.bun/install/cache')]
  return [{ id: 'store', run: `${STORES[manager](major)}\necho "dir=$dir" >> "$GITHUB_OUTPUT"` }, cache('${{ steps.store.outputs.dir }}')]
}

/**
 * The Node toolchain of the root at [rootDir], [root] its path from the project top at [topDir]
 * ('' for the top itself).
 */
export function nodeToolchain(root, rootDir, topDir) {
  const at = (file) => (root ? `${root}/${file}` : file)
  let found
  /**
   * The package manager and where its pin, lockfile and Node version come from, read once,
   * nearest first: the root, each folder above it, then the project top.
   */
  const facts = () => {
    if (found) return found
    const segments = root ? root.split('/') : []
    const levels = segments
      .map((_, i) => segments.slice(0, segments.length - i).join('/'))
      .concat('')
      .map((path, i) => {
        const dir = i === 0 ? rootDir : join(topDir, path)
        const pkg = packageJson(dir)
        return {
          dir,
          pkg,
          path: (file) => (path ? `${path}/${file}` : file),
          pin: managerPin(pkg),
          lock: LOCKFILES.find(([file]) => existsSync(join(dir, file))),
        }
      })
    const manager = levels.map(({ pin, lock }) => pin?.manager ?? lock?.[1]).find(Boolean) ?? 'pnpm'
    const pinned = levels.find(({ pin }) => pin?.manager === manager)
    const locked = levels.find(({ lock }) => lock?.[1] === manager)
    // Where the root pins Node, by kind of file first and then nearest first: an .nvmrc anywhere beats a volta pin.
    const nodeFile = NODE_VERSION_FILES.flatMap(([file, pins]) => levels.filter(({ dir, pkg }) => pins(dir, file, pkg)).map(({ path }) => path(file)))[0]
    const lockfile = locked && locked.path(locked.lock[0])
    // The pin for mise.toml: an exact version as it is, a range as its line, which mise reads as the newest of it, carrying the range for --check.
    const declared = pinned?.pin.line && { file: pinned.path('package.json'), version: pinned.pin.line, ...(pinned.pin.range && { range: pinned.pin.range }) }
    // Under a pnpm range, the release the lockfile recorded while the range still admits it, so local, CI and the lockfile agree.
    const resolved = manager === 'pnpm' && declared?.range && lockfile && lockedPnpm(join(locked.dir, locked.lock[0]))
    found = {
      manager,
      major: pinned?.pin.major ?? 0,
      pin: resolved && overlaps(resolved, declared.range) ? { file: lockfile, version: resolved, range: declared.range } : declared || undefined,
      lockfile,
      nodeFile,
    }
    return found
  }
  const command = (pnpm) => translate(pnpm, facts())

  return {
    get manager() {
      return facts().manager
    },
    /** The major version the root's package manager pin names (its lowest, or the highest a range bounded above only admits), or 0. */
    get major() {
      return facts().major
    },
    /** The lockfile of the root's package manager, from the project top, or undefined. */
    get lockfile() {
      return facts().lockfile
    },
    /** The file that pins the root's Node, from the project top, or undefined. */
    get nodeFile() {
      return facts().nodeFile
    },
    /** [pnpm], a command written for pnpm, as the root's package manager runs it. */
    command,
    /**
     * The tools mise.toml pins for the root, `{ name, version, pin }`, with `pin` the file from the
     * project top that pins the version, if any, `{ file, version, range }` with the manifest's range
     * when it pins one: Node at its pin, else the current LTS, and the package manager at its pin (an
     * exact version, the pnpm a range resolved to in the lockfile, else a range's line), else its default.
     */
    tools: () => {
      const { manager, pin, nodeFile } = facts()
      const node = (nodeFile && nodeVersion(topDir, nodeFile)) ?? ''
      const exact = /^\d+(?:\.\d+)*$/.test(node)
      // A named LTS line (lts/iron) is one mise reads as it is; any other alias, lts/* among them, is the current LTS (https://mise.jdx.dev/lang/node.html).
      const version = exact || /^lts\/[a-z]+$/.test(node) ? node : 'lts'
      return [
        { name: 'node', version, ...(exact && { pin: { file: nodeFile, version: node } }) },
        ...(manager === 'npm' ? [] : [{ name: manager, version: pin?.version ?? UNPINNED_MANAGER[manager], ...(pin && { pin }) }]),
      ]
    },
    /** The pre-commit lint: lint-staged when the root configures it, else [lint] as the root runs it. */
    lint: (lint) => (usesLintStaged(rootDir) ? [command(['pnpm', 'exec', 'lint-staged'])] : lint.map(command)),
    /** Whether the pre-commit lint is lint-staged, which sets unstaged work aside itself. */
    lintsStaged: () => usesLintStaged(rootDir),
    /**
     * The GitHub Actions steps that install the dependencies, after the job's mise step has
     * installed Node and the package manager: a cache of the manager's store keyed on the lockfile,
     * when there is one and [cache] isn't false, as a release build's isn't, then the install.
     */
    ci: ({ cache = true } = {}) => {
      const { manager, major, lockfile } = facts()
      return [...(lockfile && cache ? storeCache(manager, major, lockfile) : []), { run: INSTALLS[manager]({ lockfile, major }) }]
    },
  }
}

/**
 * The package manager [pkg], a package.json, pins, `{ manager, major, line, range }`, or undefined:
 * from `devEngines.packageManager` (an object, or an array whose first entry naming a manager this
 * toolchain runs counts), which wins as pnpm's own reading does, else the legacy `packageManager`
 * field, whose version also stands in for a devEngines entry naming the same manager without one.
 * `major` is the major the version pins, 0 for none, `line` the version mise reads for it, and
 * `range` the version when it names more than one release.
 */
function managerPin(pkg) {
  const legacy = LEGACY_PIN.exec(pkg?.packageManager ?? '')?.slice(1) ?? []
  const declared = [pkg?.devEngines?.packageManager].flat().find((entry) => MANAGERS.includes(entry?.name))
  const [manager, version = ''] = declared ? [declared.name, declared.version ? String(declared.version) : legacy[0] === declared.name ? legacy[1] : ''] : legacy
  if (!MANAGERS.includes(manager)) return undefined
  return { manager, major: rangeMajor(version), line: lineOf(version), range: version && !EXACT.test(version) ? version : undefined }
}

/** The pnpm version the pnpm lockfile at [path] records for itself, or undefined. */
function lockedPnpm(path) {
  try {
    const [first] = readFileSync(path, 'utf8').replace(/^---\n/, '').split(/^---$/m)
    return LOCKED_PNPM.exec(first)?.[1]
  } catch {
    return undefined
  }
}

/**
 * A pnpm command for the root's [manager]. `pnpm exec x` runs a local binary and fails when there
 * is none, so it becomes `npm exec --no` (Yarn 2+'s `yarn exec`), which never fetches one; `pnpm
 * dlx x` fetches one, through npx where the manager can't: Yarn 1 has no dlx, and bun's documents
 * one `--package` only; and `pnpm [run] x` runs a script.
 */
function translate([program, ...args], { manager, major }) {
  if (program !== 'pnpm' || manager === 'pnpm') return [program, ...args]
  const [verb, ...rest] = args
  if (verb === 'exec') return manager === 'yarn' && major >= 2 ? ['yarn', 'exec', ...rest] : ['npm', 'exec', '--no', '--', ...rest]
  if (verb === 'dlx') {
    if (manager === 'yarn' && major >= 2) return ['yarn', 'dlx', ...rest]
    if (manager === 'bun' && rest.filter((arg) => arg === '--package').length < 2) return ['bun', 'x', ...rest]
    return ['npx', '--yes', ...rest]
  }
  const script = verb === 'run' ? rest : args
  const [name, ...given] = script
  // npm takes a script's flags for its own unless `--` stands before them (https://docs.npmjs.com/cli/v11/commands/npm-run).
  return { npm: ['npm', 'run', name, ...(given.length ? ['--', ...given] : [])], yarn: ['yarn', 'run', ...script], bun: ['bun', 'run', ...script] }[manager]
}

/**
 * The Node version [file] (from [top]) pins, without a leading `v`: a version file's, its
 * .tool-versions line's, or a package.json's volta pin; undefined when it pins none.
 */
export function nodeVersion(top, file) {
  let text
  try {
    text = readFileSync(join(top, file), 'utf8')
  } catch {
    return undefined
  }
  if (basename(file) === 'package.json') {
    try {
      text = JSON.parse(text).volta?.node ?? ''
    } catch {
      return undefined
    }
  } else if (basename(file) === '.tool-versions') text = /^node(?:js)?\s+(\S+)/m.exec(text)?.[1] ?? ''
  return text.trim().replace(/^v(?=\d)/, '') || undefined
}

/** Whether the root at [dir] configures lint-staged, in its package.json or a config file of its own. */
function usesLintStaged(dir) {
  return LINT_STAGED_CONFIGS.some((file) => existsSync(join(dir, file))) || packageJson(dir)?.['lint-staged'] !== undefined
}

/** The package.json in [dir], parsed, or null when there is none or it doesn't parse. */
function packageJson(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}
