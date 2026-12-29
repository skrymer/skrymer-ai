import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'node:net'
import { PNPM_MAJOR as CORE_PNPM_MAJOR } from '../core/scripts/toolchains.mjs'
import { isTddGated } from '../core/scripts/config.mjs'
import { tempDir } from '../core/scripts/temp-dir.mjs'
import { ESLINT, TEST_LINTERS, THEME_LINTER } from '../web-e2e/lint/eslint-pin.mjs'
import { WORKFLOW_FILES as CORE_WORKFLOW_FILES, reformatsIn } from '../core/scripts/prettier-ignore.mjs'
import { committed, regenerationStep } from '../core/scripts/regeneration.mjs'
import kotlinSpring from '../kotlin-spring/skrymer-ai.pack.mjs'
import pack, { API_CLIENT, HEY_API_VERSIONS, MSW_PRESET, TEST_RULES, withPlainMswBans, withProviderTestRules, withTestRules, withPresetsFormatIgnored, DEV_PORTS, devPortFor, devPortFree, devPortProblem, freeDevPortFor, THEME_RULES, withThemeRules, withoutStockClasses, WORKFLOW_FILES, withE2eHooksOff, withMswBans, apiStarterFiles, PNPM_MAJOR, openApiTsConfig, withApiProxy, withClientFormatIgnored, withClientLintIgnored, withStrykerTempLintIgnored, withWorkflowFormatIgnored, withGenerateScript, withPmOnFail, withPnpmPin, withReleaseAge, withTestProject, withQueryClient, withStyleNonceApplied, withStarterScreen, withTestScripts, withTestTypes, withThemeSwitchingClass, withThemeSwitchingRule } from './skrymer-ai.pack.mjs'

/** A backend as the wizard tells a frontend of it: its port, and its OpenAPI document from the frontend's folder. */
const BACKEND = { port: 8080, document: '../backend/openapi.json' }

/** A `read` over a root holding [files], a map of root-relative path to content. */
const rootOf = (files) => (file) => files[file] ?? null

/** What core hands a check: the one regeneration step, and the command as the root's package manager runs it. */
const CHECKED = { regenerationStep }

/** What core hands CI's steps after the check: the one comparison with the commit, and whether the project names its own check. */
const AFTER = { committed, ownCheck: false }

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
  const found = pack.check(rootOf({})).find((command) => command.includes('depcruise'))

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

/** Whether depcruise's [rule] forbids [from] importing [to], both resolved paths: each of its `from` and `to` matches as depcruise matches a path, by regex, any of a list. */
const forbids = (rule, from, to) => {
  const matches = (patterns, path) => [patterns].flat().some((pattern) => new RegExp(pattern).test(path))
  const side = (part = {}, path) => (part.path === undefined || matches(part.path, path)) && (part.pathNot === undefined || !matches(part.pathNot, path))
  return side(rule.from, from) && side(rule.to, to)
}

test('the starter rules keep the generated SDK and client inside api/, and let code outside it use the generated TanStack Query options', async () => {
  // Given the starter config's rules, and imports of the generated code from a feature, from api/ and from the tests' setup
  const { template } = pack.architectures.find((variant) => variant.default)
  const { forbidden } = (await import(join(dirname(fileURLToPath(import.meta.url)), template))).default
  const generated = (file) => `src/api/generated/${file}`

  // When each import is judged by every rule
  const broken = (from, to) => forbidden.filter((rule) => forbids(rule, from, to)).map(({ name }) => name)

  // Then a feature importing the SDK or the client breaks a rule, while the options, api/'s own imports and the tests' setup break none
  assert.equal(broken('src/features/loans/LoanList.tsx', generated('sdk.gen.ts')).length, 1)
  assert.equal(broken('src/features/loans/LoanList.tsx', generated('client.gen.ts')).length, 1)
  assert.equal(broken('src/pages/Loans.tsx', generated('client/client.gen.ts')).length, 1)
  assert.deepEqual(broken('src/features/loans/LoanList.tsx', generated('@tanstack/react-query.gen.ts')), [])
  assert.deepEqual(broken('src/api/queryClient.ts', generated('client.gen.ts')), [])
  assert.deepEqual(broken('src/test/setup.ts', generated('client.gen.ts')), [])
  assert.deepEqual(broken('src/features/loans/LoanList.test.tsx', generated('sdk.gen.ts')), [])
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
  assert.match(paired, /server: \{\n {4}port: DEV_PORT,\n {4}strictPort: true,\n {4}\/\/ [^\n]*\n {4}proxy: \{\n {6}"\/api\/": "http:\/\/localhost:8080",/)
  assert.throws(() => withApiProxy('export default {}', { port: 8080 }), /no strictPort line/)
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

test('beside a backend that commits an OpenAPI document, the scaffold installs Hey API, writes its config and generates the client once the backend has written the document', () => {
  // Given a frontend told the backend's document, and one told only its port
  const api = BACKEND
  const steps = pack.create.steps({ name: 'shop', api })
  const bare = pack.create.steps({ name: 'shop', api: { port: 8080 } })

  // When their steps and settled steps are read
  const config = steps.find(({ write }) => write === 'openapi-ts.config.ts')
  const runs = steps.map(({ run }) => run?.join(' ')).filter(Boolean)

  // Then the generator and the query library are installed exactly, the config reads the document, the script and the ignores are added
  assert.ok(runs.includes(`pnpm add --save-exact @tanstack/react-query@${HEY_API_VERSIONS['@tanstack/react-query']}`), runs.join('\n'))
  assert.ok(runs.includes(`pnpm add --save-dev --save-exact @hey-api/openapi-ts@${HEY_API_VERSIONS['@hey-api/openapi-ts']} typescript@${pack.create.pins.npm.typescript}`), runs.join('\n'))
  assert.equal(config.content(), openApiTsConfig('../backend/openapi.json'))
  assert.deepEqual(steps.filter(({ edit }) => ['package.json', 'eslint.config.js', '.prettierignore'].includes(edit)).map(({ edit, change }) => [edit, change]).slice(-4), [
    ['package.json', withGenerateScript],
    ['eslint.config.js', withClientLintIgnored],
    ['eslint.config.js', withMswBans],
    ['.prettierignore', withClientFormatIgnored],
  ])
  // And the app's typecheck checks the generated MSW handlers with the rest of src, as the backend's example gives the document an operation from the start
  const tsconfig = steps.filter(({ edit }) => edit === 'tsconfig.app.json').reduce((text, { change }) => change(text), '{\n  "compilerOptions": {\n    "types": ["vite/client"]\n  },\n  "include": ["src"]\n}\n')
  assert.doesNotMatch(tsconfig, /msw\.gen\.ts|"exclude"/)
  // And once setup has applied, the client is generated from the document; a frontend without one gets none of it
  assert.deepEqual(pack.create.settled({ name: 'shop', api })[0], { name: 'Generate the API client from the OpenAPI document', run: ['pnpm', 'generate:api'] })
  assert.ok(!pack.create.settled({ name: 'shop', api: { port: 8080 } }).some(({ run }) => run.includes('generate:api')))
  assert.ok(!bare.some(({ write, run }) => write === 'openapi-ts.config.ts' || run?.some((word) => word.startsWith('@hey-api/'))))
  // And the frontend that generates its MSW handlers lints with the MSW preset's ban on hand-written ones, the frontend without a document without it
  assert.ok(!bare.some(({ change }) => change === withMswBans))
})

/** shadcn's tsconfig.app.json, as its Vite template writes it, cut to what the wizard's edits read. */
const TSCONFIG_APP = '{\n  "compilerOptions": {\n    "types": ["vite/client"],\n    /* Linting */\n    "noUnusedLocals": true\n  },\n  "include": ["src"]\n}\n'

/** shadcn's main.tsx, as its Vite template writes it. */
const SHADCN_MAIN = `import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import App from "./App.tsx"
import { ThemeProvider } from "@/components/theme-provider.tsx"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>
)
`

/** shadcn's App.tsx, as its Vite template writes it. */
const SHADCN_APP = `import { Button } from "@/components/ui/button"

export function App() {
  return (
    <div className="flex min-h-svh p-6">
      <div className="flex max-w-md min-w-0 flex-col gap-4 text-sm leading-loose">
        <div>
          <h1 className="font-medium">Project ready!</h1>
          <p>You may now add components and start building.</p>
          <p>We&apos;ve already added the button component for you.</p>
          <Button className="mt-2">Button</Button>
        </div>
        <div className="font-mono text-xs text-muted-foreground">
          (Press <kbd>d</kbd> to toggle dark mode)
        </div>
      </div>
    </div>
  )
}

export default App
`

/** What the wizard writes and edits for [api], over shadcn's main.tsx, App.tsx and tsconfig.app.json: each file's text by path. */
function scaffolded(api, answers = {}) {
  const files = { 'src/main.tsx': SHADCN_MAIN, 'src/App.tsx': SHADCN_APP, 'tsconfig.app.json': TSCONFIG_APP }
  for (const step of pack.create.steps({ name: 'shop', api, ...answers })) {
    if (step.write) files[step.write] = step.content()
    if (step.edit && step.edit in files) files[step.edit] = step.change(files[step.edit])
  }
  return files
}

test('beside a backend\'s document, the starter screen shows the example endpoint\'s greeting through the generated options, under one QueryClientProvider', () => {
  // Given a frontend told the backend's document

  // When the wizard plans it over shadcn's files
  const files = scaffolded(BACKEND)

  // Then the greeting feature asks for the greeting through the generated query options, behind its index, and shows each state
  const greeting = files['src/features/greeting/Greeting.tsx']
  assert.match(greeting, /^import \{ greetOptions \} from "@\/api\/generated\/@tanstack\/react-query\.gen"$/m)
  assert.match(greeting, /useQuery\(greetOptions\(\{ query: \{ name \} \}\)\)/)
  assert.match(greeting, /role="alert"/)
  assert.doesNotMatch(greeting, /\bfetch\(|sdk\.gen|client\.gen/)
  assert.equal(files['src/features/greeting/index.ts'], 'export { Greeting } from "./Greeting"\n')
  // And the app shows it under its heading, imported from the feature's index
  assert.match(files['src/App.tsx'], /^import \{ Greeting \} from "@\/features\/greeting"$/m)
  assert.match(files['src/App.tsx'], /<h1>Project ready!<\/h1>\n {10}<Greeting \/>\n/)
  // And main.tsx makes one QueryClient at module level and wraps the app in its provider
  assert.match(files['src/main.tsx'], /^import \{ QueryClient, QueryClientProvider \} from "@tanstack\/react-query"$/m)
  assert.match(files['src/main.tsx'], /\nconst queryClient = new QueryClient\(\)\n\ncreateRoot\(/)
  assert.match(files['src/main.tsx'], /<ThemeProvider>\n {6}<QueryClientProvider client=\{queryClient\}>\n {8}<App \/>\n {6}<\/QueryClientProvider>\n {4}<\/ThemeProvider>/)
})

test('beside a backend\'s document, the starter tests answer through the generated handlers, check the request, and fail an unhandled one', () => {
  // Given a frontend told the backend's document

  // When the wizard plans it over shadcn's files
  const files = scaffolded(BACKEND)

  // Then the setup points the generated client at jsdom's page, fails an unhandled request and resets each test's overrides
  const setup = files['test/setup.ts']
  assert.match(setup, /^import \{ client \} from "\.\.\/src\/api\/generated\/client\.gen"$/m)
  assert.match(setup, /^client\.setConfig\(\{ baseUrl: location\.origin \}\)$/m)
  assert.match(setup, /server\.listen\(\{ onUnhandledFrame: "error" \}\)/)
  assert.match(setup, /server\.resetHandlers\(\)/)
  // And the baseline answers the greeting with the generated handler, before the terminal catch-all
  assert.match(files['test/mocks/handlers/greetings.ts'], /^import \{ handleGreet \} from "\.\.\/\.\.\/\.\.\/src\/api\/generated\/msw\.gen"$/m)
  assert.match(files['test/mocks/handlers/greetings.ts'], /handleGreet\(\{ body: \{ message: "Hello, world!" \} \}\)/)
  assert.match(files['test/mocks/handlers/index.ts'], /\.\.\.greetings,\n\s+http\.all\("\*\/api\/\*"/)
  // And the feature's tests answer through handleGreet: a resolver answering only the names they give, problem() for an error, never a hand-written http handler or a fetch mock
  const tests = files['src/features/greeting/Greeting.test.tsx']
  assert.match(tests, /handleGreet\(\(\{ request \}\) => \{\n\s+const name = new URL\(request\.url\)\.searchParams\.get\("name"\)/)
  assert.match(tests, /return problem\(400, /)
  assert.match(tests, /handleGreet\(\(\) => problem\(500, /)
  assert.doesNotMatch(tests, /\bhttp\.|vi\.(?:mock|spyOn)|responseFallback/)
  assert.match(files['test/mocks/problem.ts'], /HttpResponse\.json\(\{ status, detail \}, \{ status \}\)/)
  // And the app's test and the home page's e2e see the baseline's greeting
  assert.match(files['src/App.test.tsx'], /findByText\("Hello, world!"\)/)
  assert.match(files['e2e/home.spec.ts'], /getByText\("Hello, world!"\)/)
})

test('a frontend without a backend\'s document keeps shadcn\'s screen, with no greeting, no query client and no client in the setup', () => {
  // Given a frontend alone, and one told only the backend's port
  for (const api of [undefined, { port: 8080 }]) {
    // When the wizard plans it over shadcn's files
    const files = scaffolded(api)

    // Then nothing of the starter screen is written, main.tsx stays shadcn's, App.tsx but for Tailwind's stock type, and the base starters are written as create/ holds them
    assert.deepEqual(Object.keys(files).filter((path) => /greeting|problem/i.test(path)), [])
    assert.equal(files['src/main.tsx'], SHADCN_MAIN)
    assert.equal(files['src/App.tsx'], SHADCN_APP.replace(' className="font-medium"', '').replace(' text-sm', '').replace(' text-xs', ''))
    for (const path of ['test/setup.ts', 'test/mocks/handlers/index.ts', 'src/App.test.tsx', 'e2e/home.spec.ts']) assert.equal(files[path], readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'create', path), 'utf8'), path)
  }
})

test('served under a style nonce, the frontend hands the page\'s nonce to get-nonce before it renders, from a starter module its test covers', () => {
  // Given a frontend a desktop shell serves under a style nonce, and one served under none
  const [served, plain] = [scaffolded(BACKEND, { styleNonce: true }), scaffolded(BACKEND)]
  const runs = pack.create.steps({ name: 'shop', api: BACKEND, styleNonce: true }).flatMap(({ run }) => (run ? [run.join(' ')] : []))

  // When the wizard plans each over shadcn's files

  // Then the served one installs get-nonce at its pin, writes the module and its test as create/ holds them, and main.tsx applies the nonce once, before createRoot and after the query client
  assert.ok(runs.includes(`pnpm add --save-exact get-nonce@${pack.create.pins.npm['get-nonce']}`), runs.join('\n'))
  for (const path of ['src/style-nonce.ts', 'src/style-nonce.test.ts']) assert.equal(served[path], readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'create', path), 'utf8'), path)
  assert.match(served['src/main.tsx'], /^import \{ applyStyleNonce \} from "\.\/style-nonce\.ts"$/m)
  assert.match(served['src/main.tsx'], /const queryClient = new QueryClient\(\)\n\napplyStyleNonce\(\)\n\ncreateRoot\(/)
  assert.equal(served['src/main.tsx'].match(/applyStyleNonce\(\)/g).length, 1)
  // And the one served under none gets none of it
  assert.doesNotMatch(plain['src/main.tsx'], /style-nonce|applyStyleNonce/)
  assert.deepEqual(Object.keys(plain).filter((path) => path.includes('style-nonce')), [])
  // And the starter module reads Vite's csp-nonce meta and hands its nonce to get-nonce
  assert.match(served['src/style-nonce.ts'], /meta\[property="csp-nonce"\]/)
  assert.match(served['src/style-nonce.ts'], /setNonce\(nonce\)/)
})

test('main.tsx in another shape stops the style nonce\'s edit, naming the file, and the edit made twice changes nothing more', () => {
  // Given main.tsx rendering through something other than createRoot, and shadcn's own

  // When the nonce is applied to each
  // Then the first refuses, naming its file, and the second is applied once however often it is made
  assert.throws(() => withStyleNonceApplied(SHADCN_MAIN.replace('createRoot(', 'hydrateRoot(')), /src\/main\.tsx/)
  assert.equal(withStyleNonceApplied(withStyleNonceApplied(SHADCN_MAIN)), withStyleNonceApplied(SHADCN_MAIN))
})

test('main.tsx and App.tsx in another shape stop the wizard, naming the file, rather than leave the starter screen unwired', () => {
  // Given a main.tsx rendering the app twice, and an App.tsx without shadcn's heading

  // When the starter screen is wired into each
  // Then each edit refuses, naming its file
  assert.throws(() => withQueryClient(SHADCN_MAIN.replace('<App />', '<App />\n      <App />')), /src\/main\.tsx/)
  assert.throws(() => withStarterScreen(SHADCN_APP.replace('Project ready!', 'Welcome')), /src\/App\.tsx/)
  // And an edit made twice changes nothing more
  assert.equal(withQueryClient(withQueryClient(SHADCN_MAIN)), withQueryClient(SHADCN_MAIN))
  assert.equal(withStarterScreen(withStarterScreen(SHADCN_APP)), withStarterScreen(SHADCN_APP))
})

test('the frontend-dev reference\'s problem helper and client base URL are the ones the wizard writes', () => {
  // Given the reference, and the starter files the wizard writes beside a backend's document
  const reference = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'skills/frontend-dev/references/openapi-client.md'), 'utf8')
  const files = scaffolded(BACKEND)

  // When the reference's problem helper fence is cut out, without the comment naming its file
  const helper = reference.match(/```ts\n\/\/ test\/mocks\/problem\.ts\n([^]*?)```/)?.[1]

  // Then it is the wizard's, and the setup holds the reference's base URL lines
  assert.equal(helper, files['test/mocks/problem.ts'])
  const baseUrl = reference.match(/```ts\n(import \{ client \}[^]*?)```/)?.[1]
  assert.ok(baseUrl && files['test/setup.ts'].includes(baseUrl.split('\n\n')[1]), baseUrl)
})

test('the wizard formats each frontend with its own Prettier config as its last step, once setup has copied its files in and the client is generated', () => {
  // Given a frontend alone, one beside a backend's document, and one built into a desktop app
  const answers = [{ name: 'shop' }, { name: 'shop', api: BACKEND }, { name: 'shop', api: { host: '127.0.0.1', port: 47321, document: '../backend/openapi.json' } }]

  // When their settled steps are read
  const settled = answers.map((given) => pack.create.settled(given))

  // Then each ends by writing the whole root in the format, through the root's own Prettier, after anything else it settles
  for (const steps of settled) assert.deepEqual(steps.at(-1), { name: 'Format the frontend with its own Prettier config', run: ['pnpm', 'exec', 'prettier', '--write', '--log-level', 'warn', '.'] })
  assert.deepEqual(settled.map((steps) => steps.length), [1, 2, 2])
})

test('a frontend at the project\'s top leaves the workflow\'s own files out of its Prettier, as setup keeps them as it writes them', () => {
  // Given a frontend alone, one in a folder beside a backend, and shadcn's .prettierignore
  const [alone, beside] = [pack.create.steps({ name: 'shop' }), pack.create.steps({ name: 'shop', api: BACKEND })]
  const shadcn = 'node_modules/\ncoverage/\n'

  // When the workflow's files are ignored, twice
  const once = withWorkflowFormatIgnored(shadcn)

  // Then the one alone ignores .claude/, CLAUDE.md and setup's workflows, starting from nothing where shadcn wrote no ignore file, and once only; the one in a folder, which holds none of them, adds nothing
  assert.ok(alone.some(({ edit, change, absent }) => edit === '.prettierignore' && change === withWorkflowFormatIgnored && absent === ''))
  assert.ok(!beside.some(({ change }) => change === withWorkflowFormatIgnored))
  assert.match(once, /^node_modules\/\ncoverage\/\n\n# [^\n]+\n\.claude\/\nCLAUDE\.md\n\.github\/workflows\/skrymer-ai\*\.yml\n$/)
  assert.equal(withWorkflowFormatIgnored(once), once)
  assert.match(withWorkflowFormatIgnored(''), /^# [^\n]+\n\.claude\/\nCLAUDE\.md\n\.github\/workflows\/skrymer-ai\*\.yml\n$/)
})

test('the lines the wizard leaves out of Prettier are the ones setup asks an adopted project for', () => {
  // Given the lists of the workflow's files, the wizard's in this pack and setup's in core

  // Then they are the same, as a pack can't import core's
  assert.deepEqual(WORKFLOW_FILES, CORE_WORKFLOW_FILES)
})

test('the scaffold check holds the whole root to Prettier, the starters to ESLint, and names every file a step writes from a starter', () => {
  // Given the react pack
  // When its starters and its format check are read
  const { files, check } = pack.starters

  // Then Prettier checks the whole root, ESLint the starters with no warning, and every file a step writes is a starter, the Hey API config included
  assert.deepEqual(pack.formatCheck, [['pnpm', 'exec', 'prettier', '--check', '.']])
  assert.deepEqual(check, [['pnpm', 'exec', 'eslint', '--max-warnings', '0', '--no-warn-ignored']])
  const written = [pack.create.steps({ name: 'shop' }), pack.create.steps({ name: 'shop', api: BACKEND, styleNonce: true })].flat().filter(({ write }) => write).map(({ write }) => write)
  assert.deepEqual([...new Set(written)].filter((path) => !files.includes(path)), [])
})

test('the scaffold\'s generated client is left to its generator by ESLint and Prettier, and its script runs openapi-ts', () => {
  // Given shadcn's ESLint config, the scaffold's .prettierignore and package.json
  const eslint = "export default defineConfig([\n  globalIgnores(['dist']),\n  {\n"
  const prettier = 'node_modules/\ncoverage/\n'

  // When the generated client is ignored and the script added, twice
  const ignored = withClientLintIgnored(eslint)
  const prettierIgnored = withClientFormatIgnored(prettier)

  // Then ESLint's global ignores name the folder once, Prettier's ignore file the folder and the preset's copy once, and the script runs openapi-ts
  assert.match(ignored, /globalIgnores\(\['dist', 'src\/api\/generated'\]\)/)
  assert.equal(withClientLintIgnored(ignored), ignored)
  assert.equal(prettierIgnored, `node_modules/\ncoverage/\nsrc/api/generated/\n${MSW_PRESET}\n`)
  assert.equal(withClientFormatIgnored(prettierIgnored), prettierIgnored)
  assert.deepEqual(JSON.parse(withGenerateScript('{"scripts":{"dev":"vite"}}')).scripts, { dev: 'vite', 'generate:api': 'openapi-ts' })
  // And an ESLint config without shadcn's global ignores is refused, rather than left linting the client
  assert.throws(() => withClientLintIgnored('export default []\n'), /globalIgnores/)
  // And a config that already ignores it in double quotes, as the reference writes it, is left alone
  const reference = 'globalIgnores(["dist", "src/api/generated"])\n'
  assert.equal(withClientLintIgnored(reference), reference)
})

test('every version the scaffold installs is listed in its pins, for the weekly check for new majors', () => {
  // Given the create steps' commands
  const words = pack.create.steps({ name: 'shop', api: BACKEND, styleNonce: true }).flatMap(({ run }) => run ?? [])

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

/** A root generating its API client: Hey API's config, the script and the client it wrote. */
const GENERATING = {
  'openapi-ts.config.ts': openApiTsConfig('../backend/openapi.json'),
  'package.json': JSON.stringify({ scripts: { 'generate:api': 'openapi-ts' }, dependencies: { react: '^19.0.0' }, devDependencies: { msw: '3.0.10' } }),
  'src/api/generated/client.gen.ts': '// generated\n',
  'eslint.config.js': `import { mswBans } from "./${MSW_PRESET}"\n\nexport default [...mswBans({ generatedHandlers: true })]\n`,
}

test('a config whose output object nests another before its path still names the folder it generates into', () => {
  // Given a config whose output object holds a nested object before its path, and one naming a folder directly
  const nested = rootOf({ 'package.json': GENERATING['package.json'], 'openapi-ts.config.ts': 'export default defineConfig({ input: "../api/openapi.json", output: { postProcess: { lint: "eslint" }, path: "src/client/" }, plugins: [] })\n' })
  const direct = rootOf({ 'package.json': GENERATING['package.json'], 'openapi-ts.config.mjs': "export default { input: { path: '../api/openapi.json' }, output: 'src/http' }\n" })

  // When the TDD gate's ignores and the documents each check reads are worked out
  const [nestedIgnore, directIgnore] = [nested, direct].map((read) => pack.tdd.ignore(read))

  // Then each names its own folder, not the default, and the document its input names
  assert.ok(nestedIgnore.includes('src/client/**') && !nestedIgnore.includes(`${API_CLIENT}/**`), nestedIgnore.join('\n'))
  assert.ok(directIgnore.includes('src/http/**'), directIgnore.join('\n'))
  assert.deepEqual([nested, direct].map((read) => pack.checkReads(read)), [['../api/openapi.json'], ['../api/openapi.json']])
  assert.deepEqual(pack.checkReads(rootOf({})), [])
})

test('the config\'s own output and input are read, not a plugin\'s, a quoted key\'s or a commented-out line\'s', () => {
  // Given a config whose plugin names an output before the top-level one, a commented-out output, and one with quoted keys
  const plugin = rootOf({ 'openapi-ts.config.ts': 'export default defineConfig({\n  // output: "old",\n  plugins: [{ name: "@hey-api/sdk", output: "sdk" }],\n  input: "../api/openapi.json",\n  output: "src/client",\n})\n' })
  const quoted = rootOf({ 'package.json': GENERATING['package.json'], 'openapi-ts.config.json': '', 'openapi-ts.config.mjs': 'export default { "input": "../api/openapi.json", "output": "src/http" }\n' })

  // When the TDD gate's ignores and the documents read are worked out
  // Then each names the config's own folder and document
  assert.ok(pack.tdd.ignore(plugin).includes('src/client/**'), pack.tdd.ignore(plugin).join('\n'))
  assert.ok(pack.tdd.ignore(quoted).includes('src/http/**'), pack.tdd.ignore(quoted).join('\n'))
  assert.deepEqual(pack.checkReads(quoted), ['../api/openapi.json'])
})

test('a template literal built from code names no output or input, so the default folder is ignored, no document is read and a missing client is still reported', () => {
  // Given a generating root whose config builds its output and input in template literals, without its client
  const config = 'const dir = "src"\nexport default { input: `${process.env.API}/openapi.json`, output: `${dir}/client`, plugins: ["msw"] }\n'
  const files = { 'openapi-ts.config.ts': config, 'package.json': GENERATING['package.json'], 'eslint.config.js': GENERATING['eslint.config.js'] }

  // When the TDD gate's ignores, the documents its check reads and setup's steps by hand are worked out
  const ignore = pack.tdd.ignore(rootOf(files))
  const reads = pack.checkReads(rootOf(files))
  const hand = handOf(files, ['../backend/openapi.json'])

  // Then no `${…}` text is taken for a path: the default folder is ignored, no document is read, and the client is asked for there
  assert.ok(ignore.includes(`${API_CLIENT}/**`) && !ignore.some((glob) => glob.includes('${')), ignore.join('\n'))
  assert.deepEqual(reads, [])
  assert.deepEqual(hand, [{ path: API_CLIENT, todo: 'is missing, though openapi-ts.config.ts generates it: run pnpm generate:api and commit it.' }])
})

test('the check reads only a document in the repository, and only in a root that regenerates its client from it', () => {
  // Given generating roots reading their document from a URL, an absolute path and a relative one, and a root with the config but no script
  const withInput = (input, pkg = GENERATING['package.json']) => rootOf({ 'openapi-ts.config.ts': `export default { input: "${input}" }\n`, 'package.json': pkg })
  const roots = [withInput('https://api.example.com/openapi.json'), withInput('/srv/api/openapi.json'), withInput('../api/openapi.json'), withInput('../api/openapi.json', '{"scripts":{}}')]

  // When the documents each check reads are worked out
  const [url, absolute, relative, unscripted] = roots.map((read) => pack.checkReads(read))

  // Then only the relative document of the root that regenerates is read
  assert.deepEqual(url, [])
  assert.deepEqual(absolute, [])
  assert.deepEqual(relative, ['../api/openapi.json'])
  assert.deepEqual(unscripted, [])
})

test('a slash and star inside a config\'s string opens no comment, so a glob input hides neither the plugin nor the output', () => {
  // Given a config whose input is a glob holding /*, with a block comment after the plugins and a URL holding //
  const config = 'export default {\n  input: "../specs/*.json",\n  output: "src/client", // "msw" not here\n  plugins: ["https://x.example/a", "msw"], /* note */\n}\n'
  const files = { 'openapi-ts.config.ts': config, 'package.json': GENERATING['package.json'], 'eslint.config.js': GENERATING['eslint.config.js'], 'src/client/client.gen.ts': '' }

  // When setup's steps are read
  const steps = handOf(files, ['../specs/a.json'])

  // Then the plugin is seen and the output read, so nothing is asked
  assert.deepEqual(steps, [])
})

test('setup tells the msw plugin in backticks, and asks nothing of a plugin list built in code, which only running the config would tell', () => {
  // Given configs naming the plugin in backticks, listing a variable, spreading one, and listing literals without the plugin
  const configOf = (plugins) => `export default { input: "../backend/openapi.json", output: "src/api/generated", plugins: ${plugins} }\n`
  const steps = (plugins) => handOf({ ...GENERATING, 'openapi-ts.config.ts': configOf(plugins) }, ['../backend/openapi.json']).map(({ path }) => path)

  // When each one's steps by hand are read
  const [backticks, variable, spread, literals] = ['["@hey-api/sdk", `msw`]', 'plugins', '[...base, "@hey-api/sdk"]', '["@hey-api/sdk"]'].map(steps)

  // Then only the literal list without the plugin is asked to add it
  assert.deepEqual([backticks, variable, spread], [[], [], []])
  assert.deepEqual(literals, ['openapi-ts.config.ts'])
})

test('setup reports a generating root whose config generates no MSW handlers, or that lacks msw, and nothing for one with both', () => {
  // Given a generating root whose config leaves the msw plugin out, one naming it only in a comment, one without msw installed, and one with both
  const without = GENERATING['openapi-ts.config.ts'].replace(/^\s*"msw",\n/m, '')
  const commented = without.replace('"@hey-api/sdk",', '"@hey-api/sdk", // "msw" later')
  const manifest = JSON.stringify({ scripts: { 'generate:api': 'openapi-ts' }, devDependencies: { vite: '8.0.0' } })
  const documents = ['../backend/openapi.json']

  // When each one's steps by hand are read
  const [noPlugin, inComment, noMsw, ready] = [
    handOf({ ...GENERATING, 'openapi-ts.config.ts': without }, documents),
    handOf({ ...GENERATING, 'openapi-ts.config.ts': commented }, documents),
    handOf({ ...GENERATING, 'package.json': manifest }, documents),
    handOf(GENERATING, documents),
  ]

  // Then the first two are asked to add the plugin, the third to install msw at its pin, and the last for nothing
  for (const steps of [noPlugin, inComment]) {
    assert.deepEqual(steps.map(({ path }) => path), ['openapi-ts.config.ts'], JSON.stringify(steps))
    assert.match(steps[0].todo, /add "msw" to its plugins[^]*msw\.gen\.ts[^]*without operations[^]*tsconfig\.app\.json[^]*references\/openapi-client\.md/)
  }
  assert.deepEqual(noMsw.map(({ path }) => path), ['package.json'])
  assert.match(noMsw[0].todo, new RegExp(`pnpm add --save-dev --save-exact msw@${pack.create.pins.npm.msw}`))
  assert.deepEqual(ready, [])
})

test('setup skips a root with Hey API\'s config but no package.json, and asks for the client of a root reading its document from a URL', () => {
  // Given a root with the config and no package.json, and a generating root reading its document from a URL, without its client
  const { 'package.json': _, ...noManifest } = GENERATING
  const remote = { 'openapi-ts.config.ts': 'export default { input: "https://api.example.com/openapi.json", plugins: ["msw"] }\n', 'package.json': GENERATING['package.json'], 'eslint.config.js': GENERATING['eslint.config.js'] }

  // When each one's steps by hand are read
  const [bare, fromUrl] = [handOf(noManifest, ['../backend/openapi.json']), handOf(remote, ['../backend/openapi.json'])]

  // Then the first asks for no script in a file it lacks, and the second is asked for its client, as a URL is no file to wait for
  assert.deepEqual(bare, [])
  assert.deepEqual(fromUrl, [{ path: API_CLIENT, todo: 'is missing, though openapi-ts.config.ts generates it: run pnpm generate:api and commit it.' }])
})

test('a root\'s Hey API config is read once however many of the pack\'s parts ask, setup\'s steps among them, and a root listing none is not probed for one', () => {
  // Given a generating root whose reads are counted, and a root whose listing holds no Hey API config
  const reads = []
  const counted = (files) => (file) => (reads.push(file), files[file] ?? null)
  const generating = counted(GENERATING)
  const bare = counted({ 'package.json': '{}' })

  // When the TDD gate's ignores, the check, the documents it reads and CI's steps are worked out for each, the bare one given its listing
  for (const read of [generating, bare]) {
    pack.tdd.ignore(read, { files: read === bare ? ['package.json'] : Object.keys(GENERATING) })
    pack.check(read, CHECKED)
    pack.checkReads(read)
    pack.ciAfter('web', read, AFTER)
    pack.hand({ read, files: read === bare ? ['package.json'] : Object.keys(GENERATING), check: [], mutation: null, documents: ['../backend/openapi.json'] })
  }

  // Then the generating root's config was read once, and no config was looked for in the bare root
  const configs = reads.filter((file) => file.startsWith('openapi-ts.config.'))
  assert.deepEqual(configs, ['openapi-ts.config.ts'])
})

test('a package.json that doesn\'t parse leaves the check and CI without the regeneration, for setup to name', () => {
  // Given a generating root whose package.json is broken
  const read = rootOf({ ...GENERATING, 'package.json': '{ "scripts": ' })

  // When its check and CI steps are read
  // Then neither throws, and neither regenerates
  assert.deepEqual(pack.check(read, CHECKED)[0], ['pnpm', 'lint'])
  assert.deepEqual(pack.ciAfter('web', read, AFTER), [])
})

test('setup asks for the generated client only once the document it generates from is there', () => {
  // Given a generating root without its client, beside a backend that has written its document, and one that hasn't yet, as in the wizard before its settled steps
  const { 'src/api/generated/client.gen.ts': _, ...noClient } = GENERATING
  const written = handOf({ ...noClient, '../backend/openapi.json': '{}' }, ['../backend/openapi.json'])
  const pending = handOf(noClient, ['../backend/openapi.json'])

  // When setup asks for its steps by hand
  // Then the client is asked for where the document is there, and not before
  assert.ok(written.some(({ path }) => path === API_CLIENT), JSON.stringify(written))
  assert.ok(!pending.some(({ path }) => path === API_CLIENT), JSON.stringify(pending))
})

test('a root with Hey API\'s config but no generate:api script is checked without the regeneration, which setup asks for instead', () => {
  // Given a generating root whose package.json has no generate:api script
  const read = rootOf({ ...GENERATING, 'package.json': '{"scripts":{"test":"vitest run"}}' })

  // When its check is read
  const [first] = pack.check(read, CHECKED)

  // Then it starts with the lint, as a root that generates nothing does
  assert.deepEqual(first, ['pnpm', 'lint'])
})

test('a package.json that doesn\'t parse stops setup\'s report on a generating root, named', () => {
  // Given a generating root whose package.json is broken
  const broken = { ...GENERATING, 'package.json': '{ "scripts": ' }

  // When setup asks for its steps by hand
  const hand = () => handOf(broken, ['../backend/openapi.json'])

  // Then the parse error names package.json, rather than asking for a script it may have
  assert.throws(hand, /package\.json is not valid JSON/)
})

test('Hey API and MSW are pinned exactly, and setup reports a root outside the line the skills are written for', () => {
  // Given the pack's pins of the API client's generator and its query library, and the ranges it targets
  const generator = HEY_API_VERSIONS['@hey-api/openapi-ts']

  // When each is read

  // Then the generator is pinned to an exact pre-1.0 version, as Hey API asks, and setup's range is its own minor, which breaks below 1.0
  assert.equal(pack.versions.msw, `^${pack.create.pins.npm.msw.split('.')[0]}`)
  assert.equal(pack.versions.msw, '^3')
  assert.match(generator, /^0\.\d+\.\d+$/)
  assert.equal(pack.versions['@hey-api/openapi-ts'], `^${generator.split('.').slice(0, 2).join('.')}`)
  // And TanStack Query is pinned exactly too, on the v5 line the plugin generates for
  assert.match(HEY_API_VERSIONS['@tanstack/react-query'], /^5\.\d+\.\d+$/)
  assert.equal(pack.versions['@tanstack/react-query'], '^5')
})

test('where the wizard installs Hey API it pins TypeScript exactly to the 6 line depcruise parses with, as Hey API 0.99 crashes on TypeScript 7', () => {
  // Given a frontend built beside a backend's document, and one built alone
  const [beside, alone] = [BACKEND, undefined].map((api) => pack.create.steps({ name: 'shop', api }).flatMap(({ run }) => run ?? []))

  // When the TypeScript each installs, the pins and depcruise's are read
  const typescript = (words) => words.filter((word) => word.startsWith('typescript@'))
  const depcruise = typescript(pack.check(rootOf({})).find((command) => command.includes('depcruise')))

  // Then the one beside the document installs, exactly, the 6.x TypeScript depcruise fetches and the pins list, and the one alone keeps its scaffold's
  assert.deepEqual(typescript(beside), depcruise)
  assert.match(depcruise[0], /^typescript@6\.\d+\.\d+$/)
  assert.equal(`typescript@${pack.create.pins.npm.typescript}`, depcruise[0])
  assert.deepEqual(typescript(alone), [])
})

test('the Hey API config reads the backend\'s committed document and generates the fetch client, the SDK and TanStack Query\'s options into src/api/generated', () => {
  // Given the backend's document, as the frontend beside it reads it
  const input = `../backend/${kotlinSpring.openapi.document}`

  // When the config is rendered for it
  const config = openApiTsConfig(input)

  // Then it reads that document and writes the generated folder
  assert.match(config, new RegExp(`^\\s*input: "${input.replaceAll('.', '\\.')}",$`, 'm'))
  assert.match(config, /^\s*output: "src\/api\/generated",$/m)
  assert.equal(API_CLIENT, 'src/api/generated')
  // And it generates the bundled fetch client, rejecting on a non-2xx, the SDK, the query and mutation options, and the MSW handlers the tests answer with
  assert.match(config, /\{ name: "@hey-api\/client-fetch", throwOnError: true \}/)
  assert.match(config, /"@hey-api\/sdk"/)
  assert.match(config, /\{\n\s*name: "@tanstack\/react-query",\n\s*queryOptions: true,\n\s*mutationOptions: true,\n\s*\}/)
  assert.match(config, /^\s*"msw",$/m)
})

test('frontend-dev\'s reference holds the config, the setup line and the tests word for word', () => {
  // Given the reference setup points to
  const here = dirname(fileURLToPath(import.meta.url))
  const reference = readFileSync(join(here, 'skills/frontend-dev/references/openapi-client.md'), 'utf8')

  // When it is read

  // Then it holds the config for a backend beside the frontend, the exact pins and the client's base URL in tests
  assert.ok(reference.includes(openApiTsConfig('../backend/openapi.json')), 'the config drifted from openapi/openapi-ts.config.ts')
  for (const [name, version] of Object.entries(HEY_API_VERSIONS)) assert.ok(reference.includes(`${name}@${version}`), name)
  assert.match(reference, /client\.setConfig\(\{ baseUrl: location\.origin \}\)/)
  // And files under test/, outside the app's tsconfig and its @/ alias, import the generated client by a relative path
  assert.match(reference, /import \{ client \} from "\.\.\/src\/api\/generated\/client\.gen"/)
  assert.match(reference, /from "\.\.\/\.\.\/\.\.\/src\/api\/generated\/msw\.gen"/)
  // And its tests answer a query and a mutation with a 4xx, and expect the error shown
  assert.match(reference, /server\.use\(handle\w+\(\(\) => problem\(4\d\d\b/)
  assert.match(reference, /^\s+handle\w+\(\(\) => problem\(4\d\d\b[^\n]*\)$/m)
  assert.match(reference, /useMutation\(\{\s*\.\.\.\w+Mutation\(\)/)
  assert.match(reference, /useQuery\(\w+Options\(\)\)/)
  // And a change refreshes the list by the generated key, which a hand-written one wouldn't match
  assert.match(reference, /invalidateQueries\(\{ queryKey: \w+QueryKey\(\) \}\)/)
  // And its tests answer through the generated handlers, an error and a bodiless reply through a resolver, with no handler written by hand
  assert.match(reference, /from "@\/api\/generated\/msw\.gen"/)
  assert.match(reference, /server\.use\(handle\w+\(\{ body: \[/)
  assert.match(reference, /export function problem\(status: number[^)]*\)[^{]*\{\s*return HttpResponse\.json\(/)
  // And a mutation's handler answers its success only for the request the test expects, a 400 otherwise, never a fixed reply
  assert.match(reference, /handle\w+\(\(\{ params \}\) =>\s*params\.id === "\d+" \? new HttpResponse\(null, \{ status: 204 \}\) : problem\(400\b/)
  assert.match(reference, /handle\w+\(async \(\{ request \}\) => \{[^]*?await request\.json\(\)[^]*?problem\(400\b/)
  assert.doesNotMatch(reference, /handle\w+\(\(\) => new HttpResponse\(/)
  // And passthrough is banned for what it does: falls to the catch-all's 501, or without one to the network
  assert.match(reference, /responseFallback: "passthrough"[^]{0,300}catch-all[^]{0,200}network/)
  assert.doesNotMatch(reference, /\bhttp\.(?:get|post|put|patch|delete|all)\(/)
  assert.match(reference, new RegExp(`msw@${pack.create.pins.npm.msw}`))
})

test('the generated client is no code written by hand, so neither the TDD gate, the duplication gate nor the mutation sweep judges it', () => {
  // Given a generated file Hey API names without .gen, and one written by hand beside it
  const generated = 'src/api/generated/client/index.ts'
  const written = 'src/api/notes.ts'

  // When the TDD gate's globs judge each
  const ignore = pack.tdd.ignore(rootOf({}))

  // Then the generated one is left out, which leaves it out of the gates that read the TDD gate's ignore, and the other is gated
  assert.equal(isTddGated('/p', `/p/${generated}`, pack.tdd.files, ignore), false)
  assert.equal(isTddGated('/p', `/p/${written}`, pack.tdd.files, ignore), true)
})

test('the check regenerates the API client first in a root that generates it, through the root\'s package manager, and only builds in one that doesn\'t', () => {
  // Given a root generating its client, and one that doesn't
  const generating = rootOf(GENERATING)
  const plain = rootOf({ 'package.json': '{}' })

  // When each root's check is read, the first on pnpm and on npm
  const [regenerating, building] = [pack.check(generating, CHECKED), pack.check(plain, CHECKED)]
  const onNpm = pack.check(generating, { ...CHECKED, command: ([, ...script]) => ['npm', 'run', ...script] })

  // Then the generating root regenerates the generated folder before the lint, the build and the tests, and the other runs only those
  assert.deepEqual(regenerating.slice(1), building)
  assert.deepEqual(regenerating[0], regenerationStep({ path: API_CLIENT, regenerate: ['pnpm', 'generate:api'], source: 'the OpenAPI document generates', pending: 'these generated API client files differ from HEAD or are untracked' }))
  assert.match(onNpm[0][2], /; npm run generate:api; built=\$\?/)
})

/**
 * Runs the check's API client step in a root holding [generated], its files under src/api/generated,
 * with a pnpm standing in whose `generate:api` replaces them with [regenerated]; committed first when
 * [committed] is given, then [generated] left over it. [env] adds to the step's environment.
 */
function regenerateClient({ generated, regenerated, committed, env = {} }) {
  const dir = tempDir('client-drift-')
  const bin = tempDir('client-drift-bin-')
  const scratch = tempDir('client-drift-tmp-')
  const write = (files) => {
    rmSync(join(dir, API_CLIENT), { recursive: true, force: true })
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, API_CLIENT, file)), { recursive: true })
      writeFileSync(join(dir, API_CLIENT, file), text)
    }
  }
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' })
  git('init', '--quiet')
  if (committed) {
    write(committed)
    git('add', '--all')
    git('commit', '--quiet', '--message', 'client')
  }
  write(generated)
  const writes = Object.entries(regenerated).map(([file, text]) => `mkdir -p "$(dirname "${API_CLIENT}/${file}")" && printf '%s' '${text}' > "${API_CLIENT}/${file}"`)
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\n[ "$1" = generate:api ] || exit 9\n${['rm -rf src/api/generated', ...writes].join('\n')}\n`)
  chmodSync(join(bin, 'pnpm'), 0o755)
  const [command, ...args] = pack.check(rootOf(GENERATING), CHECKED)[0]
  const base = { ...process.env, TMPDIR: scratch, PATH: `${bin}:${process.env.PATH}` }
  delete base.SKRYMER_AI_SIGN_OFF
  const result = spawnSync(command, args, { cwd: dir, encoding: 'utf8', env: { ...base, ...env } })
  const left = readdirSync(scratch)
  const after = readFileSync(join(dir, API_CLIENT, 'sdk.gen.ts'), 'utf8')
  for (const each of [dir, bin, scratch]) rmSync(each, { recursive: true, force: true })
  return { ...result, left, after }
}

test('the check fails when the regenerated client differs from the one it found, naming it, and leaves it regenerated to commit', () => {
  // Given a committed client that the document now generates otherwise
  // When the check's API client step runs
  const result = regenerateClient({ committed: { 'sdk.gen.ts': 'notes' }, generated: { 'sdk.gen.ts': 'notes' }, regenerated: { 'sdk.gen.ts': 'notes, tags' } })

  // Then it fails, naming the file and the command, and the client is left regenerated, with no snapshot left behind
  assert.equal(result.status, 1)
  assert.match(result.stderr, /sdk\.gen\.ts/)
  assert.match(result.stderr, /src\/api\/generated is not what the OpenAPI document generates: pnpm generate:api has regenerated it, so commit what changed there\./)
  assert.equal(result.after, 'notes, tags')
  assert.deepEqual(result.left, [])
})

test('the check passes on a client regenerated and not yet committed with a warning, and the sign-off fails on it, as CI will', () => {
  // Given a client regenerated since the commit and left uncommitted, and one that matches the commit
  const pending = { committed: { 'sdk.gen.ts': 'notes' }, generated: { 'sdk.gen.ts': 'notes, tags' }, regenerated: { 'sdk.gen.ts': 'notes, tags' } }
  const clean = { committed: { 'sdk.gen.ts': 'notes' }, generated: { 'sdk.gen.ts': 'notes' }, regenerated: { 'sdk.gen.ts': 'notes' } }

  // When the check runs locally, and under the sign-off
  const [local, signOff, committed] = [regenerateClient(pending), regenerateClient({ ...pending, env: { SKRYMER_AI_SIGN_OFF: '1' } }), regenerateClient({ ...clean, env: { SKRYMER_AI_SIGN_OFF: '1' } })]

  // Then locally it passes, warning that the client must be committed; the sign-off fails on it; and a committed client passes both
  assert.equal(local.status, 0, local.stderr)
  assert.match(local.stderr, /warning: these generated API client files differ from HEAD or are untracked, and must be committed/)
  assert.equal(signOff.status, 1)
  assert.match(signOff.stderr, /The sign-off checks what CI will see/)
  assert.equal(committed.status, 0, committed.stderr)
  assert.equal(committed.stderr, '')
})

test('CI compares the client with the commit after the check, regenerating it first only where the project names its own check, which may not', () => {
  // Given a root generating its client, and one that doesn't
  const [generating, plain] = [rootOf(GENERATING), rootOf({ 'package.json': '{}' })]

  // When each root's CI steps after the check are read, under the pack's check and under one the project names
  const [after, named, none] = [pack.ciAfter('web', generating, AFTER), pack.ciAfter('web', generating, { ...AFTER, ownCheck: true }), pack.ciAfter('web', plain, { ...AFTER, ownCheck: true })]

  // Then under the pack's check, which has regenerated it, the generating root only fails on a changed, deleted or new file under the client; under the project's it regenerates first; and the other runs nothing
  const compare = ['sh', '-c', 'git diff --exit-code -- "$0" && test -z "$(git status --porcelain -- "$0")"', API_CLIENT]
  assert.deepEqual(after.map(({ run }) => run), [compare])
  assert.deepEqual(named.map(({ run }) => run), [['pnpm', 'generate:api'], compare])
  assert.ok(named.every(({ name }) => name), 'each step says what it does')
  assert.deepEqual(none, [])
})

const starterSetup = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'create', 'test', 'setup.ts'), 'utf8')
const handOf = (files, documents = [], root = '', extra = {}) => pack.hand({ read: rootOf(files), files: Object.keys(files).filter((file) => !file.includes('/')), check: [], mutation: null, documents, root, reformats: reformatsIn(rootOf(files), root), ...extra })

test('setup reports a root beside a REST backend\'s OpenAPI document that generates no client from it, naming the document', () => {
  // Given a react root beside a backend's committed document, with no Hey API config
  const steps = handOf({ 'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) }, ['../backend/openapi.json'])

  // When its steps by hand are read

  // Then it is asked for the config reading that document, the pinned generator, the script and the committed client, pointing to the reference
  assert.equal(steps.length, 1)
  assert.equal(steps[0].path, 'openapi-ts.config.ts')
  for (const part of ['../backend/openapi.json', '@hey-api/openapi-ts 0.99.0', 'generate:api', 'src/api/generated', 'references/openapi-client.md']) assert.ok(steps[0].todo.includes(part), part)
  // And, in the same step, msw at its pin, the "msw" plugin and the handlers' exclude, so setting up by hand takes one round
  for (const part of [`msw ${pack.create.pins.npm.msw}`, 'the "msw" plugin', 'src/api/generated/msw.gen.ts', 'tsconfig.app.json']) assert.ok(steps[0].todo.includes(part), part)
})

test('setup reports a generating root that lacks the script the check runs or the generated client, and nothing for one that has both', () => {
  // Given a root with the config but no script, one with the script but no client, one with all, and a root beside no document
  const { 'package.json': _, ...noScript } = GENERATING
  const { 'src/api/generated/client.gen.ts': __, ...noClient } = GENERATING
  const documents = ['../backend/openapi.json']

  // When each one's steps by hand are read
  const [script, client, ready, alone] = [handOf({ ...noScript, 'package.json': '{"scripts":{"test":"vitest run"},"devDependencies":{"msw":"3.0.10"}}' }, documents), handOf({ ...noClient, '../backend/openapi.json': '{}' }, documents), handOf(GENERATING, documents), handOf({ 'package.json': '{"scripts":{"test":"vitest run"}}' })]

  // Then the first is asked for the script, the second to generate and commit the client, and the others for nothing
  assert.deepEqual(script.map(({ path }) => path), ['package.json'])
  assert.match(script[0].todo, /"generate:api" script/)
  assert.deepEqual(client, [{ path: API_CLIENT, todo: 'is missing, though openapi-ts.config.ts generates it: run pnpm generate:api and commit it.' }])
  assert.deepEqual(ready, [])
  assert.deepEqual(alone, [])
})

/** shadcn's theme provider as its vite template writes it, injecting a <style> element to pause transitions. */
const SHADCN_THEME_PROVIDER = `import * as React from "react"

type Theme = "dark" | "light" | "system"
type ResolvedTheme = "dark" | "light"

type ThemeProviderProps = {
  children: React.ReactNode
  defaultTheme?: Theme
  storageKey?: string
  disableTransitionOnChange?: boolean
}

type ThemeProviderState = {
  theme: Theme
  setTheme: (theme: Theme) => void
}

const COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)"
const THEME_VALUES: Theme[] = ["dark", "light", "system"]

const ThemeProviderContext = React.createContext<
  ThemeProviderState | undefined
>(undefined)

function isTheme(value: string | null): value is Theme {
  if (value === null) {
    return false
  }

  return THEME_VALUES.includes(value as Theme)
}

function getSystemTheme(): ResolvedTheme {
  if (window.matchMedia(COLOR_SCHEME_QUERY).matches) {
    return "dark"
  }

  return "light"
}

function disableTransitionsTemporarily() {
  const style = document.createElement("style")
  style.appendChild(
    document.createTextNode(
      "*,*::before,*::after{-webkit-transition:none!important;transition:none!important}"
    )
  )
  document.head.appendChild(style)

  return () => {
    window.getComputedStyle(document.body)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        style.remove()
      })
    })
  }
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  if (target.isContentEditable) {
    return true
  }

  const editableParent = target.closest(
    "input, textarea, select, [contenteditable='true']"
  )
  if (editableParent) {
    return true
  }

  return false
}

export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "theme",
  disableTransitionOnChange = true,
  ...props
}: ThemeProviderProps) {
  const [theme, setThemeState] = React.useState<Theme>(() => {
    const storedTheme = localStorage.getItem(storageKey)
    if (isTheme(storedTheme)) {
      return storedTheme
    }

    return defaultTheme
  })

  const setTheme = React.useCallback(
    (nextTheme: Theme) => {
      localStorage.setItem(storageKey, nextTheme)
      setThemeState(nextTheme)
    },
    [storageKey]
  )

  const applyTheme = React.useCallback(
    (nextTheme: Theme) => {
      const root = document.documentElement
      const resolvedTheme =
        nextTheme === "system" ? getSystemTheme() : nextTheme
      const restoreTransitions = disableTransitionOnChange
        ? disableTransitionsTemporarily()
        : null

      root.classList.remove("light", "dark")
      root.classList.add(resolvedTheme)

      if (restoreTransitions) {
        restoreTransitions()
      }
    },
    [disableTransitionOnChange]
  )

  React.useEffect(() => {
    applyTheme(theme)

    if (theme !== "system") {
      return undefined
    }

    const mediaQuery = window.matchMedia(COLOR_SCHEME_QUERY)
    const handleChange = () => {
      applyTheme("system")
    }

    mediaQuery.addEventListener("change", handleChange)

    return () => {
      mediaQuery.removeEventListener("change", handleChange)
    }
  }, [theme, applyTheme])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) {
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return
      }

      if (isEditableTarget(event.target)) {
        return
      }

      if (event.key.toLowerCase() !== "d") {
        return
      }

      setThemeState((currentTheme) => {
        const nextTheme =
          currentTheme === "dark"
            ? "light"
            : currentTheme === "light"
              ? "dark"
              : getSystemTheme() === "dark"
                ? "light"
                : "dark"

        localStorage.setItem(storageKey, nextTheme)
        return nextTheme
      })
    }

    window.addEventListener("keydown", handleKeyDown)

    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [storageKey])

  React.useEffect(() => {
    const handleStorageChange = (event: StorageEvent) => {
      if (event.storageArea !== localStorage) {
        return
      }

      if (event.key !== storageKey) {
        return
      }

      if (isTheme(event.newValue)) {
        setThemeState(event.newValue)
        return
      }

      setThemeState(defaultTheme)
    }

    window.addEventListener("storage", handleStorageChange)

    return () => {
      window.removeEventListener("storage", handleStorageChange)
    }
  }, [defaultTheme, storageKey])

  const value = React.useMemo(
    () => ({
      theme,
      setTheme,
    }),
    [theme, setTheme]
  )

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  )
}

export const useTheme = () => {
  const context = React.useContext(ThemeProviderContext)

  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider")
  }

  return context
}
`

test('the theme provider pauses transitions through a class, not an injected style element a CSP without unsafe-inline blocks', () => {
  // Given shadcn's theme provider
  // When it is edited, then edited again
  const once = withThemeSwitchingClass(SHADCN_THEME_PROVIDER)
  const twice = withThemeSwitchingClass(once)

  // Then it no longer creates a style element, it toggles the class on <html> instead, and a second edit changes nothing
  assert.doesNotMatch(once, /createElement\("style"\)/)
  assert.match(once, /document\.documentElement\.classList\.add\("theme-switching"\)/)
  assert.match(once, /document\.documentElement\.classList\.remove\("theme-switching"\)/)
  assert.ok(once.includes('function isEditableTarget'), 'the rest of the file is kept')
  const [before, after] = SHADCN_THEME_PROVIDER.split(/function disableTransitionsTemporarily\(\) \{\n[\s\S]*?\n\}/)
  assert.ok(once.startsWith(before) && once.endsWith(after), 'the text around the function is kept as it was')
  assert.equal(twice, once)
})

test('a theme provider shadcn reshaped stops the edit, naming what it looked for', () => {
  // Given a theme provider without the function the edit replaces
  // When it is edited
  // Then it throws rather than leave the style element in
  assert.throws(() => withThemeSwitchingClass('export function ThemeProvider() {}\n'), /theme-provider\.tsx has no disableTransitionsTemporarily creating a <style> element/)
})

test('the stylesheet turns transitions off under the theme-switching class, once', () => {
  // Given shadcn's index.css
  const css = '@import "tailwindcss";\n\n@layer base {\n  html {\n    @apply font-sans;\n  }\n}'

  // When the rule is added, twice
  const once = withThemeSwitchingRule(css)

  // Then the rule follows what was there, for <html> and everything under it, and only once
  assert.ok(once.startsWith(css))
  assert.match(once, /\.theme-switching,\n\.theme-switching \*,\n\.theme-switching \*::before,\n\.theme-switching \*::after \{\n {2}-webkit-transition: none !important;\n {2}transition: none !important;\n\}\n$/)
  assert.equal(withThemeSwitchingRule(once), once)
})

test('the wizard edits the theme provider and the stylesheet after shadcn writes them', () => {
  // Given the create steps of an app
  const edits = pack.create.steps({ name: 'shop' }).filter(({ edit }) => edit).map(({ name, edit }) => `${name}: ${edit}`)

  // Then both edits are among them
  assert.ok(edits.includes('Pause theme transitions through a class the CSP allows: src/components/theme-provider.tsx'), edits.join('\n'))
  assert.ok(edits.includes('Style the class that pauses theme transitions: src/index.css'), edits.join('\n'))
})

test('the mutation sweep has Stryker delete its sandbox after a failed run too, since the root\u2019s lint would read it', () => {
  // Given the fragment's sweep command
  const { run } = pack.mutation

  // When its clean-up option is read
  // Then it always cleans, not only after a success
  assert.equal(run[run.indexOf('--cleanTempDir') + 1], 'always')
})

test('a new frontend\u2019s ESLint and Vitest leave out the copies of the root a stopped Stryker run leaves', () => {
  // Given shadcn's ESLint config and the starters, with the wizard's steps for a frontend alone and beside a backend
  const lintOf = (api) => pack.create.steps({ name: 'shop', api }).filter(({ edit }) => edit === 'eslint.config.js').reduce((text, { change }) => change(text), SHADCN_ESLINT)
  const starterAt = (path) => pack.create.steps({ name: 'shop' }).find(({ write }) => write === path).content()
  const eslint = lintOf(null)
  const besideBackend = lintOf(BACKEND)

  // When setup reads the root the wizard leaves
  const root = { 'package.json': JSON.stringify({ devDependencies: { vitest: '5.1.2' } }), 'eslint.config.js': eslint, 'vite.config.ts': starterAt('vite.config.ts'), 'stryker.config.json': starterAt('stryker.config.json') }
  const steps = handOf(root, [], 'web', { mutation: pack.mutation }).filter(({ todo }) => todo.includes('.stryker-tmp'))

  // Then ESLint's global ignores hold the folder, once, Vitest collects from src and test alone, a failed run cleans up, and nothing is left to do
  assert.match(eslint, /globalIgnores\(\["dist", '\.stryker-tmp'\]\)/)
  assert.match(besideBackend, /globalIgnores\(\["dist", '\.stryker-tmp', 'src\/api\/generated'\]\)/)
  assert.equal(withStrykerTempLintIgnored(eslint), eslint)
  assert.equal(JSON.parse(root['stryker.config.json']).cleanTempDir, 'always')
  assert.deepEqual(steps, [])
})

/** A package.json whose lint script lints the whole root. */
const LINTED = JSON.stringify({ scripts: { lint: 'eslint .' } })

test('setup reports a flat ESLint config that doesn\u2019t ignore Stryker\u2019s temp dir, and nothing once it does', () => {
  // Given a root on Stryker, under ESLint configs that ignore its temp dir in each way ESLint honours, or don't
  const configs = {
    none: 'export default []\n',
    others: "export default defineConfig([globalIgnores(['dist', 'coverage/**'])])\n",
    scoped: "export default [{ files: ['src/**'], ignores: ['.stryker-tmp/**'], rules: {} }]\n",
    commented: "export default [/* globalIgnores(['.stryker-tmp']) */]\n",
    unignored: "export default [globalIgnores(['.stryker-tmp', '!.stryker-tmp'])]\n",
    named: "export default [globalIgnores(['dist', '.stryker-tmp'])]\n",
    folder: "export default [globalIgnores(['.stryker-tmp/'])]\n",
    contents: "export default [{ name: 'ignores', ignores: ['**/.stryker-tmp/**'] }]\n",
    braces: "export default [{ ignores: ['**/{dist,.stryker-tmp}/**'] }]\n",
    dots: "export default [{ ignores: ['**/.*'], name: 'dots' }]\n",
    builtInCode: 'export default [globalIgnores([...IGNORED])]\n',
    byVariable: 'export default [globalIgnores(IGNORED)]\n',
    byShorthand: 'export default [{ ignores }]\n',
    shared: "import base from '../eslint.base.mjs'\nexport default [...base]\n",
    preset: `import { testRules } from './${TEST_RULES}'\nexport default [...testRules()]\n`,
    othersGitignore: "export default [includeIgnoreFile(join(import.meta.dirname, '../.gitignore'))]\n",
  }

  // When setup's steps are read
  const asked = Object.entries(configs).filter(([, eslint]) => handOf({ 'package.json': LINTED, 'eslint.config.js': eslint, 'stryker.config.json': '{ "testRunner": "vitest" }' }, [], 'web', { mutation: pack.mutation }).some(({ path, todo }) => path === 'eslint.config.js' && todo.includes(".stryker-tmp' to its globalIgnores")))

  // Then only a config that would lint the copies is named
  assert.deepEqual(asked.map(([name]) => name), ['none', 'others', 'scoped', 'commented', 'unignored', 'preset'])
  // And one including a .gitignore that holds the folder is not, nor a root whose sweep the sign-off doesn't run
  const byGit = { 'package.json': LINTED, '.gitignore': '.stryker-tmp/\n', 'eslint.config.js': 'export default [includeIgnoreFile(resolve(".gitignore"))]\n', 'stryker.config.json': '{ "testRunner": "vitest" }' }
  assert.deepEqual(handOf(byGit, [], 'web', { mutation: pack.mutation }), [])
  assert.deepEqual(handOf({ 'package.json': LINTED, 'eslint.config.js': configs.none }, [], 'web'), [])
})

test('setup follows the temp dir the Stryker config names, and asks nothing of one outside the root or built in code', () => {
  // Given a root whose ESLint config ignores Stryker's default folder, under Stryker configs naming their own, one of them by the sweep's command
  const root = (config) => ({ 'package.json': LINTED, 'eslint.config.js': "export default [globalIgnores(['.stryker-tmp'])]\n", ...config })
  const roots = {
    own: root({ 'stryker.config.json': '{ "testRunner": "vitest", "tempDirName": "tmp/stryker/" }' }),
    commented: root({ 'stryker.conf.mjs': "export default { testRunner: 'vitest', // tempDirName: 'other'\n}\n" }),
    outside: root({ 'stryker.config.json': '{ "testRunner": "vitest", "tempDirName": "../stryker" }' }),
    theRoot: root({ 'stryker.config.json': '{ "testRunner": "vitest", "tempDirName": "." }' }),
    builtInCode: root({ 'stryker.conf.mjs': "export default { testRunner: 'vitest', tempDirName: TEMP }\n" }),
    fromAnother: root({ 'stryker.conf.mjs': "import base from './base.mjs'\nexport default { ...base, testRunner: 'vitest' }\n" }),
  }
  const byCommand = { ...pack.mutation, run: ['pnpm', 'exec', 'stryker', 'run', 'config/stryker.json', '--mutate', '{targets}'] }

  // When setup's steps are read, and the folder the sweep clears
  const asked = Object.fromEntries(Object.entries(roots).map(([name, files]) => [name, handOf(files, [], 'web', { mutation: pack.mutation }).map(({ todo }) => /add '([^']+)' to its globalIgnores/.exec(todo)?.[1])]))
  const cleared = Object.fromEntries(Object.entries(roots).map(([name, files]) => [name, pack.mutation.scratch(rootOf(files), pack.mutation.run)?.dir ?? null]))
  const named = root({ 'config/stryker.json': '{ "tempDirName": "sandboxes" }' })

  // Then its own folder is asked for and cleared, and one that isn't a folder in the root never is
  assert.deepEqual(asked, { own: ['tmp/stryker'], commented: [], outside: [], theRoot: [], builtInCode: [], fromAnother: [] })
  assert.deepEqual(cleared, { own: 'tmp/stryker', commented: '.stryker-tmp', outside: null, theRoot: null, builtInCode: null, fromAnother: null })
  assert.match(handOf(named, [], 'web', { mutation: byCommand })[0].todo, /add 'sandboxes' to its globalIgnores/)
  assert.equal(pack.mutation.scratch(rootOf(named), byCommand.run).dir, 'sandboxes')
})

test('setup asks nothing of ESLint where a folder above Stryker\u2019s temp dir is ignored, or the lint script doesn\u2019t reach it', () => {
  // Given roots with no ignore of the folder itself: its parent ignored by ESLint and by an included .gitignore, and lint scripts on the whole root, on a folder, narrowed on the command line, on another config, and running no ESLint
  const root = (lint, more = {}) => ({ 'package.json': JSON.stringify({ scripts: { lint } }), 'eslint.config.js': 'export default []\n', ...more })
  const under = { 'stryker.config.json': '{ "testRunner": "vitest", "tempDirName": ".tmp/stryker" }' }
  const roots = {
    parent: root('eslint .', { ...under, 'eslint.config.js': "export default [globalIgnores(['.tmp'])]\n" }),
    parentByGit: root('eslint .', { ...under, '.gitignore': '.tmp\n', 'eslint.config.js': "export default [includeIgnoreFile(resolve('.gitignore'))]\n" }),
    notByGit: root('eslint .', { ...under, '.gitignore': 'dist\n', 'eslint.config.js': "export default [includeIgnoreFile(resolve('.gitignore'))]\n" }),
    noPath: root('eslint'),
    warnings: root('tsc && eslint . --max-warnings 0 --cache'),
    folder: root('eslint src'),
    folders: root('eslint src test --max-warnings 0'),
    narrowed: root('eslint . --ignore-pattern ".stryker-tmp"'),
    otherConfig: root('eslint . --config lint/eslint.mjs'),
    turbo: root('turbo lint'),
    none: root(undefined),
  }

  // When setup's steps are read
  const asked = Object.entries(roots).filter(([, files]) => handOf(files, [], 'web', { mutation: pack.mutation }).some(({ path, todo }) => path === 'eslint.config.js' && todo.includes('where Stryker copies'))).map(([name]) => name)

  // Then only the roots whose lint surely reads the copies are named
  assert.deepEqual(asked, ['notByGit', 'noPath', 'warnings'])
})

test('setup reports a Vitest config that would collect the tests in Stryker\u2019s copies, and nothing where its include or exclude keeps them out', () => {
  // Given a root on Stryker under Vitest configs, Vitest's own exclude holding only node_modules and .git
  const tests = {
    defaults: "environment: 'jsdom'",
    everywhere: "include: ['**/*.test.ts']",
    otherExclude: "exclude: [...configDefaults.exclude, 'e2e/**']",
    coverageOnly: "coverage: { exclude: ['.stryker-tmp/**'] }",
    anchored: "include: ['{src,test}/**/*.{test,spec}.{ts,tsx}'], coverage: { include: ['**/*.ts'] }",
    excluded: "exclude: [...configDefaults.exclude, '.stryker-tmp/**']",
    byVariable: 'exclude: EXCLUDED',
    byShorthand: 'exclude',
    aFolder: "dir: 'src'",
    shared: '...shared',
  }
  const root = (test) => ({ 'package.json': JSON.stringify({ devDependencies: { vitest: '5.1.2' } }), 'vite.config.ts': `export default defineConfig({ test: { ${test} } })\n`, 'stryker.config.json': '{ "testRunner": "vitest" }' })

  // When setup's steps are read
  const asked = Object.entries(tests).filter(([, test]) => handOf(root(test), [], 'web', { mutation: pack.mutation }).some(({ path, todo }) => path === 'vite.config.ts' && todo.includes("'.stryker-tmp/**'")))

  // Then only a config whose include reaches the folder without an exclude of it is named
  assert.deepEqual(asked.map(([name]) => name), ['defaults', 'everywhere', 'otherExclude', 'coverageOnly'])
  // And nothing is said of a config merged or wrapped, one with a root of its own, or a script that looks in one folder
  const config = "test: { environment: 'jsdom' }"
  const unsure = [
    { 'vite.config.ts': `export default mergeConfig(base, defineConfig({ ${config} }))\n` },
    { 'vite.config.ts': `export default withPaths({ ${config} })\n` },
    { 'vite.config.ts': `export default defineConfig({ root: 'app', ${config} })\n` },
    { 'package.json': JSON.stringify({ scripts: { test: 'vitest run --dir src' }, devDependencies: { vitest: '5.1.2' } }) },
  ].map((files) => handOf({ ...root("environment: 'jsdom'"), ...files }, [], 'web', { mutation: pack.mutation }).filter(({ todo }) => todo.includes('where Stryker copies')))
  assert.deepEqual(unsure, [[], [], [], []])
})

test('the mutation sweep needs Stryker resolvable in the root', () => {
  // Given the fragment's readiness checks
  const checks = pack.ready

  // When they are read
  const [stryker] = checks

  // Then one check, for the mutation gate, asks the root's pnpm for Stryker's version
  assert.equal(checks.length, 1)
  assert.deepEqual([stryker.gate, stryker.command, stryker.args], ['mutation', 'pnpm', ['exec', 'stryker', '--version']])
})

test('the starter files beside a document are every file under the folder given, at any depth', () => {
  // Given an API starter folder holding a file that overrides a base starter and a new one nested deeper
  const dir = tempDir('react-api-starters-')
  for (const path of ['test/setup.ts', 'src/features/notes/Notes.tsx']) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), '')
  }

  // When its files are listed
  const files = apiStarterFiles(dir)

  // Then both are, by their paths in the folder
  assert.deepEqual(files, ['src/features/notes/Notes.tsx', 'test/setup.ts'])
  rmSync(dir, { recursive: true, force: true })
})

test('beside a document, the scaffold writes every file under create/api/, in place of the base starter at the same path', () => {
  // Given the API starter folder, and a frontend scaffolded beside a document
  const folder = fileURLToPath(new URL('create/api/', import.meta.url))
  const writes = pack.create.steps({ name: 'shop', api: BACKEND }).filter(({ write }) => write)

  // When the files it writes are read
  const written = (path) => writes.filter(({ write }) => write === path)

  // Then each file in the folder is written once, with that file's content
  for (const path of apiStarterFiles(folder)) {
    assert.equal(written(path).length, 1, path)
    assert.equal(written(path)[0].content(), readFileSync(join(folder, path), 'utf8'), path)
  }
})

/** A desktop app's backend as its shell tells the frontend of it: on a host of its own, behind the UI token, with no compose beside it. */
const DESKTOP_BACKEND = { host: '127.0.0.1', port: 8080, headers: { Authorization: 'Bearer dev' }, document: '../backend/openapi.json' }

test('beside a backend compose runs, the Playwright config gains stack projects that only CI, the sign-off and test:e2e:stack run', () => {
  // Given a frontend told the backend's document, the pairing the wizard builds for compose

  // When the wizard plans it over shadcn's files
  const config = scaffolded(BACKEND)['playwright.config.ts']

  // Then the stack projects join a run only in CI, the sign-off or with STACK set, under a global timeout
  assert.match(config, /^const STACK = Boolean\(\s*process\.env\.CI \|\| process\.env\.STACK \|\| process\.env\.SKRYMER_AI_SIGN_OFF\s*\)$/m)
  assert.match(config, /\.\.\.\(STACK && \{ globalTimeout: \d+ \* 60_000 \}\)/)
  assert.match(config, /\.\.\.\(STACK\s*\?\s*\[/)
  // And the mocked project skips the stack folder by its absolute path, and the stack projects look only in it
  assert.match(config, /name: "chromium",\n\s+testIgnore: STACK_FILES,/)
  assert.equal(config.match(/testDir: "\.\/e2e\/stack",/g)?.length, 3)
  // And the setup project brings the stack up once, unretried, the specs running at its URL after it
  assert.match(config, /name: "stack-up",\n\s+testDir: "\.\/e2e\/stack",\n\s+testMatch: "stack\.setup\.ts",\n\s+retries: 0,\n\s+teardown: "stack-down",/)
  assert.match(config, /name: "stack-down",\n\s+testDir: "\.\/e2e\/stack",\n\s+testMatch: "stack\.teardown\.ts",\n\s+retries: 0,/)
  assert.match(config, /name: "stack",\n\s+testDir: "\.\/e2e\/stack",\n\s+dependencies: \["stack-up"\],\n\s+use: \{ \.\.\.CHROMIUM, baseURL: STACK_URL \}/)
})

/** The Playwright projects [config]'s text declares for [env], its imports stood in for: only a browser's project has a device. */
function browserProjects(config, env) {
  const body = config.replace(/^import .*$/gm, '').replace('export default', 'return')
  const { projects } = new Function('DEV_PORT', 'defineConfig', 'devices', 'STACK_FILES', 'STACK_URL', 'process', body)(24123, (it) => it, { 'Desktop Chrome': { device: 'Desktop Chrome' } }, '', '', { env })
  return projects.filter(({ use }) => use?.device)
}

test('every browser project of a scaffolded Playwright config shows scrollbars, so a layout has the width the app has', () => {
  // Given the configs the wizard writes for a frontend alone and beside a backend compose runs
  const [alone, stack] = [undefined, BACKEND].map((api) => scaffolded(api)['playwright.config.ts'])

  // When each is read as CI runs it
  const projects = [alone, stack].map((config) => browserProjects(config, { CI: '1' }))

  // Then every browser project, the real-stack journeys' included, leaves out the flag that hides them
  assert.deepEqual(projects.map((each) => each.map(({ name }) => name)), [['chromium'], ['chromium', 'stack']])
  for (const { name, use } of projects.flat()) assert.deepEqual(use.launchOptions, { ignoreDefaultArgs: ['--hide-scrollbars'] }, name)
})

test('beside a backend compose runs, package.json gains test:e2e:stack, which runs the stack projects alone', () => {
  // Given the wizard's steps for a frontend beside a backend compose runs, and for one alone
  const scripts = (api) => {
    let pkg = '{ "scripts": {} }'
    for (const step of pack.create.steps({ name: 'shop', api })) if (step.edit === 'package.json') pkg = step.change(pkg)
    return JSON.parse(pkg).scripts
  }

  // When their package.json edits are applied
  const beside = scripts(BACKEND)
  const alone = scripts(undefined)

  // Then only the frontend beside the stack has the script, setting STACK for the stack project and its setup
  assert.equal(beside['test:e2e:stack'], 'STACK=1 playwright test --project=stack')
  assert.equal(alone['test:e2e:stack'], undefined)
})

/** The stack starter's helper, copied under [checkout]/frontend, and imported. */
async function stackHelper(checkout) {
  const frontend = join(checkout, 'frontend')
  const helper = join(frontend, 'e2e', 'stack', 'support', 'stack.ts')
  mkdirSync(dirname(helper), { recursive: true })
  writeFileSync(join(frontend, 'package.json'), '{ "type": "module" }\n')
  writeFileSync(helper, readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'create', 'stack', 'e2e', 'stack', 'support', 'stack.ts'), 'utf8'))
  return { frontend, ...(await import(pathToFileURL(helper).href)) }
}

test('the stack helper anchors the stack folder, names a compose project per checkout, and lets one run at a time hold it', async () => {
  // Given two checkouts of the same app under folders named stack, one of them with a space and capitals
  const temp = tempDir('stack-helper-')
  try {
    const one = await stackHelper(join(temp, 'stack', 'Shop App'))
    const two = await stackHelper(join(temp, 'other', 'stack', 'Shop App'))

    // When their stack files, compose projects and URLs are read
    // Then the mocked specs stay out of the stack folder however the checkout's path is named
    assert.ok(one.STACK_FILES.test(join(one.frontend, 'e2e', 'stack', 'smoke.spec.ts')))
    assert.ok(!one.STACK_FILES.test(join(one.frontend, 'e2e', 'home.spec.ts')))
    assert.ok(!two.STACK_FILES.test(join(one.frontend, 'e2e', 'stack', 'smoke.spec.ts')))
    // And each checkout gets its own project, named as compose allows
    for (const { PROJECT } of [one, two]) assert.match(PROJECT, /^[a-z0-9][a-z0-9_-]*$/)
    assert.notEqual(one.PROJECT, two.PROJECT)
    // And the stack is published on loopback only
    assert.match(one.STACK_URL, /^http:\/\/127\.0\.0\.1:\d+$/)

    // When another live run holds the first checkout's stack
    writeFileSync(one.LOCK, String(process.ppid))
    // Then this run can't claim it, and leaves it to that run
    assert.throws(() => one.claim(), new RegExp(`pid ${process.ppid}`))
    assert.equal(one.claimed(), false)

    // When the run holding it is gone
    const gone = spawnSync('true').pid
    writeFileSync(one.LOCK, String(gone))
    // Then this run claims it
    one.claim()
    assert.equal(one.claimed(), true)
    rmSync(one.LOCK, { force: true })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('the stack comes up from the roots\' images under the production overlay, and the teardown keeps its logs before removing its volumes', () => {
  // Given a frontend scaffolded beside a backend compose runs
  const files = scaffolded(BACKEND)

  // When its stack helper, setup and teardown are read
  const stack = files['e2e/stack/support/stack.ts']

  // Then compose runs without blocking the worker, so Playwright's timeouts hold
  assert.match(stack, /spawn\(\s*"docker"/)
  assert.doesNotMatch(stack, /execFileSync|spawnSync/)
  // And it builds from compose.yaml, comes up under compose.prod.yaml and waits, clearing a stopped run's volumes first
  assert.match(stack, /const FILES = \["compose\.yaml", "compose\.prod\.yaml"\]/)
  assert.match(stack, /compose\(\["compose\.yaml"\], \["build"\]\)/)
  assert.match(stack, /"up",\s+"--detach",\s+"--wait"/)
  assert.match(stack, /export async function stackUp\(\) \{\n\s+claim\(\)\n(?:\s*\/\/[^\n]*\n)*\s+await compose\(FILES, DOWN\)/)
  assert.match(stack, /const DOWN = \["down", "--volumes", "--remove-orphans"\]/)
  // And the teardown writes the stack's logs before it goes, attaching them to the report
  assert.match(stack, /\["logs", "--no-color"\], log\)/)
  assert.match(files['e2e/stack/stack.setup.ts'], /await stackUp\(\)/)
  assert.match(files['e2e/stack/stack.teardown.ts'], /await stackDown\(log\)/)
  assert.match(files['e2e/stack/stack.teardown.ts'], /attach\("compose\.log"/)
})

test('the stack specs smoke-test the app and walk a journey to the literal greeting, beside a request fixture typed by the generated types', () => {
  // Given a frontend scaffolded beside a backend compose runs
  const files = scaffolded(BACKEND)

  // When its stack fixtures and specs are read
  const fixtures = files['e2e/stack/support/fixtures.ts']
  const specs = Object.entries(files).filter(([path]) => /^e2e\/stack\/.+\.spec\.ts$/.test(path))

  // Then the fixture reaches the API through `request`, typed by types.gen, and hands out keys unique to the test and its retry
  assert.match(fixtures, /^import type \{\s*GreetData,\s*GreetResponse,?\s*\} from "\.\.\/\.\.\/\.\.\/src\/api\/generated\/types\.gen"$/m)
  assert.match(fixtures, /async \(\{ request \}, use\) =>/)
  assert.match(fixtures, /testId/)
  assert.match(fixtures, /\bretry\b/)
  assert.doesNotMatch(fixtures, /msw|page\.route|\/api\/test\//)
  // And a smoke test and a journey import that test, each marking Given, When and Then
  assert.deepEqual(specs.map(([path]) => path).sort(), ['e2e/stack/greeting.spec.ts', 'e2e/stack/smoke.spec.ts'])
  for (const [path, spec] of specs) {
    assert.match(spec, /^import \{ expect, test \} from "\.\/support\/fixtures"$/m, path)
    for (const marker of ['Given', 'When', 'Then']) assert.match(spec, new RegExp(`// (?:.*, )?${marker} \\S`), `${path} ${marker}`)
  }
  // And the journey asserts the greeting's words, not what the API answers
  assert.match(files['e2e/stack/greeting.spec.ts'], /toHaveText\(\s*"Hello, Ada!"\s*\)/)
  assert.doesNotMatch(files['e2e/stack/greeting.spec.ts'], /greetings\.greet/)
})

test('the stack-journey eval embeds the stack starters word for word, but for the unique helper it leaves out', () => {
  // Given the adds-a-stack-journey scaffold, a copy of what the wizard writes beside a backend compose runs
  const here = dirname(fileURLToPath(import.meta.url))
  const scaffold = readFileSync(join(here, '../web-e2e/evals/e2e-testing-adds-a-stack-journey/scaffold.sh'), 'utf8')

  // When its heredocs of files under create/stack/ are cut out
  const copies = Object.fromEntries([...scaffold.matchAll(/^cat > (\S+) <<'SCAFFOLD_EOF'\n([^]*?)^SCAFFOLD_EOF\n/gm)].filter(([, path]) => existsSync(join(here, 'create', 'stack', path))).map(([, path, body]) => [path, body]))

  // Then every stack starter is there as create/stack/ holds it now, the fixtures without the unique helper
  const fixtures = 'e2e/stack/support/fixtures.ts'
  const starters = apiStarterFiles(join(here, 'create', 'stack'))
  assert.deepEqual(Object.keys(copies).sort(), [...starters].sort())
  for (const path of starters) {
    const starter = readFileSync(join(here, 'create', 'stack', path), 'utf8')
    const expected = path === fixtures ? starter.replace(/\n\nlet sequence = 0\n[^]*$/, '\n') : starter
    if (path === fixtures) assert.notEqual(expected, starter, 'the starter fixtures lost their unique helper')
    assert.equal(copies[path], expected, `${path} drifted from create/stack/${path}`)
  }
})

test('a frontend alone, or a desktop app\'s, gets no stack project', () => {
  // Given a frontend alone, one told only a port, and a desktop app's beside its backend
  for (const api of [undefined, { port: 8080 }, DESKTOP_BACKEND]) {
    // When the wizard plans it over shadcn's files
    const files = scaffolded(api)

    // Then no stack file is written, and the Playwright config is the base starter's
    assert.deepEqual(Object.keys(files).filter((path) => path.includes('stack')), [], JSON.stringify(api))
    assert.equal(files['playwright.config.ts'], readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'create', 'playwright.config.ts'), 'utf8'))
  }
})

const TESTED = { 'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) }
/** The CSP each case of a root is under, as the provider step says it. */
const UNDER = {
  none: "no policy this root sets is one, so nothing blocks it yet; change it before the app is served under such a policy, as a desktop shell serves its renderer.",
  page: "this root's index.html sets such a policy, so the browser blocks it on every theme change.",
  desktop: "the desktop shell beside this root, ../desktop, serves it under such a policy: its CSP reports a violation on startup, so the desktop verify fails every walk.",
}
const providerTodo = (under) =>
  `injects a <style> element in disableTransitionsTemporarily to pause transitions while the theme changes, which a Content Security Policy without 'unsafe-inline' in style-src blocks: ${under} Toggle a class on <html> instead, the form the react pack writes into a new app: replace the lines that create the <style> element and append it to document.head with \`document.documentElement.classList.add("theme-switching")\`, and the call that removes the element with \`document.documentElement.classList.remove("theme-switching")\`, keeping the requestAnimationFrame calls around it.`
const PROVIDER_TODO = providerTodo(UNDER.none)
const RULE_TODO =
  'lacks the rule the theme provider\'s "theme-switching" class turns transitions off by. Add it: `.theme-switching, .theme-switching *, .theme-switching *::before, .theme-switching *::after { -webkit-transition: none !important; transition: none !important; }`.'

test('setup reports a theme provider that still injects a <style> element, with the exact change, and the rule its stylesheet lacks', () => {
  // Given a root whose shadcn theme provider predates the class form, its stylesheet without the rule, and one whose stylesheet has it
  const css = '@import "tailwindcss";\n'
  const [bare, styled] = [css, withThemeSwitchingRule(css)].map((sheet) => handOf({ ...TESTED, 'src/components/theme-provider.tsx': SHADCN_THEME_PROVIDER, 'src/index.css': sheet }))

  // When their steps by hand are read

  // Then the provider is asked to toggle the class instead, and the stylesheet for the rule only where it lacks it
  assert.deepEqual(bare, [
    { path: 'src/components/theme-provider.tsx', todo: PROVIDER_TODO },
    { path: 'src/index.css', todo: RULE_TODO },
  ])
  assert.deepEqual(styled, [{ path: 'src/components/theme-provider.tsx', todo: PROVIDER_TODO }])
})

test('setup reports the injected <style> element in a provider its formatter rewrote to single quotes', () => {
  // Given shadcn's theme provider with its strings single-quoted
  const steps = handOf({ ...TESTED, 'src/components/theme-provider.tsx': SHADCN_THEME_PROVIDER.replaceAll('"', "'"), 'src/index.css': withThemeSwitchingRule('') })

  // When its steps by hand are read

  // Then the provider is still reported
  assert.deepEqual(steps, [{ path: 'src/components/theme-provider.tsx', todo: PROVIDER_TODO }])
})

test('setup says which Content Security Policy blocks the injected <style> element: the page\'s own, a desktop shell\'s beside the root, or none yet', () => {
  // Given the old provider in a root whose index.html sets a strict policy, one whose policy allows inline styles, one beside a desktop shell, and one under no policy
  const old = { ...TESTED, 'src/components/theme-provider.tsx': SHADCN_THEME_PROVIDER, 'src/index.css': withThemeSwitchingRule('') }
  const page = (policy) => `<!doctype html>\n<html>\n  <head>\n    <meta\n      content="${policy}"\n      http-equiv="Content-Security-Policy"\n    />\n  </head>\n</html>\n`
  const roots = [
    { ...old, 'index.html': page("default-src 'self'; img-src data:") },
    { ...old, 'index.html': page("default-src 'self'; style-src 'self' 'unsafe-inline'") },
    { ...old, '../desktop/package.json': JSON.stringify({ devDependencies: { electron: '41.0.0' } }) },
    { ...old, 'index.html': page("script-src 'self'") },
  ]

  // When each one's steps by hand are read
  const todos = roots.map((files) => handOf(files).map(({ todo }) => todo))

  // Then each names what blocks it, and a policy that allows inline styles or never governs them counts as none
  assert.deepEqual(todos, [[providerTodo(UNDER.page)], [PROVIDER_TODO], [providerTodo(UNDER.desktop)], [PROVIDER_TODO]])
})

test('setup finds the injected <style> element however the provider\'s function is written', () => {
  // Given shadcn's function with a return type, as an arrow const, and at the very end of the file with no newline after it
  const typed = SHADCN_THEME_PROVIDER.replace('function disableTransitionsTemporarily() {', 'function disableTransitionsTemporarily(): () => void {')
  const arrow = SHADCN_THEME_PROVIDER.replace('function disableTransitionsTemporarily() {', 'const disableTransitionsTemporarily = (): (() => void) => {')
  const body = /function disableTransitionsTemporarily\(\) \{\n[\s\S]*?\n\}\n/.exec(SHADCN_THEME_PROVIDER)[0]
  const last = `${SHADCN_THEME_PROVIDER.replace(body, '')}\n${body.trimEnd()}`
  const css = { 'src/index.css': withThemeSwitchingRule('') }

  // When each one's steps by hand are read
  const steps = [typed, arrow, last].map((provider) => handOf({ ...TESTED, ...css, 'src/components/theme-provider.tsx': provider }))

  // Then each is reported
  assert.deepEqual(steps, [0, 1, 2].map(() => [{ path: 'src/components/theme-provider.tsx', todo: PROVIDER_TODO }]))
})

test('setup takes the rule from any stylesheet the entry loads, not only index.css', () => {
  // Given the class form whose rule sits in a stylesheet main.tsx imports, and in one index.css @imports
  const provider = { 'src/components/theme-provider.tsx': withThemeSwitchingClass(SHADCN_THEME_PROVIDER) }
  const roots = [
    { ...provider, 'src/main.tsx': 'import "./index.css"\nimport "./styles/theme.css"\n', 'src/index.css': '@import "tailwindcss";\n', 'src/styles/theme.css': withThemeSwitchingRule('') },
    { ...provider, 'src/main.tsx': "import './index.css'\n", 'src/index.css': '@import "tailwindcss";\n@import "./styles/motion.css";\n', 'src/styles/motion.css': withThemeSwitchingRule('') },
  ]

  // When each one's steps by hand are read
  const steps = roots.map((files) => handOf({ ...TESTED, ...files }))

  // Then neither is asked for the rule
  assert.deepEqual(steps, [[], []])
})

test('setup reports the rule a theme provider in the class form lacks, once the provider is changed', () => {
  // Given a provider already in the class form, beside a stylesheet without the rule
  const steps = handOf({ ...TESTED, 'src/components/theme-provider.tsx': withThemeSwitchingClass(SHADCN_THEME_PROVIDER), 'src/index.css': '@import "tailwindcss";\n' })

  // When its steps by hand are read

  // Then only the stylesheet is asked for the rule
  assert.deepEqual(steps, [{ path: 'src/index.css', todo: RULE_TODO }])
})

test('setup reports nothing for a theme provider in the class form with its rule, one that is not shadcn\'s, or none at all', () => {
  // Given a provider in the class form beside its rule, the class form beside another <style> element, the class form as an arrow const, a provider of another library injecting its own, and a root with no provider
  const classForm = withThemeSwitchingClass(SHADCN_THEME_PROVIDER)
  const another = "export function disableAnimation() {\n  const css = document.createElement('style')\n  document.head.appendChild(css)\n  return () => css.remove()\n}\n"
  const roots = [
    { 'src/components/theme-provider.tsx': classForm, 'src/index.css': withThemeSwitchingRule('') },
    { 'src/components/theme-provider.tsx': `${classForm}\nexport const printStyle = () => document.createElement("style")\n`, 'src/index.css': withThemeSwitchingRule('') },
    { 'src/components/theme-provider.tsx': classForm.replace('function disableTransitionsTemporarily() {', 'const disableTransitionsTemporarily = (): (() => void) => {'), 'src/index.css': withThemeSwitchingRule('') },
    { 'src/components/theme-provider.tsx': another, 'src/index.css': '' },
    {},
  ]

  // When each one's steps by hand are read
  const steps = roots.map((files) => handOf({ ...TESTED, ...files }))

  // Then none is reported
  assert.deepEqual(steps, [[], [], [], [], []])
})

/** shadcn's eslint.config.js, as its Vite template writes it. */
const SHADCN_ESLINT = `import js from "@eslint/js"
import globals from "globals"
import reactHooks from "eslint-plugin-react-hooks"
import reactRefresh from "eslint-plugin-react-refresh"
import tseslint from "typescript-eslint"
import { defineConfig, globalIgnores } from "eslint/config"

export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
])
`

test('the wizard turns React\'s rules of hooks off under e2e/, where a Playwright fixture hands its value to use(), once', () => {
  // Given shadcn's ESLint config, and the wizard's steps for a frontend alone
  const config = SHADCN_ESLINT
  const steps = pack.create.steps({ name: 'shop' })

  // When the rule is turned off for the specs, twice
  const changed = withE2eHooksOff(config)

  // Then an entry for e2e/ turns the rule off after shadcn's own, and a second pass changes nothing
  assert.match(changed, /  },\n  \{ files: \['e2e\/\*\*'\], rules: \{ 'react-hooks\/rules-of-hooks': 'off' \} \},\n\]\)\n$/)
  assert.equal(withE2eHooksOff(changed), changed)
  // And every frontend gets it, before the MSW preset is spread last
  assert.ok(steps.some(({ edit, change }) => edit === 'eslint.config.js' && change === withE2eHooksOff))
  assert.match(withMswBans(changed), /'off' \} \},\n  \.\.\.mswBans\(\{ generatedHandlers: true \}\),\n\]\)\n$/)
  // And a config the edit can't place the entry in is refused, naming the file
  assert.throws(() => withE2eHooksOff('module.exports = {}\n'), /eslint\.config\.js/)
})

test('the wizard spreads the MSW lint preset last in shadcn\'s ESLint config, with the ban on hand-written handlers on, once', () => {
  // Given shadcn's ESLint config
  const config = SHADCN_ESLINT

  // When the preset is wired in, twice
  const wired = withMswBans(config)

  // Then the preset's copy is imported after the other imports, and spread with generatedHandlers as the array's last entry
  assert.match(wired, new RegExp(`import \\{ defineConfig, globalIgnores \\} from "eslint/config"\\nimport \\{ mswBans \\} from "\\./${MSW_PRESET.replace('.', '\\.')}"\\n`))
  assert.match(wired, /  },\n  \.\.\.mswBans\(\{ generatedHandlers: true \}\),\n\]\)\n$/)
  assert.equal(withMswBans(wired), wired)
  // And a config the edit can't place the spread in is refused, naming the file
  assert.throws(() => withMswBans('module.exports = {}\n'), /eslint\.config\.js/)
})

test('a root generating its MSW handlers gets the web-e2e pack\'s MSW lint preset copied in, and a root generating none gets none', () => {
  // Given a root generating its handlers, one whose config leaves the msw plugin out and that has no msw, and one with no Hey API config
  const without = GENERATING['openapi-ts.config.ts'].replace(/^\s*"msw",\n/m, '')
  const roots = [GENERATING, { ...GENERATING, 'openapi-ts.config.ts': without, 'package.json': '{}' }, { 'package.json': '{}' }]

  // When each root's copies are read
  const [generating, noHandlers, plain] = roots.map((files) => pack.copies({ read: rootOf(files), files: Object.keys(files) }))

  // Then only the first gets the preset, copied from the web-e2e pack's lint folder
  assert.deepEqual(generating, [{ path: MSW_PRESET, from: { pack: 'web-e2e', path: 'lint/eslint-msw.mjs' } }])
  assert.deepEqual([noHandlers, plain], [[], []])
})

test('setup reports a root generating its MSW handlers whose ESLint config lacks the preset, or spreads it without generatedHandlers, as the step that fixes each', () => {
  // Given a generating root with no MSW preset in its ESLint config, one spreading it without the ban, one turning the ban on in a comment only, and one with the ban on
  const documents = ['../backend/openapi.json']
  const configs = {
    missing: SHADCN_ESLINT,
    withoutBan: withMswBans(SHADCN_ESLINT).replace('mswBans({ generatedHandlers: true })', "mswBans({ apiModules: ['~/api/client'] })"),
    commented: withMswBans(SHADCN_ESLINT).replace('mswBans({ generatedHandlers: true })', 'mswBans() // generatedHandlers: true'),
    banned: withMswBans(SHADCN_ESLINT),
  }

  // When each one's steps by hand are read
  const steps = Object.fromEntries(Object.entries(configs).map(([name, config]) => [name, handOf({ ...GENERATING, 'eslint.config.js': config }, documents)]))

  // Then the first is asked to import the copy and spread it last with the ban on, the next two to turn the ban on, each at the ESLint config, and the last for nothing
  assert.deepEqual(steps.missing.map(({ path }) => path), ['eslint.config.js'])
  for (const part of [`import { mswBans } from "./${MSW_PRESET}"`, '...mswBans({ generatedHandlers: true })', 'last', 'handle<Operation>', 'skills/msw/REFERENCE.md']) assert.ok(steps.missing[0].todo.includes(part), part)
  for (const each of [steps.withoutBan, steps.commented]) {
    assert.deepEqual(each.map(({ path }) => path), ['eslint.config.js'])
    assert.match(each[0].todo, /generatedHandlers: true[^]*handle<Operation>/)
  }
  assert.deepEqual(steps.banned, [])
})

test('a root with Vitest and a flat ESLint config gets the test preset copied in, and is asked to spread it until it does', () => {
  // Given a root in web/ with Vitest and shadcn's ESLint config, the same wired by the wizard, one importing the preset from elsewhere, one on Prettier, and two roots lacking Vitest or a flat config
  const vitest = JSON.stringify({ devDependencies: { vitest: '5.1.2' } })
  const bare = { 'package.json': vitest, 'eslint.config.js': SHADCN_ESLINT }
  const wired = { ...bare, 'eslint.config.js': withTestRules(SHADCN_ESLINT) }
  const elsewhere = { ...wired, 'eslint.config.js': wired['eslint.config.js'].replace(TEST_RULES, 'lint/tests.mjs') }
  const formatted = { ...wired, 'package.json': JSON.stringify({ devDependencies: { vitest: '5.1.2', prettier: '3.6.2' } }) }
  const noVitest = { ...bare, 'package.json': '{}' }
  const legacy = { 'package.json': vitest, '.eslintrc.cjs': 'module.exports = {}\n' }

  // When each one's copies and steps by hand are read
  const copies = [bare, noVitest, legacy].map((files) => pack.copies({ read: rootOf(files), files: Object.keys(files) }))
  const [retired] = pack.copies({ read: rootOf({ ...noVitest, [TEST_RULES]: '// the preset\n' }), files: [] })
  const steps = [bare, wired, elsewhere, formatted, { ...formatted, '.prettierignore': withPresetsFormatIgnored('') }, noVitest, legacy].map((files) => handOf(files, [], 'web'))

  // Then only the first kind of root gets the copy, from this pack, and a copy whose reason went is named for deleting
  assert.deepEqual(copies, [[{ path: TEST_RULES, from: { pack: 'react', path: 'lint/eslint-tests.mjs' } }], [], []])
  assert.match(retired.retired, /Vitest/)
  // And each root is asked for what it lacks alone: the spread, the copy's import, the Prettier ignore
  assert.deepEqual(steps.map((each) => each.map(({ path }) => path)), [['eslint.config.js'], [], ['eslint.config.js'], ['.prettierignore'], [], [], []])
  assert.ok(steps[0][0].todo.includes(`import { testRules } from "./${TEST_RULES}"`) && steps[0][0].todo.includes('...testRules({ vitest })') && steps[0][0].todo.includes('pnpm add --save-dev --save-exact @vitest/eslint-plugin@'), steps[0][0].todo)
  assert.match(steps[2][0].todo, /another file/)
  // And a CommonJS config that requires the copy is asked for nothing
  const { 'eslint.config.js': _, ...manifest } = bare
  assert.deepEqual(handOf({ ...manifest, 'eslint.config.cjs': `const { testRules } = require('./${TEST_RULES}')\nmodule.exports = [...testRules({ vitest: require('@vitest/eslint-plugin') })]\n` }, [], 'web'), [])
  assert.ok(steps[3][0].todo.includes(TEST_RULES))
})

test('a root on Tailwind with a flat ESLint config gets the styling preset copied in, and is asked to spread it until it does', () => {
  // Given a root in web/ on Tailwind with shadcn's ESLint config, the same wired by the wizard, one importing the preset from elsewhere, one on Prettier, and two roots lacking Tailwind or a flat config
  const pkg = (more = {}) => JSON.stringify({ dependencies: { tailwindcss: '^4.1.17' }, devDependencies: more })
  const bare = { 'package.json': pkg(), 'eslint.config.js': SHADCN_ESLINT }
  const wired = { ...bare, 'eslint.config.js': withThemeRules(SHADCN_ESLINT) }
  const elsewhere = { ...wired, 'eslint.config.js': wired['eslint.config.js'].replace(THEME_RULES, 'lint/theme.mjs') }
  const formatted = { ...wired, 'package.json': pkg({ prettier: '3.6.2' }) }
  const noTailwind = { ...bare, 'package.json': '{}' }
  const legacy = { 'package.json': pkg(), '.eslintrc.cjs': 'module.exports = {}\n' }

  // When each one's copies and steps by hand are read
  const copies = [bare, noTailwind, legacy].map((files) => pack.copies({ read: rootOf(files), files: Object.keys(files) }))
  const [retired] = pack.copies({ read: rootOf({ ...noTailwind, [THEME_RULES]: '// the preset\n' }), files: [] })
  const steps = [bare, wired, elsewhere, formatted, { ...formatted, '.prettierignore': withPresetsFormatIgnored('') }, noTailwind, legacy].map((files) => handOf(files, [], 'web'))

  // Then only the first kind of root gets the copy, from this pack, and a copy whose reason went is named for deleting
  assert.deepEqual(copies, [[{ path: THEME_RULES, from: { pack: 'react', path: 'lint/eslint-theme.mjs' } }], [], []])
  assert.match(retired.retired, /Tailwind/)
  // And each root is asked for what it lacks alone: the spread with the plugin's install, the copy's import, the Prettier ignore
  assert.deepEqual(steps.map((each) => each.map(({ path }) => path)), [['eslint.config.js'], [], ['eslint.config.js'], ['.prettierignore'], [], [], []])
  assert.match(steps[0][0].todo, /pnpm add --save-dev --save-exact eslint-plugin-better-tailwindcss@\d[^]*import \{ themeRules \} from "\.\/eslint\/theme-rules\.mjs"[^]*\.\.\.themeRules\(\{ tailwind \}\)/)
  assert.match(steps[2][0].todo, /another file/)
  // And one that has the plugin installed is not told to install it
  assert.doesNotMatch(handOf({ ...bare, 'package.json': pkg({ 'eslint-plugin-better-tailwindcss': '4.12.0' }) }, [], 'web')[0].todo, /pnpm add/)
})

test('the wizard holds every frontend to its own theme, and takes the stock type off the screen shadcn starts it with', () => {
  // Given the wizard's steps for a frontend alone and one beside a backend
  const plans = [undefined, BACKEND].map((api) => pack.create.steps({ name: 'shop', api }))

  // When the preset is wired into shadcn's config, twice, and its App.tsx stripped
  const wired = withThemeRules(SHADCN_ESLINT)
  const app = withoutStockClasses(SHADCN_APP)

  // Then the config imports the plugin and spreads the preset once
  assert.ok(wired.includes('import tailwind from "eslint-plugin-better-tailwindcss"\n'), wired)
  assert.match(wired, /  \.\.\.themeRules\(\{ tailwind \}\),\n\]\)\n$/)
  assert.equal(withThemeRules(wired), wired)
  // And the screen keeps its layout and colour, with no stock size or weight and no empty className
  assert.match(app, /className="flex max-w-md min-w-0 flex-col gap-4 leading-loose"/)
  assert.match(app, /className="font-mono text-muted-foreground"/)
  assert.doesNotMatch(app, /text-sm|text-xs|font-medium|className=""/)
  // And every frontend gets both
  for (const steps of plans) for (const change of [withThemeRules, withoutStockClasses]) assert.ok(steps.some((step) => step.change === change))
})

test('the plugins the presets\' tests lint with are the versions the wizard installs', () => {
  // Given the versions the wizard installs
  const { npm } = pack.create.pins

  // When each preset's plugin is looked up
  // Then it is that version
  for (const plugin of [...TEST_LINTERS, THEME_LINTER[0]]) {
    const at = plugin.lastIndexOf('@')
    assert.equal(npm[plugin.slice(0, at)], plugin.slice(at + 1), plugin)
  }
})

test('a root spreading the test preset is asked for each ESLint plugin its tests need and the preset is not given', () => {
  // Given roots testing with Testing Library, Vitest and Playwright, whose preset is given no plugin, one, all, options from elsewhere, or none where only Vitest is used
  const all = { vitest: '5.1.2', '@testing-library/react': '16.3.3', '@playwright/test': '1.65.2' }
  const root = (call, devDependencies = all) => ({ 'package.json': JSON.stringify({ devDependencies }), 'eslint.config.js': `import { testRules } from "./${TEST_RULES}"\nexport default [...${call}]\n` })
  const roots = {
    none: root('testRules()'),
    one: root('testRules({ providers: true, vitest })', { ...all, 'eslint-plugin-playwright': '2.12.3' }),
    every: root('testRules({ testingLibrary, vitest, playwright })'),
    elsewhere: root('testRules(options)'),
    spread: root('testRules({ ...options })'),
    vitestAlone: root('testRules()', { vitest: '5.1.2' }),
  }

  // When each one's steps by hand on the ESLint config are read
  const todos = Object.fromEntries(Object.entries(roots).map(([name, files]) => [name, handOf(files, [], 'web').filter(({ path }) => path === 'eslint.config.js').map(({ todo }) => todo)]))

  // Then each plugin missing is named, with its import, and installed where it isn't
  assert.match(todos.none[0], /pnpm add --save-dev --save-exact eslint-plugin-testing-library@\S+ @vitest\/eslint-plugin@\S+ eslint-plugin-playwright@\S+, then add import testingLibrary from "eslint-plugin-testing-library".* pass testingLibrary, vitest, playwright to testRules/)
  assert.match(todos.one[0], /--save-exact eslint-plugin-testing-library@\S+, then add .*pass testingLibrary, playwright to testRules/)
  assert.match(todos.vitestAlone[0], /rules of @vitest\/eslint-plugin, .*pass vitest to testRules/)
  // And one given them all, or whose options can't be read, is asked for nothing
  assert.deepEqual([todos.every, todos.elsewhere, todos.spread], [[], [], []])
})

test('a root with msw whose handlers nothing generates gets the MSW preset too, and is asked to spread it without the ban on hand-written ones', () => {
  // Given a root in web/ with msw and shadcn's ESLint config, the same wired by the wizard, one whose later no-restricted-syntax replaces the preset, and one with the ban on hand-written handlers left on
  const bare = { 'package.json': JSON.stringify({ devDependencies: { msw: '3.0.10' } }), 'eslint.config.js': SHADCN_ESLINT }
  const wired = { ...bare, 'eslint.config.js': withPlainMswBans(SHADCN_ESLINT) }
  const overridden = { ...bare, 'eslint.config.js': `import { mswBans } from "./${MSW_PRESET}"\nexport default [...mswBans(), { rules: { 'no-restricted-syntax': ['error', 'WithStatement'] } }]\n` }

  // When its copies and each one's steps by hand are read
  const copies = pack.copies({ read: rootOf(bare), files: Object.keys(bare) })
  const steps = [bare, wired, overridden, { ...bare, 'eslint.config.js': withMswBans(SHADCN_ESLINT) }].map((files) => handOf(files, [], 'web'))

  // Then it gets the copy, is asked for the plain spread until it is there, and to spread it last
  assert.deepEqual(copies, [{ path: MSW_PRESET, from: { pack: 'web-e2e', path: 'lint/eslint-msw.mjs' } }])
  assert.deepEqual(steps.map((each) => each.map(({ path }) => path)), [['eslint.config.js'], [], ['eslint.config.js'], ['eslint.config.js']])
  // And one still banning hand-written handlers, though nothing generates them, is asked to drop the option
  assert.match(steps[3][0].todo, /drop the option/)
  assert.ok(steps[0][0].todo.includes('...mswBans()'), steps[0][0].todo)
  assert.match(steps[2][0].todo, /no-restricted-syntax[^]*last/)
  // And the wizard wires it into a frontend without a document alone
  assert.ok(pack.create.steps({ name: 'shop' }).some(({ change }) => change === withPlainMswBans))
  assert.ok(!pack.create.steps({ name: 'shop', api: { port: 8080, document: '../backend/openapi.json' } }).some(({ change }) => change === withPlainMswBans))
})

test('setup reports a root testing React components without Vitest globals or StrictMode, and nothing where both are on or can\'t be read', () => {
  // Given a React root with Vitest, whose config and setup file vary
  const manifest = (scripts) => JSON.stringify({ scripts, devDependencies: { vitest: '5.1.2', '@testing-library/react': '16.3.3' } })
  const root = (test, setup, extra = {}) => ({ 'package.json': manifest({}), 'vite.config.ts': `export default defineConfig({ test: { environment: 'jsdom', ${test} setupFiles: ['./test/setup.ts'] } })\n`, 'test/setup.ts': setup, ...extra })
  const strict = 'configure({ reactStrictMode: true })\n'
  const roots = {
    starter: root('globals: true,', starterSetup),
    noGlobals: root('', strict),
    globalsOff: root('globals: false,', strict),
    commented: root('/* globals: true, */', strict),
    noStrict: root('globals: true,', "import '@testing-library/jest-dom/vitest'\n"),
    byFlag: root('', strict, { 'package.json': manifest({ test: 'vitest run --globals' }) }),
    merged: root('', strict, { 'vitest.config.ts': 'export default mergeConfig(base, { test: { environment: "jsdom" } })\n' }),
    byWrapper: root('globals: true,', '', { 'test/utils.tsx': 'export const wrapper = ({ children }) => <StrictMode>{children}</StrictMode>\n' }),
    byImport: root('globals: true,', "import './react'\n", { 'test/react.ts': strict }),
    byHand: root('', `${strict}afterEach(cleanup)\nglobalThis.IS_REACT_ACT_ENVIRONMENT = true\n`),
    strictOff: root('globals: true,', 'configure({ reactStrictMode: false })\n'),
    otherConfig: root('', strict, { 'package.json': manifest({ test: 'vitest run --config config/vitest.ts' }) }),
    rollupGlobals: root('', strict, { 'vite.config.ts': "export default defineConfig({ test: { setupFiles: ['@testing-library/jest-dom/vitest', './test/setup.ts'] }, build: { rollupOptions: { output: { globals: { react: 'React' } } } } })\n" }),
    noSetup: root('', '', { 'vite.config.ts': 'export default defineConfig({ test: { globals: true } })\n' }),
    noTesting: root('', '', { 'package.json': JSON.stringify({ devDependencies: { vitest: '5.1.2' } }) }),
  }

  // When each one's steps by hand are read
  const steps = Object.fromEntries(Object.entries(roots).map(([name, files]) => [name, handOf(files, [], 'web').map(({ path }) => path)]))

  // Then a missing or disabled globals is named at the config, a missing StrictMode at the setup file, and the rest nothing
  assert.deepEqual(steps, { starter: [], noGlobals: ['vite.config.ts'], globalsOff: ['vite.config.ts'], commented: ['vite.config.ts'], noStrict: ['test/setup.ts'], byFlag: [], merged: [], byWrapper: [], byImport: [], byHand: [], strictOff: ['test/setup.ts'], otherConfig: [], rollupGlobals: ['vite.config.ts'], noSetup: ['vite.config.ts'], noTesting: [] })
})

test('the wizard has a frontend with the providers helper hold its tests to it', () => {
  // Given the wizard's steps for a frontend beside a backend's document, and for one alone
  const [beside, alone] = [{ port: 8080, document: '../backend/openapi.json' }, undefined].map((api) => pack.create.steps({ name: 'shop', api }))

  // When the ESLint edits and files are read
  const edits = [beside, alone].map((steps) => steps.some(({ change }) => change === withProviderTestRules))

  // Then only the first gets the helper and the option
  assert.deepEqual(edits, [true, false])
  assert.ok(beside.some(({ write }) => write === 'test/utils.tsx') && !alone.some(({ write }) => write === 'test/utils.tsx'))
  assert.match(withProviderTestRules(SHADCN_ESLINT), /\.\.\.testRules\(\{ providers: true, testingLibrary, vitest, playwright \}\)/)
})

test('the wizard spreads the test preset in every frontend, once, with the MSW preset still last', () => {
  // Given shadcn's ESLint config, and the wizard's steps for a frontend alone
  const steps = pack.create.steps({ name: 'shop' })

  // When the test preset is wired in, twice, and then the MSW one
  const wired = withTestRules(SHADCN_ESLINT)

  // Then it is spread once, before the MSW preset, and its copy left out of Prettier
  assert.equal(withTestRules(wired), wired)
  assert.match(withMswBans(wired), /  \.\.\.testRules\(\{ testingLibrary, vitest, playwright \}\),\n  \.\.\.mswBans\(\{ generatedHandlers: true \}\),\n\]\)\n$/)
  // And each plugin it takes rules from is imported and installed
  const install = steps.find(({ name }) => name === 'Install the test tooling').run.join(' ')
  for (const [name, plugin] of [['testingLibrary', 'eslint-plugin-testing-library'], ['vitest', '@vitest/eslint-plugin'], ['playwright', 'eslint-plugin-playwright']]) {
    assert.ok(wired.includes(`import ${name} from "${plugin}"\n`), wired)
    assert.match(install, new RegExp(` ${plugin}@\\d`))
  }
  for (const change of [withTestRules, withPresetsFormatIgnored]) assert.ok(steps.some((step) => step.change === change))
  assert.equal(withPresetsFormatIgnored('dist/\n'), `dist/\n${THEME_RULES}\n${TEST_RULES}\n${MSW_PRESET}\n`)
})

test('a generating root with no ESLint config is asked for the preset in eslint.config.js, and a root generating no MSW handlers is not', () => {
  // Given a generating root with no ESLint config, and a root whose Hey API config generates no handlers, with no preset either
  const { 'eslint.config.js': _, ...noConfig } = GENERATING
  const without = { ...noConfig, 'openapi-ts.config.ts': GENERATING['openapi-ts.config.ts'].replace(/^\s*"msw",\n/m, '') }

  // When each one's steps by hand are read
  const [bare, noHandlers] = [handOf(noConfig, ['../backend/openapi.json']), handOf(without, ['../backend/openapi.json'])]

  // Then the first is asked for the preset in eslint.config.js, and the second only for the msw plugin
  assert.deepEqual(bare.map(({ path }) => path), ['eslint.config.js'])
  assert.deepEqual(noHandlers.map(({ path }) => path), ['openapi-ts.config.ts'])
})

// The lint test below runs the real ESLint through npx, so its first download happens before the tests.
before(() => execFileSync('npx', ['-y', ESLINT, '--version'], { stdio: 'ignore' }))

test('a frontend wired as the wizard wires it fails lint on a hand-written */api/notes handler, in a test and in the shared handlers', () => {
  // Given a frontend with the web-e2e preset copied in, its ESLint config edited by the wizard, a test and a shared handler each hand-writing */api/notes, and a test answering through the generated handler
  const dir = tempDir('msw-preset-')
  const preset = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'web-e2e', 'lint', 'eslint-msw.mjs'), 'utf8')
  const files = {
    'eslint.config.js': withMswBans('export default [\n  { ignores: ["dist"] },\n]\n'),
    [MSW_PRESET]: preset,
    'src/notes.test.js': ["server.use(http.get('*/api/notes', () => HttpResponse.json([])))", 'server.use(handleNotes({ body: [] }))', ''].join('\n'),
    'test/mocks/handlers/notes.js': "export const notes = [http.get('*/api/notes', () => HttpResponse.json([]))]\n",
    'test/mocks/handlers/index.js': "export const handlers = [...notes, http.all('*/api/*', () => HttpResponse.json({}, { status: 501 }))]\n",
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }

  // When it is linted
  const { status, stdout, stderr } = spawnSync('npx', ['-y', ESLINT, '--format', 'json', '.'], { cwd: dir, encoding: 'utf8' })

  // Then lint fails on the two hand-written handlers alone, each naming the generated handler
  assert.equal(status, 1, stderr)
  const problems = JSON.parse(stdout).flatMap(({ filePath, messages }) => messages.map(({ line, message }) => ({ file: filePath.slice(dir.length + 1), line, message })))
  assert.deepEqual(problems.map(({ file, line }) => `${file}:${line}`), ['src/notes.test.js:1', 'test/mocks/handlers/notes.js:1'])
  for (const { message } of problems) assert.match(message, /handle<Operation>/)
})

test('setup asks a generating root to import the preset from the copy setup keeps, and to spread it after any other no-restricted-syntax', () => {
  // Given a generating root importing the preset from a hand-made copy elsewhere, and one spreading it before a later no-restricted-syntax
  const documents = ['../backend/openapi.json']
  const elsewhere = GENERATING['eslint.config.js'].replace(`./${MSW_PRESET}`, './lint/eslint-msw.mjs')
  const overridden = GENERATING['eslint.config.js'].replace('})]', "}), { files: ['**/*.test.ts'], rules: { 'no-restricted-syntax': ['error', 'WithStatement'] } }]")

  // When each one's steps by hand are read
  const [copied, later] = [elsewhere, overridden].map((config) => handOf({ ...GENERATING, 'eslint.config.js': config }, documents))

  // Then the first is asked to import from the copy setup keeps, and the second to spread the preset last, each at the ESLint config
  assert.deepEqual(copied.map(({ path }) => path), ['eslint.config.js'])
  assert.ok(copied[0].todo.includes(`"./${MSW_PRESET}"`), copied[0].todo)
  assert.deepEqual(later.map(({ path }) => path), ['eslint.config.js'])
  assert.match(later[0].todo, /no-restricted-syntax[^]*last/)
})

test('a generating root on a legacy .eslintrc is asked to move to flat config first, and one on Prettier to leave the copy unformatted', () => {
  // Given a generating root in web/ beside a backend on a legacy .eslintrc.cjs, and one on Prettier whose .prettierignore leaves the copy out
  const documents = ['../backend/openapi.json']
  const { 'eslint.config.js': _, ...noFlat } = GENERATING
  const pkg = JSON.parse(GENERATING['package.json'])
  const prettier = { ...GENERATING, 'package.json': JSON.stringify({ ...pkg, devDependencies: { ...pkg.devDependencies, prettier: '3.6.2' } }), '.prettierignore': 'dist/\n' }

  // When each one's steps by hand are read, and once the wizard's ignore is in
  const legacy = handOf({ ...noFlat, '.eslintrc.cjs': 'module.exports = {}\n' }, documents)
  const formatted = handOf(prettier, documents, 'web')
  const ignored = handOf({ ...prettier, '.prettierignore': withClientFormatIgnored('dist/\n') }, documents, 'web')

  // Then the legacy config is named with the move, the Prettier root is asked to ignore the copy, and once it does, nothing
  assert.deepEqual(legacy.map(({ path }) => path), ['.eslintrc.cjs'])
  assert.match(legacy[0].todo, /flat config[^]*eslint\.config\.js/)
  assert.deepEqual(formatted, [{ path: '.prettierignore', todo: `leaves out ${MSW_PRESET}, the MSW lint preset setup copies in and keeps at the release's: add it, so Prettier never reformats the copy into drift.` }])
  assert.deepEqual(ignored, [])
})

test('the wizard places the preset\'s import after a multi-line import, and a root with no package.json gets no copy', () => {
  // Given an ESLint config whose last import spans lines, and a generating root with no package.json
  const config = 'import js from "@eslint/js"\nimport {\n  defineConfig,\n  globalIgnores,\n} from "eslint/config"\n\nexport default defineConfig([\n  globalIgnores(["dist"]),\n])\n'
  const { 'package.json': _, ...noManifest } = GENERATING

  // When the preset is wired in, and the root's copies read
  const wired = withMswBans(config)
  const copies = pack.copies({ read: rootOf(noManifest), files: Object.keys(noManifest) })

  // Then the import follows the whole multi-line import, and the manifest-less root gets nothing
  assert.match(wired, /\} from "eslint\/config"\nimport \{ mswBans \} from "\.\/eslint\/msw-bans\.mjs"\n/)
  assert.deepEqual(copies, [])
})

test('a later no-restricted-syntax that adds the preset\'s own selectors keeps the ban, and one that doesn\'t, or turns the rule off, is flagged', () => {
  // Given a generating root whose later no-restricted-syntax adds mswRestrictedSyntax with the ban, one adding it without the ban, and one turning the rule off
  const later = (list) => GENERATING['eslint.config.js'].replace('})]', `}), { files: ['**/*.test.ts'], rules: { 'no-restricted-syntax': ${list} } }]`).replace('import { mswBans }', 'import { mswBans, mswRestrictedSyntax }')
  const configs = {
    adds: later("['error', 'WithStatement', ...mswRestrictedSyntax({ generatedHandlers: true })]"),
    addsWithout: later("['error', 'WithStatement', ...mswRestrictedSyntax()]"),
    off: later("'off'"),
  }

  // When each one's steps by hand are read
  const steps = Object.fromEntries(Object.entries(configs).map(([name, config]) => [name, handOf({ ...GENERATING, 'eslint.config.js': config }, ['../backend/openapi.json'])]))

  // Then the first is asked for nothing, and the other two to spread the preset last, at the ESLint config
  assert.deepEqual(steps.adds, [])
  for (const each of [steps.addsWithout, steps.off]) {
    assert.deepEqual(each.map(({ path }) => path), ['eslint.config.js'])
    assert.match(each[0].todo, /no-restricted-syntax[^]*last/)
  }
})

test('the ban counts only when the preset\'s own call turns generatedHandlers on, by value or by a const set to true', () => {
  // Given configs turning it on literally, by shorthand of a const, by a const named otherwise, and ones setting it false, from a false const, or naming it only in a string, a comment or another object
  const wired = (before, options) => `import { mswBans } from "./${MSW_PRESET}"\n${before}\nexport default [...mswBans(${options})]\n`
  const passing = {
    literal: wired('', '{ generatedHandlers: true }'),
    shorthand: wired('const generatedHandlers = true', '{ generatedHandlers }'),
    named: wired('const generating = true', '{ generatedHandlers: generating }'),
  }
  const failing = {
    off: wired('', '{ generatedHandlers: false }'),
    offConst: wired('const generatedHandlers = false', '{ generatedHandlers }'),
    inString: wired('const note = "generatedHandlers: true"', '{ apiOrigin: note }'),
    inComment: wired('// generatedHandlers: true', '{}'),
    elsewhere: wired('const other = { generatedHandlers: true }', '{}'),
  }

  // When each one's steps by hand are read
  const stepsOf = (configs) => Object.fromEntries(Object.entries(configs).map(([name, config]) => [name, handOf({ ...GENERATING, 'eslint.config.js': config }, ['../backend/openapi.json'])]))
  const [passed, failed] = [stepsOf(passing), stepsOf(failing)]

  // Then each passing one is asked for nothing, and each failing one to turn the ban on, at the ESLint config
  assert.deepEqual(passed, { literal: [], shorthand: [], named: [] })
  for (const [name, steps] of Object.entries(failed)) {
    assert.deepEqual(steps.map(({ path }) => path), ['eslint.config.js'], name)
    assert.match(steps[0].todo, /without generatedHandlers: true/, name)
  }
})

test('a root setup names as \'.\' reads its own folder for Prettier and the MSW preset\'s ignore, never the one above the project', () => {
  // Given a generating root without Prettier, the folder above it declaring Prettier
  const above = { ...GENERATING, '../package.json': JSON.stringify({ devDependencies: { prettier: '3.6.2' } }) }

  // When its steps by hand are read as a root named '.'
  const steps = handOf(above, ['backend/openapi.json'], '.')

  // Then it is asked for no .prettierignore line
  assert.deepEqual(steps.filter(({ path }) => path === '.prettierignore'), [])
})

test('the copy counts as left to setup when .prettierignore ignores it by any pattern Prettier honours, and Prettier is found in a workspace\'s top too', () => {
  // Given a generating root in web/ beside a backend on Prettier ignoring the copy by its folder, by an anchored path, by a glob, and with CRLF line ends
  const pkg = JSON.parse(GENERATING['package.json'])
  const onPrettier = { ...GENERATING, 'package.json': JSON.stringify({ ...pkg, devDependencies: { ...pkg.devDependencies, prettier: '3.6.2' } }) }
  const ignoring = { folder: 'eslint/\n', anchored: '/eslint/msw-bans.mjs\n', glob: '**/msw-bans.mjs\n', crlf: 'dist/\r\neslint/msw-bans.mjs\r\n' }
  // And a root in a workspace whose top, two folders up, declares Prettier, ignoring nothing, and one ignoring the copy from the top
  const workspace = { ...GENERATING, '../../package.json': JSON.stringify({ devDependencies: { prettier: '3.6.2' } }) }

  // When each one's steps by hand are read, and those of one un-ignoring the copy after its folder
  const steps = Object.fromEntries(Object.entries(ignoring).map(([name, text]) => [name, handOf({ ...onPrettier, '.prettierignore': text }, ['../backend/openapi.json'], 'web')]))
  const reIncluded = handOf({ ...onPrettier, '.prettierignore': 'eslint/*\n!eslint/msw-bans.mjs\n' }, ['../backend/openapi.json'], 'web')
  const inWorkspace = handOf(workspace, ['../backend/openapi.json'], 'apps/web')
  const ignoredAtTop = handOf({ ...workspace, '../../.prettierignore': 'apps/web/eslint/\n' }, ['../backend/openapi.json'], 'apps/web')

  // Then each ignoring one is asked for nothing, and the re-included one and the workspace's root without an ignore are asked to ignore the copy
  assert.deepEqual(steps, { folder: [], anchored: [], glob: [], crlf: [] })
  assert.deepEqual(reIncluded.map(({ path }) => path), ['.prettierignore'])
  assert.deepEqual(inWorkspace.map(({ path }) => path), ['.prettierignore'])
  assert.deepEqual(ignoredAtTop, [])
})

test('the wizard\'s edit reads code, not comments, keeps CRLF line ends, and names the edit by hand for a config it can\'t place the spread in', () => {
  // Given shadcn's config naming mswBans( in a comment, the same config with CRLF line ends, and one ending in a comment
  const commented = SHADCN_ESLINT.replace('export default', '// mswBans() goes last, below\nexport default')
  const crlf = SHADCN_ESLINT.replace(/\n/g, '\r\n')
  const trailing = SHADCN_ESLINT.replace(/\]\)\n$/, ']) // the app\'s lint\n')

  // When the preset is wired into each
  const [wiredCommented, wiredCrlf, wiredTrailing] = [commented, crlf, trailing].map((text) => withMswBans(text))

  // Then the commented one still gets it, once, the CRLF one keeps CRLF throughout, and the trailing comment stays
  assert.match(wiredCommented, /\.\.\.mswBans\(\{ generatedHandlers: true \}\),\n\]\)\n$/)
  assert.equal(withMswBans(wiredCommented), wiredCommented)
  assert.equal(wiredCrlf, withMswBans(SHADCN_ESLINT).replace(/\n/g, '\r\n'))
  assert.match(wiredTrailing, /\.\.\.mswBans\(\{ generatedHandlers: true \}\),\n\]\) \/\/ the app's lint\n$/)
  // And an object export is refused with the exact import and spread to add by hand
  assert.throws(() => withMswBans('export default { rules: {} }\n'), (error) => error.message.includes(`import { mswBans } from "./${MSW_PRESET}"`) && error.message.includes('...mswBans({ generatedHandlers: true })'))
})

test('a root that no longer uses msw, holding the copy setup made, has it named as retired, and one without the copy has nothing', () => {
  // Given a root that dropped msw and its Hey API plugin, with the copy, and one without it
  const without = { ...GENERATING, 'package.json': '{}', 'openapi-ts.config.ts': GENERATING['openapi-ts.config.ts'].replace(/^\s*"msw",\n/m, '') }
  const withCopy = { ...without, [MSW_PRESET]: '// the preset\n' }

  // When each root's copies are read
  const [stale, none] = [withCopy, without].map((files) => pack.copies({ read: rootOf(files), files: Object.keys(files) }))

  // Then the first names the copy as retired, saying why, and the second names nothing
  assert.equal(stale.length, 1)
  assert.equal(stale[0].path, MSW_PRESET)
  assert.match(stale[0].retired, /no msw/)
  assert.deepEqual(none, [])
})

test('the wizard suggests a dev port of the project\'s own that is free, never Vite\'s, and refuses one typed in out of its range', async () => {
  // Given the dev port's question, and a name whose own port and the next are taken
  const { default: suggest, check } = pack.create.questions.find(({ key }) => key === 'devPort')
  const start = devPortFor('shop')
  const taken = new Set([start, start + 1])

  // When a port is suggested, one is found past the taken ones, and answers are checked as typed in and as recorded
  const suggested = await suggest({}, { name: 'shop' })
  const next = await freeDevPortFor('shop', async (port) => !taken.has(port))
  const [typed, recorded] = [undefined, { recorded: true }].map((from) => ['24000', '24999', '23999', '3000', '5173', '1024', '65535', '1023', '65536', 'x'].filter((answer) => !devPortProblem(answer, from)))

  // Then the suggestion is free and in the range, below where Linux takes ports for outgoing connections, and a record may name any an app may listen on, such as one the project moved to
  assert.equal(check(suggested), undefined)
  assert.equal(await devPortFree(Number(suggested)), true)
  assert.equal(next, start + 2)
  assert.ok(DEV_PORTS.to < 32768)
  assert.deepEqual(typed, ['24000', '24999'])
  assert.deepEqual(recorded, ['24000', '24999', '23999', '3000', '5173', '1024', '65535'])
})

test('a dev port held on either loopback address is not free', async () => {
  // Given a server on a port of 127.0.0.1
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  // When the port is probed, and again once the server has stopped
  const held = await devPortFree(port)
  await new Promise((resolve) => server.close(resolve))
  const released = await devPortFree(port)

  // Then it is free only then
  assert.deepEqual([held, released], [false, true])
})

/** A root run by Vite, for its dev port: its dev script, the options of its Vite config's server, and Playwright's config when it has one. */
const DEV_ROOT = { pkg: (dev = 'vite') => JSON.stringify({ name: 'shop', scripts: { dev } }), vite: (server) => `import { defineConfig } from "vite"\nexport default defineConfig({ plugins: []${server ? `, server: { ${server} }` : ''} })\n`, playwright: (port, command = 'pnpm dev') => `export default { use: { baseURL: 'http://localhost:${port}' }, webServer: { command: '${command}', url: 'http://localhost:${port}' } }\n` }
const devRoot = (vite, playwright, dev) => ({ 'package.json': DEV_ROOT.pkg(dev), 'vite.config.ts': vite, ...(playwright && { 'playwright.config.ts': playwright }) })

/** The paths of the steps by hand each of [roots] gets for its dev port, by its name. */
const devPortPaths = (roots) => Object.fromEntries(Object.entries(roots).map(([name, files]) => [name, devPortSteps(files).map(({ path }) => path)]))
const devPortSteps = (files, extra = {}) => handOf(files, [], 'web', extra).filter(({ path }) => /^(?:vite|playwright)\.config|skrymer-ai\.config/.test(path))

test('a root whose Vite may move off its port or shares every project\'s, or whose Playwright waits on another, is asked to fix it by hand', () => {
  // Given roots run by Vite, wrong in one way each, and three with nothing wrong: the wizard's, one strict by its script, and one with server options for its tests too
  const { vite, playwright } = DEV_ROOT
  const starters = Object.fromEntries(pack.create.steps({ name: 'shop', devPort: '24123' }).filter(({ write }) => ['dev-port.ts', 'vite.config.ts', 'playwright.config.ts'].includes(write)).map(({ write, content }) => [write, content()]))
  const roots = {
    wizard: { 'package.json': DEV_ROOT.pkg(), ...starters },
    script: devRoot(vite(), playwright(3000), 'vite --port 3000 --strictPort'),
    tests: devRoot("export default { test: { server: { deps: { inline: ['x'] } } }, server: { port: 3000, strictPort: true } }\n", playwright(3000)),
    defaults: devRoot(vite(), playwright(5173)),
    loose: devRoot(vite('port: 3000, /* strictPort: true */')),
    turnedOff: devRoot(vite('port: 3000, strictPort: true'), undefined, 'vite --strictPort false'),
    shared: devRoot(vite('strictPort: true'), playwright(5173)),
    apart: devRoot(vite('port: 3000, strictPort: true'), playwright(5173)),
    constant: devRoot(`const PORT = 3000\n${vite('port: PORT, strictPort: true')}`, playwright(3001, 'npm run dev')),
    inAFunction: devRoot('export default defineConfig(({ mode }) => ({ "server": { port: 3000 } }))\n'),
  }

  // When setup reads each
  const paths = devPortPaths(roots)

  // Then each that is wrong is named at the file that is
  const [vitePath, playwrightPath] = [['vite.config.ts'], ['playwright.config.ts']]
  assert.deepEqual(paths, { wizard: [], script: [], tests: [], defaults: vitePath, loose: vitePath, turnedOff: vitePath, shared: vitePath, apart: playwrightPath, constant: playwrightPath, inAFunction: vitePath })
  // And each says what to write: strictPort, a port of the project's own where it is on Vite's, or the port Vite serves on
  const todo = (name) => devPortSteps(roots[name])[0].todo
  assert.match(todo('defaults'), /strictPort: true/)
  for (const name of ['defaults', 'shared']) assert.ok(todo(name).includes(String(devPortFor('shop'))), name)
  assert.doesNotMatch(todo('shared'), /add strictPort/)
  assert.doesNotMatch(todo('loose'), /every Vite project/)
  assert.match(todo('apart'), /waits on port 5173, but Vite serves on 3000/)
})

test('setup says nothing of a dev port it can\'t tell, since its check fails on each step', () => {
  // Given Vite configs whose server options, or their port, only running them would tell
  const { vite, playwright } = DEV_ROOT
  const strict = vite('port: 3000, strictPort: true')
  const unsure = {
    merged: devRoot('export default mergeConfig(base, defineConfig({ plugins: [] }))\n', playwright(3000)),
    wrapped: devRoot('export default withPaths({ plugins: [] })\n', playwright(3000)),
    shorthand: devRoot('const server = { port: 3000, strictPort: true }\nexport default defineConfig({ plugins: [], server })\n', playwright(3000)),
    variable: devRoot('export default { server: serverOptions }\n', playwright(3000)),
    spread: devRoot('export default { ...base, plugins: [] }\n', playwright(3000)),
    spreadInServer: devRoot(vite('...base, port: 3000')),
    strictShorthand: devRoot(vite('port: 3000, strictPort')),
    environment: devRoot(vite('port: Number(process.env.PORT), strictPort: true'), playwright(5173)),
    // A plugin's own server option, before Vite's
    plugin: devRoot('export default { plugins: [mock({ server: { port: 9000 } })], server: { port: 3000, strictPort: true } }\n', playwright(3000)),
    // Another tool, another config, another folder
    next: devRoot(vite(), playwright(3000), 'next dev'),
    electron: devRoot(vite(), playwright(3000), 'electron-vite dev'),
    otherConfig: devRoot(vite(), playwright(3000), 'vite --config vite.dev.ts'),
    otherFolder: devRoot(vite(), playwright(3000), 'vite app'),
    // Playwright configs that say nothing sure of Vite's port
    api: devRoot(strict, "export default { projects: [{ name: 'api', use: { baseURL: 'http://localhost:8080' } }], webServer: { command: 'pnpm dev', url: 'http://localhost:3000' } }\n"),
    apiFirst: devRoot(strict, "export default { use: { baseURL: 'http://localhost:8080' }, webServer: { command: 'pnpm dev', url: 'http://localhost:3000' } }\n"),
    otherScript: devRoot(strict, playwright(4000, 'pnpm dev:e2e')),
    ownPort: devRoot(strict, playwright(4000, 'pnpm dev --port 4000')),
    preview: devRoot(strict, playwright(4173, 'pnpm preview')),
    several: devRoot(strict, "export default { webServer: [{ command: 'pnpm dev', url: 'http://localhost:4000' }] }\n"),
    elsewhere: devRoot(strict, "export default { webServer: { command: 'pnpm dev', cwd: '../other', url: 'http://localhost:4000' } }\n"),
    fromEnvironment: devRoot(strict, "export default { webServer: { command: 'pnpm dev', url: process.env.URL ?? 'http://localhost:4000' } }\n"),
  }

  // When setup reads each
  const named = Object.entries(devPortPaths(unsure)).filter(([, paths]) => paths.length)

  // Then none is named
  assert.deepEqual(named, [])
})

test('a walk-through whose dev server a strict Vite would stop is asked to let it move, in the project\'s config', () => {
  // Given a strict root and a loose one, and the dev commands a project's config may name for the walk
  const { vite } = DEV_ROOT
  const strict = devRoot(vite('port: 3000, strictPort: true'))
  const loose = devRoot(vite('port: 3000'))
  const walk = (files, run, port) => devPortSteps(files, { verify: { path: '../.claude/skrymer-ai.config.mjs', run, port } }).filter(({ path }) => path.endsWith('skrymer-ai.config.mjs')).map(({ todo }) => /set verify\.dev\.run to (\[[^\]]*\])/.exec(todo)[1])

  // When setup reads each
  const [pnpm, npm] = [['pnpm', 'dev'], ['npm', 'run', 'dev']].map((run) => walk(strict, run))
  const silent = [walk(strict, ['pnpm', 'dev', '--strictPort', 'false']), walk(strict, ['pnpm', 'dev:verify']), walk(strict, ['pnpm', 'dev'], 3000), walk(loose, ['pnpm', 'dev'])]

  // Then a plain one is named with the command to write, npm's passing the option on, and one that moves, runs another script, or asks for its port is not
  assert.deepEqual([pnpm, npm], [["['pnpm', 'dev', '--strictPort', 'false']"], ["['npm', 'run', 'dev', '--', '--strictPort', 'false']"]])
  assert.deepEqual(silent, [[], [], [], []])
})
