/**
 * The toolchains a pack names with `toolchain`, keyed by name as the mutation engines are. A
 * toolchain gives the test commands of its package managers, and for each root a `command` that
 * turns a pack's default command into the one the root runs, a `lint` for the pre-commit hook,
 * and the GitHub Actions steps a CI job takes before its `check`.
 *
 * `node`: a pack writes its commands for pnpm, and they run through the package manager the root
 * uses: the one its package.json pins, else the one its lockfile is for, else the same read at the
 * project top (the workspace of a package inside one), else pnpm. Its pre-commit lint is
 * lint-staged when the root configures it. Nothing is read until a command, lint or step is asked
 * for, and then only what decides it: files are checked to exist, not read.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const LOCKFILES = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['package-lock.json', 'npm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
]

const LINT_STAGED_CONFIGS = ['.lintstagedrc', '.lintstagedrc.json', '.lintstagedrc.yaml', '.lintstagedrc.yml', '.lintstagedrc.mjs', '.lintstagedrc.cjs', '.lintstagedrc.js', 'lint-staged.config.js', 'lint-staged.config.mjs', 'lint-staged.config.cjs', 'lint-staged.config.ts']

/** A packageManager pin this toolchain can run: its manager, major version, and the exact version without Corepack's hash. */
const PIN = /^(pnpm|npm|yarn|bun)@((\d+)[^+\s]*)/

/** The pnpm major a root that pins none runs: CI's pnpm/action-setup installs it, and so does mise. */
const DEFAULT_PNPM = 10

/**
 * The version mise installs each package manager at when the project pins none: pnpm at the
 * default major, Yarn classic, which an unpinned yarn.lock is for, and bun's newest. npm comes with
 * Node, so mise installs none.
 */
const UNPINNED_MANAGER = { pnpm: String(DEFAULT_PNPM), yarn: '1', bun: 'latest' }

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
 * isn't a pin: setup-node would take its newest match, not an LTS.
 */
const NODE_VERSION_FILES = [
  ['.nvmrc', (dir, file) => existsSync(join(dir, file))],
  ['.node-version', (dir, file) => existsSync(join(dir, file))],
  ['.tool-versions', (dir, file) => existsSync(join(dir, file)) && /^node(?:js)?\s/m.test(readFileSync(join(dir, file), 'utf8'))],
  ['package.json', (dir, file, pkg) => Boolean(pkg?.volta?.node)],
]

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
          pin: PIN.exec(pkg?.packageManager ?? ''),
          lock: LOCKFILES.find(([file]) => existsSync(join(dir, file))),
        }
      })
    const manager = levels.map(({ pin, lock }) => pin?.[1] ?? lock?.[1]).find(Boolean) ?? 'pnpm'
    const pinned = levels.find(({ pin }) => pin?.[1] === manager)
    const locked = levels.find(({ lock }) => lock?.[1] === manager)
    // Where the root pins Node, by kind of file first and then nearest first: an .nvmrc anywhere beats a volta pin.
    const nodeFile = NODE_VERSION_FILES.flatMap(([file, pins]) => levels.filter(({ dir, pkg }) => pins(dir, file, pkg)).map(({ path }) => path(file)))[0]
    found = {
      manager,
      major: Number(pinned?.pin[3] ?? 0),
      // The packageManager pin from the project top, for mise.toml.
      pin: pinned && { file: pinned.path('package.json'), version: pinned.pin[2] },
      // pnpm/action-setup and setup-bun read a pin from the package.json they're given, or the repo top's when given none.
      pinFile: pinned && (pinned === levels.at(-1) ? null : pinned.path('package.json')),
      lockfile: locked && locked.path(locked.lock[0]),
      nodeFile,
    }
    return found
  }
  const command = (pnpm) => translate(pnpm, facts())

  return {
    get manager() {
      return facts().manager
    },
    /** The major version the root's packageManager pins, or 0. */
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
     * project top that pins the version exactly, if any: Node at its pin, else the current LTS, and
     * the package manager at its packageManager pin, else its default.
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
    /** The GitHub Actions steps that install the package manager, Node and the dependencies. */
    ci: () => {
      const { manager, major, pinFile, lockfile, nodeFile } = facts()
      const node = nodeFile ? { 'node-version-file': nodeFile } : { 'node-version': 'lts/*' }
      // setup-node refuses to cache without the lockfile, so a root without one gets no cache.
      const setupNode = (cache) => ({ uses: 'actions/setup-node', with: { ...node, ...(lockfile ? { cache, 'cache-dependency-path': lockfile } : {}) } })
      const pin = (key) => (pinFile ? { with: { [key]: pinFile } } : {})
      if (manager === 'npm') return [setupNode('npm'), { run: lockfile ? 'npm ci' : 'npm install' }]
      if (manager === 'yarn') return [{ run: 'corepack enable' }, setupNode('yarn'), { run: major >= 2 ? 'yarn install --immutable' : 'yarn install --frozen-lockfile' }]
      if (manager === 'bun') return [{ uses: 'oven-sh/setup-bun', ...pin('bun-version-file') }, { uses: 'actions/setup-node', with: node }, { run: 'bun install --frozen-lockfile' }]
      // pnpm/action-setup refuses a version beside a pin, so a pin wins.
      const setup = pinFile !== undefined ? pin('package_json_file') : { with: { version: DEFAULT_PNPM } }
      return [{ uses: 'pnpm/action-setup', ...setup }, setupNode('pnpm'), { run: 'pnpm install --frozen-lockfile' }]
    },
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
  return { npm: ['npm', 'run', ...script], yarn: ['yarn', 'run', ...script], bun: ['bun', 'run', ...script] }[manager]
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
