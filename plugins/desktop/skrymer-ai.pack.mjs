/**
 * The desktop pack's default rule fragment (skrymer-ai ADR 0031). A desktop app is three roots: the
 * React SPA in frontend/, the Kotlin/Spring backend in backend/, and the Electron shell in
 * desktop/, which this pack's fragment covers. `/core:setup` proposes the shell's root wherever
 * `detect` finds an electron-vite config. The shell is `containerless`: the whole app runs from
 * source with no compose, so the justfile's `up` runs the three roots' dev commands at once, the
 * shell's in attach mode against the backend bootRun runs. Its `dev` gives a further recipe,
 * `desktop-built`, which builds every part, packages the app with electron-builder and runs it as
 * it ships, spawning the backend on the runtime it bundles (ADR 0032). Its commands are written for pnpm, run through the `node` toolchain as the react pack's.
 * Its `check` typechecks, lints, unit-tests the main process, the preload and the scripts with
 * Vitest, and drives the packaged app end to end with Playwright's Electron support, on a virtual
 * display on Linux with xvfb installed. Its CI job runs on Ubuntu 24.04 (`ciRunsOn`) with AppArmor's
 * restriction on unprivileged user namespaces lifted, so Chromium's sandbox runs as it does for a
 * user; after its checks (`ciAfter`) it builds the AppImage and the deb from the packed app and drives
 * the e2e tests against each, the deb installed. Its `release` is the build job of setup's release
 * workflow, which a v tag runs to attach both installers to a GitHub release (ADR 0033).
 * `unsupportedVariants` names the backend's variants the shell can't run beside it yet.
 * `create` is how the new-project wizard builds a desktop app: the react and kotlin-spring packs in
 * frontend/ and backend/, the backend on a database it runs itself, SQLite or embedded PostgreSQL
 * (ADR 0037), bound to the loopback port asked for and guarded as a local API (Host and Origin
 * checks, the shell's UI token, the user's API key: ADR 0034), then the shell's starter files under
 * `create/`, each pinned, their parts for the database asked for kept: the shipped PostgreSQL's
 * binaries and failures on PostgreSQL. Backup and restore are the same in the shell for either
 * database, which asks the backend what its backups are (ADR 0035, ADR 0039).
 */

import { createServer } from 'node:net'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { copyCommand, LAUNCH } from './scripts/launch-contract.mjs'

/** pnpm's major line, as core's toolchains has it: a pack can't import another, so a test holds them equal. */
export const PNPM_MAJOR = 12

/**
 * The tokens in dev (ADR 0034): the SPA's Vite proxy adds the UI's to each /api call, the shell
 * sends its own in attach mode, and the backend's dev profile accepts both. The proxy never carries
 * the shell's, which alone manages the API key. They are fixed and no secret, since in dev the
 * proxy opens the API to any local process anyway; a packaged app's shell passes the backend random
 * tokens of each launch, and its jar has no dev profile. src/main/token.ts holds the same.
 */
export const DEV_UI_TOKEN = 'dev-ui-token-not-a-secret'
export const DEV_SHELL_TOKEN = 'dev-shell-token-not-a-secret'

/** The dev server's origin, the renderer's in attach mode, which the backend's dev profile allows beside app://app. */
const devOrigin = (devPort) => `http://localhost:${Number(devPort)}`

/**
 * The range the wizard suggests the backend's port from (ADR 0031): above the usual dev ports, and
 * below 32768, from where Linux takes a port for each outgoing connection by default. The react
 * pack picks the SPA's dev port from the 1,000 above it (#302).
 */
export const PORTS = { from: 23000, to: 23999 }
/** The range before v0.10.6, inside Linux's for outgoing connections: an app made on a port of it keeps it. */
const EARLIER_PORTS = { from: 47000, to: 47999 }

/** The backend's port while red-proof runs an end-to-end test: outside the ranges above, so the developer's own open app never holds it. */
const PROOF_PORT = PORTS.from - 1

/**
 * The port the wizard suggests for [name]: the same for the same name, from its 32-bit FNV-1a hash
 * (http://www.isthe.com/chongo/tech/comp/fnv/), so two apps seldom share one.
 */
export function portFor(name) {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(name)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  return PORTS.from + (hash % (PORTS.to - PORTS.from + 1))
}

/** Whether nothing listens on the loopback [port] now. */
export const portFree = (port) =>
  new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })

/** [name]'s port, or the next free one after it in the range, wrapping round; the hashed one when none is free. */
export async function freePortFor(name, free = portFree) {
  const start = portFor(name)
  const size = PORTS.to - PORTS.from + 1
  for (let step = 0; step < size; step++) {
    const port = PORTS.from + ((start - PORTS.from + step) % size)
    if (await free(port)) return port
  }
  return start
}

const within = ({ from, to }, port) => port >= from && port <= to

/** Why [value] won't do for the backend's port, or nothing. One [recorded] in an answers file may be from the earlier range. */
export function portProblem(value, { recorded = false } = {}) {
  const port = /^\d+$/.test(value ?? '') ? Number(value) : NaN
  if (!within(PORTS, port) && !(recorded && within(EARLIER_PORTS, port))) return `the port must be a whole number from ${PORTS.from} to ${PORTS.to}`
}

/** The shell's tooling, at the versions the walk-through last passed with. */
const CREATE_VERSIONS = {
  electron: '45.7.0',
  'electron-builder': '26.18.1',
  'electron-vite': '6.0.0',
  vite: '8.4.2',
  typescript: '6.0.3',
  '@types/node': '24.12.0',
  vitest: '5.1.2',
  '@playwright/test': '1.65.2',
  eslint: '10.16.0',
  '@eslint/js': '10.0.1',
  'typescript-eslint': '8.75.0',
  globals: '17.15.0',
  prettier: '3.10.2',
  // The backup's and restore's fetch, whose agent lifts Node's 300-second waits (backup.ts).
  undici: '8.14.1',
}

/** The starter files under `create/`, written as they are, by where they go. */
const CREATE_FILES = [
  '.prettierrc',
  'electron.vite.config.ts',
  'tsconfig.json',
  'eslint.config.js',
  'vitest.config.ts',
  'e2e.config.ts',
  'src/main/index.ts',
  'src/main/settings.ts',
  'src/main/settings.test.ts',
  'src/main/backend.ts',
  'src/main/backend.test.ts',
  'src/main/protocol.ts',
  'src/main/protocol.test.ts',
  'src/main/security.ts',
  'src/main/security.test.ts',
  'src/main/log.ts',
  'src/main/log.test.ts',
  'src/main/failure.ts',
  'src/main/failure.test.ts',
  'src/main/lifecycle.ts',
  'src/main/lifecycle.test.ts',
  'src/main/sender.ts',
  'src/main/token.ts',
  'src/main/token.test.ts',
  'src/main/apikey.ts',
  'src/main/apikey.test.ts',
  'src/main/backup.ts',
  'src/main/backup.test.ts',
  'src/main/menu.ts',
  'src/main/menu.test.ts',
  'src/main/page.ts',
  'src/main/page.test.ts',
  'src/main/windows.ts',
  'src/main/windows.test.ts',
  'src/preload/index.ts',
  'src/preload/desktop.ts',
  'src/preload/desktop.test.ts',
  'src/preload/failure.ts',
  'src/preload/buttons.ts',
  'src/preload/buttons.test.ts',
  'src/preload/api-key.ts',
  'src/preload/apikey-page.ts',
  'src/preload/apikey-page.test.ts',
  'scripts/run.ts',
  'scripts/sandbox.ts',
  'scripts/display.ts',
  'scripts/scripts.test.ts',
  'scripts/electron.test.ts',
  'scripts/build-all.ts',
  'scripts/built.ts',
  'scripts/dev.ts',
  'scripts/e2e.ts',
  'scripts/launch.ts',
  'scripts/runtime.ts',
  'scripts/bundle.ts',
  'scripts/aot.ts',
  'scripts/after-pack.ts',
  'scripts/packaged.ts',
  'scripts/installers.ts',
  'scripts/package.ts',
  'scripts/package.test.ts',
  'scripts/startup.ts',
  'scripts/smoke.ts',
  'electron-builder.yml',
  'e2e/support/app.ts',
  'e2e/support/mcp.ts',
  'e2e/app.spec.ts',
  'e2e/greeting.spec.ts',
  'README.md',
]

/** The starter files only an app serving MCP gets: the e2e tests' MCP client, which the shared spec and the starter example's use. */
const MCP_ONLY = ['e2e/support/mcp.ts']

/**
 * The files the wizard writes in the shell besides CREATE_FILES, by their path, each with its content:
 * built from the answers [name], [port] and [github] and the wizard's [login], or from a starter stored
 * under another name. The pack's `starters` take their paths from it too, so the two never part.
 */
function shellFiles({ name, port, devPort, github } = {}, login = '') {
  return {
    'package.json': () => packageJson(name, gitAuthor(), repositoryUrl(name, github, login)),
    'pnpm-workspace.yaml': () => WORKSPACE,
    '.gitignore': () => starter('gitignore'),
    '.prettierignore': () => starter('prettierignore'),
    'src/main/port.ts': () => portModule(port, devPort),
  }
}

const starter = (path) => readFileSync(new URL(`create/${path}`, import.meta.url), 'utf8')

/** The email the author's placeholder has, which `apt show` would list until it is set. */
const NO_EMAIL = 'set-your-email@example.com'

/**
 * desktop/package.json for the app [name] by [author]: the scripts the pack's commands run, pnpm
 * pinned, every tool exact, and the description, author email and homepage a deb must have
 * (https://www.electron.build/linux), the author's email a placeholder when none is known.
 */
export function packageJson(name, author = {}, homepage = `https://example.com/${name}`) {
  const pkg = {
    name: `${name}-desktop`,
    productName: name,
    version: '0.1.0',
    description: `${name}, a desktop app`,
    author: { name: author.name || name, email: author.email || NO_EMAIL },
    homepage,
    private: true,
    type: 'module',
    main: 'out/main/index.js',
    scripts: {
      dev: 'node scripts/dev.ts',
      build: 'electron-vite build',
      built: 'node scripts/built.ts',
      package: 'node scripts/package.ts',
      startup: 'node scripts/startup.ts',
      smoke: 'node scripts/smoke.ts',
      typecheck: 'tsc --noEmit',
      lint: 'eslint .',
      test: 'vitest run',
      'test:e2e': 'node scripts/e2e.ts',
    },
    devEngines: { packageManager: { name: 'pnpm', version: `^${PNPM_MAJOR}`, onFail: 'ignore' } },
    devDependencies: Object.fromEntries(Object.entries(CREATE_VERSIONS).sort(([a], [b]) => a.localeCompare(b))),
  }
  return `${JSON.stringify(pkg, null, 2)}\n`
}

/**
 * desktop/pnpm-workspace.yaml, as the react pack writes the SPA's: releases under a day old held
 * back (https://pnpm.io/settings/dependency-resolution#minimumreleaseage), and another pnpm
 * switching to the pin (https://pnpm.io/settings/cli).
 */
const WORKSPACE = `# Versions published under a day ago aren't installed: pnpm's default since 11, set so every pnpm resolves alike.
minimumReleaseAge: 1440

# Another pnpm downloads and runs the one package.json pins; npm reads the pin's own onFail, ignore.
pmOnFail: download

# No package's build script runs. electron-builder brings electron-winstaller, whose script only picks
# a 7-Zip for Windows' Squirrel installer; scripts/electron.test.ts fails should another appear.
allowBuilds:
  electron-winstaller: false
`

/** desktop/src/main/port.ts: the backend's port, as the wizard was answered. */
export const portModule = (port, devPort) => `// The backend's loopback port, as the wizard was answered; DESKTOP_BACKEND_PORT overrides it.\nexport const BACKEND_PORT = ${Number(port)}\n\n// The SPA's dev server's port, the same as in frontend/dev-port.ts; DESKTOP_DEV_URL overrides the URL.\nexport const DEV_PORT = ${Number(devPort)}\n`

/** What [command] prints, run in [cwd], trimmed, or '' when it fails or can't run. */
const output = ([command, ...args], cwd) => spawnSync(command, args, { encoding: 'utf8', timeout: 5000, cwd }).stdout?.trim() ?? ''

/**
 * The author git commits as, from its environment, else its config, as the wizard's own commit in
 * the new repository is made: the config read outside any repository, so a repository the process
 * runs in, such as the checkout the scaffold check plans from, lends it no identity of its own and
 * every plan writes the same package.json.
 */
export const gitAuthor = (env = process.env) => ({
  name: env.GIT_AUTHOR_NAME || output(['git', 'config', 'user.name'], tmpdir()),
  email: env.GIT_AUTHOR_EMAIL || env.EMAIL || output(['git', 'config', 'user.email'], tmpdir()),
})

/** The GitHub repository the wizard creates for [name] under [login] when [github] asks for one, else undefined. */
const repositoryUrl = (name, github, login) => (github && github !== 'no' && login ? `https://github.com/${login}/${name}` : undefined)

/** Starter [text] with the parts the answers [mcp] and [database] ask for kept, and the others left out. */
const withParts = (text, { mcp, database }, withPart) =>
  [
    ['mcp', mcp === 'yes'],
    ['sqlite', database === 'sqlite'],
    ['postgres', database === 'embedded-postgres'],
  ].reduce((kept, [name, keep]) => withPart(kept, name, keep), text)

/**
 * The steps that write the shell in desktop/ for the app [name], its backend on [port] and on
 * [database], with MCP as [mcp] says, its repository under the wizard's [login].
 */
function createSteps({ name, port, devPort, github, mcp, database }, { login = '', withPart } = {}) {
  const at = (step) => ({ ...step, root: 'desktop' })
  return [
    // Setup's planner, which runs after these steps, copies the preset in (ADR 0044).
    { name: 'Hold the SPA to what the shell serves it under', root: 'frontend', edit: 'eslint.config.js', change: withSpaRules },
    { name: 'Leave the desktop preset’s copy out of Prettier', root: 'frontend', edit: '.prettierignore', change: withSpaRulesFormatIgnored, absent: '' },
    ...Object.entries(shellFiles({ name, port, devPort, github }, login)).map(([path, content]) => at({ name: `Write ${path}`, write: path, content })),
    // The parts about MCP go with it: its README section, its e2e test, the forwarding test naming it; the database's likewise.
    ...CREATE_FILES.filter((path) => mcp === 'yes' || !MCP_ONLY.includes(path)).map((path) =>
      at({ name: `Write ${path}`, write: path, content: () => withParts(starter(path), { mcp, database }, withPart) }),
    ),
    at({ name: 'Install the shell’s tooling', run: ['pnpm', 'install'] }),
  ]
}

/** The SPA's Vite config and the backend's properties, from the shell's root: the scaffold keeps them beside it, where the shell's settings look too. */
const VITE_CONFIG = '../frontend/vite.config.ts'
const PROPERTIES = '../backend/src/main/resources/application.properties'
/** The backend's dev profile's settings. */
const DEV_PROPERTIES = '../backend/src/main/resources/config/application-dev.properties'
const SAME_PORT = 'A port changes in all three places at once.'

/** The port the SPA's Vite config proxies /api to, as a string or under `target`, else undefined. */
const proxiedPort = (vite) => /["']\/api\/?["']\s*:\s*(?:\{[^}]*?target\s*:\s*)?["']https?:\/\/[^"'/]+:(\d+)/.exec(vite)?.[1]

/** The value [key] has in the Spring properties [text], else undefined. */
/**
 * The value [key] has in a .properties [text], as Spring's loader reads it: the last line naming it wins, a line
 * starting with # or ! is a comment, the separator is =, : or whitespace, and everything after it is the value, a
 * trailing # included (https://github.com/spring-projects/spring-boot/blob/main/core/spring-boot/src/main/java/org/springframework/boot/env/OriginTrackedPropertiesLoader.java).
 */
function property(text, key) {
  const line = new RegExp(`^[ \\t\\f]*${key.replaceAll('.', '\\.')}(?:[ \\t\\f]*[=:][ \\t\\f]*|[ \\t\\f]+)(.*?)[ \\t\\f]*$`, 'gm')
  return [...text.matchAll(line)].at(-1)?.[1]
}

/** What Spring resolves a [value] to, when its own resolution is known: a ${VAR:default} placeholder's default (https://docs.spring.io/spring-boot/reference/features/external-config.html#features.external-config.files.property-placeholders). */
const resolved = (value) => /^\$\{[^:}]+:([^}]*)\}$/.exec(value ?? '')?.[1] ?? value

/**
 * A step by hand for each place the backend's port disagrees with the shell's, in src/main/port.ts:
 * the SPA's Vite proxy, which dev's /api calls go through, and the backend's server.port, which
 * `just up`'s bootRun listens on. Each drifts silently: the app starts, and its calls fail.
 */
function portSteps(read) {
  const shell = /BACKEND_PORT\s*=\s*(\d+)/.exec(read('src/main/port.ts') ?? '')?.[1]
  if (!shell) return []
  const why = `the shell runs the backend on ${shell} (desktop/src/main/port.ts)`
  const steps = []
  const vite = read(VITE_CONFIG)
  if (vite !== null && proxiedPort(vite) !== shell) {
    const proxied = proxiedPort(vite)
    steps.push({ path: VITE_CONFIG, todo: `${proxied ? `proxies /api to port ${proxied}` : 'proxies no /api'}, but ${why}: set the proxy's target to http://127.0.0.1:${shell}. ${SAME_PORT}` })
  }
  const properties = read(PROPERTIES)
  const port = properties === null ? shell : property(properties, 'server.port')
  if (resolved(port) !== shell) steps.push({ path: PROPERTIES, todo: `${port ? `sets server.port=${port}` : 'sets no server.port'}, but ${why}: set server.port=${shell}. ${SAME_PORT}` })
  return steps
}

/**
 * A step by hand for each place that disagrees with where Vite serves the SPA, which its pack reads
 * ([devPorts], each `{ root, port }`): the URL the shell loads the page from in dev, in src/main/port.ts
 * or, in a shell made before that held it, in src/main/settings.ts; and the origin the backend's dev
 * profile allows, without which it answers every call of that page's with 403. Nothing where a port can't
 * be told, or the shell's dev script may name the URL itself.
 */
function devPortSteps(read, devPorts) {
  const vite = devPorts.find(({ root }) => root === '../frontend')?.port
  if (vite === undefined) return []
  const why = `Vite serves the SPA on ${vite} (frontend/)`
  const steps = []
  const constant = /\bDEV_PORT\s*=\s*(\d+)/.exec(read('src/main/port.ts') ?? '')?.[1]
  const shell = constant ?? /\bDESKTOP_DEV_URL\s*\?\?\s*(["'`])http:\/\/localhost:(\d+)\/?\1/.exec(read('src/main/settings.ts') ?? '')?.[2]
  const overridden = ['package.json', 'scripts/dev.ts'].some((path) => read(path)?.includes('DESKTOP_DEV_URL'))
  if (shell && !overridden && Number(shell) !== vite) steps.push({ path: constant ? 'src/main/port.ts' : 'src/main/settings.ts', todo: `loads the SPA from ${devOrigin(shell)} in dev, but ${why}: ${constant ? `set DEV_PORT to ${vite}` : `make DESKTOP_DEV_URL's default ${devOrigin(vite)}`}.` })
  const origins = property(read(DEV_PROPERTIES) ?? '', 'app.local-api.allowed-origins')
  // Spring resolves a ${…} from elsewhere, and * is any origin.
  if (origins && !/\$\{|\*/.test(origins) && !origins.split(',').some((origin) => origin.trim() === devOrigin(vite))) steps.push({ path: DEV_PROPERTIES, todo: `allows ${origins}, but ${why}, so the backend answers each call of the page in dev with 403: name ${devOrigin(vite)} in app.local-api.allowed-origins.` })
  return steps
}

/** The backend's settings the shell relies on, and why, named by hand while its properties lack them. */
const BACKEND_SETTINGS = [
  ['server.address', '127.0.0.1', "a desktop app's backend listens on the loopback address only, so nothing else on the network reaches its API"],
  ['management.endpoints.web.base-path', '/api/actuator', 'the shell waits on health at /api/actuator/health, so without it the app never leaves its splash'],
]

function backendSteps(read) {
  const properties = read(PROPERTIES)
  if (properties === null) return []
  return BACKEND_SETTINGS.filter(([key, value]) => resolved(property(properties, key)) !== value).map(([key, value, why]) => ({ path: PROPERTIES, todo: `add ${key}=${value}: ${why}.` }))
}

/** What the windows' preferences and the built app's CSP must keep (https://www.electronjs.org/docs/latest/tutorial/security). */
const HARDENING = [
  ['contextIsolation: true', /\bcontextIsolation:\s*true\b/],
  ['sandbox: true', /\bsandbox:\s*true\b/],
  ['nodeIntegration: false', /\bnodeIntegration:\s*false\b/],
  ['webSecurity: true', /\bwebSecurity:\s*true\b/],
  ["connect-src 'self' in the CSP", { test: (text) => /(?:^|;)\s*connect-src 'self'\s*(?:;|$)/.test(/export const CSP =\s*(["`])([^"`]*)\1/.exec(text)?.[2] ?? '') }],
]

/** What turns the hardening off, wherever the main process sets it. */
const WEAKENING = [/\bcontextIsolation:\s*false\b/, /\bsandbox:\s*false\b/, /\bnodeIntegration(?:InWorker|InSubFrames)?:\s*true\b/, /\bwebSecurity:\s*false\b/, /\ballowRunningInsecureContent:\s*true\b/, /\bwebviewTag:\s*true\b/]

/** The main-process files that set the windows' hardening and the policies every response carries. */
const MAIN_FILES = ['src/main/security.ts', 'src/main/index.ts']

/** Dev's policy in security.ts, whose inline allowances are Vite's: the one place an unsafe source belongs. */
const DEV_POLICY = /export const devCsp = [\s\S]*?\n\}\n/

/** Each unsafe source a main-process file's [text] names outside dev's policy, once each. */
const unsafeSources = (text) => [...new Set(text.replace(DEV_POLICY, '').match(/'unsafe-[a-z-]+'/g) ?? [])]

const listed = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0])

/**
 * A step by hand for each of the shell's main-process files that weakens the windows' hardening:
 * security.ts lacking a setting the checklist asks for, or either file turning one off. The
 * scaffold's own tests check the same, but a test is edited as easily as the code it checks.
 */
function hardeningSteps(read) {
  return MAIN_FILES.flatMap((path) => {
    const text = read(path)
    if (text === null) return []
    const lacks = path.endsWith('security.ts') ? HARDENING.filter(([, kept]) => !kept.test(text)).map(([name]) => name) : []
    const sets = WEAKENING.map((weak) => weak.exec(text)?.[0].replace(/:\s*/, ': ')).filter(Boolean)
    if (!lacks.length && !sets.length) return []
    const what = [lacks.length ? `lacks ${listed(lacks)}` : '', sets.length ? `sets ${listed(sets)}` : ''].filter(Boolean).join(', and ')
    return [{ path, todo: `weakens the windows' hardening: it ${what}. Restore it: the renderer reaches Electron only through the preload, and the backend only through /api (https://www.electronjs.org/docs/latest/tutorial/security).` }]
  })
}

/**
 * A step by hand for each main-process file naming an unsafe source outside dev's policy: in the
 * built app's policy it lets any injected style or script through (skrymer-ai ADRs 0041, 0053).
 */
function unsafeSourceSteps(read) {
  return MAIN_FILES.flatMap((path) => {
    const sources = unsafeSources(read(path) ?? '')
    if (!sources.length) return []
    return [{ path, todo: `allows ${listed(sources)} outside dev's policy, which lets any injected style or script through the built app's Content Security Policy. Remove it: a style the policy blocks is fixed at its source, a library's taking the page's nonce from get-nonce and the app's own going through the style prop (skrymer-ai ADR 0053).` }]
  })
}

/** The SPA's entry and package.json, from the shell's root, and the get-nonce the react pack installs beside them, which a test holds to the react pack's pin. */
const SPA_ENTRY = '../frontend/src/main.tsx'
const SPA_PACKAGE = '../frontend/package.json'
export const GET_NONCE = 'get-nonce@1.0.1'

/** [text], TypeScript, without its comments, its strings, a `//` or a glob's `/*` in them included, kept whole. */
const uncommented = (text) => text.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_, string) => string ?? '')

/**
 * A step by hand for an SPA that never hands the page's style nonce to get-nonce: its entry calls
 * neither applyStyleNonce nor setNonce, or its package.json lacks get-nonce. The shell's policy
 * allows an injected style element only with that nonce (skrymer-ai ADR 0053), so the styles Radix
 * and the like inject are blocked in the built app, though never in dev.
 */
function styleNonceSteps(read) {
  const entry = read(SPA_ENTRY)
  if (entry === null) return []
  let pkg = null
  try {
    pkg = JSON.parse(read(SPA_PACKAGE) ?? 'null')
  } catch {
    // A package.json that doesn't parse is the react pack's to report.
  }
  const calls = /\b(?:applyStyleNonce|setNonce)\(/.test(uncommented(entry))
  const installed = Boolean(pkg?.dependencies?.['get-nonce'])
  if (calls && installed) return []
  return [{ path: SPA_ENTRY, todo: `never hands the page's style nonce to get-nonce${calls ? ': the frontend lacks get-nonce in its dependencies' : ''}, so the built app blocks every style element Radix and the like inject: the shell's policy allows one only with the nonce it names in the page (skrymer-ai ADR 0053). Run \`pnpm add --save-exact ${GET_NONCE}\` in the frontend, add the react pack's create/src/style-nonce.ts and its test, and call applyStyleNonce() before createRoot.` }]
}

/** The installed pack's create/ folder, whose starter files an existing shell may take. */
const CREATE = fileURLToPath(new URL('create/', import.meta.url))

/**
 * The relative imports of the module [text], at [path], that load a module when it runs, as
 * `{ path, names }`, paths from the shell's root. Node strips an `import type` whole, so it loads nothing.
 */
const valueImports = (path, text) =>
  [...text.matchAll(/^import (?!type )\{([^}]+)\} from "(\.\.?\/[^"]+)"/gm)].map(([, names, from]) => ({
    path: posix.join(posix.dirname(path), from),
    names: names.split(',').map((name) => name.trim().replace(/^type\s+/, '')).filter(Boolean),
  }))

/** The scripts the module [text] runs with node, each named from the shell's root. */
const runsIn = (text) => [...text.matchAll(/"(scripts\/[\w./-]+\.ts)"/g)].map(([, run]) => run)

/**
 * What the copied starter contract needs from the shell read with [read]: each file it imports from,
 * with the names it imports; each script its builds run, which it or those files name; and every
 * file the shell lacks for them to load. A file the shell keeps is followed through its own imports;
 * one it lacks would be taken from the starter, so through the starter's. Paths are from the shell's root.
 */
function launchNeeds(read) {
  const copied = starter(LAUNCH)
  const imports = valueImports(LAUNCH, copied)
  const runs = [...new Set([copied, ...imports.map(({ path }) => read(path) ?? starter(path))].flatMap(runsIn))].filter((run) => run !== LAUNCH)
  const seen = new Set([LAUNCH])
  const queue = [...imports.map(({ path }) => path), ...runs]
  const lacking = []
  while (queue.length) {
    const path = queue.shift()
    if (seen.has(path)) continue
    seen.add(path)
    const own = read(path)
    if (own === null) lacking.push(path)
    let text = own
    if (text === null) {
      try {
        text = starter(path)
      } catch {
        continue
      }
    }
    queue.push(...valueImports(path, text).map(({ path: next }) => next))
  }
  return { imports, runs, lacking }
}

/** Whether the module [text] exports [name], declared or listed. */
const exportsName = (text, name) =>
  new RegExp(`^export (?:declare )?(?:async )?(?:const|let|var|function\\*?|class|type|interface|enum) ${name}\\b`, 'm').test(text) ||
  [...text.matchAll(/^export (?:type )?\{([^}]+)\}/gm)].some(([, names]) => names.split(',').some((listed) => listed.trim().split(/\s+as\s+/).at(-1).replace(/^type\s+/, '') === name))

/**
 * A step by hand while the shell lacks the launch contract, without which verify can't start the
 * app: the exact copy from the installed pack, what the copy imports from the shell and runs, and
 * whether this shell, read with [read], has each, so the project can tell whether it fits.
 */
function launchSteps(read) {
  if (read(LAUNCH) !== null) return []
  const { imports, runs, lacking } = launchNeeds(read)
  const lacks = [
    ...imports.flatMap(({ path, names }) => {
      const text = read(path)
      if (text === null) return []
      const missing = names.filter((name) => !exportsName(text, name))
      return missing.length ? [`${listed(missing)} in ${path}`] : []
    }),
    ...lacking,
  ]
  const each = imports.map(({ path, names }) => `${listed(names)} from ${path}`)
  const imported = each.length > 1 ? `${each.slice(0, -1).join('; ')}; and ${each.at(-1)}` : each[0]
  const takes = [imported && `imports ${imported}`, runs.length && `builds the app through ${listed(runs)}`].filter(Boolean).join('; and ')
  const fits = lacks.length
    ? `This shell lacks ${listed(lacks)}: take each from the pack's starter under ${CREATE}, or point the copy at the shell's own.`
    : 'This shell has each, so the copy fits as it is.'
  return [
    {
      path: LAUNCH,
      todo:
        "add the launch contract the desktop verify engine starts the app through (skrymer-ai ADR 0041): run as `node scripts/launch.ts [--packaged]`, it prints as JSON the commands that build the app, and the executable, arguments and environment Playwright's Electron launch takes, and the URLs of the main and failure windows. " +
        `From the folder this step's path starts at, the one holding the shell's package.json, copy the installed desktop pack's starter in: \`${copyCommand(LAUNCH)}\`. ` +
        `It ${takes}. ${fits}`,
    },
  ]
}

/** The names a flat ESLint config goes by (https://eslint.org/docs/latest/use/configure/configuration-files). */
const FLAT_CONFIGS = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map((extension) => `eslint.config.${extension}`)

/**
 * The lint presets setup copies in and keeps at the release's (ADR 0044): the shell's into its own
 * root, and the SPA's into the frontend beside it, each by the folder it goes in, where its config
 * imports it from, the pack's file, and the function its config spreads.
 */
export const PRESETS = [
  { dir: '', path: 'eslint/shell-rules.mjs', from: 'lint/eslint-shell.mjs', name: 'shellRules', what: "the desktop pack's lint preset for the shell", holds: 'a window without the hardening, an IPC handler that skips its sender check and a bridge wider than one channel a function' },
  { dir: '../frontend/', path: 'eslint/desktop-rules.mjs', from: 'lint/eslint-spa.mjs', name: 'spaRules', what: "the desktop pack's lint preset for the SPA", holds: "an absolute API URL, an Authorization header and a <style> element, which the built app's policy blocks or the shell handles" },
]

const [, SPA_PRESET] = PRESETS

/** The flat ESLint config of the root in [dir], from the shell's root, read with [read], or undefined. */
const flatConfig = (read, dir) => FLAT_CONFIGS.map((name) => `${dir}${name}`).find((path) => read(path) !== null)

/** The presets whose root is in the project, for a shell at [root] from its top: a shell at the top has no frontend beside it there. */
const presetsFrom = (root = '') => PRESETS.filter(({ dir }) => !posix.join(root, dir).startsWith('..'))

/**
 * The steps by hand for each lint preset whose root's ESLint config doesn't spread it, or imports it
 * from another file than the copy setup keeps, or whose copy Prettier would reformat into drift, for
 * the shell at [root] from the project's top. Core hands [reformats], whether Prettier would rewrite a
 * file of a root. Setup edits none of these (ADR 0021).
 */
function presetSteps(read, root = '', reformats = () => false) {
  return presetsFrom(root).flatMap(({ dir, path, name, what, holds }) => {
    const config = flatConfig(read, dir)
    if (!config) return []
    const code = uncommented(read(config))
    const wired = new RegExp(`\\b${name}\\s*\\(`).test(code)
    const fromCopy = new RegExp(`["']\\./${path.replace(/[.]/g, '\\.')}["']`).test(code)
    return [
      ...(!wired
        ? [{ path: config, todo: `import { ${name} } from "./${path}", ${what}, which setup copies in, and spread ...${name}() in the exported config, so lint refuses ${holds} (desktop's skills/desktop-dev/SKILL.md).` }]
        : !fromCopy
          ? [{ path: config, todo: `imports ${what} from another file than "./${path}", the copy setup keeps at the release's: import it from there and delete the other copy, so a release's change to the preset reaches the lint.` }]
          : []),
      ...(reformats(path, dir) ? [{ path: `${dir}.prettierignore`, todo: `leaves out ${path}, ${what}, which setup copies in and keeps at the release's: add it, so Prettier never reformats the copy into drift.` }] : []),
    ]
  })
}

/** [text], the frontend's eslint.config.js, importing the SPA's preset and spreading it last in the exported array. */
export function withSpaRules(text) {
  const { name, path } = SPA_PRESET
  if (text.includes(`${name}(`)) return text
  const end = /,?\s*\](\s*\)?\s*;?\s*)$/.exec(text)
  if (!end || !/^export default\b/m.test(text)) throw new Error(`eslint.config.js's default export ends in no array to add the SPA's lint preset to: import { ${name} } from "./${path}" and spread ...${name}() last in the exported config by hand`)
  const spread = `${text.slice(0, end.index)},\n  ...${name}(),\n]${end[1]}`
  const last = [...spread.matchAll(/^import\b[^"']*["'][^"'\n]+["'];?[ \t]*\n/gm)].at(-1)
  const at = last ? last.index + last[0].length : 0
  return `${spread.slice(0, at)}import { ${name} } from "./${path}"\n${spread.slice(at)}`
}

/** [text], the frontend's .prettierignore, with the preset's copy, which setup keeps at the release's. */
export const withSpaRulesFormatIgnored = (text) => (text.split('\n').includes(SPA_PRESET.path) ? text : `${text.trimEnd() ? `${text.trimEnd()}\n` : ''}${SPA_PRESET.path}\n`)

const SOURCE = ['src/**/*.ts', 'scripts/**/*.ts']
const prettier = ['pnpm', 'exec', 'prettier', '--write', '--log-level', 'warn']

/** The OpenAPI document the backend commits, from the UI's folder: kotlin-spring's OPENAPI_DOCUMENT, which a pack can't import, in the folder beside it. */
export const BACKEND_DOCUMENT = '../backend/openapi.json'

/**
 * The rest of a sentence, up to 200 characters: a line break ends it, and a full stop, question or
 * exclamation mark only before a space or the end, so 127.0.0.1 or Orders.count() is inside one. The
 * bound keeps two spans in a row from taking seconds on a pasted log.
 */
const SENTENCE = String.raw`(?:[^.?!\n]|[.?!](?=\S)){0,200}`

/** A prompt rule's pattern from its alternatives, each a regex source, matched case-insensitively. */
const anyOf = (...alternatives) => new RegExp(alternatives.join('|'), 'i')

/**
 * A window of the app, not the OS: "the window", "a window", "the notes window", "main window", and
 * windows only as opened, new or child windows. Matching ignores case, so "the", "both" or "all"
 * Windows is as likely the OS, and never counts.
 */
const APP_WINDOW = String.raw`(?:\b(?:the|a|an|its|main|each|every|new|second)\s+(?:[\w’']+\s+)?window\b|\b(?:opens?|opened|new|child)\s+windows\b)`

/** What makes an e2e prompt the desktop's: the app's windows, menus, tray, dialogs, splash, a packaged app or the desktop. */
const DESKTOP_CONTEXT = String.raw`(?:${APP_WINDOW}|\b(?:desktop|menus?|tray|dialogs?|splash|packaged)\b)`

/**
 * The local API's prompts: the API key, MCP with what exposes or calls it (never an MCP server set up
 * in Claude Code), a tool on the app's own MCP, a tool for Claude, localCaller, permitAll,
 * CORS, the shell's or bearer token, a UI token that is no design token, a
 * 401, 403 or 421 only in an HTTP phrase (so an issue number is no status), and a script, CLI or cron
 * job calling the backend.
 */
const DESIGN_WORDS = String.raw`colou?rs?|spacing|palettes?|radius|radii|typography|shadows?|design|accent|figma|css|storybook`
/** MCP that is the app's own: "MCP" bare or "the app's", "our" or "its", never a named server such as "the github MCP". */
const OWN_MCP = String.raw`(?:(?:the\s+)?app['’]s\s+|our\s+|its\s+)?mcp\b(?!\s+servers?\b)`
const LOCAL_API_PROMPT = anyOf(
  String.raw`\bapi[- ]keys?\b`,
  String.raw`\bmcp\b(?!\s+servers?\b)${SENTENCE}\b(?:expose[sd]?|exposing|backend|endpoints?|transport|sessions?)\b`,
  String.raw`\b(?:expose[sd]?|exposing|backend|endpoints?)\b${SENTENCE}\bmcp\b(?!\s+servers?\b)`,
  String.raw`\b(?:tools?\s+(?:to|in|on|over|through|via)|(?:over|through|via))\s+${OWN_MCP}|\b(?:app['’]s|our|an?|new)\s+mcp\s+tools?\b`,
  String.raw`\/mcp\b(?!\.json)|@?mcptool\b|\blocal(?:caller|mcpclient)\b`,
  String.raw`\bgive\s+claude(?:\s+code|\s+desktop)?\s+an?\s+(?:[\w’']+\s+)?tools?\b`,
  String.raw`\btools?\s+(?:for|to)\s+claude(?:\s+desktop)?\b(?!['’]s|\s+code\b)`,
  String.raw`\bpermitall\b|\bcors\b`,
  String.raw`\b(?:shell(?:'s|’s)?|bearer) tokens?\b`,
  String.raw`\bui tokens?\b(?<!\b(?:${DESIGN_WORDS})\b${SENTENCE}ui tokens?)(?!${SENTENCE}\b(?:${DESIGN_WORDS})\b)`,
  String.raw`\b(?:gets?|got|getting|returns?|returned|returning|answers?|answered|responds? with|status(?: code)?|http)\s+(?:an?\s+)?[\x60"'“]?(?:401|403|421)s?\b`,
  String.raw`\b(?:401|403|421)s?[\x60"'”]?\s+(?:unauthorized|forbidden|misdirected)\b`,
  String.raw`\b(?:scripts?|clis?|cron|command[- ]line tools?)\b${SENTENCE}\bcall(?:s|ed|ing)?\b${SENTENCE}\b(?:backend|api|endpoints?)\b`,
  String.raw`\b(?:backend|api|endpoints?)\b${SENTENCE}\b(?:scripts?|clis?|cron)\b${SENTENCE}\bcall`
)

/**
 * The data's prompts: a backup, "back up" only with what is backed up, restoring data or a database
 * itself, anything after a restore, exporting or importing data to or from a file, pg_dump and its
 * kin, psql, PostgreSQL, SQLite and DataRestored. A restored window, note or data table is none of
 * them, nor a module's import or export, nor a restore in a sentence about a window. Each rule
 * favours precision: a missed prompt costs one refusal by the skill gate, which names the skill.
 */
const WINDOWED = String.raw`windows?|minimi[sz]ed?|maximi[sz]ed?|tray|dock|taskbar|bounds`
const UI_WORDS = String.raw`tables?|grids?|views?|panels?|columns?|components?|widths?|filters?`
const CODE_WORDS = String.raw`constants?|components?|functions?|modules?|hooks?|helpers?|utils?|class(?:es)?|interfaces?|enums?|types?|props|schemas?|styles?|icons?|fixtures?|tests?|mocks?`
const CODE_FILES = String.raw`shared|separate|barrel|index|common|new|different|another|single|own`
/** Up to 200 characters of a sentence with no code word in them: what an export or import moves. */
const DATA_MOVED = String.raw`(?:(?!\b(?:${CODE_WORDS})\b)(?:[^.?!\n]|[.?!](?=\S))){0,200}?`
const DATA_PROMPT = anyOf(
  String.raw`\bbackups?\b|\bback-ups?\b`,
  String.raw`\bback(?:s|ed|ing)? up (?:(?:the|its|their|our|my|your|all|every|each|this|that)\s+)?(?:[\w’']+\s+){0,3}?(?:data|database|db|cluster|notes|files|app|everything)\b`,
  String.raw`\brestor(?:e|es|ed|ing)\s+(?:(?:the|a|an|its|their|our|my|your|this|from|yesterday's|yesterday’s|last)\s+)*(?:[\w’']+\s+)?(?:database|data\b(?![-\s]+(?:${UI_WORDS})\b)|db|cluster|backups?|archive|dump)\b`,
  String.raw`\b(?:after|before|during|on|from)\s+(?:a|the|each|every)\s+restore\b(?<!\b(?:${WINDOWED})\b${SENTENCE}restore)(?!${SENTENCE}\b(?:${WINDOWED})\b)`,
  String.raw`\b(?:export|import)(?:s|ed|ing)?\b${DATA_MOVED}\b(?:to|from|into)\s+(?:a|an)\s+(?!(?:${CODE_FILES})\b)(?:[\w’']+\s+)?file\b`,
  String.raw`\bpg_(?:dump|restore|ctl|ctlcluster|upgrade)\b|\bpsql\b|\bpostgres(?:ql)?\b|\bsqlite\b|\bdatarestored\b`
)

/**
 * The desktop e2e prompts: e2e, end to end or Playwright with the desktop in the prompt, or seeding
 * in one sentence with e2e, Playwright, or a window of the app in a prompt about a test, so a dev seed
 * that fills a window is none. A bare e2e is web-e2e's, and Electron
 * alone is no such word: a bump of it is the shell's playbook's work, which keeps its slot.
 */
const E2E = String.raw`\b(?:e2e|end[- ]to[- ]end|playwright)\b`
const SEEDED = String.raw`\bseed(?:s|ed|ing)?\b`
const E2E_PROMPT = anyOf(
  String.raw`^(?=[\s\S]*?${E2E})(?=[\s\S]*?${DESKTOP_CONTEXT})`,
  String.raw`${SEEDED}${SENTENCE}${E2E}|${E2E}${SENTENCE}${SEEDED}`,
  String.raw`^(?=[\s\S]*\b(?:tests?|specs?)\b)[\s\S]*?(?:${SEEDED}${SENTENCE}${APP_WINDOW}|${APP_WINDOW}${SENTENCE}${SEEDED})`
)

export default {
  create: {
    title: 'Desktop app',
    why: 'an Electron shell around the React SPA, with the Spring Boot backend as its child process, on SQLite or a PostgreSQL it runs itself',
    // 11 is the first pnpm to switch itself to a devEngines pin, as for the react pack.
    needs: [{ command: 'pnpm', install: `mise use -g pnpm@${PNPM_MAJOR}, or see https://pnpm.io/installation`, version: { args: ['--version'], pattern: /^(\d+)\.(\d+)/, minimum: '11.0' } }],
    questions: [
      {
        key: 'port',
        header: `The backend's port on 127.0.0.1, from ${PORTS.from} to ${PORTS.to}`,
        placeholder: String(PORTS.from),
        default: async (_, { name }) => String(await freePortFor(name)),
        check: portProblem,
      },
      {
        key: 'mcp',
        header: 'Serve MCP, so Claude and other agents can call the app? (adds about 0.7 s to startup)',
        options: [
          { label: 'Yes', value: 'yes', why: 'agents call its tools at /mcp with the API key, beside REST' },
          { label: 'No', value: 'no', why: 'a faster start; REST, the API key and the example endpoint stay' },
        ],
      },
    ],
    uses: [
      // Its proxy adds the dev token, and names the backend's own host, which the backend checks. Its API
      // client generates from the OpenAPI document the backend commits beside it (ADR 0040). It hands the
      // page's style nonce, which the shell names, to get-nonce before it renders (ADR 0053).
      { pack: 'react', dir: 'frontend', with: ({ port }) => ({ api: { host: '127.0.0.1', port: Number(port), headers: { Authorization: `Bearer ${DEV_UI_TOKEN}` }, document: BACKEND_DOCUMENT }, styleNonce: true }) },
      {
        pack: 'kotlin-spring',
        dir: 'backend',
        // Bound to the loopback address on the port asked for, its actuator under /api, so the
        // renderer reaches health through app:// and Vite's proxy as it reaches the API; its local
        // API guarded by the Host and Origin checks, the UI's token and the API key (ADR 0034), and MCP
        // beside REST when asked for (ADR 0036).
        with: ({ port, mcp, devPort }) => ({ localApi: { devToken: DEV_UI_TOKEN, devShellToken: DEV_SHELL_TOKEN, devOrigin: devOrigin(devPort), mcp: mcp === 'yes' }, properties: { 'server.address': '127.0.0.1', 'server.port': Number(port), 'management.endpoints.web.base-path': '/api/actuator' } }),
      },
    ],
    // SQLite or a PostgreSQL the backend runs itself, the databases needing no container (ADR 0037).
    answers: { database: ['sqlite', 'embedded-postgres'] },
    steps: createSteps,
    // Last, the whole shell is formatted with its own Prettier config, as the react pack's frontend is
    // and as Nx's generators end with formatFiles (https://nx.dev/docs/reference/devkit/formatFiles), so
    // an agent's first edit to any file is a diff of its change alone (#373). Every file in the shell is
    // a starter, written formatted already for each answer's parts, so the step changes none of them
    // and setup's comparison with the wizard's plan holds (ADR 0047); the scaffold check holds both.
    settled: () => [{ name: 'Format the shell with its own Prettier config', root: 'desktop', run: [...prettier, '.'] }],
    // Every exact version the scaffold installs, by registry, for the weekly check for new majors (#46).
    get pins() {
      return { npm: { ...CREATE_VERSIONS } }
    },
  },
  detect: { files: ['electron.vite.config.ts', 'electron.vite.config.mts'] },
  // The files the wizard writes in the shell, by their path in it, whichever answers it was given, and
  // the check form of the format group's ESLint below: the scaffold check holds each one a fresh shell
  // holds to what the wizard's plan writes, so the closing format step changed none, and runs ESLint
  // on them, so none comes off what the format-on-edit hook's `eslint --fix` would rewrite it to.
  starters: {
    files: [...Object.keys(shellFiles()), ...CREATE_FILES],
    // No warning either: --fix applies a fixable one, and the files it doesn't cover, such as JSON, are ignored.
    check: [['pnpm', 'exec', 'eslint', '--max-warnings', '0', '--no-warn-ignored']],
  },
  // The check form of the wizard's closing format step: the scaffold check runs it in a fresh shell, so
  // every file in it is as the format-on-edit hook's Prettier leaves it (#373).
  formatCheck: [['pnpm', 'exec', 'prettier', '--check', '.']],
  containerless: true,
  // What sends a small change through the full sign-off (core's change-size.mjs), besides core's own list:
  // what the renderer may reach, how the backend is started, and what is kept on the user's disk.
  risky: {
    files: ['src/preload/**', 'src/main/{token,apikey,sender,protocol,backend,backup,windows}.ts', 'electron-builder.*', 'electron.vite.config.*'],
    lines: /\bwebPreferences\b|\b(?:contextIsolation|nodeIntegration|sandbox|webSecurity)\b|\bcontextBridge\b|\bipc(?:Main|Renderer)\b|\bopenExternal\b|setPermission(?:Request|Check)Handler|registerSchemesAsPrivileged/,
  },
  // The walk-through drives the Electron app itself, built from source with the shell spawning its
  // backend, its main window sized to each target; it supersedes a web-e2e walk of the SPA in a browser,
  // which never sees the preload, app:// or the shell (skrymer-ai ADR 0041). The SPA is the one beside the shell.
  userFacing: true,
  verify: { targets: { window: [1280, 800] }, supersedes: [{ pack: 'web-e2e', root: '../frontend' }] },
  // What the walk-through needs before the sign-off spends anything (skrymer-ai ADR 0042): on Linux with
  // no display, xvfb-run to give the app one, as scripts/verify-app.mjs runs it; and a launch contract
  // that prints a launch, which verify starts the app through (ADR 0041).
  ready: [
    {
      gate: 'verify',
      command: process.env.SKRYMER_AI_XVFB_RUN || 'xvfb-run',
      why: 'the walk-through has no display to run the app in',
      install: 'install xvfb, which gives xvfb-run (sudo apt install xvfb)',
      when: ({ platform, env }) => platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY,
    },
    {
      gate: 'verify',
      command: 'node',
      args: [LAUNCH],
      why: "verify can't start the app through the shell's launch contract (ADR 0041)",
      install: `add ${LAUNCH} from the desktop pack's create/${LAUNCH}, install the root's dependencies, and run node ${LAUNCH} to see it print the launch`,
      timeout: 10_000,
    },
  ],
  // The shell's lint preset and the SPA's, each where a flat ESLint config can spread it. A copy whose
  // config went is retired: named for deleting, never deleted (ADR 0021).
  copies: ({ read, root }) =>
    presetsFrom(root).flatMap(({ dir, path, from }) => {
      const copy = { path: `${dir}${path}`, from: { pack: 'desktop', path: from } }
      if (flatConfig(read, dir)) return [copy]
      return read(copy.path) !== null ? [{ ...copy, retired: 'this root has no flat ESLint config to spread it any more' }] : []
    }),
  // What drifts silently in a desktop app, named by hand and reported by check: the port the three
  // roots must share, the backend's loopback binding and health path, the windows' hardening, the lint
  // presets, and the launch contract verify starts the app through.
  hand: ({ read, root, reformats, devPorts = [] }) => [...portSteps(read), ...devPortSteps(read, devPorts), ...backendSteps(read), ...hardeningSteps(read), ...unsafeSourceSteps(read), ...styleNonceSteps(read), ...presetSteps(read, root, reformats), ...launchSteps(read)],
  lsp: [{ plugin: 'typescript-lsp@claude-plugins-official', command: 'typescript-language-server', install: 'npm install -g typescript-language-server typescript' }],
  toolchain: 'node',
  // The shell links its bundled runtime from Temurin 25, and runs the backend's jar on it unpackaged.
  tools: () => [{ name: 'java', version: 'temurin-25' }],
  // The backend's variants the shell can't run beside it yet.
  unsupportedVariants: {
    'kotlin-spring': { 'event-driven': 'it needs Kafka, and a desktop app runs no containers' },
  },
  test: ['pnpm', 'exec', 'vitest', 'run', '-t', '{testPattern}', '--reporter=default', '--reporter=junit', '--outputFile.junit={report}'],
  // How `-t` names one test, which the acceptance ledger is briefed with, as the react pack's.
  testName: { form: 'the names of its enclosing describe blocks and the test\'s own name, joined by " > ", on one line, with no file name, as Vitest\'s -t matches a full name: shell > window > opens at its saved size' },
  // The files declaring Vitest's tests, by which red-proof tells one from a test in e2e/, which is Playwright's (`testRunners`).
  testFiles: ['*.{test,spec}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}', '!(e2e)/**/*.{test,spec}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
  // How the sign-off's red-proof recorder runs one end-to-end test (ADR 0063), as the web-e2e pack's `playwright` does: the
  // app is built and packed from the copy holding the mutation, then the one test drives it. Its own name keeps a project's
  // `playwright`, the SPA's, from needing its root before it.
  testRunners: {
    electron: {
      test: ['pnpm', 'test:e2e', '-g', '{testTitle}', '--retries=0', '--reporter=list,junit'],
      testName: { form: 'the names of its enclosing describe blocks and the test\'s own name, joined by " > ", on one line, with no file name: the main window opens at its saved size', unknown: 'No tests found' },
      files: ['e2e/**/*.{spec,test}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
      env: { DESKTOP_BACKEND_PORT: String(PROOF_PORT), PLAYWRIGHT_JUNIT_OUTPUT_FILE: '{report}' },
    },
  },
  check: [
    ['pnpm', 'typecheck'],
    ['pnpm', 'lint'],
    ['pnpm', 'test'],
    ['pnpm', 'test:e2e'],
  ],
  // The check's end-to-end command, which the sign-off runs for the related tests alone, as the web-e2e pack's (ADR 0070).
  endToEnd: { command: ['pnpm', 'test:e2e'], pick: ['-g', '{tests}'], runner: 'electron', shared: ['e2e/**', 'e2e.config.ts'] },
  dev: {
    run: ['pnpm', 'dev'],
    doc: ({ name }) => `Run ${name}, the Electron shell, attached to the backend and the dev server`,
    recipes: [{ name: 'built', doc: 'Build and package every part, then run the app as it ships, on its bundled runtime', run: ['pnpm', 'built'] }],
  },
  // Ubuntu 24.04 restricts unprivileged user namespaces with AppArmor, which Chromium's sandbox
  // needs; lifting it keeps the sandbox on (https://github.com/electron/electron/issues/42510).
  ciRunsOn: 'ubuntu-24.04',
  // It packs the app, builds both installers and drives the e2e tests three times: about 8 minutes on
  // GitHub's runner, which 45 leaves room for (ADR 0033).
  ciTimeoutMinutes: 45,
  ci: (root, read, { gradleRetries } = {}) => [
    { uses: 'gradle/actions/setup-gradle' },
    ...(gradleRetries ? [gradleRetries] : []),
    // Packaging downloads Electron's build and electron-builder's tools; both are kept between runs.
    {
      uses: 'actions/cache',
      with: {
        path: '~/.cache/electron\n~/.cache/electron-builder',
        key: `electron-\${{ runner.os }}-\${{ hashFiles('${[root, 'pnpm-lock.yaml'].filter(Boolean).join('/')}') }}`,
      },
    },
    { run: 'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0' },
  ],
  // The installers built from the app the e2e tests drove, then driven by them, the deb installed
  // where the runner allows it (scripts/smoke.ts).
  ciAfter: (root) => [
    { run: ['pnpm', 'package', '--prepackaged'] },
    { run: ['pnpm', 'smoke'] },
    {
      uses: 'actions/upload-artifact',
      if: 'failure()',
      with: { name: 'playwright-report-${{ github.job }}', path: ['playwright-report', 'test-results'].map((dir) => [root, dir].filter(Boolean).join('/')).join('\n') },
    },
  ],
  // A v tag's release: the AppImage and the deb, packaged on the runner the AOT cache is trained
  // for, with Gradle's cache off as the release reads none (skrymer-ai ADR 0033), so every download is one Maven Central can
  // rate-limit, which core's step retries for longer; a core older than the step hands none.
  release: (root, read, { gradleRetries } = {}) => ({
    runsOn: 'ubuntu-24.04',
    version: ['node', '-p', 'require("./package.json").version'],
    steps: [{ uses: 'gradle/actions/setup-gradle', with: { 'cache-disabled': true } }, ...(gradleRetries ? [gradleRetries] : []), { run: ['pnpm', 'package'] }],
    artifacts: ['dist/*.AppImage', 'dist/*.deb'],
  }),
  lint: [['pnpm', 'exec', 'eslint', '--no-warn-ignored', '{staged}']],
  tdd: {
    files: SOURCE,
    ignore: ['src/main/port.ts'],
    testCommands: [/\bvitest\b/],
  },
  format: [
    { files: ['**/*.{js,mjs,cjs,ts,mts,cts}'], run: [prettier, ['pnpm', 'exec', 'eslint', '--fix']], report: true },
    { files: ['**/*.{json,md,yml,yaml}'], run: [prettier] },
  ],
  skills: {
    prompts: [
      {
        id: 'desktop-native',
        pattern: /\belectron\b|\bpreload\b|\bcontextbridge\b|\bipc(?:main|renderer)?\b|\bwindow\.desktop\b|\bnative (?:dialog|menu|notification)s?\b/i,
        skills: ['desktop:desktop-dev'],
        why: 'the renderer reaches Electron only through the preload bridge, over validated IPC, with the windows kept hardened.',
        // Most of a desktop app's prompts name Electron, so the shell's playbook gives way to the narrower skills under the cap.
        broad: true,
      },
      {
        id: 'desktop-local-api',
        pattern: LOCAL_API_PROMPT,
        skills: ['desktop:desktop-local-api'],
        why: 'every request passes the Host and Origin checks and a token or the API key, and MCP sits beside REST behind the key.',
      },
      {
        id: 'desktop-data',
        pattern: DATA_PROMPT,
        skills: ['desktop:desktop-data'],
        why: 'the data is backed up and restored through the app, and the embedded PostgreSQL is run, tested and upgraded only by the backend.',
      },
      {
        id: 'desktop-e2e',
        pattern: E2E_PROMPT,
        skills: ['desktop:desktop-e2e'],
        why: 'an e2e test takes its app and folders from the fixtures and seeds its rows through the app’s own /api, never IPC, app.evaluate, the key or a data file.',
      },
    ],
    files: [
      {
        id: 'desktop-shell',
        path: /src\/(?:main|preload)\/|scripts\//,
        skills: ['desktop:desktop-dev'],
        why: 'The main process, the preloads and the packaging scripts follow the playbook’s rules.',
      },
      {
        id: 'desktop-e2e',
        path: /e2e\//,
        skills: ['desktop:desktop-e2e'],
        why: 'An e2e test takes its app and folders from the fixtures and its rows from seed, through the app’s own /api.',
      },
      {
        id: 'desktop-e2e-spec',
        path: /e2e\/.+\.spec\.[cm]?[jt]s$/,
        skills: ['core:tdd'],
        why: 'An e2e spec is written one red-green cycle at a time.',
      },
      {
        id: 'desktop-local-api-shell',
        // The shell files given to the local API alone: the tokens, the API key window and its pages, the
        // backend's spawn with its tokens, the backup calls sent with the shell's token, the health check
        // at startup, and the e2e tests' MCP client. Mixed files, such as index.ts, stay on the shell's playbook.
        path: /src\/main\/(?:apikey|backend|backup|token)(?:\.test)?\.ts$|src\/preload\/(?:api-key|apikey-page)(?:\.test)?\.ts$|scripts\/startup(?:\.test)?\.ts$|e2e\/support\/mcp\.ts$/,
        skills: ['desktop:desktop-local-api'],
        why: 'The shell’s side of the local API, its tokens, the API key window and the calls sent with the shell’s token keep to its guards.',
      },
      {
        id: 'desktop-local-api-backend',
        // The backend beside the shell, as the scaffold lays it out: its guards, the MCP tools beside the
        // controllers in a feature's api package, and their tests.
        path: /src\/(?:main|test)\/kotlin\/(?:.+\/)?(?:localapi\/|api\/[^/]+Tools(?:Test)?\.kt$)/,
        skills: ['desktop:desktop-local-api'],
        why: 'The backend’s guards, its API key and its MCP tools keep to the local API’s rules.',
        beside: { pack: 'kotlin-spring', root: '../backend' },
      },
      {
        id: 'desktop-data-shell',
        // The shell files given to the data alone: backup and restore, the backend's stop and its database
        // failures, and the scripts that build, bundle, cache, check and test on the PostgreSQL it ships.
        path: /src\/main\/(?:backend|backup)(?:\.test)?\.ts$|scripts\/(?:after-pack|aot|build-all|bundle|e2e|startup)(?:\.test)?\.ts$/,
        skills: ['desktop:desktop-data'],
        why: 'Backup and restore, stopping the backend, its database failures and the PostgreSQL it ships keep to the data rules.',
      },
      {
        id: 'desktop-data-backend',
        // The backend beside the shell, as the scaffold lays it out: its database, backup and restore, their
        // tests, and the build, which picks the database's driver, and on PostgreSQL downloads the server
        // and gives the tests no container.
        path: /src\/(?:main|test)\/kotlin\/(?:.+\/)?(?:backup\/|database\/|SqliteDataDirectory\.kt$)|src\/test\/resources\/backup-test\/|build\.gradle\.kts$/,
        skills: ['desktop:desktop-data'],
        why: 'The backend’s database, its backup and restore, their tests and the build’s database dependencies keep to the data rules.',
        beside: { pack: 'kotlin-spring', root: '../backend' },
      },
    ],
  },
  // The ranges this pack's starter files are written against, checked against the root's node_modules.
  versions: { electron: '^45', 'electron-builder': '^26', 'electron-vite': '^6', '@playwright/test': '^1' },
}
