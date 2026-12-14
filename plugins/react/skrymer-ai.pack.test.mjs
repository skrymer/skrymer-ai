import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNPM_MAJOR as CORE_PNPM_MAJOR } from '../core/scripts/toolchains.mjs'
import { tempDir } from '../core/scripts/temp-dir.mjs'
import pack, { PNPM_MAJOR, withApiProxy, withPmOnFail, withPnpmPin, withReleaseAge, withTestProject, withTestScripts, withTestTypes } from './skrymer-ai.pack.mjs'

/** A `read` over a root holding [files], a map of root-relative path to content. */
const rootOf = (files) => (file) => files[file] ?? null

test('a root on ESLint flat config lints its staged files', () => {
  // Given a root with an eslint.config.js and no lint-staged
  const read = rootOf({ 'eslint.config.js': 'export default []', 'package.json': '{}' })

  // When its pre-commit lint is computed
  const found = pack.lint(read)

  // Then ESLint runs on the staged files, quiet about the ones it ignores
  assert.deepEqual(found, [['pnpm', 'exec', 'eslint', '--no-warn-ignored', '{staged}']])
})

test('a root on a legacy .eslintrc runs its own lint script, since that ESLint has no --no-warn-ignored', () => {
  // Given a root with an .eslintrc.json and no flat config or lint-staged
  const read = rootOf({ '.eslintrc.json': '{}', 'package.json': '{}' })

  // When its pre-commit lint is computed
  const found = pack.lint(read)

  // Then the root's lint script runs instead
  assert.deepEqual(found, [['pnpm', 'lint']])
})

test('check runs the architecture check through a pinned dlx, over the whole root, printing each rule’s remedy', () => {
  // Given the pack's check commands

  // When the architecture check is picked out
  const found = pack.check.find((command) => command.includes('depcruise'))

  // Then it fetches exact versions of dependency-cruiser and the TypeScript it parses with, and prints long errors
  assert.deepEqual(found, ['pnpm', 'dlx', '--package', 'dependency-cruiser@18.9.0', '--package', 'typescript@6.0.3', 'depcruise', '--output-type', 'err-long', '.'])
})

test('each rule of the starter dependency-cruiser config fails with a comment naming its remedy', async () => {
  // Given the starter config the pack ships
  const { template } = pack.architectures.find((variant) => variant.default)
  const { forbidden } = (await import(join(dirname(fileURLToPath(import.meta.url)), template))).default

  // When its rules are read

  // Then there are rules, each an error with its own name, and each comment says what to do instead
  assert.ok(forbidden.length > 0)
  assert.equal(new Set(forbidden.map(({ name }) => name)).size, forbidden.length)
  for (const { name, severity, comment } of forbidden) {
    assert.equal(severity, 'error', name)
    assert.match(comment, /\b(?:Import|Move|Call|Export)\b/, name)
  }
})

test('the pack declares its Dockerfile template, its .dockerignore, its nginx config and its app service', () => {
  // Given the pack's container declaration and a Vite app on pnpm
  const { dockerfile, dockerignore, files, service } = pack.container
  const root = { 'package.json': JSON.stringify({ devDependencies: { vite: '^7.0.0' } }), 'pnpm-lock.yaml': '' }
  const read = (file) => root[file] ?? null

  // When its Dockerfile and nginx config are rendered with a backend to proxy to
  const text = dockerfile(read, [], { manager: 'pnpm', files: Object.keys(root) })
  const [conf] = files({ read, apis: [{ name: 'backend', port: 8080 }] })

  // Then the image builds with pnpm and serves from unprivileged nginx, the config proxies /api/, and the app service is the frontend
  assert.match(text, /^FROM nginxinc\/nginx-unprivileged:1\.30-alpine$/m)
  assert.match(text, /pnpm install --frozen-lockfile/)
  assert.ok(dockerignore.split('\n').includes('**/node_modules/'))
  assert.equal(conf.path, 'nginx.conf')
  assert.match(conf.content, /set \$api http:\/\/backend:8080;/)
  assert.deepEqual([service.name, service.port, service.healthcheck.test[0]], ['frontend', 8080, 'CMD-SHELL'])
})

test('the wizard scaffolds with a pinned shadcn into a folder of the app’s name, then moves it into the root', () => {
  // Given the wizard's steps for an app named shop
  const steps = pack.create.steps({ name: 'shop' })

  // When the first two are read
  const [scaffold, hoist] = steps

  // Then shadcn's Vite template runs at an exact version, unprompted, and its folder moves up
  assert.deepEqual(scaffold.run.slice(0, 7), ['pnpm', 'dlx', 'shadcn@4.24.1', 'init', '--template', 'vite', '--name'])
  assert.ok(scaffold.run.includes('shop') && scaffold.run.includes('--yes'))
  assert.equal(hoist.hoist, 'shop')
})

test('the wizard installs every test tool the pack’s commands run, each at an exact version', () => {
  // Given the wizard's install step
  const install = pack.create.steps({ name: 'shop' }).find((step) => step.run?.includes('add'))

  // When its packages are read
  const packages = install.run.filter((arg) => arg.includes('@', 1))

  // Then Vitest, Testing Library, MSW, Playwright and Stryker are pinned
  for (const tool of ['vitest', '@testing-library/react', '@testing-library/jest-dom', 'msw', '@msw/playwright', '@playwright/test', '@stryker-mutator/core', '@stryker-mutator/vitest-runner']) {
    assert.ok(packages.some((pkg) => pkg.startsWith(`${tool}@`) && /@\d+\.\d+\.\d+$/.test(pkg)), tool)
  }
  assert.ok(install.run.includes('--save-exact'))
})

test('every starter file the wizard writes exists, and the test setup registers jest-dom and fails an unhandled request', () => {
  // Given the wizard's write steps
  const writes = pack.create.steps({ name: 'shop' }).filter((step) => step.write)

  // When each one's content is read
  const content = Object.fromEntries(writes.map((step) => [step.write, step.content()]))

  // Then the Vitest setup, the shared handlers, Playwright's fixture and Stryker's config are among them
  assert.match(content['test/setup.ts'], /import "@testing-library\/jest-dom\/vitest"/)
  assert.match(content['test/setup.ts'], /onUnhandledFrame: "error"/)
  assert.match(content['e2e/support/network.ts'], /from "\.\.\/\.\.\/test\/mocks\/handlers"/)
  assert.deepEqual(JSON.parse(content['stryker.config.json']).plugins, ['@stryker-mutator/vitest-runner'])
  assert.match(content['playwright.config.ts'], /baseURL/)
})

test('the app’s tsconfig gains Vitest’s globals and jest-dom’s matchers, comments and all', () => {
  // Given shadcn's tsconfig.app.json, which holds comments
  const text = '{\n  "compilerOptions": {\n    "types": ["vite/client"],\n    /* Linting */\n    "strict": true\n  }\n}\n'

  // When the test types are added
  const changed = withTestTypes(text)

  // Then the types list grows and the comment stays
  assert.match(changed, /"types": \["vite\/client", "vitest\/globals", "@testing-library\/jest-dom\/vitest"\]/)
  assert.match(changed, /\/\* Linting \*\//)
})

test('a tsconfig without the template’s types line stops the wizard rather than leaving the tests untyped', () => {
  // Given a tsconfig.app.json whose types shadcn changed
  const text = '{ "compilerOptions": { "types": ["node"] } }'

  // When the test types are added
  const adding = () => withTestTypes(text)

  // Then it fails, naming the file
  assert.throws(adding, /tsconfig\.app\.json/)
})

test('the root tsconfig references the test project, and package.json gains the test scripts', () => {
  // Given shadcn's root tsconfig.json and package.json
  const tsconfig = '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }'
  const pkg = '{ "name": "shop", "scripts": { "build": "tsc -b && vite build" } }'

  // When each is changed
  const references = JSON.parse(withTestProject(tsconfig)).references
  const scripts = JSON.parse(withTestScripts(pkg)).scripts

  // Then the test project is built by tsc -b, and the pack's check finds its test script
  assert.deepEqual(references, [{ path: './tsconfig.app.json' }, { path: './tsconfig.test.json' }])
  assert.deepEqual(scripts, { build: 'tsc -b && vite build', test: 'vitest run', 'test:e2e': 'playwright test' })
})

test('the wizard offers the React SPA with its reason, and needs pnpm to build it', () => {
  // Given the react pack

  // When the wizard reads what it needs
  const { why, needs } = pack.create

  // Then pnpm is named with how to get it without Corepack, at 11 or newer, the first to switch itself to a devEngines pin, and the list gives a reason to pick it
  assert.match(why, /shadcn/)
  assert.deepEqual(needs.map(({ command }) => command), ['pnpm'])
  assert.doesNotMatch(needs[0].install, /corepack/i)
  assert.match(needs[0].install, /pnpm\.io\/installation/)
  assert.equal(needs[0].version.minimum, '11.0')
})

test('the scaffold pins pnpm 12 in devEngines, before its first install, and drops any legacy packageManager pin', () => {
  // Given the create steps and the package.json shadcn left, pinning pnpm the legacy way
  const steps = pack.create.steps({ name: 'shop' })
  const pin = steps.find(({ name }) => name === `Pin pnpm ${PNPM_MAJOR} in devEngines`)
  const scaffolded = `${JSON.stringify({ name: 'shop', packageManager: 'pnpm@10.4.1', scripts: { dev: 'vite' } }, null, 2)}\n`

  // When its package.json is edited
  const pkg = JSON.parse(pin.change(scaffolded))

  // Then devEngines pins pnpm's 12 line, ignored by a package manager of another name, the legacy field is gone, and the pin lands before the install that writes the lockfile
  assert.equal(pin.edit, 'package.json')
  assert.deepEqual(pkg.devEngines, { packageManager: { name: 'pnpm', version: '^12', onFail: 'ignore' } })
  assert.equal(pkg.packageManager, undefined)
  assert.deepEqual(pkg.scripts, { dev: 'vite' })
  assert.ok(steps.findIndex((step) => step === pin) < steps.findIndex(({ name }) => name === 'Install the test tooling'))
})

test('built beside a backend, the starter Vite config proxies /api/ to the backend\'s local port; alone, it proxies nothing', () => {
  // Given the create steps alone and beside a backend on 8080
  const viteConfig = (answers) => pack.create.steps(answers).find(({ write }) => write === 'vite.config.ts').content()

  // When each starter config is written
  const [alone, paired] = [viteConfig({ name: 'shop' }), viteConfig({ name: 'shop', api: { port: 8080 } })]

  // Then only the paired one has the dev server's proxy, keeping the /api/ path as nginx does
  assert.doesNotMatch(alone, /proxy/)
  assert.match(paired, /server: \{\n {4}proxy: \{\n {6}"\/api\/": "http:\/\/localhost:8080",/)
  assert.throws(() => withApiProxy('export default {}', { port: 8080 }), /no plugins line/)
})

test('the starter Vite config proxies /api/ to the host the backend is given, on its port', () => {
  // Given a backend listening on 127.0.0.1:47001, as a desktop app's does
  const steps = pack.create.steps({ name: 'shop', api: { host: '127.0.0.1', port: 47001 } })

  // When the starter config is written
  const config = steps.find(({ write }) => write === 'vite.config.ts').content()

  // Then the dev server proxies /api/ to that host and port
  assert.match(config, /"\/api\/": "http:\/\/127\.0\.0\.1:47001",/)
})

test('a backend wanting headers of the UI gets them from the dev server\'s proxy, which names the backend\'s own host', () => {
  // Given a backend on 127.0.0.1:47001 whose dev profile expects a bearer token of the UI
  const api = { host: '127.0.0.1', port: 47001, headers: { Authorization: 'Bearer dev-token' } }

  // When the starter config is written
  const config = pack.create.steps({ name: 'shop', api }).find(({ write }) => write === 'vite.config.ts').content()

  // Then the proxy adds the header to each /api/ call, the target first, and sends the backend's host as Host, not the dev server's
  assert.match(config, /"\/api\/": \{\n {8}target: "http:\/\/127\.0\.0\.1:47001",\n {8}changeOrigin: true,\n {8}headers: \{ Authorization: "Bearer dev-token" \},\n {6}\},/)
})

test('the starter Vite config proxies /api/ to an IPv6 host in brackets', () => {
  // Given a backend listening on the IPv6 loopback
  const steps = pack.create.steps({ name: 'shop', api: { host: '::1', port: 47001 } })

  // When the starter config is written
  const config = steps.find(({ write }) => write === 'vite.config.ts').content()

  // Then the dev server proxies /api/ to the bracketed address, as a URL needs it
  assert.match(config, /"\/api\/": "http:\/\/\[::1\]:47001",/)
})

test('the scaffold\'s lockfile is dropped and releases under a day old held back, so the image\'s pnpm accepts the lockfile', () => {
  // Given the create steps and shadcn's workspace file
  const steps = pack.create.steps({ name: 'shop' })
  const workspace = 'packages: []\n\nallowBuilds:\n  esbuild: true\n'

  // When the workspace file is edited, twice
  const once = withReleaseAge(workspace)

  // Then the hoist drops shadcn's lockfile, the age is a day, before any install, and set once
  assert.deepEqual(steps.find(({ hoist }) => hoist).drop, ['node_modules', 'pnpm-lock.yaml'])
  assert.ok(steps.findIndex(({ edit }) => edit === 'pnpm-workspace.yaml') < steps.findIndex(({ name }) => name === 'Install the test tooling'))
  assert.match(once, /\nminimumReleaseAge: 1440\n$/)
  assert.equal(withReleaseAge(once), once)
  assert.match(withReleaseAge(''), /^# Versions[^\n]*\nminimumReleaseAge: 1440\n$/)
})

test('every version the scaffold installs is listed in its pins, for the weekly check for new majors', () => {
  // Given the create steps' commands
  const words = pack.create.steps({ name: 'shop' }).flatMap(({ run }) => run ?? [])

  // When the pins are read
  const { npm } = pack.create.pins

  // Then each pinned package is installed at its pin, and each package installed at a version is pinned
  for (const [name, version] of Object.entries(npm)) assert.ok(words.includes(`${name}@${version}`), `${name}@${version} isn't installed`)
  const installed = words.filter((word) => /^@?[^@]+@\d/.test(word)).map((word) => word.slice(0, word.lastIndexOf('@')))
  assert.deepEqual(installed.sort(), Object.keys(npm).sort())
})

test('one pnpm major names the scaffold\'s pin, the wizard\'s hint and the image pnpm comes from, and it is the one setup gives an unpinned root', () => {
  // Given the pack's pnpm major and core's
  const read = (file) => ({ 'package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '^13' } } }), 'pnpm-lock.yaml': '' })[file] ?? null

  // When the pin, the hint and the Dockerfile of a root pinning a later major are read
  const pin = JSON.parse(withPnpmPin('{}')).devEngines.packageManager.version
  const [{ install }] = pack.create.needs
  const dockerfile = pack.container.dockerfile(read, [], { manager: 'pnpm', major: 13, files: ['package.json', 'pnpm-lock.yaml'] })

  // Then each follows the one major, which matches core's, and a later pin still copies that image, whose pnpm downloads the pin, as no newer image exists
  assert.equal(PNPM_MAJOR, CORE_PNPM_MAJOR)
  assert.equal(pin, `^${PNPM_MAJOR}`)
  assert.match(install, new RegExp(`pnpm@${PNPM_MAJOR}\\b`))
  assert.match(dockerfile, new RegExp(`^COPY --from=ghcr\\.io/pnpm/pnpm:${PNPM_MAJOR}-alpine /opt/pnpm /opt/pnpm$`, 'm'))
})

test('npm runs in the scaffolded root, its devEngines pin naming pnpm notwithstanding', () => {
  // Given a folder holding the package.json the scaffold pins
  const dir = tempDir('react-pin-')
  writeFileSync(join(dir, 'package.json'), withPnpmPin(JSON.stringify({ name: 'shop', private: true })))

  // When npm execs a command there, as setup's npx does, offline
  const run = spawnSync('npm', ['exec', '--yes', '--offline', '--', 'node', '-e', 'process.stdout.write("ran")'], { cwd: dir, encoding: 'utf8' })

  // Then npm 11, which enforces devEngines.packageManager, neither fails nor warns
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout, 'ran')
  assert.doesNotMatch(run.stderr, /EBADDEVENGINES/)
})

test('the scaffold\'s workspace file has pnpm switch itself to the pin, before its first install, set once and written when absent', () => {
  // Given the create steps and shadcn's workspace file
  const steps = pack.create.steps({ name: 'shop' })
  const step = steps.find(({ change }) => change === withPmOnFail)
  const once = withPmOnFail('packages: []\n')

  // When the workspace file is edited, twice, and from nothing
  // Then pmOnFail downloads the pinned pnpm, overriding the pin's own ignore for pnpm alone, before the install, once, and from an absent file too
  assert.equal(step.edit, 'pnpm-workspace.yaml')
  assert.equal(step.absent, '')
  assert.ok(steps.indexOf(step) < steps.findIndex(({ name }) => name === 'Install the test tooling'))
  assert.match(once, /^packages: \[\]\n\n# [^\n]*\npmOnFail: download\n$/)
  assert.equal(withPmOnFail(once), once)
  assert.match(withPmOnFail(''), /^# [^\n]*\npmOnFail: download\n$/)
})

test('the theme-scale eval embeds the starter files word for word', () => {
  // Given the defines-the-scale-in-the-theme scaffold, a copy of what the wizard writes
  const here = dirname(fileURLToPath(import.meta.url))
  const scaffold = readFileSync(join(here, 'evals/frontend-dev-defines-the-scale-in-the-theme/scaffold.sh'), 'utf8')

  // When its heredocs of files under create/ are cut out
  const copies = [...scaffold.matchAll(/^cat > (\S+) <<'SCAFFOLD_EOF'\n([^]*?)^SCAFFOLD_EOF\n/gm)]
    .filter(([, path]) => existsSync(join(here, 'create', path)))

  // Then all ten starters are there, each as create/ holds it now
  assert.equal(copies.length, 10)
  for (const [, path, body] of copies) assert.equal(body, readFileSync(join(here, 'create', path), 'utf8'), `${path} drifted from create/${path}`)
})
