import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { GIT_ENV, git, runScript } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'
import { pathWith } from './server-stubs.mjs'
import { diagramsDoc } from './architecture-doc.mjs'

const SETUP = join(dirname(fileURLToPath(import.meta.url)), 'setup.mjs')
// The release this core ships in, which setup pins a project's marketplace to.
const RELEASE = `v${JSON.parse(readFileSync(join(dirname(SETUP), '..', '.claude-plugin', 'plugin.json'), 'utf8')).version}`
const MARKETPLACE_ENTRY = { source: { source: 'github', repo: 'skrymer/skrymer-ai', ref: RELEASE } }

// The plan suggests moving Claude Code's temp folder on a machine that holds it in memory, so each run of setup here has it moved.
process.env.CLAUDE_CODE_TMPDIR = '/var/tmp'

/** The step by hand setup names for a react root in a project with no Playwright config. */
const PLAYWRIGHT_TODO = 'add Playwright and its config: a web app has end-to-end tests (ADR 0016), so web-e2e runs beside react. The config may sit in an e2e package beside the root instead.'
const TEST_SCRIPT_TODO = 'add a "test" script that runs the unit tests once, such as "vitest run": the react pack\'s check runs it, so without one CI fails.'
const STRYKER_TODO = 'add Stryker\'s config with its Vitest runner (testRunner "vitest") and cleanTempDir "always": without one, Stryker runs the whole suite per mutant in one process per core, and the mutation sweep can run out of memory. See the frontend-dev skill\'s Stryker reference.'

/** A Spring Boot build that doesn't name Konsist, as one is before adoption. */
const BARE_SPRING_BUILD = `plugins {
    kotlin("jvm") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}
`

/** A Spring Boot build naming Konsist and the monitoring dependencies, as an adopted one does, so setup names no step by hand for it. */
const SPRING_BUILD = `${BARE_SPRING_BUILD}
dependencies {
    implementation("org.springframework.boot:spring-boot-starter-actuator")
    runtimeOnly("io.micrometer:micrometer-registry-prometheus")
    developmentOnly("org.springframework.boot:spring-boot-docker-compose")
    developmentOnly("org.springframework.boot:spring-boot-devtools")
    testImplementation("com.lemonappdev:konsist:0.18.1")
    testImplementation("org.springframework.modulith:spring-modulith-starter-test")
}
springBoot { buildInfo() }
`

/** An architecture ADR that records the app profile and quality attributes, as `/core:architecture` leaves one. */
const CHOSEN_ADR = '# Architecture\n\n## App profile\n\nCRUD over forms and tables.\n\n## Quality attributes\n\n- Latency: p95 under 300 ms.\n'

/** An architecture doc whose System Context and Container diagrams are drawn, as `/core:architecture` leaves one. */
const DRAWN_DIAGRAMS = '# Architecture\n\n## System Context\n\n```mermaid\nC4Context\n  Person(clerk, "Clerk")\n  System(acme, "Acme")\n  Rel(clerk, acme, "Issues invoices with")\n```\n\n## Containers\n\n```mermaid\nflowchart TD\n  clerk[Clerk] -->|Issues invoices with| api[API: Kotlin]\n```\n'

/** The files of an architecture `/core:architecture` chose and drew: the ADR and the diagrams. */
const CHOSEN = { 'docs/adr/0001-architecture.md': CHOSEN_ADR, 'docs/architecture.md': DRAWN_DIAGRAMS }

/** A temp repo holding each of [files], a map of repo-relative path to content. */
function fixtureRepo(files) {
  const dir = tempDir('setup-repo-')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}

/** The PATH the tests run setup on: this machine's, with a stub of each language server the packs' plugins run and of mise, so a check reads the same anywhere. */
const WITH_TOOLS = pathWith(['kotlin-lsp', 'typescript-language-server', 'mise'])

/** Runs the planner in [repo] with [args], returning its exit status and stdout. */
function runSetup(repo, ...args) {
  const result = spawnSync('node', [SETUP, ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: WITH_TOOLS } })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** The plan for [repo], as the planner's JSON. */
function planOf(repo) {
  const { status, stdout, stderr } = runSetup(repo, 'plan', '--json')
  assert.equal(status, 0, stderr)
  return JSON.parse(stdout)
}

const changeTo = (plan, path) => plan.changes.find((change) => change.path === path)

const PLUGINS = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** [pack]'s declared architecture variants. */
async function packVariants(pack) {
  return (await import(join(PLUGINS, pack, 'skrymer-ai.pack.mjs'))).default.architectures
}

/** [pack]'s default architecture variant: its name, its title, and the text of its doc. */
async function packArchitecture(pack) {
  const { name, title, doc } = (await packVariants(pack)).find((variant) => variant.default)
  return { name, title, doc: readFileSync(join(PLUGINS, pack, doc), 'utf8') }
}

/** [pack]'s declared starter architecture test: where setup writes it in a root, and the text of [variant]'s template, the default's when unnamed. */
async function packArchitectureTest(pack, variant) {
  const { path } = (await import(join(PLUGINS, pack, 'skrymer-ai.pack.mjs'))).default.architectureTest
  const { template } = (await packVariants(pack)).find((each) => (variant ? each.name === variant : each.default))
  return { path, template: readFileSync(join(PLUGINS, pack, template), 'utf8') }
}

/** The step by hand setup names for a kotlin-spring root in a project that doesn't name Konsist. */
const KONSIST_TODO =
  'add the Konsist test dependency, testImplementation("com.lemonappdev:konsist:0.18.1"), then run /core:setup ' +
  'again to write the architecture test. A failing architecture test is fixed in the code, or by amending the ' +
  'architecture ADR; never by weakening the test.'


/** Spring's own marketplace, which serves the Spring Tools plugin pinned to a release tag. */
const SPRING_TOOLS_ENTRY = { source: { source: 'url', url: 'https://cdn.spring.io/spring-tools/release/claude-plugins/marketplace.json' } }

/** Adopts the plan in [repo] as the skill does: `apply`, then the settings the user approves writing. */
function adopt(repo) {
  const settings = changeTo(planOf(repo), '.claude/settings.json')
  runSetup(repo, 'apply')
  if (settings) writeFileSync(join(repo, '.claude', 'settings.json'), settings.after)
}

test('a Spring Boot repo gets a plan that creates the project config and enables the pack', () => {
  // Given a Spring Boot build at api/
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const plan = planOf(repo)

  // Then it proposes the kotlin-spring root, a new project config and settings enabling the pack
  assert.deepEqual(plan.stacks, [{ pack: 'kotlin-spring', roots: ['api'] }])
  assert.deepEqual(changeTo(plan, '.claude/skrymer-ai.config.mjs'), {
    path: '.claude/skrymer-ai.config.mjs',
    action: 'create',
    before: null,
    after: `import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: {
    'kotlin-spring': { roots: ['api'] },
  },
})
`,
  })
  assert.deepEqual(JSON.parse(changeTo(plan, '.claude/settings.json').after), {
    extraKnownMarketplaces: { 'skrymer-ai': MARKETPLACE_ENTRY, 'spring-tools-marketplace': SPRING_TOOLS_ENTRY },
    enabledPlugins: {
      'core@skrymer-ai': true,
      'kotlin-spring@skrymer-ai': true,
      'kotlin-lsp@claude-plugins-official': false,
      'spring-tools@spring-tools-marketplace': true,
    },
  })
})

test("settings with the marketplaces in another order, or a pack's own plugin turned off, are not drift", () => {
  // Given set-up settings with their marketplaces reordered, and ones turning Spring Tools off
  const settingsWith = (edit) => {
    const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })
    const settings = JSON.parse(changeTo(planOf(repo), '.claude/settings.json').after)
    edit(settings)
    mkdirSync(join(repo, '.claude'), { recursive: true })
    writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify(settings, null, 2))
    return repo
  }
  const reordered = settingsWith((settings) => {
    const { 'spring-tools-marketplace': spring, ...rest } = settings.extraKnownMarketplaces
    settings.extraKnownMarketplaces = { ...rest, 'spring-tools-marketplace': spring }
    settings.extraKnownMarketplaces = Object.fromEntries(Object.entries(settings.extraKnownMarketplaces).reverse())
  })
  const off = settingsWith((settings) => {
    settings.enabledPlugins['spring-tools@spring-tools-marketplace'] = false
  })

  // When each is planned
  // Then neither plan touches the settings
  assert.equal(planOf(reordered).changes.find((change) => change.path === '.claude/settings.json'), undefined)
  assert.equal(planOf(off).changes.find((change) => change.path === '.claude/settings.json'), undefined)
})

test("a pack's plugin from a marketplace of its own keeps the project's entry for that marketplace", () => {
  // Given settings that already declare Spring's marketplace from another source
  const own = { source: { source: 'github', repo: 'acme/spring-tools-mirror' } }
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, '.claude/settings.json': JSON.stringify({ extraKnownMarketplaces: { 'spring-tools-marketplace': own } }) })

  // When the planner plans the settings
  const settings = JSON.parse(changeTo(planOf(repo), '.claude/settings.json').after)

  // Then the project's entry is kept, and the plugin enabled
  assert.deepEqual(settings.extraKnownMarketplaces['spring-tools-marketplace'], own)
  assert.equal(settings.enabledPlugins['spring-tools@spring-tools-marketplace'], true)
})

test('the marketplace is pinned to the release setup ships in, and check reports a project on another release', () => {
  // Given a set-up project whose settings pin the marketplace to an older release
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })
  const settings = JSON.parse(changeTo(planOf(repo), '.claude/settings.json').after)
  settings.extraKnownMarketplaces['skrymer-ai'].source.ref = 'v0.0.1'
  mkdirSync(join(repo, '.claude'), { recursive: true })
  writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify(settings, null, 2))

  // When it is planned and checked
  const change = changeTo(planOf(repo), '.claude/settings.json')
  const checked = runSetup(repo, 'check')

  // Then the plan moves the pin to this release's tag, and check reports the settings as drift
  assert.match(RELEASE, /^v\d+\.\d+\.\d+$/)
  assert.deepEqual(JSON.parse(change.after).extraKnownMarketplaces['skrymer-ai'], MARKETPLACE_ENTRY)
  assert.equal(checked.status, 1)
  assert.match(checked.stdout, /^- \.claude\/settings\.json: /m)
})

test('a project pinned to a newer release keeps its pin, and one with the pin\'s keys in another order is not drift', () => {
  // Given a project moved to a release after this one, and one with this release's source keys reordered
  const settingsWith = (source) => {
    const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })
    const settings = JSON.parse(changeTo(planOf(repo), '.claude/settings.json').after)
    settings.extraKnownMarketplaces['skrymer-ai'].source = source
    mkdirSync(join(repo, '.claude'), { recursive: true })
    writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify(settings, null, 2))
    return repo
  }
  const newer = settingsWith({ ...MARKETPLACE_ENTRY.source, ref: 'v999.0.0' })
  const reordered = settingsWith({ ref: RELEASE, repo: 'skrymer/skrymer-ai', source: 'github' })

  // When each is planned
  // Then neither plan touches the settings
  assert.equal(planOf(newer).changes.find((change) => change.path === '.claude/settings.json'), undefined)
  assert.equal(planOf(reordered).changes.find((change) => change.path === '.claude/settings.json'), undefined)
})

test('applying the plan writes all but the settings, which Claude Code protects, and names what it left', () => {
  // Given a Spring Boot repo
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When the plan is applied
  const applied = runSetup(repo, 'apply')

  // Then every file but the settings is written, and the settings are named as left
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(
    applied.stdout,
    'Wrote .claude/skrymer-ai.config.mjs, .claude/skills/kotlin-lsp-roots/.claude-plugin/plugin.json, CLAUDE.md, CONTEXT.md, docs/adr/0001-architecture.md, docs/architecture.md, api/src/test/kotlin/CodeRulesTest.kt, api/src/test/kotlin/ArchitectureTest.kt, api/Dockerfile, api/.dockerignore, api/src/main/resources/skrymer-ai-defaults.properties, monitoring/prometheus.yml, monitoring/grafana/provisioning/datasources/prometheus.yaml, monitoring/grafana/provisioning/dashboards/dashboards.yaml, monitoring/grafana/dashboards/jvm-http.json, compose.yaml, compose.override.yaml, compose.prod.yaml, mise.toml, justfile, .githooks/pre-commit, .github/workflows/skrymer-ai.yml, .github/skrymer-ai-branch-check.\n' +
      'Left .claude/settings.json: Claude Code protects it, so write it with the Write tool and the content `plan --json` gives.\n'
  )
  assert.deepEqual(planOf(repo).changes.map((change) => change.path), ['.claude/settings.json'])
})

test('once the settings are written too, a second run plans nothing', () => {
  // Given a Spring Boot repo
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When it is adopted, settings included
  adopt(repo)

  // Then a second plan has nothing to change
  assert.deepEqual(planOf(repo).changes, [])
})

test('each pack proposes a root wherever its marker file is, outside dependency and build trees', () => {
  // Given marker files at the root, in a service, in the web app, and inside dependency and build trees
  const repo = fixtureRepo({
    'build.gradle.kts': SPRING_BUILD,
    'services/ledger/build.gradle.kts': SPRING_BUILD,
    'tools/build.gradle.kts': 'plugins { kotlin("jvm") }\n',
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/playwright.config.ts': 'export default {}\n',
    'web/node_modules/some-lib/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/dist/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then each pack has the roots outside those trees, and a Gradle build without Spring has none
  assert.deepEqual(plan.stacks, [
    { pack: 'kotlin-spring', roots: ['.', 'services/ledger'] },
    { pack: 'react', roots: ['web'] },
    { pack: 'web-e2e', roots: ['web'] },
  ])
})

test('a package.json that depends on React marks a react root, and one that only overrides its version does not', () => {
  // Given a React app, a workspace top that only overrides React's version, and a React package inside a dependency tree
  const repo = fixtureRepo({
    'package.json': JSON.stringify({ private: true, pnpm: { overrides: { react: '19.1.0' } } }),
    'apps/dashboard/package.json': JSON.stringify({ dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' } }),
    'apps/dashboard/node_modules/react/package.json': JSON.stringify({ name: 'react', dependencies: { react: '*' } }),
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then only the React app is a react root
  assert.deepEqual(plan.stacks, [
    { pack: 'react', roots: ['apps/dashboard'] },
  ])
})

test('an existing settings file keeps its own keys and plugins, with the packs merged in', () => {
  // Given settings with their own permission, plugin and marketplace
  const existing = {
    permissions: { allow: ['Bash(./gradlew test)'] },
    enabledPlugins: { 'acme-tools@acme': true, 'core@skrymer-ai': false },
    extraKnownMarketplaces: { acme: { source: { source: 'github', repo: 'acme/plugins' } } },
  }
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, '.claude/settings.json': JSON.stringify(existing) })

  // When the planner plans the settings
  const change = changeTo(planOf(repo), '.claude/settings.json')

  // Then they keep all three, with the marketplace and the plugins added
  assert.equal(change.action, 'update')
  assert.deepEqual(JSON.parse(change.after), {
    permissions: { allow: ['Bash(./gradlew test)'] },
    enabledPlugins: {
      'acme-tools@acme': true,
      'core@skrymer-ai': true,
      'kotlin-spring@skrymer-ai': true,
      'kotlin-lsp@claude-plugins-official': true,
      'spring-tools@spring-tools-marketplace': true,
    },
    extraKnownMarketplaces: {
      acme: { source: { source: 'github', repo: 'acme/plugins' } },
      'skrymer-ai': MARKETPLACE_ENTRY,
      'spring-tools-marketplace': SPRING_TOOLS_ENTRY,
    },
  })
})

test('an existing project config is left as written', () => {
  // Given a hand-written project config
  const config = "import { defineConfig } from 'skrymer-ai'\n\n// Hand-written.\nexport default defineConfig({ stacks: {} })\n"
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, '.claude/skrymer-ai.config.mjs': config })

  // When the planner plans
  const plan = planOf(repo)

  // Then the config is not among the changes
  assert.equal(changeTo(plan, '.claude/skrymer-ai.config.mjs'), undefined)
})

test('a repo without them gets a workflow section in CLAUDE.md, an empty glossary and its first ADR', () => {
  // Given a repo with no CLAUDE.md, glossary or ADR directory
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const plan = planOf(repo)

  // Then it creates the workflow section, an empty glossary named after the repo, and the architecture ADR
  const section = changeTo(plan, 'CLAUDE.md').after
  assert.match(section, /^<!-- skrymer-ai:start -->\n## Workflow\n[^]+\n<!-- skrymer-ai:end -->\n$/)
  assert.match(section, /^- Before committing, sign the change off with `\/core:feature-sign-off`\. Nothing is pushed unsigned\.$/m)
  assert.equal(changeTo(plan, 'CONTEXT.md').after, `# ${basename(repo)}\n\n## Language\n`)
  assert.equal(changeTo(plan, 'docs/adr/0001-architecture.md').action, 'create')
})

test('the eval of a small fix gives the agent the workflow section setup writes', () => {
  // Given a repo with no CLAUDE.md, and the eval case that seeds one
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })
  const scaffold = readFileSync(join(import.meta.dirname, '../evals/tdd-builds-a-small-fix-without-a-plan/scaffold.sh'), 'utf8')

  // When the planner plans
  const section = changeTo(planOf(repo), 'CLAUDE.md').after

  // Then the case's section on planning is setup's
  const lines = (text) => text.split('\n').filter((line) => /^- (A correction you could|Settle a plan|Turn a settled plan)/.test(line))
  assert.equal(lines(section).length, 3)
  assert.deepEqual(lines(scaffold), lines(section))
})

test('what still needs a plan is the same list in setup’s section, the grill and the epic', () => {
  // Given the section setup writes, and the two skills
  const skill = (name) => readFileSync(join(import.meta.dirname, '../skills', name, 'SKILL.md'), 'utf8')
  const section = changeTo(planOf(fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })), 'CLAUDE.md').after

  // When each one's exit for small work is read
  const [ours, grill, epic] = [section, skill('grill-with-docs'), skill('to-epic')].map((text) => {
    const [, what, exceptions] = /(A correction you could describe in one sentence \(.+?\)) needs no .+? (when it adds or changes .+)/.exec(text) ?? []
    return { what, exceptions }
  })

  // Then all three name what skips the plan and what doesn't in the same words, by kind
  assert.match(ours.exceptions, /a screen, an endpoint, a job or a rule over data .+ who may do something, or behaviour an existing test pins, .+ The TDD gate and the sign-off run either way\.$/)
  assert.deepEqual(grill, ours)
  assert.deepEqual(epic, ours)
})

test('a project with no architecture ADR gets one built from each detected stack’s default architecture', async () => {
  // Given a Spring Boot root at api/ and a React root at web/, and no ADR directory
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'web/package.json': '{ "dependencies": { "react": "^19.0.0" } }\n', 'web/playwright.config.ts': '' })

  // When the planner plans
  const plan = planOf(repo)

  // Then it creates the first ADR, holding each stack's default under a heading naming its roots, and no .gitkeep
  const adr = changeTo(plan, 'docs/adr/0001-architecture.md')
  assert.equal(adr?.action, 'create')
  assert.match(adr.after, /^# Architecture\n/)
  for (const pack of ['kotlin-spring', 'react']) {
    const { title, doc } = await packArchitecture(pack)
    const [, heading] = doc.match(/^# (.+)$/m)
    const [firstRule] = doc.match(/^- \*\*.+$/m)
    assert.ok(adr.after.includes(`## ${title}`), `${pack} heading`)
    assert.ok(adr.after.includes(firstRule), `${pack} rules`)
    assert.ok(!adr.after.includes(`# ${heading}`), `${pack} doc's own heading is left out`)
  }
  assert.match(adr.after, /^Roots: `api`\.$/m)
  assert.match(adr.after, /^Roots: `web`\.$/m)
  assert.equal(changeTo(plan, 'docs/adr/.gitkeep'), undefined)
})

test('the default architecture ADR says the app profile and quality attributes were not recorded, and names the variants chosen and passed over', async () => {
  // Given a Spring Boot root at api/ and no ADR directory
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const adr = changeTo(planOf(repo), 'docs/adr/0001-architecture.md').after

  // Then the profile and quality attributes are marked not recorded, pointing at the grill
  const section = (heading) => adr.split(/^## /m).find((part) => part.startsWith(`${heading}\n`)) ?? ''
  assert.match(section('App profile'), /^Not recorded\..*\/core:architecture/ms)
  assert.match(section('Quality attributes'), /^Not recorded\..*\/core:architecture/ms)

  // And the chosen section names the default variant, and the rejected section every other variant of the pack, none weighed
  const { name } = await packArchitecture('kotlin-spring')
  assert.match(section('Chosen variants'), new RegExp(`^- kotlin-spring: \`${name}\`, the pack's default`, 'm'))
  const others = (await packVariants('kotlin-spring')).filter((variant) => !variant.default)
  assert.ok(others.length > 0)
  for (const { name: other } of others) assert.match(section('Rejected variants'), new RegExp(`^- kotlin-spring: \`${other}\`: not weighed`, 'm'))
})

test('check reports an architecture ADR with no recorded app profile or quality attributes, and nothing for one that records them', () => {
  // Given an adopted repo whose architecture ADR is the unrecorded default, and one whose ADR records both
  const unrecorded = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  adopt(unrecorded)
  const recorded = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  adopt(recorded)
  writeFileSync(join(recorded, 'docs/adr/0001-architecture.md'), CHOSEN_ADR)
  writeFileSync(join(recorded, 'docs/architecture.md'), DRAWN_DIAGRAMS)
  const bare = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': '# Architecture\n\nOur own words.\n' })
  adopt(bare)

  // When each is checked
  const [a, b, c] = [unrecorded, recorded, bare].map((repo) => runSetup(repo, 'check'))

  // Then the unrecorded and the bare ADR are reported with the grill to run, and the recorded one is not
  const todo = 'the app profile and quality attributes are not recorded, so the architecture was not chosen for this app. Run /core:architecture to choose it; it amends this ADR.'
  assert.equal(a.status, 1)
  assert.ok(a.stdout.includes(`- docs/adr/0001-architecture.md: ${todo}\n`), a.stdout)
  assert.equal(c.status, 1)
  assert.ok(c.stdout.includes(`- docs/adr/0001-architecture.md: ${todo}\n`), c.stdout)
  assert.equal(b.stdout, 'skrymer-ai: no drift.\n')
})

test('check judges the newest architecture ADR, by headings in any case, names what is missing, and counts an empty section as not recorded', () => {
  // Given an adopted repo with a superseded unrecorded architecture ADR and a newer one recording both under loosely cased headings
  const newest = fixtureRepo({
    'api/build.gradle.kts': SPRING_BUILD,
    'docs/adr/0001-architecture.md': '# Architecture\n\n## App profile\n\nNot recorded.\n',
    'docs/adr/0004-architecture-v2.md': '# Architecture v2\n\n## App Profile \n\nCRUD.\n\n## quality attributes\n\n- Latency: p95 under 300 ms.\n',
    'docs/architecture.md': DRAWN_DIAGRAMS,
  })
  adopt(newest)
  // And one whose profile is recorded but whose quality attributes section is empty, with a fenced example heading
  const empty = fixtureRepo({
    'api/build.gradle.kts': SPRING_BUILD,
    'docs/adr/0001-architecture.md': '# Architecture\n\n## App profile\n\nCRUD.\n\n```\n## Quality attributes\n\n- Latency: p95 under 1 s.\n```\n\n## Quality attributes\n\n',
  })
  adopt(empty)

  // When each is checked
  const [a, b] = [newest, empty].map((repo) => runSetup(repo, 'check'))

  // Then the newest ADR decides, and the empty section is reported alone, the fenced copy ignored
  assert.equal(a.stdout, 'skrymer-ai: no drift.\n')
  assert.equal(b.status, 1)
  assert.ok(b.stdout.includes('- docs/adr/0001-architecture.md: the quality attributes are not recorded, so the architecture was not chosen for this app.'), b.stdout)
})

test('a project without one gets docs/architecture.md, its System Context and Container diagrams placeholders named for the project', () => {
  // Given a Spring Boot repo with no architecture doc
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const doc = changeTo(planOf(repo), 'docs/architecture.md')

  // Then it creates the doc, each diagram a C4 placeholder under its heading, named for the repo
  assert.equal(doc.action, 'create')
  assert.match(doc.after, /^## System Context\n\n```mermaid\nC4Context\n[^`]*%% skrymer-ai:placeholder[^`]*```$/m)
  assert.match(doc.after, /^## Containers\n\n```mermaid\nC4Container\n[^`]*%% skrymer-ai:placeholder[^`]*```$/m)
  assert.ok(doc.after.includes(`title System Context of ${basename(repo)}`), doc.after)
  assert.ok(!doc.after.includes('{{'), doc.after)
})

/** The C4 relationships in [doc] that break its notation: a relationship with no person at either end and no protocol, or a label of a single word. */
function relationshipsBreakingTheNotation(doc) {
  const people = new Set([...doc.matchAll(/^\s*Person(?:_Ext)?\((\w+),/gm)].map(([, id]) => id))
  const rels = [...doc.matchAll(/^\s*(?:Bi)?Rel(?:_[UDLR]|_Back)?\((\w+),\s*(\w+),\s*"([^"]*)"(?:,\s*"([^"]*)")?/gm)].map(([, from, to, label, protocol]) => ({ from, to, label, protocol }))
  return rels.filter(({ from, to, label, protocol }) => (!people.has(from) && !people.has(to) && !protocol) || !label.includes(' ')).map(({ from, to }) => `${from}->${to}`)
}

test('the architecture doc asks a protocol only between containers and between systems, marks what isn\'t built as planned, and its placeholders follow it', () => {
  // Given the doc setup writes for a project
  const doc = diagramsDoc('acme')

  // When its relationships are judged against its own notation
  const breaking = relationshipsBreakingTheNotation(doc)

  // Then the rule names C4's container rule and the workflow's own system rule apart, the planned marker is the doc's own rule, and no placeholder breaks either
  assert.ok(doc.includes('every relationship between containers with its protocol, as [C4\'s notation](https://c4model.com/diagrams/notation) asks, and every relationship between software systems too; a person\'s relationship needs none'), doc)
  assert.ok(doc.includes('An element, relationship or description with no code behind it yet carries "(planned)" in its label'), doc)
  assert.ok(doc.includes('Rel('), doc)
  assert.deepEqual(breaking, [])
})

test('the diagram auditor quotes the planned marker as the architecture doc states it, and the architecture skill reads the doc\'s rules from it', () => {
  // Given the doc setup writes, the diagram auditor's definition and the architecture skill
  const core = join(dirname(SETUP), '..')
  const flat = (text) => text.replace(/\s+/g, ' ')
  const auditor = flat(readFileSync(join(core, 'agents', 'diagram-auditor.md'), 'utf8'))
  const skill = flat(readFileSync(join(core, 'skills', 'architecture', 'SKILL.md'), 'utf8'))

  // When the doc's planned-marker sentence is cut out
  const planned = /An element, relationship or description with no code behind it yet[^.]*\./.exec(flat(diagramsDoc('acme')))?.[0]

  // Then the auditor holds it word for word, and the skill points at the reference rather than restating it
  assert.ok(planned, 'the doc states no planned marker')
  assert.ok(auditor.includes(planned), `the auditor drifted from: ${planned}`)
  assert.ok(skill.includes('reference/architecture-diagrams.md'), 'the skill does not point at the reference')
  assert.ok(!skill.includes(planned), 'the skill restates the planned marker')
})

test('a person at either end of a relationship needs no protocol, in every C4 relationship form, and a system pair without one breaks the notation', () => {
  // Given a C4 diagram whose relationships take each form Mermaid has, a person at the source of one and at the target of another
  const doc = [
    'Person(clerk, "Clerk")',
    'Container(api, "API", "Kotlin")',
    'ContainerDb(db, "Database", "PostgreSQL")',
    'System_Ext(stripe, "Stripe")',
    'Rel_D(clerk, api, "Issues invoices with")',
    'Rel_Back(api, clerk, "Emails receipts to")',
    'Rel_L(api, db, "Reads and writes", "JDBC")',
    'BiRel(api, stripe, "Syncs charges with")',
    'Rel_U(api, stripe, "Charges")',
  ].map((line) => `  ${line}`).join('\n')

  // When its relationships are judged
  const breaking = relationshipsBreakingTheNotation(doc)

  // Then only the system pair without a protocol and the single-word label break it
  assert.deepEqual(breaking, ['api->stripe', 'api->stripe'])
})

test('the drawn diagrams the setup tests use follow the notation', () => {
  // Given the drawn architecture doc these tests adopt

  // When its relationships are judged
  const breaking = relationshipsBreakingTheNotation(DRAWN_DIAGRAMS)

  // Then none breaks it, and the flowchart's edge says what the clerk does rather than only a protocol
  assert.deepEqual(breaking, [])
  assert.doesNotMatch(DRAWN_DIAGRAMS, /-->\|HTTPS\|/)
})

test('check reports placeholder diagrams with the grill that draws them, a diagram the doc lacks, and nothing once both are drawn', () => {
  // Given an adopted repo with the placeholders, one whose doc lacks the Container diagram, and one with both drawn
  const placeholders = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': CHOSEN_ADR })
  adopt(placeholders)
  const lacking = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN, 'docs/architecture.md': DRAWN_DIAGRAMS.replace(/## Containers[^]*$/, '## Containers\n\nThe API and its database.\n') })
  adopt(lacking)
  const drawn = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN, 'docs/architecture.md': DRAWN_DIAGRAMS })
  adopt(drawn)

  // When each is checked
  const [a, b, c] = [placeholders, lacking, drawn].map((repo) => runSetup(repo, 'check'))

  // Then the placeholders are reported with the grill, the missing diagram with where it goes, and the drawn doc not at all
  assert.deepEqual(a.stdout.trimEnd().split('\n').slice(1), ['- docs/architecture.md: the System Context and Container diagrams are placeholders. Run /core:architecture to draw them.'])
  assert.deepEqual(b.stdout.trimEnd().split('\n').slice(1), ['- docs/architecture.md: draws no Container diagram. Add one as a Mermaid block under its "## Containers" heading.'])
  assert.equal(c.stdout, 'skrymer-ai: no drift.\n')
})

test('an architecture doc the project has is left as written, and a heading or fence inside a code block doesn\'t count', () => {
  // Given a repo whose doc holds both diagrams in another order, and one whose only Container heading sits inside a fence
  const own = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN, 'docs/architecture.md': `# Ours\n\n## containers\n\n\`\`\`mermaid\nflowchart TD\n  a --> b\n\`\`\`\n\n## System context\n\n\`\`\`mermaid\nC4Context\n  Person(a, "A")\n\`\`\`\n` })
  adopt(own)
  const fenced = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN, 'docs/architecture.md': DRAWN_DIAGRAMS.replace(/## Containers[^]*$/, '## Notes\n\n````md\n## Containers\n\n```mermaid\nflowchart TD\n  a --> b\n```\n````\n') })
  adopt(fenced)

  // When each is planned and checked
  const [ownPlan, fencedPlan] = [own, fenced].map(planOf)
  const [a, b] = [own, fenced].map((repo) => runSetup(repo, 'check'))

  // Then neither doc is rewritten, the first has no drift, and the second lacks its Container diagram
  assert.equal(changeTo(ownPlan, 'docs/architecture.md'), undefined)
  assert.equal(changeTo(fencedPlan, 'docs/architecture.md'), undefined)
  assert.equal(a.stdout, 'skrymer-ai: no drift.\n')
  assert.deepEqual(b.stdout.trimEnd().split('\n').slice(1), ['- docs/architecture.md: draws no Container diagram. Add one as a Mermaid block under its "## Containers" heading.'])
})

test('an architecture ADR in a project whose stacks declare no variants is not reported', () => {
  // Given a repo holding only a Playwright config and its own architecture ADR
  const repo = fixtureRepo({ 'playwright.config.ts': '', 'docs/adr/0002-architecture.md': '# Architecture\n\nOur own words.\n' })

  // When the planner plans
  const plan = planOf(repo)

  // Then nothing by hand names the ADR
  assert.deepEqual(plan.hand.filter(({ path }) => path.startsWith('docs/')), [])
})

test('architecture prints the ADR to write, what it records, and each stack’s variants with what they fit, for the grill', async () => {
  // Given a repo with a Spring Boot root at api/ and no ADR, and one whose ADR chose layered and records both
  const fresh = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-use-kotlin.md': '# Use Kotlin\n' })
  const chosen = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0003-architecture.md': `${CHOSEN_ADR}\n## Chosen variants\n\n- kotlin-spring: \`layered\`\n` })

  // When architecture runs in each
  const [a, b] = [fresh, chosen].map((repo) => runSetup(repo, 'architecture'))

  // Then the first names the ADR to create, nothing recorded, and every variant of the stack with its doc and statements
  assert.equal(a.status, 0, a.stderr)
  assert.match(a.stdout, /^Architecture ADR: none yet\. Write docs\/adr\/0002-architecture\.md\.$/m)
  assert.match(a.stdout, /^Recorded: neither the app profile nor the quality attributes\.$/m)
  assert.match(a.stdout, /^Stack kotlin-spring, roots: `api`\. Chosen: none \(the default is `domain-modules`\)\.$/m)
  for (const { name, title, doc, fits, doesNotFit, default: isDefault } of await packVariants('kotlin-spring')) {
    assert.ok(a.stdout.includes(`- \`${name}\`${isDefault ? ' (default)' : ''}: ${title}.\n  Rules: ${join(PLUGINS, 'kotlin-spring', doc)}\n  Fits: ${fits}\n  Doesn't fit: ${doesNotFit}\n`), name)
  }

  // And the second names the ADR to amend in place, both recorded, and the chosen variant
  assert.equal(b.status, 0, b.stderr)
  assert.match(b.stdout, /^Architecture ADR: docs\/adr\/0003-architecture\.md\. Amend it in place\.$/m)
  assert.match(b.stdout, /^Recorded: the app profile and the quality attributes\.$/m)
  assert.match(b.stdout, /^Stack kotlin-spring, roots: `api`\. Chosen: `layered`\.$/m)
})

test('architecture names a chosen variant its pack doesn’t declare, a half-recorded ADR, and a project with no variants to choose', () => {
  // Given an ADR recording only the profile and choosing an undeclared variant, and a repo whose stacks declare no variants
  const odd = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': '# Architecture\n\n## App profile\n\nCRUD.\n\n## Chosen variants\n\n- kotlin-spring: `hexagonal`\n' })
  const none = fixtureRepo({ 'playwright.config.ts': '' })

  // When architecture runs in each
  const [a, b] = [odd, none].map((repo) => runSetup(repo, 'architecture'))

  // Then the first says what is recorded and that the pack doesn't declare the choice
  assert.match(a.stdout, /^Recorded: the app profile only\.$/m)
  assert.match(a.stdout, /^Stack kotlin-spring, roots: `api`\. Chosen: `hexagonal`, which the pack doesn’t declare\.$/m)

  // And the second says there is nothing to choose, naming no ADR to write
  assert.equal(b.status, 0, b.stderr)
  assert.equal(b.stdout, 'No stack here declares architecture variants, so there is no architecture to choose.\n')
})

test('an empty or comment-only diagram block, one under a later H1, and one tagged otherwise than mermaid count as missing', () => {
  // Given adopted repos whose Container section holds an empty block, a comment-only block, prose before an H1 with a block, and a block tagged Mermaid
  const sections = [
    '## Containers\n\n```mermaid\n```\n',
    '## Containers\n\n```mermaid\n%% TODO\n```\n',
    '## Containers\n\nProse only.\n\n# Appendix\n\n```mermaid\nflowchart TD\n  a --> b\n```\n',
    '## Containers\n\n```Mermaid\nflowchart TD\n  a --> b\n```\n',
  ]
  const repos = sections.map((section) => {
    const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN, 'docs/architecture.md': DRAWN_DIAGRAMS.replace(/## Containers[^]*$/, section) })
    adopt(repo)
    return repo
  })

  // When each is checked
  const outputs = repos.map((repo) => runSetup(repo, 'check').stdout)

  // Then each reports the Container diagram as missing
  for (const stdout of outputs) assert.deepEqual(stdout.trimEnd().split('\n').slice(1), ['- docs/architecture.md: draws no Container diagram. Add one as a Mermaid block under its "## Containers" heading.'])
})

test('a project keeping docs/ARCHITECTURE.md has that doc judged in place, and gets no second one', () => {
  // Given an adopted repo whose architecture doc is upper-case and holds the placeholders
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': CHOSEN_ADR, 'docs/ARCHITECTURE.md': diagramsDoc('acme') })
  adopt(repo)

  // When it is planned and checked
  const plan = planOf(repo)
  const { stdout } = runSetup(repo, 'check')

  // Then no lower-case doc is planned, and the upper-case one is reported by its own name
  assert.deepEqual(plan.changes.map(({ path }) => path).filter((path) => path.toLowerCase() === 'docs/architecture.md'), [])
  assert.deepEqual(stdout.trimEnd().split('\n').slice(1), ['- docs/ARCHITECTURE.md: the System Context and Container diagrams are placeholders. Run /core:architecture to draw them.'])
})

test('a project folder whose name holds a replacement pattern gets that name in the diagrams verbatim', () => {
  // Given a Spring Boot repo in a folder named with $& and $'
  const repo = join(fixtureRepo({}), "a$&b$'c")
  mkdirSync(join(repo, 'api'), { recursive: true })
  writeFileSync(join(repo, 'api/build.gradle.kts'), SPRING_BUILD)

  // When the planner plans
  const doc = changeTo(planOf(repo), 'docs/architecture.md')

  // Then the doc names the folder as it is
  assert.ok(doc.after.startsWith("# Architecture of a$&b$'c\n"), doc.after.slice(0, 80))
})

test('CLAUDE.md points at the diagrams only where setup keeps them', () => {
  // Given a Spring Boot repo, whose stack declares variants, and a Playwright-only repo, whose stack declares none
  const spring = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  const e2e = fixtureRepo({ 'playwright.config.ts': '' })

  // When each is planned
  const [a, b] = [spring, e2e].map((repo) => changeTo(planOf(repo), 'CLAUDE.md').after)

  // Then only the Spring repo's workflow section names docs/architecture.md
  assert.ok(a.includes('`docs/architecture.md`'), a)
  assert.ok(!b.includes('architecture.md'), b)
})

test('architecture names an architecture doc it cannot read, with the reason', () => {
  // Given a repo whose architecture doc can't be read
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  chmodSync(join(repo, 'docs/architecture.md'), 0o000)

  // When architecture runs
  const { status, stderr } = runSetup(repo, 'architecture')
  chmodSync(join(repo, 'docs/architecture.md'), 0o644)

  // Then it stops naming the doc and the code
  assert.equal(status, 1)
  assert.match(stderr, /docs\/architecture\.md cannot be read \(EACCES\)/)
})

test('architecture names the diagrams to draw: a doc to write, its placeholders, or both drawn to redraw where the choice changed them', () => {
  // Given a repo with no architecture doc, an adopted one with the placeholders, and one with both diagrams drawn
  const none = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  const placeholders = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  adopt(placeholders)
  const drawn = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })

  // When architecture runs in each
  const [a, b, c] = [none, placeholders, drawn].map((repo) => runSetup(repo, 'architecture').stdout)

  // Then each names the doc and what to do with its diagrams
  assert.match(a, /^Diagrams: none yet\. Write docs\/architecture\.md with the System Context and Container diagrams\.$/m)
  assert.match(b, /^Diagrams: docs\/architecture\.md\. Draw the System Context and Container diagrams, now placeholders\.$/m)
  assert.match(c, /^Diagrams: docs\/architecture\.md, drawn\. Redraw what the choice changes\.$/m)
})

test('a plan that writes the default architecture ADR offers the grill, so does one whose ADR is still not chosen, and one with a chosen ADR does not', () => {
  // Given a Spring Boot repo with no architecture ADR, one whose ADR is the unchosen default, and one whose ADR was chosen
  const fresh = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  const skipped = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  adopt(skipped)
  const chosen = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })

  // When each plan is printed for a person, and as JSON
  const [a, b, c] = [fresh, skipped, chosen].map((repo) => runSetup(repo, 'plan').stdout)
  const [aJson, bJson, cJson] = [fresh, skipped, chosen].map(planOf)

  // Then the first names the choice the plan would default, the second the choice still open, and the third nothing
  assert.ok(a.includes('Architecture: no architecture ADR yet. Choose it now with /core:architecture, or skip and this plan writes docs/adr/0001-architecture.md from each pack\u2019s default variant, marked not chosen.\n'), a)
  assert.ok(b.includes('Architecture: docs/adr/0001-architecture.md doesn\u2019t record the app profile and quality attributes, so the architecture wasn\u2019t chosen from them. Choose it now with /core:architecture, which amends it, or skip.\n'), b)
  assert.ok(!c.includes('Architecture:'), c)
  assert.deepEqual([aJson.architecture, bJson.architecture, cJson.architecture], [
    { path: 'docs/adr/0001-architecture.md', adr: 'planned' },
    { path: 'docs/adr/0001-architecture.md', adr: 'not chosen' },
    null,
  ])
})

test('the architecture ADR takes the next free number, counting ADRs numbered with any width', () => {
  // Given one repo with ADRs up to 0004, one numbered with three digits, and one started by adr-tools
  const numbered = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-use-kotlin.md': '# Use Kotlin\n', 'docs/adr/0004-money.md': '# Money\n' })
  const narrow = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'docs/adr/001-use-kotlin.md': '# Use Kotlin\n' })
  const adrTools = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-record-architecture-decisions.md': '# 1. Record architecture decisions\n' })

  // When each plans
  const [a, b, c] = [numbered, narrow, adrTools].map(planOf)

  // Then each gets the architecture ADR at the next number: adr-tools' first ADR records how decisions are kept, not the architecture
  assert.equal(changeTo(a, 'docs/adr/0005-architecture.md')?.action, 'create')
  assert.equal(changeTo(b, 'docs/adr/0002-architecture.md')?.action, 'create')
  assert.equal(changeTo(c, 'docs/adr/0002-architecture.md')?.action, 'create')
})

test('an ADR whose name or title starts with "architecture" is the architecture ADR, and is left alone, edited or not', () => {
  // Given one repo whose architecture ADR was renamed and rewritten, and one whose ADR is titled for it under another name
  const renamed = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'docs/adr/0003-architecture-is-layered.md': '# Layers\n\nOur own words.\n' })
  const titled = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'docs/adr/0007-modular-monolith.md': '# 7. Architecture: a modular monolith\n' })

  // When each plans
  const plans = [renamed, titled].map(planOf)

  // Then neither gets another
  for (const plan of plans) assert.deepEqual(plan.changes.map((change) => change.path).filter((path) => path.startsWith('docs/adr/')), [])
})

test('the architecture ADR covers each stack the project config lists, detected or not, and names a root at the top as the project root', () => {
  // Given a config listing a Spring Boot root at the top and a react root whose package.json detection doesn't recognise
  const repo = fixtureRepo({
    'build.gradle.kts': SPRING_BUILD,
    'web/package.json': '{ "name": "web" }\n',
    'web/playwright.config.ts': '',
    '.claude/skrymer-ai.config.mjs': "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { 'kotlin-spring': { roots: ['.'] }, react: { roots: ['web'] } } })\n",
  })

  // When the planner plans
  const adr = changeTo(planOf(repo), 'docs/adr/0001-architecture.md')

  // Then both stacks have a section, the top-level one named as the project root
  assert.match(adr?.after ?? '', /^Roots: the project root\.$/m)
  assert.match(adr.after, /^Roots: `web`\.$/m)
})

test('an ADR directory setup cannot read is reported, and no architecture ADR is planned over it', () => {
  // Given a Spring Boot repo whose ADR directory no one may read
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-use-kotlin.md': '# Use Kotlin\n' })
  chmodSync(join(repo, 'docs', 'adr'), 0o000)

  // When the planner plans
  let plan
  try {
    plan = planOf(repo)
  } finally {
    chmodSync(join(repo, 'docs', 'adr'), 0o755)
  }

  // Then the directory is named as unreadable, and nothing is planned in it
  assert.deepEqual(plan.unreadable, [{ path: 'docs/adr', code: 'EACCES' }])
  assert.deepEqual(plan.changes.map((change) => change.path).filter((path) => path.startsWith('docs/adr/')), [])
})

test('each stack pack declares named architecture variants, one the default, each with its rules, its tested rules and what it fits', async () => {
  // Given the stack packs
  for (const pack of ['kotlin-spring', 'react']) {
    // When each one's variants are read
    const variants = await packVariants(pack)

    // Then exactly one is the default, and names are unique
    assert.equal(variants.filter((variant) => variant.default).length, 1, pack)
    assert.equal(new Set(variants.map(({ name }) => name)).size, variants.length, pack)
    for (const { name, title, doc, template, tested, fits, doesNotFit } of variants) {
      // And each has a title, a doc with one heading and a list of rules, the rules its test enforces among them, and what it fits and doesn't
      const text = readFileSync(join(PLUGINS, pack, doc), 'utf8')
      assert.match(name, /^[a-z]+(?:-[a-z]+)*$/, `${pack} ${name}`)
      assert.ok(title.trim(), `${pack} ${name}`)
      assert.match(text, /^# .+\n\n/, `${pack} ${name}`)
      assert.match(text, /^- \*\*.+\*\*/m, `${pack} ${name}`)
      assert.ok(tested.length > 0, `${pack} ${name}`)
      for (const rule of tested) assert.ok(text.includes(`- **${rule}**`), `${pack} ${name}: ${rule}`)
      assert.ok(fits.trim() && doesNotFit.trim(), `${pack} ${name}`)
      // And each has a starter architecture test of its own
      assert.ok(readFileSync(join(PLUGINS, pack, template), 'utf8').trim(), `${pack} ${name} template`)
    }
    assert.equal(new Set(variants.map(({ template }) => template)).size, variants.length, `${pack} templates`)
  }
})

test('kotlin-spring declares layered, domain-modules and event-driven variants, each with its own doc, domain modules the default', async () => {
  // Given the kotlin-spring pack's variants
  const variants = await packVariants('kotlin-spring')

  // Then they are the three, domain modules the default, and no two share a doc
  assert.deepEqual(variants.map(({ name }) => name), ['layered', 'domain-modules', 'event-driven'])
  assert.equal(variants.find((variant) => variant.default).name, 'domain-modules')
  assert.equal(new Set(variants.map(({ doc }) => doc)).size, 3)
})

test('react declares feature folders as its default and only variant', async () => {
  // Given the react pack's variants
  const variants = await packVariants('react')

  // Then feature folders is the one, and the default
  assert.deepEqual(variants.map(({ name, default: isDefault }) => [name, isDefault]), [['feature-folders', true]])
})

test('a kotlin-spring root whose build names Konsist, and that has no architecture test, gets the starter test', async () => {
  // Given a Spring Boot root at api/ whose build names Konsist
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const plan = planOf(repo)

  // Then it creates the pack's starter test in the root's test tree, and names no Konsist step by hand
  const { path, template } = await packArchitectureTest('kotlin-spring')
  assert.equal(path, 'src/test/kotlin/ArchitectureTest.kt')
  const created = changeTo(plan, `api/${path}`)
  assert.equal(created?.action, 'create')
  assert.equal(created.after, template)
  assert.deepEqual(plan.hand.filter(({ todo }) => /konsist/i.test(todo)), [])
})

test('a kotlin-spring project that doesn’t name Konsist gets the step by hand that adds it, and no test that couldn’t compile', () => {
  // Given a Spring Boot root at api/ whose build doesn't name Konsist
  const repo = fixtureRepo({ 'api/build.gradle.kts': BARE_SPRING_BUILD })

  // When the planner plans
  const plan = planOf(repo)

  // Then it names the dependency to add in the root's build, and plans no test there
  assert.deepEqual(plan.hand.filter(({ todo }) => /konsist/i.test(todo)), [{ path: 'api/build.gradle.kts', todo: KONSIST_TODO }])
  assert.equal(changeTo(plan, 'api/src/test/kotlin/ArchitectureTest.kt'), undefined)
})

test('Konsist named anywhere in the project’s Gradle files counts, such as in a version catalog or a convention plugin', () => {
  // Given one root whose build takes a bundle the catalog fills with Konsist, and one whose convention plugin adds it
  const catalog = fixtureRepo({
    'build.gradle': "plugins { id 'org.springframework.boot' version '4.0.0' }\ndependencies { testImplementation libs.bundles.testing }\n",
    'gradle/libs.versions.toml': '[libraries]\nkonsist = "com.lemonappdev:konsist:0.18.1"\n',
  })
  const convention = fixtureRepo({
    'api/build.gradle.kts': `${BARE_SPRING_BUILD}plugins { id("acme.kotlin-conventions") }\n`,
    'build-logic/src/main/kotlin/acme.kotlin-conventions.gradle.kts': 'dependencies { "testImplementation"("com.lemonappdev:konsist:0.18.1") }\n',
  })

  // When each plans
  const [a, b] = [catalog, convention].map(planOf)

  // Then each gets the starter test and no Konsist step by hand
  assert.equal(changeTo(a, 'src/test/kotlin/ArchitectureTest.kt')?.action, 'create')
  assert.equal(changeTo(b, 'api/src/test/kotlin/ArchitectureTest.kt')?.action, 'create')
  for (const plan of [a, b]) assert.deepEqual(plan.hand.filter(({ todo }) => /konsist/i.test(todo)), [])
})

test('a kotlin-spring root gets the starter test of the variant the architecture ADR chooses, and the default’s when it names none', async () => {
  // Given a repo whose architecture ADR chooses each kotlin-spring variant, one whose ADR names no variant, and one with no ADR
  const choosing = (line) => `${CHOSEN_ADR}\n## Chosen variants\n\n${line}\n`
  const variants = (await packVariants('kotlin-spring')).map(({ name }) => name)
  const each = variants.map((name) => fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': choosing(`- kotlin-spring: \`${name}\`, forced by the workload.`) }))
  const unnamed = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  const none = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When each plans
  const test = (repo) => changeTo(planOf(repo), 'api/src/test/kotlin/ArchitectureTest.kt')?.after

  // Then each chosen variant's test is planned, and the default's for the others
  for (const [i, name] of variants.entries()) assert.equal(test(each[i]), (await packArchitectureTest('kotlin-spring', name)).template, name)
  assert.equal(test(unnamed), (await packArchitectureTest('kotlin-spring')).template)
  assert.equal(test(none), (await packArchitectureTest('kotlin-spring')).template)
})

test('the chosen variant is read however its line is written: bold, plain, numbered, dashed or in any case', async () => {
  // Given ADRs choosing layered in five ways of writing the line
  const lines = ['- **kotlin-spring**: `layered`', '- kotlin-spring: layered per domain', '1. kotlin-spring: `layered`', '- kotlin-spring — `layered`', '- Kotlin-Spring: `layered`']
  const layered = (await packArchitectureTest('kotlin-spring', 'layered')).template

  // When each plans
  for (const line of lines) {
    const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': `${CHOSEN_ADR}\n## Chosen variants\n\n${line}\n` })

    // Then each gets the layered test
    assert.equal(changeTo(planOf(repo), 'api/src/test/kotlin/ArchitectureTest.kt')?.after, layered, line)
  }
})

test('an unedited starter test of another variant than the ADR chooses is named by hand, and an edited one is left alone', async () => {
  // Given a repo holding the domain-modules starter test whose ADR now chooses layered, and one whose test was edited
  const adr = `${CHOSEN_ADR}\n## Chosen variants\n\n- kotlin-spring: \`layered\`\n`
  const starter = (await packArchitectureTest('kotlin-spring', 'domain-modules')).template
  const stale = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': adr, 'api/src/test/kotlin/ArchitectureTest.kt': starter })
  const edited = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': adr, 'api/src/test/kotlin/ArchitectureTest.kt': `${starter}\n// Ours.\n` })

  // When each plans
  const [a, b] = [stale, edited].map(planOf)

  // Then the stale starter is named with the variant to replace it with, and the edited one is not
  assert.deepEqual(a.hand.filter(({ path }) => path.endsWith('/ArchitectureTest.kt')), [
    { path: 'api/src/test/kotlin/ArchitectureTest.kt', todo: 'is the `domain-modules` starter test, but the architecture ADR chooses `layered`. Delete it and run /core:setup again to write the `layered` one.' },
  ])
  assert.deepEqual(b.hand.filter(({ path }) => path.endsWith('/ArchitectureTest.kt')), [])
})

test('an architecture ADR setup cannot read leaves the architecture test unplanned', () => {
  // Given a Spring Boot repo whose architecture ADR no one may read
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  chmodSync(join(repo, 'docs/adr/0001-architecture.md'), 0o000)

  // When the planner plans
  let plan
  try {
    plan = planOf(repo)
  } finally {
    chmodSync(join(repo, 'docs/adr/0001-architecture.md'), 0o644)
  }

  // Then the ADR is named unreadable, and no test is planned
  assert.deepEqual(plan.unreadable, [{ path: 'docs/adr/0001-architecture.md', code: 'EACCES' }])
  assert.equal(changeTo(plan, 'api/src/test/kotlin/ArchitectureTest.kt'), undefined)
})

test('an architecture ADR choosing a variant its pack does not declare is named by hand, and no test is planned for that stack', () => {
  // Given a repo whose ADR chooses a kotlin-spring variant the pack doesn't declare
  const adr = `${CHOSEN_ADR}\n## Chosen variants\n\n- kotlin-spring: \`hexagonal\`, forced by the integrations.\n`
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': adr })

  // When it plans
  const plan = planOf(repo)

  // Then the ADR is named with the variants the pack declares, and no starter test is planned
  assert.deepEqual(plan.hand.filter(({ path }) => path.startsWith('docs/')), [
    { path: 'docs/adr/0001-architecture.md', todo: 'chooses `hexagonal` for kotlin-spring, which the pack doesn\u2019t declare (it declares `layered`, `domain-modules`, `event-driven`). Name one of them, or run /core:architecture again.' },
  ])
  assert.equal(changeTo(plan, 'api/src/test/kotlin/ArchitectureTest.kt'), undefined)
})

test('a variant its pack does not declare is not reported for a root that has its own architecture test', () => {
  // Given a repo whose ADR chooses its own variant, with its own Konsist test
  const adr = `${CHOSEN_ADR}\n## Chosen variants\n\n- kotlin-spring: \`hexagonal\`\n`
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'docs/adr/0001-architecture.md': adr, 'api/src/test/kotlin/Arch.kt': 'import com.lemonappdev.konsist.api.Konsist\n' })

  // When it plans
  const plan = planOf(repo)

  // Then nothing by hand names the ADR
  assert.deepEqual(plan.hand.filter(({ path }) => path.startsWith('docs/')), [])
})

test('a root that already has an architecture test, moved to another source set or module, or replaced, gets no starter test', () => {
  // Given roots whose Konsist test sits in another source set or module, and one whose file at the starter's path is its own
  const sourceSet = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'src/integrationTest/kotlin/acme/LayersTest.kt': 'import com.lemonappdev.konsist.api.Konsist\n' })
  const module = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'architecture/src/test/kotlin/LayersTest.kt': 'import com.lemonappdev.konsist.api.Konsist\n' })
  const replaced = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'src/test/kotlin/ArchitectureTest.kt': 'class ArchitectureTest\n' })

  // When each plans
  const plans = [sourceSet, module, replaced].map(planOf)

  // Then none gets a test planned
  for (const plan of plans) assert.equal(changeTo(plan, 'src/test/kotlin/ArchitectureTest.kt'), undefined)
})

test('a root gets the coding rules\' test beside its architecture test, its own or setup\'s, once its build names Konsist and until a test source holds it', () => {
  // Given a root with its own architecture test, one that moved the rules' test, one with that test alone, and one whose build lacks Konsist
  const layers = { 'src/test/kotlin/LayersTest.kt': 'import com.lemonappdev.konsist.api.Konsist\n' }
  const rules = 'import com.lemonappdev.konsist.api.Konsist\n\nclass CodeRulesTest\n'
  const older = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, ...layers })
  const moved = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, ...layers, 'app/src/test/kotlin/acme/Rules.kt': rules })
  const alone = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'src/test/kotlin/CodeRulesTest.kt': rules })
  const without = fixtureRepo({ 'build.gradle.kts': 'plugins { id("org.springframework.boot") version "4.0.0" }\n' })

  // When each plans
  const planned = [older, moved, alone, without].map((repo) => planOf(repo).changes.map(({ path }) => path).filter((path) => path.endsWith('Test.kt')))

  // And one whose Konsist test, and so Konsist, is in another source set plans
  const elsewhere = planOf(fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'src/integrationTest/kotlin/acme/LayersTest.kt': layers['src/test/kotlin/LayersTest.kt'] }))

  // Then that one gets the rules where Konsist is, and is told to list the files that already break one
  assert.ok(changeTo(elsewhere, 'src/integrationTest/kotlin/CodeRulesTest.kt'))
  assert.ok(elsewhere.hand.some(({ path, todo }) => path === 'src/integrationTest/kotlin/CodeRulesTest.kt' && /`older`/.test(todo)))
  // And the first gets the rules alone, the second nothing, the third the architecture test, which the rules don't stand in for, and the last neither, which couldn't compile
  assert.deepEqual(planned, [['src/test/kotlin/CodeRulesTest.kt'], [], ['src/test/kotlin/ArchitectureTest.kt'], []])
})

test('a desktop app\'s backend gets the test asking every endpoint without a credential, in the package of its localCaller', () => {
  // Given a backend with the local API's test helper, and one that has the test elsewhere
  const helper = { 'src/test/kotlin/com/acme/desk/localapi/LocalCaller.kt': 'package com.acme.desk.localapi\n' }
  const backend = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, ...helper })
  const has = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, ...helper, 'src/test/kotlin/Open.kt': 'class EndpointsNeedACredentialTest\n' })
  const path = 'src/test/kotlin/com/acme/desk/localapi/EndpointsNeedACredentialTest.kt'

  // When each plans
  const [plan, other] = [backend, has].map(planOf)

  // Then the first gets it beside the helper, in its package, and the second doesn't
  assert.match(changeTo(plan, path)?.after ?? '', /^package com\.acme\.desk\.localapi\n/)
  assert.equal(changeTo(other, path), undefined)
})

test('a kotlin-spring root holding another gets no starter test of its own, since each test scans the whole build', () => {
  // Given a top-level build declaring Spring Boot without applying it, around an app module that applies it
  const repo = fixtureRepo({
    'build.gradle.kts': 'plugins { id("org.springframework.boot") version "4.0.0" apply false }\n',
    'app/build.gradle.kts': SPRING_BUILD,
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then only the inner root gets the test
  assert.deepEqual(plan.changes.map((change) => change.path).filter((path) => path.endsWith('.kt')), ['app/src/test/kotlin/CodeRulesTest.kt', 'app/src/test/kotlin/ArchitectureTest.kt'])
})

test('a test file setup cannot read is reported, and no starter test is planned over it', () => {
  // Given a Spring Boot root whose one test file no one may read
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'src/test/kotlin/LayersTest.kt': 'import com.lemonappdev.konsist.api.Konsist\n' })
  chmodSync(join(repo, 'src/test/kotlin/LayersTest.kt'), 0o000)

  // When the planner plans
  let plan
  try {
    plan = planOf(repo)
  } finally {
    chmodSync(join(repo, 'src/test/kotlin/LayersTest.kt'), 0o644)
  }

  // Then the file is named as unreadable, and no test is planned beside it
  assert.deepEqual(plan.unreadable, [{ path: 'src/test/kotlin/LayersTest.kt', code: 'EACCES' }])
  assert.equal(changeTo(plan, 'src/test/kotlin/ArchitectureTest.kt'), undefined)
})

test('check reports a kotlin-spring root missing its Konsist dependency, and then its architecture test', () => {
  // Given an adopted repo whose build doesn't name Konsist, and an adopted one whose architecture test is then deleted
  const bare = fixtureRepo({ 'api/build.gradle.kts': BARE_SPRING_BUILD })
  adopt(bare)
  const deleted = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  adopt(deleted)
  rmSync(join(deleted, 'api/src/test/kotlin/ArchitectureTest.kt'))

  // When each is checked
  const [a, b] = [bare, deleted].map((repo) => runSetup(repo, 'check'))

  // Then the first names the dependency to add, and the second the test setup would write
  assert.equal(a.status, 1)
  assert.ok(a.stdout.includes(`- api/build.gradle.kts: ${KONSIST_TODO}\n`), a.stdout)
  assert.equal(b.status, 1)
  assert.ok(b.stdout.includes('- api/src/test/kotlin/ArchitectureTest.kt: setup would create it.\n'), b.stdout)
})

test('a react root with no dependency-cruiser config gets the starter config, with no dependency to wait for', async () => {
  // Given a React root at web/ with a Playwright config, a test script and Stryker's config, and no dependency-cruiser config
  const repo = fixtureRepo({ 'web/package.json': READY_APP, 'web/playwright.config.ts': '', 'web/stryker.config.json': STRYKER_VITEST })

  // When the planner plans
  const plan = planOf(repo)

  // Then it creates the pack's starter config in the root, and names no step by hand
  const { path, template } = await packArchitectureTest('react')
  assert.equal(path, '.dependency-cruiser.mjs')
  const created = changeTo(plan, `web/${path}`)
  assert.equal(created?.action, 'create')
  assert.equal(created.after, template)
  assert.deepEqual(plan.hand, [])
})

test('a react root that already has a dependency-cruiser config, under any name the tool discovers, edited or not, gets none', () => {
  // Given React roots holding a config of each name dependency-cruiser discovers, one of them empty
  const names = ['json', 'js', 'cjs', 'mjs', 'ts', 'cts', 'mts'].map((ext) => `.dependency-cruiser.${ext}`)
  const repos = names.map((name) => fixtureRepo({ 'package.json': REACT_APP, 'playwright.config.ts': '', [name]: name.endsWith('.ts') ? '' : 'module.exports = {}\n' }))

  // When each plans
  const plans = repos.map(planOf)

  // Then none gets a config planned
  for (const plan of plans) assert.deepEqual(plan.changes.map((change) => change.path).filter((path) => path.startsWith('.dependency-cruiser')), [])
})

test('check reports a react root missing its dependency-cruiser config', () => {
  // Given an adopted React repo whose config is then deleted
  const repo = fixtureRepo({ 'web/package.json': REACT_APP, 'web/playwright.config.ts': '' })
  adopt(repo)
  rmSync(join(repo, 'web/.dependency-cruiser.mjs'))

  // When it is checked
  const result = runSetup(repo, 'check')

  // Then it names the config setup would write
  assert.equal(result.status, 1)
  assert.ok(result.stdout.includes('- web/.dependency-cruiser.mjs: setup would create it.\n'), result.stdout)
})

/** The health check the kotlin-spring pack gives its app service, as the base compose file writes it. */
const APP_HEALTHCHECK = (({ test: [kind, command], interval, timeout, retries, start_period }) =>
  `    healthcheck:\n      test:\n        - ${JSON.stringify(kind)}\n        - ${JSON.stringify(command)}\n      interval: ${interval}\n      timeout: ${timeout}\n      retries: ${retries}\n      start_period: ${start_period}\n`)(
  (await import(join(PLUGINS, 'kotlin-spring', 'skrymer-ai.pack.mjs'))).default.container.service.healthcheck
)

/** The base compose file setup writes for [services], each `[name, context]`, the kotlin-spring app services it builds. */
const composeBase = (...services) =>
  '# The app and the services it needs. compose.override.yaml adds what only local runs need;\n' +
  '# /core:setup writes this file when it is absent, and never rewrites it.\n' +
  'services:\n' +
  services
    .map(([name, context]) => `  ${name}:\n    build:\n      context: ${context}\n      args:\n        GIT_COMMIT: "\${GIT_COMMIT:-unknown}"\n      additional_contexts:\n        gradle-ro-cache: "\${GRADLE_RO_CACHE:-}"\n${APP_ENVIRONMENT}${APP_HEALTHCHECK}    stop_grace_period: 30s\n`)
    .join('') +
  MONITORING_BASE

/** The Prometheus and Grafana services and volumes the base compose file ends with once a backend exposes metrics. */
const MONITORING_BASE = `  prometheus:
    image: prom/prometheus:v3.16.0
    volumes:
      - "./monitoring/prometheus.yml:/etc/prometheus/prometheus.yml:ro"
      - "prometheus-data:/prometheus"
    healthcheck:
      test:
        - "CMD-SHELL"
        - "wget -q --spider http://127.0.0.1:9090/-/ready || exit 1"
      interval: 10s
      timeout: 5s
      retries: 6
      start_period: 10s
  grafana:
    image: grafana/grafana:13.3.2
    volumes:
      - "./monitoring/grafana/provisioning:/etc/grafana/provisioning:ro"
      - "./monitoring/grafana/dashboards:/var/lib/grafana/dashboards:ro"
      - "grafana-data:/var/lib/grafana"
    depends_on:
      prometheus:
        condition: service_healthy
    healthcheck:
      test:
        - "CMD-SHELL"
        - "wget -q --spider http://127.0.0.1:3000/api/health || exit 1"
      interval: 10s
      timeout: 5s
      retries: 6
      start_period: 20s
volumes:
  prometheus-data: {}
  grafana-data: {}
`

/** The local override's Prometheus and Grafana entries: their ports on the loopback, and Grafana's dev login. */
const MONITORING_OVERRIDE = `  prometheus:
    ports:
      - "127.0.0.1:9090:9090"
  grafana:
    ports:
      - "127.0.0.1:3000:3000"
    environment:
      GF_SECURITY_ADMIN_PASSWORD: admin
      GF_AUTH_ANONYMOUS_ENABLED: "true"
      GF_AUTH_ANONYMOUS_ORG_ROLE: Viewer
`

/** The environment the kotlin-spring pack gives its app service: the management port and probes its health check reads. */
const APP_ENVIRONMENT = '    environment:\n      MANAGEMENT_SERVER_PORT: "8081"\n      MANAGEMENT_ENDPOINT_HEALTH_PROBES_ENABLED: "true"\n'

/** The local override setup writes, publishing each of [services], `[name, host port, container port]`. */
const composeOverride = (...services) =>
  '# Local runs only: docker compose up merges this file over compose.yaml by default.\n' +
  '# /core:setup writes this file when it is absent, and never rewrites it.\n' +
  'services:\n' +
  services.map(([name, host, port]) => `  ${name}:\n    ports:\n      - "127.0.0.1:${host}:${port}"\n`).join('') +
  MONITORING_OVERRIDE

test('a kotlin-spring root gets a Dockerfile and .dockerignore, and the repo top a base compose file and local override running it', () => {
  // Given a Spring Boot root at api/ whose build names no toolchain
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const plan = planOf(repo)

  // Then the root gets a multi-stage Dockerfile to Spring Boot's guidance, on Java 21, without an AOT cache
  const dockerfile = changeTo(plan, 'api/Dockerfile')
  assert.equal(dockerfile?.action, 'create')
  const text = dockerfile.after
  assert.match(text, /^FROM eclipse-temurin:21-jdk AS build$/m)
  assert.match(text, /RUN --mount=type=cache,target=\/root\/\.gradle\b/)
  assert.match(text, /java -Djarmode=tools -jar application\.jar extract --layers --destination extracted/)
  const layers = [...text.matchAll(/^COPY --from=extract \/extract\/extracted\/([\w-]+)\/ \.\/$/gm)].map(([, layer]) => layer)
  assert.deepEqual(layers, ['dependencies', 'spring-boot-loader', 'snapshot-dependencies', 'application'])
  assert.match(text, /^FROM eclipse-temurin:21-jre$/m)
  assert.match(text, /^USER app$/m)
  assert.match(text, /^ENTRYPOINT \["java", "-XX:MaxRAMPercentage=75\.0", "-jar", "application\.jar"\]$/m)
  assert.doesNotMatch(text, /AOTCache/)
  // And a .dockerignore keeping build output, local state and secrets out of the context
  const ignore = changeTo(plan, 'api/.dockerignore')
  assert.equal(ignore?.action, 'create')
  for (const entry of ['**/build/', '**/.gradle/', '.git/', '**/.env']) assert.ok(ignore.after.split('\n').includes(entry), entry)
  // And the repo top a base compose file building the root's image, and a local override publishing its port
  assert.equal(changeTo(plan, 'compose.yaml')?.after, composeBase(['api', 'api']))
  assert.equal(changeTo(plan, 'compose.override.yaml')?.after, composeOverride(['api', 8080, 8080]))
})

test('the backend image carries the commit it was built from, which the info endpoint shows, without rebuilding the AOT cache for each commit', () => {
  // Given a Spring Boot root on Java 25
  const repo = fixtureRepo({ 'build.gradle.kts': `${SPRING_BUILD}kotlin { jvmToolchain(25) }\n` })

  // When the planner plans
  const lines = changeTo(planOf(repo), 'Dockerfile').after.split('\n')

  // Then the runtime stage takes the commit as a build argument, defaulting to unknown, and sets it where the info endpoint shows it at git.commit.id
  const arg = lines.indexOf('ARG GIT_COMMIT=unknown')
  const env = lines.indexOf('ENV INFO_GIT_COMMIT_ID=${GIT_COMMIT}')
  assert.ok(arg > -1 && env === arg + 1, lines.join('\n'))
  // And after the training run, so a new commit reuses the cached cache layer, and before the image drops to its user
  assert.ok(lines.findIndex((line) => line.includes('AOTCacheOutput')) < arg)
  assert.ok(env < lines.indexOf('USER app'))
})

test('the runtime image’s JRE follows the build’s toolchain, and only a JRE of 25 or later trains and uses an AOT cache', () => {
  // Given Spring Boot roots whose builds name toolchains 17, 21, 24 and 25
  const toolchains = [['jvmToolchain(17)', '17'], ['jvmToolchain(21)', '21'], ['java { toolchain { languageVersion = JavaLanguageVersion.of(24) } }', '24'], ['jvmToolchain(25)', '25']]
  const repos = toolchains.map(([line]) => fixtureRepo({ 'build.gradle.kts': `${SPRING_BUILD}kotlin { ${line} }\n` }))

  // When each plans
  const dockerfiles = repos.map((repo) => changeTo(planOf(repo), 'Dockerfile').after)

  // Then each builds and runs on its own version, and only 25 trains the cache at build time and starts with it
  for (const [i, [, version]] of toolchains.entries()) {
    const text = dockerfiles[i]
    assert.match(text, new RegExp(`^FROM eclipse-temurin:${version}-jdk AS build$`, 'm'), version)
    assert.match(text, new RegExp(`^FROM eclipse-temurin:${version}-jre$`, 'm'), version)
    if (version === '25') {
      assert.match(text, /^RUN java -XX:MaxRAMPercentage=75\.0 -XX:AOTCacheOutput=app\.aot -Dspring\.context\.exit=onRefresh -jar application\.jar$/m)
      assert.match(text, /^ENTRYPOINT \["java", "-XX:MaxRAMPercentage=75\.0", "-XX:AOTCache=app\.aot", "-jar", "application\.jar"\]$/m)
    } else assert.doesNotMatch(text, /AOTCache/, version)
  }
})

test('each kotlin-spring root is its own compose service, a root at the top is the backend, and each gets its own local port', () => {
  // Given a project with two Spring Boot roots, one whose root is its top, and one whose folders YAML would misread or collide
  const two = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'worker/build.gradle.kts': SPRING_BUILD })
  const top = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })
  const odd = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'backend/build.gradle.kts': SPRING_BUILD, 'on/build.gradle.kts': SPRING_BUILD })

  // When each plans
  const [a, b, c] = [two, top, odd].map(planOf)

  // Then each root is a service named for its folder, published on the next free host port, and the top root is the backend
  assert.equal(changeTo(a, 'compose.yaml').after, composeBase(['api', 'api'], ['worker', 'worker']))
  assert.equal(changeTo(a, 'compose.override.yaml').after, composeOverride(['api', 8080, 8080], ['worker', 8081, 8080]))
  assert.equal(changeTo(b, 'compose.yaml').after, composeBase(['backend', '"."']))
  // And a name YAML reads as another type is quoted, and a name taken gets a number
  assert.equal(changeTo(c, 'compose.yaml').after, composeBase(['backend', '"."'], ['backend-2', 'backend'], ['"on"', '"on"']))
})

test('in a project in a folder of its repo, the compose files go at the repo’s top, building from the project’s folder', () => {
  // Given a Spring Boot project in apps/billing of its repo
  const repo = fixtureRepo({ 'apps/billing/api/build.gradle.kts': SPRING_BUILD })
  git(repo, 'init', '-q', '-b', 'main')

  // When the planner plans in the project's folder
  const plan = planOf(join(repo, 'apps/billing'))

  // Then the Dockerfile sits in the root, and the compose files at the top build from the root as the top sees it
  assert.equal(changeTo(plan, 'api/Dockerfile')?.action, 'create')
  assert.equal(changeTo(plan, '../../compose.yaml')?.after, composeBase(['api', 'apps/billing/api']))
  assert.equal(changeTo(plan, '../../compose.override.yaml')?.action, 'create')
})

test('a Dockerfile, .dockerignore or compose file the project has, edited or not and under any name compose reads, is left alone', () => {
  // Given a root with its own Dockerfile and .dockerignore, and repos with a base compose file under each name compose reads
  const own = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/Dockerfile': 'FROM scratch\n', 'api/.dockerignore': '' })
  const names = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml', 'compose.override.yaml', 'docker-compose.override.yml']
  const composed = names.map((name) => fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, [name]: 'services: {}\n' }))
  // And a project in a folder of its repo with its own compose file in that folder
  const nested = fixtureRepo({ 'apps/billing/api/build.gradle.kts': SPRING_BUILD, 'apps/billing/compose.yaml': 'services: {}\n' })
  git(nested, 'init', '-q', '-b', 'main')
  composed.push(join(nested, 'apps/billing'))

  // When each plans
  const plans = [own, ...composed].map(planOf)

  // Then none of the project's files is touched, and no compose file is written beside one it has
  assert.equal(changeTo(plans[0], 'api/Dockerfile'), undefined)
  assert.equal(changeTo(plans[0], 'api/.dockerignore'), undefined)
  for (const plan of plans.slice(1)) assert.deepEqual(plan.changes.map(({ path }) => path).filter((path) => /compose/.test(path)), [])
})

test('check reports a missing Dockerfile, .dockerignore or compose file, and nothing for one the project has edited', () => {
  // Given an adopted repo whose container files are then deleted, and an adopted one whose files are then edited
  const deleted = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(deleted)
  for (const path of ['api/Dockerfile', 'api/.dockerignore', 'compose.yaml', 'compose.override.yaml']) rmSync(join(deleted, path))
  const edited = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(edited)
  for (const path of ['api/Dockerfile', 'api/.dockerignore', 'compose.yaml', 'compose.override.yaml']) writeFileSync(join(edited, path), '# ours\n')

  // When each is checked
  const [a, b] = [deleted, edited].map((repo) => runSetup(repo, 'check'))

  // Then the first names each file setup would create, and the second none of its edited files
  assert.equal(a.status, 1)
  for (const path of ['api/Dockerfile', 'api/.dockerignore', 'compose.yaml', 'compose.override.yaml']) {
    assert.ok(a.stdout.includes(`- ${path}: setup would create it.\n`), a.stdout)
    assert.ok(!b.stdout.includes(`- ${path}:`), b.stdout)
  }
})

/** A Spring Boot build naming each of [dependencies], lines as a Gradle build writes them. */
const springBuildWith = (...dependencies) => `${SPRING_BUILD}dependencies {\n${dependencies.map((line) => `    ${line}\n`).join('')}}\n`

/** The build line that selects each dependency service, by the service's name. */
const MARKERS = {
  postgres: 'runtimeOnly("org.postgresql:postgresql")',
  mysql: 'runtimeOnly("com.mysql:mysql-connector-j")',
  mariadb: 'runtimeOnly("org.mariadb.jdbc:mariadb-java-client")',
  mongodb: 'implementation("org.springframework.boot:spring-boot-starter-data-mongodb")',
  kafka: 'implementation("org.springframework.kafka:spring-kafka")',
  redis: 'implementation("org.springframework.boot:spring-boot-starter-data-redis")',
}

/** The build lines a root on PostgreSQL needs for its migrations and their test, as an adopted one has them. */
const FLYWAY_POSTGRES = [
  'implementation("org.springframework.boot:spring-boot-starter-flyway")',
  'implementation("org.flywaydb:flyway-database-postgresql")',
  'testImplementation("org.springframework.boot:spring-boot-starter-flyway-test")',
  'testImplementation("org.springframework.boot:spring-boot-testcontainers")',
  'testImplementation("org.testcontainers:testcontainers-postgresql")',
  'implementation("org.springframework.boot:spring-boot-starter-jooq")',
  'jooqCodegen("org.jooq:jooq-codegen")',
]

/** The lines of the service [name] in compose [text], from its key to the next service at the same depth. */
const serviceIn = (text, name) => {
  const lines = text.split('\n')
  const from = lines.indexOf(`  ${name}:`)
  if (from === -1) return null
  const to = lines.findIndex((line, i) => i > from && /^ {0,2}\S/.test(line))
  return lines.slice(from, to === -1 ? undefined : to).join('\n')
}

test('a build naming Postgres and Kafka gets both in the base compose file, the app connected to each and waiting until each is healthy', () => {
  // Given a Spring Boot root whose build names the PostgreSQL driver and Spring Kafka
  const repo = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, MARKERS.kafka) })

  // When the planner plans
  const plan = planOf(repo)

  // Then each dependency service has a pinned image, a health check and a named volume
  const base = changeTo(plan, 'compose.yaml').after
  for (const [name, image, volume] of [['postgres', 'postgres:18', 'postgres-data:/var/lib/postgresql'], ['kafka', 'apache/kafka:4.4.0', 'kafka-data:/var/lib/kafka/data']]) {
    const service = serviceIn(base, name)
    assert.ok(service, name)
    assert.match(service, new RegExp(`^    image: ${image.replace(/[.]/g, '\\.')}$`, 'm'), name)
    assert.match(service, /^    healthcheck:\n      test:\n        - "CMD-SHELL"\n/m, name)
    assert.ok(service.includes(`      - "${volume}"`), name)
    assert.match(base, new RegExp(`^volumes:\\n(?:  .+\\n)*  ${name}-data: \\{\\}$`, 'm'), name)
  }
  // And the app gets the settings that connect it, and starts once each is healthy
  const app = serviceIn(base, 'api')
  assert.match(app, /^      SPRING_DATASOURCE_URL: jdbc:postgresql:\/\/postgres:5432\/app$/m)
  assert.match(app, /^      SPRING_KAFKA_BOOTSTRAP_SERVERS: kafka:19092$/m)
  assert.match(app, /^    depends_on:\n      postgres:\n        condition: service_healthy\n      kafka:\n        condition: service_healthy$/m)
  // And no password is in the base file: the local override holds the dev credentials, and publishes each port on the loopback
  assert.doesNotMatch(base, /PASSWORD/)
  const override = changeTo(plan, 'compose.override.yaml').after
  assert.match(serviceIn(override, 'api'), /^      SPRING_DATASOURCE_PASSWORD: app$/m)
  assert.match(serviceIn(override, 'postgres'), /^      POSTGRES_PASSWORD: app$/m)
  assert.ok(serviceIn(override, 'postgres').includes('      - "127.0.0.1:5432:5432"'))
  // Kafka's host listener is the client default, localhost:9092, so the app run from the IDE reaches it with no setting
  assert.ok(serviceIn(override, 'kafka').includes('      - "127.0.0.1:9092:9092"'))
})

test('each dependency marker selects its service, a build naming none gets none, and roots sharing one share its service', () => {
  // Given a root naming each marker alone, one naming none, and two roots both naming Postgres
  const each = Object.entries(MARKERS).map(([name, line]) => [name, fixtureRepo({ 'build.gradle.kts': springBuildWith(line) })])
  const none = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })
  const shared = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres), 'worker/build.gradle.kts': springBuildWith(MARKERS.postgres) })

  // When each plans
  const base = (repo) => changeTo(planOf(repo), 'compose.yaml').after

  // Then each gets its service, healthy before the backend starts, and nothing else
  for (const [name, repo] of each) {
    const text = base(repo)
    assert.ok(serviceIn(text, name), name)
    assert.match(serviceIn(text, 'backend'), new RegExp(`^      ${name}:\\n        condition: service_healthy$`, 'm'), name)
    for (const other of Object.keys(MARKERS).filter((key) => key !== name)) assert.equal(serviceIn(text, other), null, `${name} ${other}`)
  }
  assert.equal(base(none), composeBase(['backend', '"."']))
  const text = base(shared)
  assert.equal(text.split('\n').filter((line) => line === '  postgres:').length, 1)
  for (const app of ['api', 'worker']) assert.match(serviceIn(text, app), /^      postgres:\n        condition: service_healthy$/m, app)
})

test('on Java 25 the AOT training run is kept off the dependency services the build names', () => {
  // Given a Java 25 root naming Postgres, and one naming no dependency
  const postgres = fixtureRepo({ 'build.gradle.kts': `${springBuildWith(MARKERS.postgres)}kotlin { jvmToolchain(25) }\n` })
  const bare = fixtureRepo({ 'build.gradle.kts': `${SPRING_BUILD}kotlin { jvmToolchain(25) }\n` })

  // When each plans
  const [a, b] = [postgres, bare].map((repo) => changeTo(planOf(repo), 'Dockerfile').after)

  // Then the first trains with migrations off and the dialect named, so it never needs the database, and the second trains plainly
  const train = (text) => text.split('\n').find((line) => line.includes('AOTCacheOutput'))
  for (const flag of ['-Dspring.datasource.url=jdbc:postgresql://postgres:5432/app', '-Dspring.flyway.enabled=false', '-Dspring.liquibase.enabled=false', '-Dspring.sql.init.mode=never', '-Dspring.jpa.properties.hibernate.boot.allow_jdbc_metadata_access=false', '-Dspring.jpa.database-platform=org.hibernate.dialect.PostgreSQLDialect']) {
    assert.ok(train(a).includes(` ${flag} `), flag)
  }
  assert.equal(train(b), 'RUN java -XX:MaxRAMPercentage=75.0 -XX:AOTCacheOutput=app.aot -Dspring.context.exit=onRefresh -jar application.jar')
})

test('a dependency named in a version catalog or a submodule counts, one relational database serves a root, and an app named like a dependency is renumbered', () => {
  // Given a root whose catalog names the PostgreSQL driver, one whose submodule names Kafka, one naming two drivers, and a root folder named redis that names Redis
  const catalog = fixtureRepo({ 'build.gradle.kts': `${SPRING_BUILD}dependencies { runtimeOnly(libs.postgresql) }\n`, 'gradle/libs.versions.toml': '[libraries]\npostgresql = { module = "org.postgresql:postgresql" }\n' })
  const submodule = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'events/build.gradle.kts': `dependencies {\n    ${MARKERS.kafka}\n}\n` })
  const two = fixtureRepo({ 'build.gradle.kts': springBuildWith(MARKERS.postgres, MARKERS.mysql) })
  const named = fixtureRepo({ 'redis/build.gradle.kts': springBuildWith(MARKERS.redis) })

  // When each plans
  const [a, b, c, d] = [catalog, submodule, two, named].map((repo) => changeTo(planOf(repo), 'compose.yaml').after)

  // Then the catalog's and the submodule's dependencies are run, the first driver alone is the database, and the app keeps its own service
  assert.ok(serviceIn(a, 'postgres'))
  assert.ok(serviceIn(b, 'kafka'))
  assert.ok(serviceIn(c, 'postgres'))
  assert.equal(serviceIn(c, 'mysql'), null)
  assert.match(serviceIn(d, 'redis-2'), /^      context: redis$/m)
  assert.match(serviceIn(d, 'redis'), /^    image: redis:/m)
})

test('the R2DBC Postgres driver selects no JDBC database', () => {
  // Given a root whose build names only the R2DBC Postgres driver
  const repo = fixtureRepo({ 'build.gradle.kts': springBuildWith('runtimeOnly("org.postgresql:r2dbc-postgresql")') })

  // When the planner plans
  const text = changeTo(planOf(repo), 'compose.yaml').after

  // Then no postgres service is planned with JDBC settings it would ignore
  assert.equal(serviceIn(text, 'postgres'), null)
})

test('check reports a dependency the build selects that the base compose file doesn’t run, and nothing once it does', () => {
  // Given an adopted repo whose build then names Redis, and one whose own compose files run Redis and Postgres from other images under other names, with the dev profile locally
  const added = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(added)
  writeFileSync(join(added, 'api/build.gradle.kts'), springBuildWith(MARKERS.redis))
  const own = fixtureRepo({
    'api/build.gradle.kts': springBuildWith(MARKERS.redis, MARKERS.postgres, ...FLYWAY_POSTGRES),
    ...CHOSEN,
    'docker-compose.yml': 'services:\n  cache:\n    image: valkey/valkey@sha256:abc\n  db:\n    image: postgis/postgis:17-3.5\n',
    'docker-compose.override.yml': 'services:\n  api:\n    environment:\n      SPRING_PROFILES_ACTIVE: dev\n',
  })
  adopt(own)

  // When each is checked
  const [a, b] = [added, own].map((repo) => runSetup(repo, 'check'))

  // Then the first names the service to add to its compose file, and the second has no drift
  assert.equal(a.status, 1)
  assert.match(a.stdout, /^- compose\.yaml: api's build names redis, which this file doesn't run\. Add a redis service \(image redis:8\.10\), with a health check and a named volume, and the settings that connect api to it\.$/m)
  assert.deepEqual(b, { status: 0, stdout: 'skrymer-ai: no drift.\n', stderr: '' })
})

/** The monitoring defaults setup writes in a kotlin-spring root, under the root. */
const DEFAULTS = 'src/main/resources/skrymer-ai-defaults.properties'

test('a kotlin-spring root gets the monitoring defaults file, with each setting, and one it has is left alone', () => {
  // Given a Spring Boot root, and one whose defaults file was edited
  const fresh = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  const edited = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, [`api/${DEFAULTS}`]: 'management.server.port=9999\n' })

  // When each plans
  const [a, b] = [fresh, edited].map(planOf)

  // Then the first gets the file with each default, and the second keeps its own
  const text = changeTo(a, `api/${DEFAULTS}`)?.after ?? ''
  for (const line of [
    'management.endpoints.web.exposure.include=health,info,prometheus',
    'management.endpoint.health.probes.enabled=true',
    'management.metrics.tags.application=${spring.application.name:app}',
    'management.metrics.distribution.percentiles-histogram.http.server.requests=true',
    'server.shutdown=graceful',
    'management.info.git.mode=full',
    'management.info.env.enabled=true',
  ]) assert.ok(text.split('\n').includes(line), line)
  assert.equal(changeTo(b, `api/${DEFAULTS}`), undefined)
})

test('an application class that doesn’t load the defaults gets the step by hand that loads them below the app’s own config', () => {
  // Given a root whose application class doesn't load the defaults, and one whose class does
  const app = (annotations) => `package acme\n\n${annotations}@SpringBootApplication\nclass Api\n`
  const missing = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/src/main/kotlin/acme/Api.kt': app('') })
  const loaded = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/src/main/kotlin/acme/Api.kt': app('@PropertySource("classpath:skrymer-ai-defaults.properties")\n') })

  // When each plans
  const [a, b] = [missing, loaded].map(planOf)

  // Then the first names the annotation to add on its application class, and the second nothing
  assert.deepEqual(a.hand, [{ path: 'api/src/main/kotlin/acme/Api.kt', todo: 'annotate the application class with @PropertySource("classpath:skrymer-ai-defaults.properties") (org.springframework.context.annotation.PropertySource), so the monitoring defaults load below your own config, which overrides any of them.' }])
  assert.deepEqual(b.hand, [])
})

test('a build lacking the actuator, the Prometheus registry, Docker Compose support or build info gets one step by hand naming each, and check reports it', () => {
  // Given a root whose build names a dependency service but none of them, and one naming no dependency service
  const bare = fixtureRepo({ 'api/build.gradle.kts': `${BARE_SPRING_BUILD}dependencies {\n    testImplementation("com.lemonappdev:konsist:0.18.1")\n    runtimeOnly("org.postgresql:postgresql")\n${FLYWAY_POSTGRES.map((line) => `    ${line}\n`).join('')}}\n`, ...CHOSEN })
  const alone = fixtureRepo({ 'api/build.gradle.kts': `${BARE_SPRING_BUILD}dependencies {\n    testImplementation("com.lemonappdev:konsist:0.18.1")\n}\n` })

  // When each plans, and the first is adopted and checked
  const [a, b] = [bare, alone].map(planOf)
  adopt(bare)
  const checked = runSetup(bare, 'check')

  // Then the first gets one step naming all four, the second all but Docker Compose support, which only starts dependencies, and check reports the step
  const todo =
    'add what the monitoring defaults and the IDE run need: implementation("org.springframework.boot:spring-boot-starter-actuator"), ' +
    'runtimeOnly("io.micrometer:micrometer-registry-prometheus"), developmentOnly("org.springframework.boot:spring-boot-docker-compose"), ' +
    'springBoot { buildInfo() }.'
  assert.deepEqual(a.hand, [{ path: 'api/build.gradle.kts', todo }])
  assert.deepEqual(b.hand.map(({ todo }) => todo.includes('docker-compose')), [false])
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.includes(`- api/build.gradle.kts: ${todo}\n`), checked.stdout)
})

test('a build lacking DevTools gets it suggested in the plan, as a dev convenience that is no drift', () => {
  // Given an adopted root whose build names everything but DevTools
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD.replace('    developmentOnly("org.springframework.boot:spring-boot-devtools")\n', ''), ...CHOSEN })

  // When it plans, and is adopted and checked
  const plan = planOf(repo)
  const text = runSetup(repo, 'plan').stdout
  adopt(repo)
  const checked = runSetup(repo, 'check')

  // Then the plan suggests DevTools on its own, saying what it does, and no step by hand or check names it
  const devtools = 'developmentOnly("org.springframework.boot:spring-boot-devtools")'
  assert.ok(plan.suggested.some(({ path, todo }) => path === 'api/build.gradle.kts' && todo.includes(devtools) && /restarts/.test(todo)), JSON.stringify(plan.suggested))
  assert.ok(!plan.hand.some(({ todo }) => todo.includes('devtools')))
  assert.match(text, /^Suggested:\n- api\/build\.gradle\.kts: /m)
  assert.equal(checked.status, 0, checked.stdout)
  assert.doesNotMatch(checked.stdout, /devtools/)
})

test("a machine whose temp folder is in memory is told in the plan how to move Claude Code's, which is no drift", { skip: !existsSync('/dev/shm') && 'no tmpfs to stand in for the temp folder' }, (t) => {
  // Given an adopted project, a temp folder on tmpfs, and Claude Code's own not moved
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(repo)
  const memory = mkdtempSync('/dev/shm/setup-')
  t.after(() => rmSync(memory, { recursive: true, force: true }))
  const run = (moved, ...args) => spawnSync('node', [SETUP, ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: WITH_TOOLS, TMPDIR: memory, CLAUDE_CODE_TMPDIR: moved } }).stdout

  // When it plans, plans with the folder moved, and is checked
  const [unmoved, moved, checked] = [run('', 'plan'), run('/var/tmp', 'plan'), run('', 'check')]

  // Then only the first names the setting and its file, and the check says nothing of it
  assert.match(unmoved, /^Suggested:\n- ~\/\.claude\/settings\.json: .*"env": \{ "CLAUDE_CODE_TMPDIR": "\/var\/tmp" \}/m)
  assert.doesNotMatch(moved, /CLAUDE_CODE_TMPDIR/)
  assert.equal(checked, 'skrymer-ai: no drift.\n')
})

const MIGRATION_NOTE = 'api/src/main/resources/db/migration/README.md'

test('a root whose build names a relational driver gets the migration directory with its naming note, and one already holding migrations gets none', () => {
  // Given a root on PostgreSQL with no migrations, one with a migration, and one on MongoDB
  const fresh = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES) })
  const migrated = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES), 'api/src/main/resources/db/migration/V1__init.sql': 'select 1;\n' })
  const document = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.mongodb) })

  // When each plans
  const [a, b, c] = [fresh, migrated, document].map(planOf)

  // Then only the first gets the note, which states the naming convention and that a version is never reused
  const note = changeTo(a, MIGRATION_NOTE)
  assert.equal(note.action, 'create')
  assert.match(note.after, /V<version>__<description>\.sql/)
  assert.match(note.after, /never reused/)
  assert.match(note.after, /R__/)
  for (const plan of [b, c]) assert.ok(!plan.changes.some(({ path }) => path === MIGRATION_NOTE))
})

const DEV_PROPERTIES = 'api/src/main/resources/application-dev.properties'
const DEV_SEED = 'api/src/main/resources/dev/db/migration/R__dev_seed.sql'

test('a root on Flyway gets a dev profile reading a repeatable seed migration, in its database\'s idempotent idiom on a natural key', () => {
  // Given a root on PostgreSQL, one on MySQL, and one on MongoDB
  const postgres = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES) })
  const mysql = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.mysql) })
  const document = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.mongodb) })

  // When each plans
  const [a, b, c] = [postgres, mysql, document].map(planOf)

  // Then the dev profile adds the seed location to the default one, and the seed says it reruns when edited
  const properties = changeTo(a, DEV_PROPERTIES)
  assert.equal(properties.action, 'create')
  assert.match(properties.after, /^spring\.flyway\.locations=classpath:db\/migration,classpath:dev\/db\/migration$/m)
  const seed = changeTo(a, DEV_SEED).after
  assert.match(seed, /dev profile/)
  assert.match(seed, /idempotent/)
  // And its example skips a collision on a natural unique key, never an explicit generated id, in the database's idiom
  assert.match(seed, /ON CONFLICT \(sku\) DO NOTHING/)
  assert.match(seed, /WHERE NOT EXISTS/)
  assert.doesNotMatch(seed, /\(id,/)
  assert.match(changeTo(b, DEV_SEED).after, /ON DUPLICATE KEY UPDATE sku = sku/)
  assert.doesNotMatch(changeTo(b, DEV_SEED).after, /INSERT IGNORE/)
  // And a root on no relational database gets neither
  assert.ok(!c.changes.some(({ path }) => path === DEV_PROPERTIES || path === DEV_SEED))
})

test('a run without the dev profile tolerates the seed the dev profile applied, from the defaults, or a step by hand where the defaults are the project\'s own', () => {
  // Given a root on PostgreSQL, one on MongoDB, and one on PostgreSQL with its own defaults file
  const postgres = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES) })
  const document = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.mongodb) })
  const own = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES), 'api/src/main/resources/skrymer-ai-defaults.properties': 'server.shutdown=graceful\n' })

  // When each plans
  const [a, b, c] = [postgres, document, own].map(planOf)

  // Then the Flyway root's defaults ignore a missing repeatable migration beside Flyway's own default, and the other's don't name Flyway
  const defaults = 'api/src/main/resources/skrymer-ai-defaults.properties'
  assert.match(changeTo(a, defaults).after, /^spring\.flyway\.ignore-migration-patterns=\*:future,repeatable:missing$/m)
  assert.doesNotMatch(changeTo(b, defaults).after, /flyway/)
  // And defaults of the project's own get a step naming the line
  assert.ok(c.hand.some(({ path, todo }) => path === defaults && todo.includes('spring.flyway.ignore-migration-patterns=*:future,repeatable:missing')), JSON.stringify(c.hand))
})

test('a dev profile of the project\'s own without the seed location gets a step by hand, and a custom Flyway location is kept, config/ over the classpath root', () => {
  // Given a root with its own dev profile, one whose config moves Flyway's migrations in both config files, and one in YAML
  const build = springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES)
  const own = fixtureRepo({ 'api/build.gradle.kts': build, 'api/src/main/resources/application-dev.yml': 'logging:\n  level:\n    root: debug\n' })
  const moved = fixtureRepo({
    'api/build.gradle.kts': build,
    'api/src/main/resources/application.properties': 'spring.flyway.locations=classpath:schema\n',
    'api/src/main/resources/config/application.properties': 'spring.flyway.locations=classpath:db/schema\n',
  })
  const yaml = fixtureRepo({ 'api/build.gradle.kts': build, 'api/src/main/resources/application.yml': 'spring:\n  flyway:\n    # the schema lives elsewhere\n    locations: classpath:schema\n' })

  // When each plans
  const [a, b, c] = [own, moved, yaml].map(planOf)

  // Then the first gets no dev properties but a step naming the line to add, and the second's dev profile keeps config/'s location
  assert.ok(!a.changes.some(({ path }) => path === DEV_PROPERTIES))
  assert.ok(a.hand.some(({ path, todo }) => path === 'api/src/main/resources/application-dev.yml' && todo.includes('classpath:db/migration,classpath:dev/db/migration')), JSON.stringify(a.hand))
  assert.ok(changeTo(a, DEV_SEED))
  assert.match(changeTo(b, DEV_PROPERTIES).after, /^spring\.flyway\.locations=classpath:db\/schema,classpath:dev\/db\/migration$/m)
  // And locations set in YAML get a step instead of the dev properties
  assert.ok(!c.changes.some(({ path }) => path === DEV_PROPERTIES))
  assert.ok(c.hand.some(({ path }) => path === 'api/src/main/resources/application.yml'), JSON.stringify(c.hand))
})

test('YAML that sets no Flyway locations, such as static-locations or a commented-out one, still gets the dev profile', () => {
  // Given a root whose YAML has web static-locations and Flyway's locations commented out
  const yaml = 'spring:\n  flyway:\n    enabled: true\n    # locations: classpath:schema\n  web:\n    resources:\n      static-locations: classpath:/public\n'
  const repo = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES), 'api/src/main/resources/application.yml': yaml })

  // When the planner plans
  const plan = planOf(repo)

  // Then it writes the dev profile on the default location, with no step on the YAML
  assert.match(changeTo(plan, DEV_PROPERTIES).after, /^spring\.flyway\.locations=classpath:db\/migration,classpath:dev\/db\/migration$/m)
  assert.ok(!plan.hand.some(({ path }) => path === 'api/src/main/resources/application.yml'), JSON.stringify(plan.hand))
})

test('a root on Flyway runs from source and in the local compose file under the dev profile, and reset says a dev run seeds it again', () => {
  // Given a root on PostgreSQL
  const repo = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES) })

  // When the planner plans
  const plan = planOf(repo)

  // Then its recipe runs it under the dev profile, and reset says the next dev run seeds the database
  const justfile = changeTo(plan, 'justfile').after
  assert.match(justfile, /^api:\n {4}cd api && SPRING_PROFILES_ACTIVE=dev \.\/gradlew bootRun$/m)
  assert.match(justfile, /^# Stop the app and delete its local data: the database and the monitoring volumes\. The next run under the dev profile seeds the database again\nreset:$/m)
  // And only the local override runs its container under the dev profile, not the base file production builds on
  assert.match(serviceIn(changeTo(plan, 'compose.override.yaml').after, 'api'), /^      SPRING_PROFILES_ACTIVE: dev$/m)
  assert.doesNotMatch(changeTo(plan, 'compose.yaml').after, /SPRING_PROFILES_ACTIVE/)
  assert.doesNotMatch(changeTo(plan, 'compose.prod.yaml').after, /SPRING_PROFILES_ACTIVE/)
})

test('a project with its own compose files gets a step naming the dev profile for the app in its local override, until the override sets it', () => {
  // Given a root on PostgreSQL whose compose files are the project's own, one override without the profile and one with it
  const files = { 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES), 'compose.yaml': 'services:\n  api:\n    build: api\n  postgres:\n    image: postgres:18\n' }
  const without = fixtureRepo({ ...files, 'compose.override.yaml': 'services:\n  api:\n    ports:\n      - "8080:8080"\n' })
  const withProfile = fixtureRepo({ ...files, 'compose.override.yaml': 'services:\n  api:\n    environment:\n      SPRING_PROFILES_ACTIVE: dev\n' })

  // When each plans
  const [a, b] = [without, withProfile].map(planOf)

  // Then only the first gets the step, on its override
  assert.ok(a.hand.some(({ path, todo }) => path === 'compose.override.yaml' && todo.includes('SPRING_PROFILES_ACTIVE: dev')), JSON.stringify(a.hand))
  assert.ok(!b.hand.some(({ todo }) => todo.includes('SPRING_PROFILES_ACTIVE')), JSON.stringify(b.hand))
})

test('an environment value with a space is quoted in the recipe, and the assignment stays an assignment', async () => {
  // Given an environment whose value holds a space
  const { devCommand } = await import('./dev-loop.mjs')

  // When the recipe's command is built
  const command = devCommand({ SPRING_PROFILES_ACTIVE: 'dev local' }, ['./gradlew', 'bootRun'])

  // Then the value is quoted after the equals sign, so the shell reads one assignment
  assert.equal(command, "SPRING_PROFILES_ACTIVE='dev local' ./gradlew bootRun")
})

test('a build lacking Flyway, its database module or the migration test’s dependencies gets one step by hand naming each, for the driver it names, and check reports it', () => {
  // Given roots on PostgreSQL, MySQL and MariaDB naming none of them, and one on PostgreSQL naming them all
  const [postgres, mysql, mariadb] = ['postgres', 'mysql', 'mariadb'].map((db) => fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS[db]) }))
  const adopted = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES) })

  // When each plans, and the PostgreSQL one is adopted and checked
  const [a, b, c, d] = [postgres, mysql, mariadb, adopted].map(planOf)
  adopt(postgres)
  const checked = runSetup(postgres, 'check')

  // Then each names the starter, the Flyway module and Testcontainers module for its database, and the test starters; the adopted one gets none
  const todo = (module, container) =>
    'add what the database migrations and their test need: implementation("org.springframework.boot:spring-boot-starter-flyway"), ' +
    `implementation("org.flywaydb:${module}"), testImplementation("org.springframework.boot:spring-boot-starter-flyway-test"), ` +
    `testImplementation("org.springframework.boot:spring-boot-testcontainers"), testImplementation("org.testcontainers:${container}").`
  const migrationSteps = (plan) => plan.hand.filter(({ todo }) => todo.includes('database migrations'))
  assert.deepEqual(migrationSteps(a), [{ path: 'api/build.gradle.kts', todo: todo('flyway-database-postgresql', 'testcontainers-postgresql') }])
  assert.deepEqual(migrationSteps(b), [{ path: 'api/build.gradle.kts', todo: todo('flyway-mysql', 'testcontainers-mysql') }])
  assert.deepEqual(migrationSteps(c), [{ path: 'api/build.gradle.kts', todo: todo('flyway-mysql', 'testcontainers-mariadb') }])
  assert.deepEqual(migrationSteps(d), [])
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.includes(`- api/build.gradle.kts: ${todo('flyway-database-postgresql', 'testcontainers-postgresql')}\n`), checked.stdout)
})

test('a root on Flyway without jOOQ’s code generation gets one step by hand naming the starter and the codegen on its database’s image, in its app’s package, and check reports it', () => {
  // Given roots on PostgreSQL and MariaDB with Flyway but no jOOQ, the first with its application class, and one naming jOOQ and its codegen
  const app = { 'api/src/main/kotlin/acme/shop/Shop.kt': 'package acme.shop\n\n@SpringBootApplication\nclass Shop\n' }
  const postgres = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES.filter((line) => !/jooq/i.test(line))), ...app, ...CHOSEN })
  const mariadb = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.mariadb, ...FLYWAY_POSTGRES.filter((line) => !/jooq/i.test(line)).map((line) => line.replace('flyway-database-postgresql', 'flyway-mysql').replace('testcontainers-postgresql', 'testcontainers-mariadb'))) })
  const generated = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES) })

  // When each plans, and the PostgreSQL one is adopted and checked
  const [a, b, c] = [postgres, mariadb, generated].map(planOf)
  adopt(postgres)
  const checked = runSetup(postgres, 'check')

  // Then each names the starter and the codegen running the versioned migrations on its compose image, with detekt off the output, and points to the block
  const jooqSteps = (plan) => plan.hand.filter(({ todo }) => /jOOQ/.test(todo))
  const [step] = jooqSteps(a)
  assert.equal(step.path, 'api/build.gradle.kts')
  for (const part of ['implementation("org.springframework.boot:spring-boot-starter-jooq")', 'dev.monosoul.jooq-docker', 'postgres:18', 'src/main/resources/db/migration', 'src/generated/jooq', 'acme.shop.jooq', 'detekt', 'references/jooq.md']) assert.ok(step.todo.includes(part), part)
  const [maria] = jooqSteps(b)
  assert.ok(maria.todo.includes('mariadb:11.8') && maria.todo.includes('<app package>.jooq'), maria.todo)
  assert.deepEqual(jooqSteps(c), [])
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.includes(`- api/build.gradle.kts: ${step.todo}\n`), checked.stdout)
})

/** The steps by hand about jOOQ in [plan], by path. */
const jooqTodos = (plan) => plan.hand.filter(({ todo }) => /jOOQ|generateJooqClasses/.test(todo))

test('each root is judged on its own build for jOOQ, so a sibling naming it is no cover', () => {
  // Given api naming jOOQ and its codegen, and worker on Flyway naming neither
  const repo = fixtureRepo({
    'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES),
    'worker/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES.filter((line) => !/jooq/i.test(line))),
  })

  // When it plans
  const plan = planOf(repo)

  // Then only worker gets the step, naming both parts
  assert.deepEqual(jooqTodos(plan).map(({ path }) => path), ['worker/build.gradle.kts'])
  assert.match(jooqTodos(plan)[0].todo, /spring-boot-starter-jooq[^]*dev\.monosoul\.jooq-docker/)
})

test('Boot 4’s jOOQ module and version-catalog accessors count as jOOQ and its codegen', () => {
  // Given a root naming Boot's jOOQ module, and one naming the starter and the plugin through catalog accessors
  const withoutJooq = FLYWAY_POSTGRES.filter((line) => !/jooq/i.test(line))
  const module = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...withoutJooq, 'implementation("org.springframework.boot:spring-boot-jooq")', 'jooqCodegen("org.jooq:jooq-codegen")') })
  const catalog = fixtureRepo({
    'api/build.gradle.kts': `plugins {\n    alias(libs.plugins.jooq.docker)\n}\n${springBuildWith(MARKERS.postgres, ...withoutJooq, 'implementation(libs.spring.boot.starter.jooq)')}`,
    'gradle/libs.versions.toml': '[libraries]\nspring-boot-starter-jooq = { module = "org.springframework.boot:spring-boot-starter-jooq" }\n[plugins]\njooq-docker = { id = "dev.monosoul.jooq-docker", version = "9.0.13" }\n',
  })

  // When each plans / Then neither gets the step
  for (const plan of [module, catalog].map(planOf)) assert.deepEqual(jooqTodos(plan), [])
})

test('a Groovy build is told the jOOQ block is Kotlin DSL, to translate', () => {
  // Given a root on Flyway whose build is Groovy, without jOOQ
  const groovy = fixtureRepo({ 'api/build.gradle': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES.filter((line) => !/jooq/i.test(line))) })

  // When it plans
  const [step] = jooqTodos(planOf(groovy))

  // Then the step on build.gradle says the reference's block is Kotlin DSL and is translated for it
  assert.equal(step.path, 'api/build.gradle')
  assert.match(step.todo, /Kotlin DSL[^.]*translate/)
})

test('committed jOOQ sources generated at an older schema version than the migrations are drift that check reports', () => {
  // Given roots generating jOOQ into src/generated/jooq: one current, one a migration behind, and one with migrations but nothing generated
  const build = `${springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES)}\ntasks.generateJooqClasses {\n}\n`
  const migrations = { 'api/src/main/resources/db/migration/V1__product.sql': 'select 1;\n', 'api/src/main/resources/db/migration/V2__stock.sql': 'select 1;\n' }
  const catalog = (version) => ({ 'api/src/generated/jooq/acme/shop/jooq/DefaultCatalog.kt': `@Generated(\n    value = [\n        "https://www.jooq.org",\n        "jOOQ version:3.21.9",\n        "schema version:${version}"\n    ],\n)\nopen class DefaultCatalog\n` })
  const current = fixtureRepo({ 'api/build.gradle.kts': build, ...migrations, ...catalog('2'), ...CHOSEN })
  const behind = fixtureRepo({ 'api/build.gradle.kts': build, ...migrations, ...catalog('1'), ...CHOSEN })
  const missing = fixtureRepo({ 'api/build.gradle.kts': build, ...migrations })

  // When each plans, and the one behind is adopted and checked
  const [a, b, c] = [current, behind, missing].map(planOf)
  adopt(behind)
  const checked = runSetup(behind, 'check')

  // Then the current one has no step, and the others are told to regenerate and commit, naming the versions
  assert.deepEqual(jooqTodos(a), [])
  const [stale] = jooqTodos(b)
  assert.equal(stale.path, 'api/src/generated/jooq')
  assert.match(stale.todo, /schema version 1[^.]*V2[^]*\.\/gradlew generateJooqClasses[^]*commit/)
  const [absent] = jooqTodos(c)
  assert.match(absent.todo, /no generated classes[^.]*V2[^]*\.\/gradlew generateJooqClasses[^]*commit/)
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.includes(`- api/src/generated/jooq: ${stale.todo}\n`), checked.stdout)
})

/**
 * A jOOQ class generated with the configuration hash turned off by jOOQ's own option: jOOQ records a
 * schema's version only while the hash is on (JavaGenerator.generate(SchemaDefinition) at 3.21.9), so
 * the annotation keeps jOOQ's version and loses the schema version with the hash.
 */
const UNSTAMPED = '@Generated(\n    value = [\n        "https://www.jooq.org",\n        "jOOQ version:3.21.9"\n    ],\n    comments = "This class is generated by jOOQ"\n)\nopen class DefaultCatalog\n'

test('committed jOOQ classes without the schema version stamp are named as unstamped, not as missing, with the fix for jOOQ\'s own option', () => {
  // Given roots generating jOOQ with migrations to V2 and classes committed without a schema version: one turning the hash off with jOOQ's option, in either DSL spelling, and one that doesn't say why
  const build = (line) => `${springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES)}\ntasks.generateJooqClasses {\n    usingJavaConfig {\n        generate.withGeneratedAnnotationConfigurationHash(${line})\n    }\n}\n`
  const migrations = { 'api/src/main/resources/db/migration/V1__product.sql': 'select 1;\n', 'api/src/main/resources/db/migration/V2__stock.sql': 'select 1;\n' }
  const classes = { 'api/src/generated/jooq/acme/shop/jooq/DefaultCatalog.kt': UNSTAMPED, 'api/src/generated/jooq/acme/shop/jooq/tables/Product.kt': UNSTAMPED.replace('DefaultCatalog', 'Product') }
  const option = fixtureRepo({ 'api/build.gradle.kts': build('false'), ...migrations, ...classes, ...CHOSEN })
  const property = fixtureRepo({ 'api/build.gradle.kts': build('true').replace('generate.withGeneratedAnnotationConfigurationHash(true)', 'generate.isGeneratedAnnotationConfigurationHash = false'), ...migrations, ...classes })
  const unexplained = fixtureRepo({ 'api/build.gradle.kts': build('true'), ...migrations, ...classes })

  // When each plans, and the one with the option is adopted and checked
  const [a, b, c] = [option, property, unexplained].map(planOf)
  adopt(option)
  const checked = runSetup(option, 'check')

  // Then each gets one step at the generated directory naming the missing stamp, never missing classes
  const steps = [a, b, c].map(jooqTodos)
  for (const [step] of steps) {
    assert.equal(step.path, 'api/src/generated/jooq')
    assert.match(step.todo, /no schema version stamp/)
    assert.doesNotMatch(step.todo, /no generated classes/)
  }
  // And the builds with jOOQ's option are told to drop it for the reference's step, which strips the hash after each run, then regenerate and commit
  for (const [step] of steps.slice(0, 2)) assert.match(step.todo, /GeneratedAnnotationConfigurationHash[^]*references\/jooq\.md[^]*\.\/gradlew generateJooqClasses[^]*commit/)
  assert.doesNotMatch(steps[2][0].todo, /GeneratedAnnotationConfigurationHash/)
  assert.match(steps[2][0].todo, /references\/jooq\.md[^]*\.\/gradlew generateJooqClasses/)
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.includes(`- api/src/generated/jooq: ${steps[0][0].todo}\n`), checked.stdout)
})

test('unstamped jOOQ classes are named however the build spells jOOQ\'s option, never for a commented-out one, and without the annotation too', () => {
  // Given roots generating jOOQ with migrations to V2 and unstamped classes: the option in Groovy's property spelling and as a setter, the option commented out, and classes generated without the annotation
  const build = (line) => `${springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES)}\ntasks.generateJooqClasses {\n    usingJavaConfig {\n        ${line}\n    }\n}\n`
  const migrations = { 'api/src/main/resources/db/migration/V1__product.sql': 'select 1;\n', 'api/src/main/resources/db/migration/V2__stock.sql': 'select 1;\n' }
  const classes = (text) => ({ 'api/src/generated/jooq/acme/shop/jooq/DefaultCatalog.kt': text })
  const [groovy, setter, commented, bare] = [
    ['generate.generatedAnnotationConfigurationHash = false', UNSTAMPED],
    ['generate.setGeneratedAnnotationConfigurationHash(false)', UNSTAMPED],
    ['// generate.withGeneratedAnnotationConfigurationHash(false)', UNSTAMPED],
    ['generate.withGeneratedAnnotation(false)', 'package acme.shop.jooq\n\nopen class DefaultCatalog\n'],
  ].map(([line, text]) => planOf(fixtureRepo({ 'api/build.gradle.kts': build(line), ...migrations, ...classes(text) }))).map((plan) => jooqTodos(plan)[0])

  // When each plans / Then each is named as unstamped, never as holding no classes
  for (const step of [groovy, setter, commented, bare]) {
    assert.equal(step.path, 'api/src/generated/jooq')
    assert.match(step.todo, /no schema version stamp/)
  }
  // And the option is quoted where the build runs it, in either spelling, and not where it is commented out
  assert.match(groovy.todo, /generatedAnnotationConfigurationHash = false[^]*Drop that option/)
  assert.match(setter.todo, /setGeneratedAnnotationConfigurationHash\(false\)[^]*Drop that option/)
  for (const step of [commented, bare]) assert.doesNotMatch(step.todo, /Drop that option/)
  // And where the build names no option, the step lists what leaves the stamp out: the annotation, the hash, its strip step, and the schema version provider
  assert.match(bare.todo, /@Generated annotation[^]*configuration hash[^]*schema version provider/)
})

test('a root on Liquibase gets no migration directory or Flyway step, and Boot’s Flyway module counts as the starter', () => {
  // Given a root on PostgreSQL migrating with Liquibase, and one naming Boot's Flyway module in place of the starter
  const liquibase = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, 'implementation("org.springframework.boot:spring-boot-starter-liquibase")') })
  const module = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, 'implementation("org.springframework.boot:spring-boot-flyway")', ...FLYWAY_POSTGRES.slice(1)) })

  // When each plans
  const [a, b] = [liquibase, module].map(planOf)

  // Then the first gets neither, and the second no step
  assert.ok(!a.changes.some(({ path }) => path === MIGRATION_NOTE))
  for (const plan of [a, b]) assert.deepEqual(plan.hand.filter(({ todo }) => todo.includes('database migrations')), [])
})

const MIGRATION_TEST = 'api/src/test/kotlin/MigrationTest.kt'

/** The step by hand [plan] names for [path], or ''. */
const todoOf = (path, plan) => plan.hand.find((step) => step.path === path)?.todo ?? ''

test('a root on a relational database with Flyway and its test dependencies gets the starter migration test for its database, and check reports it missing', () => {
  // Given roots on PostgreSQL and MySQL whose builds name everything the test needs
  const postgres = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES), ...CHOSEN })
  const mysqlLines = FLYWAY_POSTGRES.map((line) => line.replace('flyway-database-postgresql', 'flyway-mysql').replace('testcontainers-postgresql', 'testcontainers-mysql'))
  const mysql = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.mysql, ...mysqlLines) })

  // When each plans, and the PostgreSQL one is adopted, its test deleted, and checked
  const [a, b] = [postgres, mysql].map(planOf)
  adopt(postgres)
  rmSync(join(postgres, MIGRATION_TEST))
  const checked = runSetup(postgres, 'check')

  // Then each gets the test, wired by @ServiceConnection to the database the build names, asserting Flyway's guards, and check reports it
  const pg = changeTo(a, MIGRATION_TEST).after
  assert.match(pg, /import org\.testcontainers\.postgresql\.PostgreSQLContainer/)
  assert.match(pg, /PostgreSQLContainer\("postgres:18"\)/)
  assert.match(pg, /@ServiceConnection/)
  assert.match(pg, /isValidateOnMigrate\)\.isTrue\(\)/)
  assert.match(pg, /isOutOfOrder\)\.isFalse\(\)/)
  const my = changeTo(b, MIGRATION_TEST).after
  assert.match(my, /import org\.testcontainers\.mysql\.MySQLContainer/)
  assert.match(my, /MySQLContainer\("mysql:8\.4"\)/)
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.includes(`- ${MIGRATION_TEST}: setup would create it.\n`), checked.stdout)
})

const COMPATIBILITY_TEST = 'api/src/test/kotlin/MigrationCompatibilityTest.kt'

test('a root gets the migration compatibility test beside its migration test, its own or setup\'s, until a test source holds it', () => {
  // Given a root with neither test, one whose own migration test predates it, one that moved the compatibility test, one holding both in one file, one lacking a test dependency, and one whose own test's dependencies only another root's build names
  const build = { 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES) }
  const neither = fixtureRepo(build)
  const older = fixtureRepo({ ...build, [MIGRATION_TEST]: 'import org.flywaydb.core.Flyway\n\nclass MigrationTest\n' })
  const moved = fixtureRepo({ ...build, 'api/app/src/test/kotlin/acme/Compatibility.kt': 'import org.flywaydb.core.Flyway\n\nclass MigrationCompatibilityTest\n' })
  const lacking = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES.filter((line) => !line.includes('testcontainers-postgresql'))) })

  const both = fixtureRepo({ ...build, 'api/src/test/kotlin/Migrations.kt': 'import org.flywaydb.core.Flyway\n\nclass MigrationTest\n\nclass MigrationCompatibilityTest\n' })
  const elsewhere = fixtureRepo({
    'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES.filter((line) => !/test/i.test(line))),
    'other/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES),
    [MIGRATION_TEST]: 'import org.flywaydb.core.Flyway\n\nclass MigrationTest\n',
  })

  // When each plans
  const planned = [neither, older, moved, both, lacking, elsewhere].map((repo) => planOf(repo).changes.map(({ path }) => path).filter((path) => [MIGRATION_TEST, COMPATIBILITY_TEST].includes(path)).sort())

  // Then the first gets both, the second the new one alone, the third only the migration test it lacks, and the rest none: one has both, and two couldn't compile it
  assert.deepEqual(planned, [[COMPATIBILITY_TEST, MIGRATION_TEST], [COMPATIBILITY_TEST], [MIGRATION_TEST], [], [], []])
  // And the last is told what its own build lacks, rather than going without it silently
  assert.ok(planOf(elsewhere).hand.some(({ path, todo }) => path === 'api/build.gradle.kts' && /to write the migration tests it lacks/.test(todo)))
  // And it runs on the database the build names, over the migrations and the dev seed, with nothing left to fill in
  const written = changeTo(planOf(neither), COMPATIBILITY_TEST).after
  assert.match(written, /PostgreSQLContainer\("postgres:18"\)/)
  assert.match(written, /MIGRATIONS = "src\/main\/resources\/db\/migration"/)
  assert.match(written, /SEEDS = "src\/main\/resources\/dev\/db\/migration"/)
  assert.doesNotMatch(written, /\{\{/)
})

/** The build lines a root on SQLite has from the wizard: the driver, Flyway and its test starter, and jOOQ. */
const SQLITE = [
  'runtimeOnly("org.xerial:sqlite-jdbc")',
  'implementation("org.springframework.boot:spring-boot-starter-flyway")',
  'testImplementation("org.springframework.boot:spring-boot-starter-flyway-test")',
]

test('a root on SQLite needs no Testcontainers for its migrations: its starter test opens a temporary file, and its seed skips a collision with ON CONFLICT', () => {
  // Given a root on SQLite with everything the wizard gives it, and one lacking Flyway's test starter
  const adopted = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(...SQLITE), ...CHOSEN })
  const lacking = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(...SQLITE.slice(0, 2)) })

  // When each plans
  const [a, b] = [adopted, lacking].map(planOf)

  // Then the first gets the starter test on a SQLite file of its own, with no container, and no step about its migrations
  const migrationTest = changeTo(a, MIGRATION_TEST).after
  assert.match(migrationTest, /against a real SQLite file of its own/)
  assert.match(migrationTest, /DynamicPropertyRegistrar \{ registry ->/)
  // And the file sits in a temporary folder deleted whole at exit, so the write-ahead log's -wal and -shm files go with it
  assert.match(migrationTest, /val folder = Files\.createTempDirectory\("migration-test"\)/)
  assert.match(migrationTest, /Runtime\.getRuntime\(\)\.addShutdownHook\(Thread \{ folder\.toFile\(\)\.deleteRecursively\(\) \}\)/)
  assert.match(migrationTest, /registry\.add\("spring\.datasource\.url"\) \{ "jdbc:sqlite:\$\{folder\.resolve\("app\.db"\)\}" \}/)
  assert.doesNotMatch(migrationTest, /createTempFile|deleteOnExit/)
  // And its pool lets Flyway take a connection beside the one each test's transaction holds, past the app's single connection
  assert.match(migrationTest, /registry\.add\("spring\.datasource\.hikari\.maximum-pool-size"\) \{ 2 \}/)
  assert.doesNotMatch(migrationTest, /testcontainers|ServiceConnection|\{\{/)
  assert.deepEqual(a.hand.filter(({ todo }) => /database migrations|migration test/.test(todo)), [])
  // And its seed skips a collision on its natural key, as SQLite's upsert does
  assert.match(changeTo(a, DEV_SEED).after, /ON CONFLICT \(sku\) DO NOTHING/)
  // And it gets no compose service and no dev config starting one, since SQLite runs in the app
  assert.doesNotMatch(changeTo(a, 'compose.yaml').after, /sqlite/)
  assert.equal(changeTo(a, 'api/src/main/resources/config/application.properties'), undefined)
  // And the second is told to add only Flyway's test starter: SQLite has no Testcontainers module, and Flyway's core holds its support
  assert.deepEqual(b.hand.filter(({ todo }) => /database migrations/.test(todo)), [{ path: 'api/build.gradle.kts', todo: 'add what the database migrations and their test need: testImplementation("org.springframework.boot:spring-boot-starter-flyway-test").' }])
})

test('a root on SQLite whose migration test dependency only another root names gets no starter test, but the step to name it in its own build', () => {
  // Given api on PostgreSQL naming everything, and desk on SQLite naming the driver and Flyway but not Flyway's test starter
  const repo = fixtureRepo({
    'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES),
    'desk/build.gradle.kts': springBuildWith(...SQLITE.slice(0, 2)),
  })

  // When it plans
  const plan = planOf(repo)

  // Then desk gets no starter test, which couldn't compile on its classpath, and the step to name the dependency in its own build
  assert.ok(!plan.changes.some(({ path }) => path === 'desk/src/test/kotlin/MigrationTest.kt'))
  assert.match(todoOf('desk/build.gradle.kts', plan), /^add the migration test's dependencies to this root's own build/)
})

test('a root on SQLite without jOOQ\'s code generation is told to generate on a throwaway SQLite file, with no container', () => {
  // Given a root on SQLite with Flyway but no jOOQ
  const repo = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(...SQLITE) })

  // When it plans
  const [step] = planOf(repo).hand.filter(({ todo }) => /jOOQ/.test(todo))

  // Then the step names the codegen on a SQLite file under build/, never an image, and points to the block
  for (const part of ['spring-boot-starter-jooq', 'dev.monosoul.jooq-docker', 'a throwaway SQLite file under build/, with no container', 'src/generated/jooq', 'references/jooq.md']) assert.ok(step.todo.includes(part), part)
  assert.doesNotMatch(step.todo, /:\d+\b| on undefined/)
})

test('a root whose test dependencies only another root names gets no starter test, but the step to name them in its own build', () => {
  // Given api naming everything, and worker on PostgreSQL naming only the driver and Flyway
  const repo = fixtureRepo({
    'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES),
    'worker/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES.slice(0, 2)),
  })

  // When it plans
  const plan = planOf(repo)

  // Then api gets the test and worker the step instead
  assert.ok(plan.changes.some(({ path }) => path === MIGRATION_TEST))
  assert.ok(!plan.changes.some(({ path }) => path === 'worker/src/test/kotlin/MigrationTest.kt'))
  assert.match(todoOf('worker/build.gradle.kts', plan), /^add the migration test's dependencies to this root's own build/)
})

test('no starter migration test while the build lacks what it runs on, nor for a root that has a migration test, edited or moved', () => {
  // Given a root lacking the Testcontainers module, and one whose own migration test lives elsewhere
  const lacking = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES.filter((line) => !line.includes('testcontainers-postgresql'))) })
  const own = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES), 'api/src/integrationTest/kotlin/acme/SchemaTest.kt': 'import org.flywaydb.core.Flyway\n\nclass SchemaTest\n' })
  const moved = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES), 'api/app/src/test/kotlin/MigrationTest.kt': 'import org.flywaydb.core.Flyway\n\nclass MigrationTest\n' })

  // When each plans / Then none gets the starter
  for (const plan of [lacking, own, moved].map(planOf)) assert.ok(!plan.changes.some(({ path }) => path === MIGRATION_TEST))
})

test('the migration step by hand names only what is missing, counting a version catalog but not the Testcontainers 1 module the starter test can’t compile against', () => {
  // Given a root on PostgreSQL whose catalog names the starter and the Testcontainers 1 module
  const repo = fixtureRepo({
    'api/build.gradle.kts': springBuildWith(MARKERS.postgres, 'implementation(libs.flyway)'),
    'gradle/libs.versions.toml': '[libraries]\nflyway = { module = "org.springframework.boot:spring-boot-starter-flyway" }\npg-tc = { module = "org.testcontainers:postgresql" }\n',
  })

  // When it plans
  const plan = planOf(repo)

  // Then the step names the database module, the two test starters and Testcontainers 2's module
  assert.deepEqual(
    plan.hand.filter(({ todo }) => todo.includes('database migrations')).map(({ todo }) => todo),
    ['add what the database migrations and their test need: implementation("org.flywaydb:flyway-database-postgresql"), testImplementation("org.springframework.boot:spring-boot-starter-flyway-test"), testImplementation("org.springframework.boot:spring-boot-testcontainers"), testImplementation("org.testcontainers:testcontainers-postgresql").']
  )
})

test('in compose the app’s management port and probes are set beside the health check that reads them, the port is unpublished, and a stop waits out the graceful shutdown', () => {
  // Given a Spring Boot root
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const plan = planOf(repo)

  // Then compose gives the app the management port and probes, so tests and the IDE run keep one port
  const app = serviceIn(changeTo(plan, 'compose.yaml').after, 'api')
  assert.match(app, /^      MANAGEMENT_SERVER_PORT: "8081"$/m)
  assert.match(app, /^      MANAGEMENT_ENDPOINT_HEALTH_PROBES_ENABLED: "true"$/m)
  assert.match(app, /^    stop_grace_period: 30s$/m)
  // And the health check reads the readiness probe on 8081 with the JRE image's own shell, and neither file publishes 8081
  assert.match(app, /^    healthcheck:\n      test:\n        - "CMD-SHELL"\n        - ".*\/dev\/tcp\/127\.0\.0\.1\/8081.*GET \/actuator\/health\/readiness .*"$/m)
  for (const file of ['compose.yaml', 'compose.override.yaml']) assert.doesNotMatch(changeTo(plan, file).after, /^ +- "[\d.:]*:8081"$/m)
})

test('a root naming dependency services gets the dev config that starts only them from the repo’s compose files when run from the IDE', () => {
  // Given a root naming Postgres and Kafka, one naming none, one whose own config/application.properties lacks the settings,
  // one with a compose file of its own, and one with only an override file
  const deps = springBuildWith(MARKERS.postgres, MARKERS.kafka, ...FLYWAY_POSTGRES)
  const named = fixtureRepo({ 'api/build.gradle.kts': deps })
  const none = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  const own = fixtureRepo({ 'api/build.gradle.kts': deps, 'api/src/main/resources/config/application.properties': 'server.port=8080\n' })
  const composed = fixtureRepo({ 'api/build.gradle.kts': deps, 'docker-compose.yml': 'services:\n  db:\n    image: postgres:17\n  broker:\n    image: apache/kafka:4.4.0\n' })
  const overrideOnly = fixtureRepo({ 'api/build.gradle.kts': deps, 'compose.override.yaml': 'services: {}\n' })

  // When each plans
  const [a, b, c, d, e] = [named, none, own, composed, overrideOnly].map(planOf)

  // Then the first gets the file naming both compose files and the services to start, the second none, and the third the lines to add
  const dev = 'api/src/main/resources/config/application.properties'
  const lines = ['spring.docker.compose.file=../compose.yaml,../compose.override.yaml', 'spring.docker.compose.start.arguments=postgres,kafka']
  for (const line of lines) assert.ok(changeTo(a, dev)?.after.split('\n').includes(line), line)
  assert.equal(changeTo(b, dev), undefined)
  assert.equal(changeTo(c, dev), undefined)
  assert.deepEqual(c.hand, [{ path: dev, todo: `add the lines that start the dependency services when the app runs from the IDE or bootRun: ${lines.join(' ')}` }])
  // And a compose file of the project's own is named without service names it may not use, and an override alone gets no dev config
  assert.equal(changeTo(d, dev)?.after.split('\n').filter((line) => line.startsWith('spring.')).join('\n'), 'spring.docker.compose.file=../docker-compose.yml')
  assert.equal(changeTo(e, dev), undefined)
})

test('the monitoring dependencies named anywhere in the project’s Gradle files count, such as a catalog at the repo’s top', () => {
  // Given a root at api/ whose build takes the actuator, the registry, Compose support and DevTools through a catalog at the top
  const repo = fixtureRepo({
    'settings.gradle.kts': 'include("api")\n',
    'gradle/libs.versions.toml': '[libraries]\nactuator = { module = "org.springframework.boot:spring-boot-starter-actuator" }\nprometheus = { module = "io.micrometer:micrometer-registry-prometheus" }\ncompose = { module = "org.springframework.boot:spring-boot-docker-compose" }\ndevtools = { module = "org.springframework.boot:spring-boot-devtools" }\n',
    'api/build.gradle.kts': `${BARE_SPRING_BUILD}dependencies {\n    testImplementation("com.lemonappdev:konsist:0.18.1")\n}\nspringBoot { buildInfo() }\n`,
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then no step names them
  assert.deepEqual(plan.hand.filter(({ todo }) => todo.includes('monitoring')), [])
})

/** A React app built with Vite on pnpm, with its lockfile and a Playwright config, as setup detects one. */
const VITE_APP = {
  'package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '^12', onFail: 'ignore' } }, scripts: { build: 'vite build' }, dependencies: { react: '^19.0.0' }, devDependencies: { vite: '^7.0.0' } }),
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'playwright.config.ts': '',
}
const under = (dir, files) => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${dir}/${path}`, content]))

test('a react root gets a Dockerfile building with its package manager and serving from unprivileged nginx, and a .dockerignore', () => {
  // Given a Vite app on pnpm at web/, and one on npm built with react-scripts and pinning Node 24
  const pnpm = fixtureRepo(under('web', VITE_APP))
  const npm = fixtureRepo(under('web', { 'package.json': JSON.stringify({ scripts: { build: 'react-scripts build' }, dependencies: { react: '^19.0.0', 'react-scripts': '^5.0.0' } }), 'package-lock.json': '{}', '.nvmrc': 'v24.11.0\n', 'playwright.config.ts': '' }))

  // When each plans
  const [a, b] = [pnpm, npm].map((repo) => changeTo(planOf(repo), 'web/Dockerfile')?.after ?? '')

  // Then each builds on Node with its own package manager from its lockfile, pnpm copied from its own image rather than run by Corepack, and serves the build output from nginx as a non-root user
  assert.match(a, /^FROM node:26-alpine AS build$/m)
  assert.match(a, /^COPY --from=ghcr\.io\/pnpm\/pnpm:12-alpine \/opt\/pnpm \/opt\/pnpm$/m)
  assert.match(a, /^RUN for bin in pnpm pn pnpx pnx; do ln -s "\/opt\/pnpm\/\$bin" "\/usr\/local\/bin\/\$bin"; done$/m)
  assert.doesNotMatch(a, /corepack/)
  assert.match(a, /^COPY package\.json pnpm-lock\.yaml \.\/$/m)
  assert.match(a, /--mount=type=cache,[^\n]*pnpm install --frozen-lockfile/)
  assert.doesNotMatch(a, /\.npmrc|pnpm-workspace/)
  assert.match(a, /^RUN pnpm run build$/m)
  assert.match(a, /^FROM nginxinc\/nginx-unprivileged:1\.30-alpine$/m)
  assert.match(a, /^COPY nginx\.conf \/etc\/nginx\/conf\.d\/default\.conf$/m)
  assert.match(a, /^COPY --from=build \/app\/dist \/usr\/share\/nginx\/html$/m)
  assert.match(a, /^USER nginx$/m)
  assert.match(b, /^FROM node:24-alpine AS build$/m)
  assert.match(b, /^COPY package\.json package-lock\.json \.\/$/m)
  assert.match(b, /npm ci$/m)
  assert.doesNotMatch(b, /corepack/)
  assert.match(b, /^COPY --from=build \/app\/build \/usr\/share\/nginx\/html$/m)
  const ignore = changeTo(planOf(pnpm), 'web/.dockerignore')?.after.split('\n') ?? []
  for (const entry of ['**/node_modules/', 'dist/', '.git/', '**/.env.local']) assert.ok(ignore.includes(entry), entry)
})

test('the react root’s nginx config falls back to the index for client-side routes and proxies the API path to the backend service', () => {
  // Given a Spring Boot root at api/ beside a React root at web/, and a React root alone
  const both = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...under('web', VITE_APP) })
  const alone = fixtureRepo(under('web', VITE_APP))

  // When each plans
  const [a, b] = [both, alone].map((repo) => changeTo(planOf(repo), 'web/nginx.conf')?.after ?? '')

  // Then both fall back to the index, and only the first proxies /api/ to the backend service, which compose names api
  for (const conf of [a, b]) {
    assert.match(conf, /^\s*listen 8080;$/m)
    assert.match(conf, /location \/ \{\s*try_files \$uri \$uri\/ \/index\.html;\s*\}/)
  }
  // through compose's DNS at request time, so nginx starts while the backend is down and follows it to a new address
  assert.match(a, /resolver 127\.0\.0\.11 valid=10s;/)
  assert.match(a, /location \/api\/ \{\s*set \$api http:\/\/api:8080;\s*proxy_pass \$api;/)
  assert.doesNotMatch(b, /proxy_pass/)
})

test('compose runs the frontend beside the backend, after the backend is healthy, and publishes it locally', () => {
  // Given a Spring Boot root at api/ beside a React root at web/
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...under('web', VITE_APP) })

  // When the planner plans
  const plan = planOf(repo)

  // Then the frontend is built from its root, checks its own health, waits for the backend, and gets the next local port
  const web = serviceIn(changeTo(plan, 'compose.yaml').after, 'web')
  assert.match(web, /^      context: web$/m)
  assert.match(web, /^    depends_on:\n      api:\n        condition: service_healthy$/m)
  assert.match(web, /^    healthcheck:\n      test:\n        - "CMD-SHELL"\n        - "wget -q --spider http:\/\/127\.0\.0\.1:8080\/ \|\| exit 1"$/m)
  assert.ok(serviceIn(changeTo(plan, 'compose.override.yaml').after, 'web').includes('      - "127.0.0.1:8081:8080"'))
})

test('a react root copies its package manager’s config before installing, builds where its framework writes, and keeps its non-secret .env files', () => {
  // Given a pnpm root with a workspace file and an .npmrc, a React Router app, and a Yarn Berry root pinned through volta to Node 22
  const pnpm = fixtureRepo(under('web', { ...VITE_APP, 'pnpm-workspace.yaml': 'onlyBuiltDependencies: [esbuild]\n', '.npmrc': 'registry=https://registry.npmjs.org/\n' }))
  const router = fixtureRepo(under('web', { ...VITE_APP, 'package.json': JSON.stringify({ dependencies: { react: '^19.0.0' }, devDependencies: { '@react-router/dev': '^7.0.0' } }) }))
  const yarn = fixtureRepo(under('web', { 'package.json': JSON.stringify({ packageManager: 'yarn@4.5.0', volta: { node: '22.11.0' }, dependencies: { react: '^19.0.0' } }), 'yarn.lock': '', '.yarnrc.yml': 'nodeLinker: node-modules\n', 'playwright.config.ts': '' }))

  // When each plans
  const [a, b, c] = [pnpm, router, yarn].map((repo) => changeTo(planOf(repo), 'web/Dockerfile')?.after ?? '')

  // Then the config goes in with the manifests, the output folder is the framework's, Node and Yarn follow the root's pins, and Yarn still runs through Corepack
  assert.match(a, /^COPY package\.json pnpm-lock\.yaml pnpm-workspace\.yaml \.npmrc \.\/$/m)
  assert.match(b, /^COPY --from=build \/app\/build\/client \/usr\/share\/nginx\/html$/m)
  assert.match(c, /^FROM node:22-alpine AS build$/m)
  assert.match(c, /^RUN npm install -g corepack@[\d.]+ && corepack enable$/m)
  assert.match(c, /^COPY package\.json yarn\.lock \.yarnrc\.yml \.\/$/m)
  assert.match(c, /target=\/root\/\.yarn\/berry\/cache yarn install --immutable$/m)
  const ignore = changeTo(planOf(pnpm), 'web/.dockerignore').after.split('\n')
  assert.ok(ignore.includes('**/.env.local') && ignore.includes('**/*.local'))
  assert.ok(!ignore.includes('**/.env'))
})

test('a Yarn Berry root pinned through devEngines installs as Berry does, the pin read as setup reads every pin', () => {
  // Given a Yarn root whose devEngines pins ^4, with no legacy packageManager field
  const repo = fixtureRepo(under('web', { 'package.json': JSON.stringify({ devEngines: { packageManager: { name: 'yarn', version: '^4' } }, dependencies: { react: '^19.0.0' } }), 'yarn.lock': '', 'playwright.config.ts': '' }))

  // When it plans
  const dockerfile = changeTo(planOf(repo), 'web/Dockerfile')?.after ?? ''

  // Then the install keeps Berry's cache and leaves the lockfile unchanged
  assert.match(dockerfile, /target=\/root\/\.yarn\/berry\/cache yarn install --immutable$/m)
})

test('a Spring Boot and a React stack in one root each get their own Dockerfile, named in compose', () => {
  // Given a repo whose top is both a Spring Boot build and a React app
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, ...VITE_APP })

  // When the planner plans
  const plan = planOf(repo)

  // Then the backend keeps the Dockerfile, the frontend gets its own with a .dockerignore of its own, and compose builds each from its file
  assert.match(changeTo(plan, 'Dockerfile').after, /eclipse-temurin/)
  assert.match(changeTo(plan, 'Dockerfile.frontend').after, /nginx-unprivileged/)
  assert.equal(changeTo(plan, 'Dockerfile.frontend.dockerignore')?.action, 'create')
  assert.match(serviceIn(changeTo(plan, 'compose.yaml').after, 'frontend'), /^      context: "\."\n      dockerfile: Dockerfile\.frontend$/m)
})

test('a malformed package.json in a react root stops setup with the file named, not a stack trace', () => {
  // Given a React root whose package.json has a trailing comma
  const repo = fixtureRepo({ 'web/package.json': '{ "dependencies": { "react": "^19.0.0", } }', 'web/playwright.config.ts': '' })

  // When the planner plans
  const result = runSetup(repo, 'plan')

  // Then it stops naming the file
  assert.equal(result.status, 1)
  assert.match(result.stderr, /^skrymer-ai: web\/package\.json is not valid JSON/m)
})

test('a root whose app the image can’t run gets the step by hand instead of a Dockerfile, so CI builds no image for it', () => {
  // Given a Gradle build that only imports Spring Boot's BOM, a Next.js server app, a React app with scripts but no build, and a workspace package
  const bom = fixtureRepo({ 'lib/build.gradle.kts': 'dependencies {\n    implementation(platform("org.springframework.boot:spring-boot-dependencies:4.0.0"))\n}\n' })
  const next = fixtureRepo(under('web', { ...VITE_APP, 'package.json': JSON.stringify({ scripts: { build: 'next build' }, dependencies: { react: '^19.0.0', next: '^16.0.0' } }) }))
  const nobuild = fixtureRepo(under('web', { ...VITE_APP, 'package.json': JSON.stringify({ scripts: { dev: 'vite' }, dependencies: { react: '^19.0.0' } }) }))
  const workspace = fixtureRepo({ 'package.json': JSON.stringify({ packageManager: 'pnpm@10.4.1' }), 'pnpm-lock.yaml': '', 'pnpm-workspace.yaml': 'packages: [apps/*]\n', ...under('apps/web', { 'package.json': VITE_APP['package.json'], 'playwright.config.ts': '' }) })

  // When each plans
  const plans = [bom, next, nobuild, workspace].map(planOf)
  const roots = ['lib', 'web', 'web', 'apps/web']

  // Then each names why, and none gets a Dockerfile or an image build
  const why = [/applies no Spring Boot plugin/, /Next\.js/, /no build script/, /workspace/]
  for (const [i, plan] of plans.entries()) {
    assert.equal(changeTo(plan, `${roots[i]}/Dockerfile`), undefined, roots[i])
    assert.ok(plan.hand.some(({ path, todo }) => path.startsWith(roots[i]) && why[i].test(todo)), `${roots[i]}: ${JSON.stringify(plan.hand)}`)
    assert.doesNotMatch(changeTo(plan, WORKFLOW)?.after ?? '', /docker build/, roots[i])
  }
})

test('a react root’s own Dockerfile, .dockerignore or nginx config is left alone', () => {
  // Given a React root with each of its own
  const repo = fixtureRepo(under('web', { ...VITE_APP, Dockerfile: 'FROM scratch\n', '.dockerignore': '', 'nginx.conf': 'server {}\n' }))

  // When the planner plans
  const plan = planOf(repo)

  // Then none is touched
  for (const file of ['Dockerfile', '.dockerignore', 'nginx.conf']) assert.equal(changeTo(plan, `web/${file}`), undefined, file)
})

test('a compose file publishing an app\'s management port is named, in every form compose takes, and its own port or another image\'s 8081 is not', () => {
  // Given a backend whose compose files setup wrote, and the ports each case gives a service there
  const publish = (service, ports) => {
    const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
    adopt(repo)
    const file = join(repo, 'compose.override.yaml')
    writeFileSync(file, `services:\n  ${service}:\n    ${ports}\n    environment:\n      X: "1"\n`)
    return planOf(repo).hand.filter(({ todo }) => /management port 8081/.test(todo))
  }

  // When each is planned
  const published = ['ports:\n      - "127.0.0.1:8080:8080"\n      - "127.0.0.1:8081:8081"', 'ports: ["9000:8081"]', 'ports:\n    - 8081', 'ports:\n      - target: 8081\n        published: 9000', 'ports:\n      - "${P:-8081}:8081/tcp" # health', 'ports:\n      - "8080-8082:8080-8082"', 'ports:\n      - "9000:${MGMT:-8081}"', 'ports:\n      - "[::1]:9000:8081"', 'x: 1\n# a note at the margin\n    ports: ["8081:8081"]'].map((ports) => publish('api', ports))
  const fine = [publish('api', 'ports:\n      - "127.0.0.1:8080:8080"'), publish('api', 'ports:\n      - "8081:8080"\n      # - "8081:8081"'), publish('mongo-express', 'ports:\n      - "127.0.0.1:8081:8081"'), publish('api', 'expose:\n      - "8081"'), publish('worker', 'ports: ["8081:8081"]\n    environment:\n      SERVER_PORT: "8081"')]

  // Then each publishing 8081 is named once, saying why and what shows the health instead, and the rest aren't
  for (const hand of published) {
    assert.deepEqual(hand.map(({ path }) => path), ['compose.override.yaml'])
    assert.match(hand[0].todo, /^publishes api's management port 8081, .* no login\. Remove it .*docker compose ps shows the app's health/)
  }
  assert.deepEqual(fine, [[], [], [], [], []])
})

test('a project with a backend gets Prometheus scraping each backend’s management port and Grafana provisioned with it and the dashboard', async () => {
  // Given two Spring Boot roots
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'worker/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const plan = planOf(repo)

  // Then the scrape config has a job per backend on its management port and the actuator's path
  const scrape = changeTo(plan, 'monitoring/prometheus.yml')?.after ?? ''
  for (const app of ['api', 'worker']) {
    assert.match(scrape, new RegExp(`- job_name: ${app}\\n    metrics_path: /actuator/prometheus\\n    static_configs:\\n      - targets:\\n          - "${app}:8081"`), app)
  }
  // And Grafana gets Prometheus as its default data source and a provider for the pack's dashboard, which is written beside it
  assert.match(changeTo(plan, 'monitoring/grafana/provisioning/datasources/prometheus.yaml')?.after ?? '', /type: prometheus\n\s+uid: prometheus\n\s+url: "http:\/\/prometheus:9090"\n\s+isDefault: true/)
  assert.match(changeTo(plan, 'monitoring/grafana/provisioning/dashboards/dashboards.yaml')?.after ?? '', /path: \/var\/lib\/grafana\/dashboards/)
  const [dashboard] = (await import(join(PLUGINS, 'kotlin-spring', 'skrymer-ai.pack.mjs'))).default.container.service.metrics.dashboards
  assert.equal(changeTo(plan, 'monitoring/grafana/dashboards/jvm-http.json')?.after, dashboard.content)
  // And the base compose file runs both from pinned images, with health checks and volumes, Grafana after Prometheus is healthy
  const base = changeTo(plan, 'compose.yaml').after
  assert.match(serviceIn(base, 'prometheus'), /^    image: prom\/prometheus:v3\.16\.0$/m)
  assert.ok(serviceIn(base, 'prometheus').includes('      - "./monitoring/prometheus.yml:/etc/prometheus/prometheus.yml:ro"'))
  assert.match(serviceIn(base, 'grafana'), /^    image: grafana\/grafana:13\.3\.2$/m)
  assert.match(serviceIn(base, 'grafana'), /^    depends_on:\n      prometheus:\n        condition: service_healthy$/m)
  for (const service of ['prometheus', 'grafana']) assert.match(serviceIn(base, service), /^    healthcheck:$/m, service)
  // And only the local override publishes their ports, on the loopback, with Grafana's dev login there too
  for (const service of ['prometheus', 'grafana']) assert.doesNotMatch(serviceIn(base, service), /ports:/, service)
  const override = changeTo(plan, 'compose.override.yaml').after
  assert.ok(serviceIn(override, 'prometheus').includes('      - "127.0.0.1:9090:9090"'))
  assert.ok(serviceIn(override, 'grafana').includes('      - "127.0.0.1:3000:3000"'))
  assert.match(serviceIn(override, 'grafana'), /^      GF_SECURITY_ADMIN_PASSWORD: admin$/m)
  assert.doesNotMatch(base, /GF_SECURITY_ADMIN_PASSWORD/)
})

test('a project with no backend gets no monitoring stack, and monitoring files the project has are left alone', () => {
  // Given a React app alone, and a backend whose scrape config was edited
  const front = fixtureRepo(under('web', VITE_APP))
  const edited = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'monitoring/prometheus.yml': 'scrape_configs: []\n' })

  // When each plans
  const [a, b] = [front, edited].map(planOf)

  // Then the first plans no monitoring file or service, and the second keeps its scrape config
  assert.deepEqual(a.changes.map(({ path }) => path).filter((path) => path.startsWith('monitoring/')), [])
  assert.equal(serviceIn(changeTo(a, 'compose.yaml').after, 'prometheus'), null)
  assert.equal(changeTo(b, 'monitoring/prometheus.yml'), undefined)
})

test('an app named like a monitoring service is renumbered, and a compose file of the project’s own gets no monitoring files', () => {
  // Given a Spring Boot root in a folder named grafana, and a backend with a compose file of the project's own that mounts ./monitoring/
  const named = fixtureRepo({ 'grafana/build.gradle.kts': SPRING_BUILD })
  const own = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'compose.yaml': 'services:\n  alerts:\n    image: prom/alertmanager\n    volumes:\n      - ./monitoring/alertmanager.yml:/etc/alertmanager/alertmanager.yml\n' })

  // When each plans
  const [a, b] = [named, own].map(planOf)

  // Then the app keeps its own service beside Grafana, and the project's own compose file gets nothing it doesn't mount
  assert.match(serviceIn(changeTo(a, 'compose.yaml').after, 'grafana-2'), /^      context: grafana$/m)
  assert.match(serviceIn(changeTo(a, 'compose.yaml').after, 'grafana'), /^    image: grafana\/grafana:/m)
  assert.deepEqual(b.changes.map(({ path }) => path).filter((path) => path.startsWith('monitoring/')), [])
})

test('check reports a monitoring file missing beside a compose file that mounts it', () => {
  // Given an adopted backend whose scrape config and dashboard are then deleted
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(repo)
  for (const path of ['monitoring/prometheus.yml', 'monitoring/grafana/dashboards/jvm-http.json']) rmSync(join(repo, path))

  // When it is checked
  const result = runSetup(repo, 'check')

  // Then each is named for setup to create
  assert.equal(result.status, 1)
  for (const path of ['monitoring/prometheus.yml', 'monitoring/grafana/dashboards/jvm-http.json']) assert.ok(result.stdout.includes(`- ${path}: setup would create it.\n`), result.stdout)
})

/** The services in compose [text], each with its YAML block. */
const servicesIn = (text) => [...text.matchAll(/^ {2}([\w.-]+):$/gm)].map(([, name]) => name).filter((name) => serviceIn(text, name)?.split('\n').length > 1)

test('a project gets a production overlay: images from the environment, a restart policy and limits on every service, and secrets from the environment', () => {
  // Given a backend on Postgres, Mongo, Kafka and Redis beside a React frontend
  const repo = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, MARKERS.mongodb, MARKERS.kafka, MARKERS.redis), ...under('web', VITE_APP) })

  // When the planner plans
  const plan = planOf(repo)

  // Then the overlay sits at the repo's top beside the base file
  const prod = changeTo(plan, 'compose.prod.yaml')?.after ?? ''
  assert.equal(changeTo(plan, 'compose.prod.yaml')?.action, 'create')
  // And each app runs the image tag the environment names, with no build
  assert.match(serviceIn(prod, 'api'), /^    image: "\$\{API_IMAGE:\?[^}]*\}"$/m)
  assert.match(serviceIn(prod, 'web'), /^    image: "\$\{WEB_IMAGE:\?[^}]*\}"$/m)
  for (const app of ['api', 'web']) assert.match(serviceIn(prod, app), /^    build: !reset null$/m, app)
  // And every service of the base file restarts and is limited
  const base = changeTo(plan, 'compose.yaml').after
  assert.deepEqual(servicesIn(prod).sort(), servicesIn(base).sort())
  for (const name of servicesIn(prod)) {
    assert.match(serviceIn(prod, name), /^    restart: unless-stopped$/m, name)
    assert.match(serviceIn(prod, name), /^    deploy:\n      resources:\n        limits:\n          cpus: "[\d.]+"\n          memory: \d+[mg]$/m, name)
  }
  // And each secret comes from the environment, the app and its database reading the same variable, with no dev password left
  assert.match(serviceIn(prod, 'postgres'), /^      POSTGRES_PASSWORD: "\$\{POSTGRES_PASSWORD:\?[^}]*\}"$/m)
  assert.match(serviceIn(prod, 'api'), /^      SPRING_DATASOURCE_PASSWORD: "\$\{POSTGRES_PASSWORD:\?[^}]*\}"$/m)
  assert.match(serviceIn(prod, 'mongodb'), /^      MONGO_INITDB_ROOT_PASSWORD: "\$\{MONGO_INITDB_ROOT_PASSWORD:\?[^}]*\}"$/m)
  assert.match(serviceIn(prod, 'api'), /^      SPRING_MONGODB_PASSWORD: "\$\{MONGO_INITDB_ROOT_PASSWORD:\?[^}]*\}"$/m)
  assert.match(serviceIn(prod, 'grafana'), /^      GF_SECURITY_ADMIN_PASSWORD: "\$\{GF_SECURITY_ADMIN_PASSWORD:\?[^}]*\}"$/m)
  assert.doesNotMatch(prod, /PASSWORD: (?:app|admin)$/m)
})

test('the production overlay publishes only the app’s port: the frontend’s, else each backend’s', () => {
  // Given a backend beside a frontend, and a backend alone
  const both = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres), ...under('web', VITE_APP) })
  const alone = fixtureRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres) })

  // When each plans
  const [a, b] = [both, alone].map((repo) => changeTo(planOf(repo), 'compose.prod.yaml').after)

  // Then only the entry service has ports, on every interface, at a host port the environment can change
  const published = (text) => servicesIn(text).filter((name) => /^    ports:$/m.test(serviceIn(text, name)))
  assert.deepEqual(published(a), ['web'])
  assert.ok(serviceIn(a, 'web').includes('      - "${WEB_PORT:-8080}:8080"'))
  assert.deepEqual(published(b), ['api'])
  assert.ok(serviceIn(b, 'api').includes('      - "${API_PORT:-8080}:8080"'))
})

test('the production overlay publishes the backends no frontend proxies to, each at its own host port, and names no variable with a leading digit', () => {
  // Given a frontend beside three backends, and two backends alone, one in a folder starting with a digit
  const many = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'billing/build.gradle.kts': SPRING_BUILD, ...under('web', VITE_APP) })
  const two = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, '3d/build.gradle.kts': SPRING_BUILD })

  // When each plans
  const [a, b] = [many, two].map((repo) => changeTo(planOf(repo), 'compose.prod.yaml').after)

  // Then the frontend and the backend it doesn't proxy to are published, and two backends get two host ports
  const published = (text) => servicesIn(text).filter((name) => /^    ports:$/m.test(serviceIn(text, name)))
  assert.deepEqual(published(a).sort(), ['billing', 'web'])
  assert.ok(serviceIn(b, '3d').includes('      - "${APP_3D_PORT:-8080}:8080"'))
  assert.ok(serviceIn(b, 'api').includes('      - "${API_PORT:-8081}:8080"'))
})

test('over a base setup wrote before, the production overlay holds only the services that base defines', () => {
  // Given an adopted backend whose build then names Kafka, and whose overlay is deleted
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(repo)
  writeFileSync(join(repo, 'api/build.gradle.kts'), springBuildWith(MARKERS.kafka))
  rmSync(join(repo, 'compose.prod.yaml'))

  // When it plans
  const prod = changeTo(planOf(repo), 'compose.prod.yaml').after

  // Then Kafka, which the base doesn't run, is left out of the overlay
  assert.equal(serviceIn(prod, 'kafka'), null)
  assert.ok(serviceIn(prod, 'api'))
})

test('a production overlay the project has is left alone, and check reports one missing beside setup’s compose files', () => {
  // Given a backend with its own edited overlay, and an adopted backend whose overlay is then deleted
  const edited = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'compose.prod.yaml': 'services: {}\n' })
  const deleted = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(deleted)
  rmSync(join(deleted, 'compose.prod.yaml'))

  // When the first plans and the second is checked
  const plan = planOf(edited)
  const result = runSetup(deleted, 'check')

  // Then the edited one is kept, and the missing one is named
  assert.equal(changeTo(plan, 'compose.prod.yaml'), undefined)
  assert.equal(result.status, 1)
  assert.ok(result.stdout.includes('- compose.prod.yaml: setup would create it.\n'), result.stdout)
})

test('a project whose stacks declare no architecture gets no architecture ADR', () => {
  // Given a repo holding only a Playwright config
  const repo = fixtureRepo({ 'playwright.config.ts': '' })

  // When the planner plans
  const plan = planOf(repo)

  // Then it plans no ADR, only the kept ADR directory
  assert.deepEqual(plan.changes.map((change) => change.path).filter((path) => path.startsWith('docs/')), ['docs/adr/.gitkeep'])
})

test('an existing CLAUDE.md keeps its own text, with a stale workflow section replaced where it stands', () => {
  // Given a CLAUDE.md with its own text around an old workflow section, a glossary and an ADR
  const fresh = changeTo(planOf(fixtureRepo({ 'build.gradle.kts': SPRING_BUILD })), 'CLAUDE.md').after
  const repo = fixtureRepo({
    'build.gradle.kts': SPRING_BUILD,
    'CLAUDE.md': '# Acme\n\nIntro.\n\n<!-- skrymer-ai:start -->\nOld words.\n<!-- skrymer-ai:end -->\n\n## Our rules\n',
    'CONTEXT.md': '# Acme\n',
    'docs/adr/0001-use-kotlin.md': '# Use Kotlin\n',
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then only the section is replaced, and the glossary and ADRs are left alone beside the new architecture ADR and diagrams
  assert.equal(changeTo(plan, 'CLAUDE.md').after, `# Acme\n\nIntro.\n\n${fresh}\n## Our rules\n`)
  assert.deepEqual(
    plan.changes.map((change) => change.path).filter((path) => path === 'CONTEXT.md' || path.startsWith('docs/')),
    ['docs/adr/0002-architecture.md', 'docs/architecture.md']
  )
})

test("a project's own Probity setup is removed, so core's TDD gate is the only judge", () => {
  // Given a React app with its own Probity config, dependency and hook
  const formatHook = { matcher: 'Write', hooks: [{ type: 'command', command: 'npx prettier --write' }] }
  const probityHook = { matcher: 'Write|Edit|MultiEdit', hooks: [{ type: 'command', command: 'npx probity' }] }
  const repo = fixtureRepo({
    'web/probity.config.ts': 'export default {}\n',
    'web/package.json': JSON.stringify({ name: 'web', dependencies: { react: '^19.0.0' }, devDependencies: { '@nizos/probity': '1.0.0', vitest: '3.0.0' } }, null, 2) + '\n',
    '.claude/settings.json': JSON.stringify({ hooks: { PreToolUse: [probityHook], PostToolUse: [formatHook] } }),
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then the config is deleted, the dependency and hook are removed, and the other hook is kept
  assert.deepEqual(changeTo(plan, 'web/probity.config.ts'), {
    path: 'web/probity.config.ts',
    action: 'delete',
    before: 'export default {}\n',
    after: null,
  })
  assert.equal(
    changeTo(plan, 'web/package.json').after,
    JSON.stringify({ name: 'web', dependencies: { react: '^19.0.0' }, devDependencies: { vitest: '3.0.0' } }, null, 2) + '\n'
  )
  assert.deepEqual(JSON.parse(changeTo(plan, '.claude/settings.json').after).hooks, { PostToolUse: [formatHook] })
})

test('each typed stack gets its code-intelligence plugin, once however many packs need it', () => {
  // Given a React app with Playwright specs
  const repo = fixtureRepo({
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/playwright.config.ts': 'export default {}\n',
  })

  // When the planner plans the settings
  const settings = JSON.parse(changeTo(planOf(repo), '.claude/settings.json').after)

  // Then the TypeScript code-intelligence plugin is enabled once
  assert.deepEqual(settings.enabledPlugins, {
    'core@skrymer-ai': true,
    'react@skrymer-ai': true,
    'web-e2e@skrymer-ai': true,
    'typescript-lsp@claude-plugins-official': true,
  })
})

test('check reports no drift once the plan is applied and the architecture chosen', () => {
  // Given an adopted repo whose architecture ADR records the profile and quality attributes
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(repo)

  // When it is checked
  const result = runSetup(repo, 'check')

  // Then it reports no drift
  assert.deepEqual(result, { status: 0, stdout: 'skrymer-ai: no drift.\n', stderr: '' })
})

test('check reports each drift without writing: a pending change, an unlisted root and a config error', () => {
  // Given a config naming a missing root and missing a detected one, with a Probity config left behind
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['app', 'gone'] } } })\n"
  const repo = fixtureRepo({
    'app/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'admin/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'app/probity.config.ts': 'export default {}\n',
    '.claude/skrymer-ai.config.mjs': config,
  })

  // When it is checked
  const result = runSetup(repo, 'check')

  // Then each drift is reported, it exits 1, and nothing is written
  assert.equal(result.status, 1)
  assert.deepEqual(result.stdout.trimEnd().split('\n'), [
    'skrymer-ai: the project has drifted from the workflow. Run /core:setup to fix what it can.',
    '- .claude/skrymer-ai.config.mjs: stacks.react.roots: "gone" does not exist in the project.',
    "- .claude/skrymer-ai.config.mjs: react is detected in \"admin\" too. List it: 'react': { roots: ['admin', 'app', 'gone'] }",
    '- .claude/settings.json: setup would create it.',
    '- CLAUDE.md: setup would create it.',
    '- CONTEXT.md: setup would create it.',
    '- docs/adr/0001-architecture.md: setup would create it.',
    '- docs/architecture.md: setup would create it.',
    '- admin/.dependency-cruiser.mjs: setup would create it.',
    '- app/.dependency-cruiser.mjs: setup would create it.',
    ...['admin', 'app'].flatMap((root) => ['Dockerfile', '.dockerignore', 'nginx.conf'].map((file) => `- ${root}/${file}: setup would create it.`)),
    '- compose.yaml: setup would create it.',
    '- compose.override.yaml: setup would create it.',
    '- compose.prod.yaml: setup would create it.',
    '- mise.toml: setup would create it.',
    '- justfile: setup would create it.',
    '- app/probity.config.ts: setup would delete it.',
    `- admin/playwright.config.ts: ${PLAYWRIGHT_TODO}`,
    `- app/playwright.config.ts: ${PLAYWRIGHT_TODO}`,
  ])
  assert.equal(planOf(repo).changes.length, 19)
})

test('the plan reads as the stacks found, then a diff of each change', () => {
  // Given a Spring Boot repo with its own CLAUDE.md and a Probity config
  const repo = fixtureRepo({
    'api/build.gradle.kts': SPRING_BUILD,
    'CLAUDE.md': '# Acme\n',
    'api/probity.config.ts': 'export default {}\n',
  })

  // When the plan is printed for a person
  const { status, stdout } = runSetup(repo, 'plan')

  // Then it lists the stacks, then a diff per change
  assert.equal(status, 0)
  assert.match(stdout, /^Stacks found:\n- kotlin-spring: api\n\n/)
  assert.match(stdout, /\n--- \/dev\/null\n\+\+\+ b\/\.claude\/skrymer-ai\.config\.mjs\n@@ -0,0 \+1,7 @@\n\+import \{ defineConfig \} from 'skrymer-ai'\n/)
  assert.match(stdout, /\n--- a\/CLAUDE\.md\n\+\+\+ b\/CLAUDE\.md\n@@ -1 \+1,16 @@\n # Acme\n\+\n\+<!-- skrymer-ai:start -->\n/)
  assert.match(stdout, /\n--- a\/api\/probity\.config\.ts\n\+\+\+ \/dev\/null\n@@ -1 \+0,0 @@\n-export default \{\}\n/)
})

test('a repo already set up plans nothing, in words', () => {
  // Given an adopted repo whose architecture was chosen
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(repo)

  // When the plan is printed for a person
  const { stdout } = runSetup(repo, 'plan')

  // Then it says there is nothing to change
  assert.equal(stdout, 'Stacks found:\n- kotlin-spring: api\n\nNothing to change: the project is set up.\n')
})

test('a JSON file setup must merge into, but cannot parse, stops the run with the file named', () => {
  // Given settings that are not valid JSON
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, '.claude/settings.json': '{ "permissions": ' })

  // When the repo is planned and applied
  const results = [runSetup(repo, 'plan'), runSetup(repo, 'apply')]

  // Then both runs stop with the file named
  for (const { status, stderr } of results) {
    assert.equal(status, 1)
    assert.match(stderr, /^skrymer-ai: \.claude\/settings\.json is not valid JSON \(.+\)\. Fix it, then run setup again\.\n$/)
  }
})

test('a file setup cannot read, such as settings a sandbox hides, is reported while the rest is planned', () => {
  // Given a Spring Boot repo whose settings no one may read
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, '.claude/settings.json': '{}' })
  chmodSync(join(repo, '.claude', 'settings.json'), 0o000)

  // When the planner plans
  const plan = planOf(repo)

  // Then the settings are named as unreadable, and every other file is still planned
  assert.deepEqual(plan.unreadable, [{ path: '.claude/settings.json', code: 'EACCES' }])
  assert.deepEqual(
    plan.changes.map((change) => change.path),
    ['.claude/skrymer-ai.config.mjs', 'CLAUDE.md', 'CONTEXT.md', 'docs/adr/0001-architecture.md', 'docs/architecture.md', 'src/test/kotlin/CodeRulesTest.kt', 'src/test/kotlin/ArchitectureTest.kt', 'Dockerfile', '.dockerignore', 'src/main/resources/skrymer-ai-defaults.properties', 'monitoring/prometheus.yml', 'monitoring/grafana/provisioning/datasources/prometheus.yaml', 'monitoring/grafana/provisioning/dashboards/dashboards.yaml', 'monitoring/grafana/dashboards/jvm-http.json', 'compose.yaml', 'compose.override.yaml', 'compose.prod.yaml', 'mise.toml', 'justfile', '.githooks/pre-commit', '.github/workflows/skrymer-ai.yml', '.github/skrymer-ai-branch-check']
  )
})

test('check counts a file it cannot read as drift', () => {
  // Given an adopted repo, its architecture chosen, whose settings then become unreadable
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(repo)
  chmodSync(join(repo, '.claude', 'settings.json'), 0o000)

  // When it is checked
  const { status, stdout } = runSetup(repo, 'check')

  // Then the unreadable settings are the one drift reported
  assert.equal(status, 1)
  assert.deepEqual(stdout.trimEnd().split('\n').slice(1), ['- .claude/settings.json: setup cannot read it (EACCES).'])
})

/** An adopted repo with a Playwright root at web/ whose package.json declares [devDependencies]. */
function playwrightRepo(devDependencies, extra = {}) {
  const repo = fixtureRepo({
    'web/playwright.config.ts': 'export default {}\n',
    'web/package.json': JSON.stringify({ name: 'acme-web', devDependencies }),
    ...extra,
  })
  adopt(repo)
  return repo
}

test('check reports a dependency a pack has moved past, so its skills may be out of date', () => {
  // Given a Playwright root declaring a newer msw major than web-e2e targets, and a matching @msw/playwright
  const repo = playwrightRepo({ msw: '^4.1.0', '@msw/playwright': '^0.7.2' })

  // When it is checked
  const result = runSetup(repo, 'check')

  // Then it names the package, the range the pack targets and the version found, and exits 1
  assert.equal(result.status, 1)
  assert.deepEqual(result.stdout.trimEnd().split('\n').slice(1), [
    '- web/package.json: web-e2e targets msw ^3, but web has 4.1.0, so its skills may be out of date.',
  ])
})

test('check reads the installed version over the declared range', () => {
  // Given a range that admits the next major and an installed copy that is on it
  const repo = playwrightRepo(
    { msw: '>=3' },
    { 'web/node_modules/msw/package.json': JSON.stringify({ name: 'msw', version: '4.0.0' }) },
  )

  // When it is checked
  const result = runSetup(repo, 'check')

  // Then the installed 4.0.0 is what it reports
  assert.match(result.stdout, /web-e2e targets msw \^3, but web has 4\.0\.0,/)
})

test('a pre-1.0 package is out of range on a new minor, and an undeclared one is not reported', () => {
  // Given @msw/playwright one minor past the pack's 0.x range and no msw at all
  const repo = playwrightRepo({ '@msw/playwright': '~0.8.0' })

  // When it is checked
  const result = runSetup(repo, 'check')

  // Then only @msw/playwright is reported
  assert.deepEqual(result.stdout.trimEnd().split('\n').slice(1), [
    '- web/package.json: web-e2e targets @msw/playwright ^0.7, but web has 0.8.0, so its skills may be out of date.',
  ])
})

test('dependencies inside the ranges a pack targets are no drift', () => {
  // Given a Playwright root on the majors web-e2e targets
  const repo = playwrightRepo({ msw: '^3.0.1', '@msw/playwright': '^0.7.0' })

  // When it is checked
  const result = runSetup(repo, 'check')

  // Then it reports no drift
  assert.deepEqual(result, { status: 0, stdout: 'skrymer-ai: no drift.\n', stderr: '' })
})

const HOOK = '.githooks/pre-commit'

/** [workflow] with each pinned action's commit and version replaced by `<pin>`, so a Dependabot bump of the pins changes no test. */
const unpinned = (workflow) => workflow.replace(/@[0-9a-f]{40} # v[\d.]+/g, '@<pin>')
const WORKFLOW = '.github/workflows/skrymer-ai.yml'

/** A temp repo holding [files] in a fresh git repo, with git kept off the developer's own config. */
function gitRepo(files) {
  const repo = fixtureRepo(files)
  git(repo, 'init', '-q', '-b', 'main')
  return repo
}

/** Runs the planner in a git [repo] with [args], with git kept off the developer's own config. */
const runInGit = (repo, ...args) => runScript(SETUP, repo, args, { PATH: WITH_TOOLS })

/** Adopts the plan in a git [repo] as the skill does. */
function adoptInGit(repo) {
  const { stdout } = runInGit(repo, 'plan', '--json')
  const settings = changeTo(JSON.parse(stdout), '.claude/settings.json')
  runInGit(repo, 'apply')
  if (settings) writeFileSync(join(repo, '.claude', 'settings.json'), settings.after)
}

test('a Spring Boot repo gets a pre-commit hook that runs the root’s lint only when it has staged files', () => {
  // Given a Spring Boot build at api/
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const hook = changeTo(planOf(repo), HOOK)

  // Then it creates the hook, whose generated block sets unstaged work aside and runs detekt in api when api has staged files
  assert.equal(hook.action, 'create')
  assert.ok(hook.after.startsWith('#!/bin/sh\n# The skrymer-ai pre-commit hook: each stack root with staged files runs its lint on what is staged.\n'), hook.after)
  assert.match(hook.after, /^# skrymer-ai:start\nskrymer_aside\(\) \{$/m)
  assert.ok(
    hook.after.endsWith(`if ! git diff --cached --quiet --diff-filter=ACMR -- api; then
  echo 'skrymer-ai: kotlin-spring lint in api'
  skrymer_aside
  (cd api && ./gradlew detekt) || exit 1
fi
skrymer_putback || exit 1
# skrymer-ai:end
`),
    hook.after
  )
})

test('a Spring Boot repo gets a CI workflow with a job that installs the tools through mise, sets Gradle up and runs the check', () => {
  // Given a Spring Boot build at api/ whose toolchain is Java 17, so setup also writes the mise.toml pinning it
  const repo = fixtureRepo({ 'api/build.gradle.kts': `${SPRING_BUILD}\nkotlin { jvmToolchain(17) }\n` })

  // When the planner plans
  const workflow = changeTo(planOf(repo), WORKFLOW)

  // Then it creates the workflow, with the branch check, and one job in api installing only the JDK, from the mise config mise resolves in api, then running the pack's setup steps, Gradle's retries among them, and its check
  assert.equal(workflow.action, 'create')
  assert.equal(
    unpinned(workflow.after),
    `# The skrymer-ai checks: one job per stack root, running its check.
# /core:setup rewrites the jobs between the skrymer-ai markers; edits outside them are kept.
name: skrymer-ai

on:
  push:
    branches: [main]
  pull_request:

# The token reads only; a superseded pull request run is cancelled, and every push to the branch runs.
permissions:
  contents: read

concurrency:
  group: "\${{ github.workflow_ref }}-\${{ github.event_name == 'pull_request' && github.ref || github.sha }}"
  cancel-in-progress: true

jobs:
  # skrymer-ai:start
  branch-check:
    name: branch check
    if: "github.event_name == 'pull_request'"
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@<pin>
        with:
          persist-credentials: false
          fetch-depth: 2
      - run: node --input-type=module - --base HEAD^1 < .github/skrymer-ai-branch-check
  kotlin-spring-api:
    name: kotlin-spring check in api
    runs-on: ubuntu-latest
    timeout-minutes: 30
    defaults:
      run:
        working-directory: api
    steps:
      - uses: actions/checkout@<pin>
        with:
          persist-credentials: false
      - uses: jdx/mise-action@<pin>
        with:
          install_args: java
          working_directory: api
      - uses: gradle/actions/setup-gradle@<pin>
      - name: Let Gradle wait out a rate limit
        run: "mkdir -p \\"\${GRADLE_USER_HOME:-$HOME/.gradle}\\"\\nprintf '%s\\\\n' '' 'systemProp.org.gradle.internal.repository.max.tentatives=6' 'systemProp.org.gradle.internal.repository.initial.backoff=2000' >> \\"\${GRADLE_USER_HOME:-$HOME/.gradle}/gradle.properties\\""
      - run: ./gradlew build
      - name: Make the folder of each build context the image reads
        run: "mkdir -p \\"\${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2\\""
      - name: Build the image
        run: "docker build --build-arg GIT_COMMIT=\\"$GITHUB_SHA\\" --build-context gradle-ro-cache=\\"\${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2\\" --file Dockerfile ."
  # skrymer-ai:end
`
  )
})

test('a Dockerfile of the project’s own that takes no commit argument gets none passed, in CI or compose', () => {
  // Given a Spring Boot root with its own Dockerfile declaring no GIT_COMMIT
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/Dockerfile': 'FROM eclipse-temurin:25-jre\nCOPY build/libs/app.jar .\n' })

  // When the planner plans
  const plan = planOf(repo)

  // Then neither the CI step nor compose passes it a commit it would ignore
  assert.match(changeTo(plan, WORKFLOW).after, /run: docker build --file Dockerfile \.\n/)
  assert.doesNotMatch(serviceIn(changeTo(plan, 'compose.yaml').after, 'api'), /GIT_COMMIT/)
})

test('a Dockerfile of the project’s own building with Gradle but without its cache stage gets no runner cache passed, and a step by hand naming the stage', () => {
  // Given Spring Boot roots with Dockerfiles of their own: one running Gradle without the gradle-ro-cache stage, one copying a jar built elsewhere, and one declaring the stage
  const build = 'FROM eclipse-temurin:25-jdk AS build\nCOPY . .\nRUN ./gradlew bootJar --no-daemon\n'
  const [lacking, copying, declaring] = [build, 'FROM eclipse-temurin:25-jre\nCOPY build/libs/app.jar .\n', `# syntax=docker/dockerfile:1\nFROM scratch AS gradle-ro-cache\n${build}`].map((dockerfile) =>
    planOf(fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/Dockerfile': dockerfile }))
  )

  // When each plans
  const contexted = (plan) => [changeTo(plan, WORKFLOW).after, serviceIn(changeTo(plan, 'compose.yaml').after, 'api')]
  const stepped = (plan) => plan.hand.filter(({ todo }) => todo.includes('gradle-ro-cache')).map(({ path }) => path)

  // Then neither the first's nor the second's CI step and compose service pass a context, and only the first gets the step, on its Dockerfile
  for (const text of [...contexted(lacking), ...contexted(copying)]) assert.doesNotMatch(text, /gradle-ro-cache/)
  assert.deepEqual(stepped(lacking), ['api/Dockerfile'])
  assert.deepEqual(stepped(copying), [])
  // And the third's both pass the runner's module cache as the stage, and it gets no step
  const [workflow, service] = contexted(declaring)
  assert.match(workflow, /--build-context gradle-ro-cache=\\"\$\{GRADLE_USER_HOME:-\$HOME\/\.gradle\}\/caches\/modules-2\\"/)
  assert.match(service, /additional_contexts:\n {8}gradle-ro-cache: "\$\{GRADLE_RO_CACHE:-\}"\n/)
  assert.deepEqual(declaring.hand.filter(({ todo }) => todo.includes('gradle-ro-cache')), [])
})

test('a project’s own compose file building a Gradle image without its cache context gets a step by hand, until the build names it', () => {
  // Given a Spring Boot root whose compose file is the project's own, one building it without the context and one with it
  const files = { 'api/build.gradle.kts': SPRING_BUILD }
  const without = fixtureRepo({ ...files, 'compose.yaml': 'services:\n  api:\n    build: api\n' })
  const withContext = fixtureRepo({ ...files, 'compose.yaml': 'services:\n  api:\n    build:\n      context: api\n      additional_contexts:\n        gradle-ro-cache: ${GRADLE_RO_CACHE:-}\n' })

  // When each plans
  const [a, b] = [without, withContext].map(planOf)

  // Then only the first gets the step, on its compose file, naming the context and its variable
  assert.deepEqual(
    a.hand.filter(({ todo }) => todo.includes('additional_contexts')),
    [{ path: 'compose.yaml', todo: 'add `additional_contexts: { gradle-ro-cache: "${GRADLE_RO_CACHE:-}" }` to the api service\'s build, so a compose build in CI reads the module cache GRADLE_RO_CACHE names, as the generated workflow\'s image step does.' }]
  )
  assert.deepEqual(b.hand.filter(({ todo }) => todo.includes('additional_contexts')), [])
})

test('the compose step is judged per service: the context on one root’s service doesn’t cover another’s, in any form compose takes', () => {
  // Given two Spring Boot roots, and own compose files naming the context in the one-line or list form for api only, under services of their own names
  const files = { 'api/build.gradle.kts': SPRING_BUILD, 'billing/build.gradle.kts': SPRING_BUILD }
  const forms = [
    'services:\n  app:\n    build:\n      context: ./api\n      additional_contexts: { gradle-ro-cache: "${GRADLE_RO_CACHE:-}" }\n  pay:\n    build: { context: billing }\n',
    'services:\n  app:\n    build:\n      context: api\n      additional_contexts:\n        - "gradle-ro-cache=${GRADLE_RO_CACHE:-}"\n  pay:\n    build: billing\n',
  ]

  // When each plans
  const plans = forms.map((compose) => planOf(fixtureRepo({ ...files, 'compose.yaml': compose })))

  // Then only billing's service, named as the file names it, gets the step
  for (const plan of plans)
    assert.deepEqual(
      plan.hand.filter(({ todo }) => todo.includes('additional_contexts')).map(({ todo }) => /to the (\S+) service's build/.exec(todo)?.[1]),
      ['pay']
    )
})

test('a Dockerfile of the project’s own declaring the cache stage with a platform flag gets the context and no step', () => {
  // Given a Spring Boot root whose own Dockerfile declares the stage on the build platform
  const dockerfile = 'FROM --platform=$BUILDPLATFORM scratch AS gradle-ro-cache\nFROM eclipse-temurin:25-jdk AS build\nRUN ./gradlew bootJar\n'

  // When it plans
  const plan = planOf(fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/Dockerfile': dockerfile }))

  // Then CI passes the context, and nothing asks for the stage
  assert.match(changeTo(plan, WORKFLOW).after, /--build-context gradle-ro-cache=/)
  assert.deepEqual(plan.hand.filter(({ todo }) => todo.includes('gradle-ro-cache stage')), [])
})

test('each kotlin-spring and react root’s CI job builds its image after the check, pushing none, and a root with no image builds none', () => {
  // Given a Spring Boot root and a React root sharing the top, a React root at web/ with its own Dockerfile, and a web-e2e root
  const repo = fixtureRepo({
    'build.gradle.kts': SPRING_BUILD,
    ...VITE_APP,
    ...under('web', { ...VITE_APP, Dockerfile: 'FROM scratch\n' }),
    'e2e/package.json': JSON.stringify({ devDependencies: { '@playwright/test': '^1.50.0' } }),
    'e2e/playwright.config.ts': '',
  })

  // When the planner plans
  const workflow = changeTo(planOf(repo), WORKFLOW).after
  const job = (id) => workflow.replace(/\n {2}# skrymer-ai:end\n$/, '\n').split(/\n(?=  [\w-]+:\n)/).find((part) => part.startsWith(`  ${id}:`)) ?? ''

  // Then each containerised root's job ends with its image build, from its own Dockerfile, and none pushes
  assert.match(job('kotlin-spring'), /- run: \.\/gradlew build\n      - name: Make the folder of each build context the image reads\n        run: "mkdir -p \\"\$\{GRADLE_USER_HOME:-\$HOME\/\.gradle\}\/caches\/modules-2\\""\n      - name: Build the image\n        run: "docker build --build-arg GIT_COMMIT=\\"\$GITHUB_SHA\\" --build-context gradle-ro-cache=\\"\$\{GRADLE_USER_HOME:-\$HOME\/\.gradle\}\/caches\/modules-2\\" --file Dockerfile \."\n?$/)
  assert.match(job('react'), /- name: Build the image\n        run: docker build --file Dockerfile\.frontend \.\n?$/)
  assert.match(job('react-web'), /- name: Build the image\n        run: docker build --file Dockerfile \.\n?$/)
  assert.doesNotMatch(job('web-e2e-e2e'), /docker build/)
  assert.doesNotMatch(workflow, /--push|docker push/)
})

test('a react root generating its API client compares it with the commit after the check, regenerating it first only under a check the project names', () => {
  // Given a react root at web/ generating its client under the pack's check, and the same root under a check of its own
  const web = {
    'web/package.json': JSON.stringify({ name: 'acme-web', scripts: { 'generate:api': 'openapi-ts' }, dependencies: { react: '^19.0.0' } }),
    'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'web/openapi-ts.config.ts': 'export default { input: "../api/openapi.json" }\n',
  }
  const named = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['web'], check: [['pnpm', 'run', 'ci:acme']] } } })\n"
  const [packs, own] = [fixtureRepo(web), fixtureRepo({ ...web, '.claude/skrymer-ai.config.mjs': named })]

  // When each is planned
  const [underPack, underOwn] = [packs, own].map((repo) => changeTo(planOf(repo), WORKFLOW).after)

  // Then both compare the client with the commit, and only the project's check is followed by the regeneration
  for (const workflow of [underPack, underOwn]) assert.match(workflow, /- name: Fail when the committed API client differs from the generated\n/)
  assert.doesNotMatch(underPack, /Regenerate the API client/)
  assert.match(underOwn, /- name: Regenerate the API client from the OpenAPI document\n {8}run: pnpm generate:api\n/)
})

test('a react root’s job installs pnpm and Node through mise, caches pnpm’s store on the root’s lockfile, and a stack’s check replaces the pack’s', () => {
  // Given a react root at web/ with a pinned pnpm, an .nvmrc and a lockfile, and a check of its own
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['web'], check: [['pnpm', 'run', 'ci:acme']] } } })\n"
  const repo = fixtureRepo({
    'web/package.json': JSON.stringify({ name: 'acme-web', packageManager: 'pnpm@10.4.1', dependencies: { react: '^19.0.0' } }),
    'web/.nvmrc': '24\n',
    'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    '.claude/skrymer-ai.config.mjs': config,
  })

  // When the planner plans
  const workflow = unpinned(changeTo(planOf(repo), WORKFLOW).after)

  // Then the job installs only Node and pnpm, from the mise config mise resolves in web, restores pnpm's store keyed on web's lockfile, installs, runs the stack's own check, and builds the image
  assert.ok(
    workflow.endsWith(`    steps:
      - uses: actions/checkout@<pin>
        with:
          persist-credentials: false
      - uses: jdx/mise-action@<pin>
        with:
          install_args: node pnpm
          working_directory: web
      - id: store
        run: "dir=$(pnpm store path --silent)\\necho \\"dir=$dir\\" >> \\"$GITHUB_OUTPUT\\""
      - uses: actions/cache@<pin>
        with:
          path: "\${{ steps.store.outputs.dir }}"
          key: "\${{ runner.os }}-pnpm-\${{ hashFiles('web/pnpm-lock.yaml') }}"
      - run: pnpm install --frozen-lockfile
      - run: pnpm run ci:acme
      - name: Build the image
        run: docker build --file Dockerfile .
  # skrymer-ai:end
`),
    workflow
  )
})

test('a react package inside a pnpm workspace caches pnpm’s store against the workspace’s lockfile', () => {
  // Given a react root at apps/web/ without a pin, in a workspace whose top pins pnpm and holds the lockfile
  const repo = fixtureRepo({
    'package.json': JSON.stringify({ private: true, packageManager: 'pnpm@10.4.1' }),
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'apps/web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
  })

  // When the planner plans
  const workflow = unpinned(changeTo(planOf(repo), WORKFLOW).after)

  // Then the cache is keyed on the workspace's lockfile, and pnpm installs where the workspace is
  assert.match(workflow, /\n {10}key: "\$\{\{ runner\.os \}\}-pnpm-\$\{\{ hashFiles\('pnpm-lock\.yaml'\) \}\}"\n {6}- run: pnpm install --frozen-lockfile\n {6}- run: pnpm lint\n/)
})

test('a project keeping its own mise config installs its tools through mise in CI, and setup writes no mise.toml beside it', () => {
  // Given a Spring Boot root, and a .tool-versions at the top pinning its JDK
  const repo = fixtureRepo({ 'build.gradle.kts': `${SPRING_BUILD}\nkotlin { jvmToolchain(21) }\n`, '.tool-versions': 'java temurin-21\n' })

  // When the planner plans
  const plan = planOf(repo)

  // Then the job at the top installs the JDK through mise, with no working directory to name, in place of setup-java, and no mise.toml is planned
  const workflow = unpinned(changeTo(plan, WORKFLOW).after)
  assert.match(workflow, /\n {6}- uses: jdx\/mise-action@<pin>\n {8}with:\n {10}install_args: java\n {6}- uses: gradle\/actions\/setup-gradle@<pin>\n/)
  assert.doesNotMatch(workflow, /setup-java/)
  assert.equal(plan.changes.find(({ path }) => path === 'mise.toml'), undefined)
})

test('the workflow is skipped with a message when the tracker is not GitHub', () => {
  // Given a Spring Boot repo whose config keeps its issues locally
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { 'kotlin-spring': { roots: ['.'] } }, tracker: { kind: 'local' } })\n"
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, '.claude/skrymer-ai.config.mjs': config })

  // When the planner plans, and prints the plan for a person
  const plan = planOf(repo)
  const { stdout } = runSetup(repo, 'plan')

  // Then no workflow is planned, and the skip is said in words
  assert.equal(changeTo(plan, WORKFLOW), undefined)
  const skip = `${WORKFLOW}: the workflow is GitHub Actions only, and tracker.kind is "local".`
  assert.deepEqual(plan.skipped, [skip])
  assert.match(stdout, new RegExp(`\nSkipped:\n- ${skip.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\n`))
})

test('the hook runs each staged root’s lint on its staged files, and nothing for a root with none staged', () => {
  // Given two react roots whose lint records the files it is given, adopted in a git repo
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['acme-web', 'globex-web'], lint: [['node', '../record.mjs', '{staged}']] } } })\n"
  const repo = gitRepo({
    'acme-web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'globex-web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'record.mjs': "import { appendFileSync } from 'node:fs'\nimport { basename } from 'node:path'\nappendFileSync('../lint.log', JSON.stringify([basename(process.cwd()), ...process.argv.slice(2)]) + '\\n')\n",
    '.claude/skrymer-ai.config.mjs': config,
  })
  adoptInGit(repo)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'adopt', '--no-verify')

  // When a commit stages two files in acme-web, one with a space in its name, and none in globex-web
  writeFileSync(join(repo, 'acme-web', 'cart.ts'), 'export const cart = []\n')
  mkdirSync(join(repo, 'acme-web', 'docs'))
  writeFileSync(join(repo, 'acme-web', 'docs', 'release notes.md'), '# Notes\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'cart')

  // Then the lint ran once, in acme-web, on its staged files relative to the root
  assert.equal(readFileSync(join(repo, 'lint.log'), 'utf8'), `${JSON.stringify(['acme-web', 'cart.ts', 'docs/release notes.md'])}\n`)
})

test('a lint that fails stops the commit', () => {
  // Given a Spring Boot root whose lint fails, adopted in a git repo
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { 'kotlin-spring': { roots: ['api'], lint: [['node', '-e', 'process.exit(3)']] } } })\n"
  const repo = gitRepo({ 'api/build.gradle.kts': SPRING_BUILD, '.claude/skrymer-ai.config.mjs': config })
  adoptInGit(repo)

  // When a commit stages a file in api
  git(repo, 'add', '-A')
  const commit = spawnSync('git', ['-c', 'user.email=dev@acme.test', '-c', 'user.name=dev', 'commit', '-qm', 'api'], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })

  // Then the commit fails and nothing is committed
  assert.notEqual(commit.status, 0)
  assert.equal(spawnSync('git', ['rev-parse', '--verify', '-q', 'HEAD'], { cwd: repo, env: { ...process.env, ...GIT_ENV } }).status, 1)
})

test('setup plans core.hooksPath and apply sets it, so the hook runs in this clone', () => {
  // Given a Spring Boot repo in git with no hooks path set
  const repo = gitRepo({ 'api/build.gradle.kts': SPRING_BUILD })

  // When it is planned, then applied
  const plan = JSON.parse(runInGit(repo, 'plan', '--json').stdout)
  const plain = runInGit(repo, 'plan').stdout
  const applied = runInGit(repo, 'apply')

  // Then the plan sets the hooks path, says so in words, and apply sets it
  assert.deepEqual(plan.git, [{ key: 'core.hooksPath', before: null, after: '.githooks' }])
  assert.match(plain, /\nGit config:\n- core\.hooksPath: unset → \.githooks\n/)
  assert.match(applied.stdout, /\nSet core\.hooksPath to \.githooks\.\n/)
  assert.equal(git(repo, 'config', '--local', 'core.hooksPath'), '.githooks')
  assert.equal(statSync(join(repo, HOOK)).mode & 0o111, 0o111)
})

test('check reports a drifted generated block and an unset hooks path, and a re-run keeps edits outside the markers', () => {
  // Given an adopted repo, its architecture chosen, whose hook gained a line of its own, lost a generated line, and whose hooks path was unset
  const repo = gitRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adoptInGit(repo)
  const generated = readFileSync(join(repo, HOOK), 'utf8')
  writeFileSync(join(repo, HOOK), `${generated.replace(/^ {2}echo .*\n/m, '')}npm run acme-secrets-scan\n`)
  git(repo, 'config', '--local', '--unset', 'core.hooksPath')

  // When it is checked, then set up again
  const checked = runInGit(repo, 'check')
  runInGit(repo, 'apply')

  // Then both drifts are reported, and the re-run restores the block and the path and keeps the project's line
  assert.equal(checked.status, 1)
  assert.deepEqual(checked.stdout.trimEnd().split('\n').slice(1), [
    `- ${HOOK}: setup would update it.`,
    '- core.hooksPath: setup would set it to .githooks; it is unset.',
  ])
  assert.equal(readFileSync(join(repo, HOOK), 'utf8'), `${generated}npm run acme-secrets-scan\n`)
  assert.equal(git(repo, 'config', '--local', 'core.hooksPath'), '.githooks')
  assert.equal(runInGit(repo, 'check').status, 0)
})

test('a repo on husky keeps its hooks path, and setup prints the line to add to its pre-commit hook', () => {
  // Given a Spring Boot repo, its architecture chosen, whose husky pre-commit runs lint-staged, with husky's hooks path set
  const repo = gitRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN, '.husky/pre-commit': 'npx lint-staged\n' })
  git(repo, 'config', '--local', 'core.hooksPath', '.husky/_')

  // When it is planned, adopted and checked, then checked again once the line is added
  const plan = JSON.parse(runInGit(repo, 'plan', '--json').stdout)
  adoptInGit(repo)
  const before = runInGit(repo, 'check')
  writeFileSync(join(repo, '.husky', 'pre-commit'), 'npx lint-staged\nsh .githooks/pre-commit\n')
  const after = runInGit(repo, 'check')

  // Then the hooks path and husky's hook are left, the line is printed, and check reports it until it is there
  assert.deepEqual(plan.git, [])
  assert.deepEqual(plan.hand, [{ path: '.husky/pre-commit', todo: 'add the line that runs the skrymer-ai hook: sh .githooks/pre-commit' }])
  assert.equal(changeTo(plan, '.husky/pre-commit'), undefined)
  assert.equal(git(repo, 'config', '--local', 'core.hooksPath'), '.husky/_')
  assert.deepEqual(before.stdout.trimEnd().split('\n').slice(1), ['- .husky/pre-commit: add the line that runs the skrymer-ai hook: sh .githooks/pre-commit'])
  assert.deepEqual(after, { status: 0, stdout: 'skrymer-ai: no drift.\n', stderr: '', out: 'skrymer-ai: no drift.\n' })
})

test('a repo with its own hooks path keeps it, and setup prints the line to add to that path’s pre-commit hook', () => {
  // Given a Spring Boot repo whose hooks live in tools/hooks
  const repo = gitRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  git(repo, 'config', '--local', 'core.hooksPath', 'tools/hooks')

  // When it is planned
  const plan = JSON.parse(runInGit(repo, 'plan', '--json').stdout)

  // Then the hooks path is left and the line names that path's hook
  assert.deepEqual(plan.git, [])
  assert.deepEqual(plan.hand, [{ path: 'tools/hooks/pre-commit', todo: 'add the line that runs the skrymer-ai hook: sh .githooks/pre-commit' }])
})

test('a workflow of the project’s own at the same path, without markers, is left and named as a step by hand', () => {
  // Given a Spring Boot repo whose skrymer-ai workflow was written by hand, without markers
  const theirs = 'name: skrymer-ai\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ./gradlew build\n'
  const repo = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, [WORKFLOW]: theirs })

  // When the planner plans
  const plan = planOf(repo)

  // Then the workflow is not changed, and the step by hand says how to let setup own its jobs
  assert.equal(changeTo(plan, WORKFLOW), undefined)
  assert.deepEqual(plan.hand, [
    {
      path: WORKFLOW,
      todo: 'put the skrymer-ai jobs between "# skrymer-ai:start" and "# skrymer-ai:end" lines under jobs:, or delete the file, then run setup again.',
    },
  ])
})

const REACT_APP = JSON.stringify({ dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' } })
const STRYKER_VITEST = `${JSON.stringify({ testRunner: 'vitest', plugins: ['@stryker-mutator/vitest-runner'] })}\n`
const READY_APP = JSON.stringify({ scripts: { build: 'vite build', test: 'vitest run' }, dependencies: { react: '^19.0.0' } })
const SKILLS = ['npx', '-y', 'skills@1.10.1']
const SHADCN_INSTALL = { source: 'shadcn/ui', skill: 'shadcn', command: [...SKILLS, 'add', 'shadcn/ui', '--skill', 'shadcn', '-a', 'claude-code', '-y'] }
const SHADCN_RESTORE = { source: 'shadcn/ui', skill: 'shadcn', command: [...SKILLS, 'install', '-a', 'claude-code'] }
const SHADCN_APP = { 'web/package.json': REACT_APP, 'web/components.json': '{}\n' }
const SHADCN_LOCK = `${JSON.stringify({ version: 2, skills: { shadcn: { source: 'shadcn/ui', sourceType: 'github' } } })}\n`

/**
 * A stand-in for the skills CLI: it logs its arguments to [log] and installs under
 * `.claude/skills/` the `--skill` that `add` names, or each skill the lock lists on `install`.
 * It fails without installing when [fail] is set, and never returns when [hang] is.
 */
function fakeSkillsCli(log, { fail = false, hang = false } = {}) {
  const cli = join(tempDir('skills-cli-'), 'skills.mjs')
  writeFileSync(
    cli,
    `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n')
if (${hang}) setInterval(() => {}, 1000)
else if (${fail}) { process.stderr.write('network down\\n'); process.exit(1) }
else {
  const skills = args[0] === 'add' ? [args[args.indexOf('--skill') + 1]] : Object.keys(JSON.parse(readFileSync('skills-lock.json', 'utf8')).skills)
  for (const skill of skills) {
    mkdirSync('.claude/skills/' + skill, { recursive: true })
    writeFileSync('.claude/skills/' + skill + '/SKILL.md', '# ' + skill + '\\n')
  }
}
`
  )
  return `node ${cli}`
}

/** Runs the planner in [repo] with [args] and the extra environment [env]. */
function runSetupWith(repo, env, ...args) {
  const result = spawnSync('node', [SETUP, ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: WITH_TOOLS, ...env } })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** A project config listing the react [roots], with [extra] config text after the stacks. */
const reactConfig = (roots, extra = '') =>
  `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ${JSON.stringify(roots)} } }${extra} })\n`

test('a react root on shadcn plans the install of shadcn’s skill from upstream, and one without components.json does not', () => {
  // Given a React app with a components.json, and another without one
  const shadcn = fixtureRepo(SHADCN_APP)
  const plain = fixtureRepo({ 'web/package.json': REACT_APP })

  // When the planner plans each
  const plans = [planOf(shadcn), planOf(plain)]

  // Then only the shadcn app plans the skill's install, through the skills CLI at its pinned version
  assert.deepEqual(plans.map((plan) => plan.installs), [[SHADCN_INSTALL], []])
})

test('applying the plan installs the upstream skill in the project root, and a second plan has none', () => {
  // Given a React app on shadcn, and a skills CLI that logs what it is asked
  const repo = fixtureRepo(SHADCN_APP)
  const log = join(tempDir('skills-log-'), 'calls.log')

  // When the plan is applied
  const applied = runSetupWith(repo, { SKRYMER_AI_SKILLS_CLI: fakeSkillsCli(log) }, 'apply')

  // Then the CLI is asked once for shadcn's skill, apply says so, and nothing is left to install
  assert.equal(applied.status, 0, applied.stderr)
  assert.equal(readFileSync(log, 'utf8'), 'add shadcn/ui --skill shadcn -a claude-code -y\n')
  assert.match(applied.stdout, /^Installed the shadcn skill from shadcn\/ui\.$/m)
  assert.deepEqual(planOf(repo).installs, [])
})

test('a skill the lock already lists is restored from the lock, not added again at the latest', () => {
  // Given a fresh clone of a shadcn app whose skills-lock.json lists the skill but whose skill folder is absent
  const repo = fixtureRepo({ ...SHADCN_APP, 'skills-lock.json': SHADCN_LOCK })
  const log = join(tempDir('skills-log-'), 'calls.log')

  // When the planner plans, and the plan is applied
  const planned = planOf(repo).installs
  runSetupWith(repo, { SKRYMER_AI_SKILLS_CLI: fakeSkillsCli(log) }, 'apply')

  // Then the plan and apply restore from the lock, leaving it as committed
  assert.deepEqual(planned, [SHADCN_RESTORE])
  assert.equal(readFileSync(log, 'utf8'), 'install -a claude-code\n')
  assert.equal(readFileSync(join(repo, 'skills-lock.json'), 'utf8'), SHADCN_LOCK)
})

test('an install that fails is handed to the user as a line to run with the ! prefix', () => {
  // Given a React app on shadcn, and a skills CLI that cannot reach the network
  const repo = fixtureRepo(SHADCN_APP)
  const log = join(tempDir('skills-log-'), 'calls.log')

  // When the plan is applied
  const cli = fakeSkillsCli(log, { fail: true })
  const applied = runSetupWith(repo, { SKRYMER_AI_SKILLS_CLI: cli }, 'apply')

  // Then apply names the failure and the line it ran, for the user, and the install is still planned
  assert.ok(applied.stdout.split('\n').includes(`Could not install the shadcn skill from shadcn/ui (network down). Give the user this line to run: ! ${cli} add shadcn/ui --skill shadcn -a claude-code -y`), applied.stdout)
  assert.deepEqual(planOf(repo).installs, [SHADCN_INSTALL])
})

test('an install that hangs is stopped at its timeout and reported', () => {
  // Given a React app on shadcn, and a skills CLI that never returns
  const repo = fixtureRepo(SHADCN_APP)
  const log = join(tempDir('skills-log-'), 'calls.log')

  // When the plan is applied with a short install timeout
  const applied = runSetupWith(repo, { SKRYMER_AI_SKILLS_CLI: fakeSkillsCli(log, { hang: true }), SKRYMER_AI_SKILLS_TIMEOUT_MS: '300' }, 'apply')

  // Then apply returns and says the install timed out
  assert.equal(applied.status, 0, applied.stderr)
  assert.match(applied.stdout, /^Could not install the shadcn skill from shadcn\/ui \(timed out after 300 ms\)\./m)
})

test('the plan shows the command apply runs: the override when one is set, and the default for a blank one', () => {
  // Given a React app on shadcn
  const repo = fixtureRepo(SHADCN_APP)

  // When it is planned with a skills CLI override, and with a blank one
  const [overridden, blank] = ['node /opt/skills.mjs', '  '].map((cli) => JSON.parse(runSetupWith(repo, { SKRYMER_AI_SKILLS_CLI: cli }, 'plan', '--json').stdout).installs)

  // Then the override's command is shown, and a blank override falls back to the pinned default
  assert.deepEqual(overridden, [{ ...SHADCN_INSTALL, command: ['node', '/opt/skills.mjs', ...SHADCN_INSTALL.command.slice(3)] }])
  assert.deepEqual(blank, [SHADCN_INSTALL])
})

test('installs follow the roots the project config lists, and a config can opt out of a skill', () => {
  // Given a shadcn app the config leaves out of its react roots, and one whose config opts out of the shadcn skill
  const unlisted = fixtureRepo({ ...SHADCN_APP, 'app/package.json': REACT_APP, '.claude/skrymer-ai.config.mjs': reactConfig(['app']) })
  const optedOut = fixtureRepo({ ...SHADCN_APP, '.claude/skrymer-ai.config.mjs': reactConfig(['web'], ', upstreamSkills: { shadcn: false }') })

  // When the planner plans each, and the opted-out one is checked
  const plans = [planOf(unlisted), planOf(optedOut)]
  const checked = runSetup(optedOut, 'check')

  // Then neither plans the install, and the opt-out is no drift
  assert.deepEqual(plans.map((plan) => plan.installs), [[], []])
  assert.doesNotMatch(checked.stdout, /\.claude\/skills\/shadcn/)
})

test('the plan reads the pending install, and check counts it as drift', () => {
  // Given a React app on shadcn without the skill
  const repo = fixtureRepo(SHADCN_APP)

  // When the plan is printed for a person, and the project is checked
  const { stdout } = runSetup(repo, 'plan')
  const checked = runSetup(repo, 'check')

  // Then the plan names the install and its command, and check reports it as drift
  assert.match(stdout, /\nSkills to install:\n- shadcn from shadcn\/ui: npx -y skills@1\.10\.1 add shadcn\/ui --skill shadcn -a claude-code -y\n/)
  assert.equal(checked.status, 1)
  assert.match(checked.stdout, /^- \.claude\/skills\/shadcn: setup would install the shadcn skill from shadcn\/ui\.$/m)
})

test('a react root brings web-e2e: its settings enable the pack, and a web app without Playwright is a step by hand and drift', () => {
  // Given a React app with a test script and Stryker's config, and no Playwright config anywhere
  const repo = fixtureRepo({ 'web/package.json': READY_APP, 'web/stryker.config.json': STRYKER_VITEST })

  // When it is planned and checked
  const plan = planOf(repo)
  const checked = runSetup(repo, 'check')

  // Then web-e2e is enabled beside react, and the missing Playwright config is named by hand and as drift
  assert.equal(JSON.parse(changeTo(plan, '.claude/settings.json').after).enabledPlugins['web-e2e@skrymer-ai'], true)
  assert.deepEqual(plan.hand, [{ path: 'web/playwright.config.ts', todo: PLAYWRIGHT_TODO }])
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.split('\n').includes(`- web/playwright.config.ts: ${PLAYWRIGHT_TODO}`), checked.stdout)
})

test('a react root with no test script or no Stryker config is a step by hand and drift, and one with both is neither', () => {
  // Given a React app with neither, and one with a test script and Stryker's config, each with Playwright
  const repo = fixtureRepo({
    'bare/package.json': REACT_APP,
    'bare/playwright.config.ts': 'export default {}\n',
    'ready/package.json': READY_APP,
    'ready/stryker.config.json': STRYKER_VITEST,
    'ready/playwright.config.ts': 'export default {}\n',
  })

  // When it is planned and checked
  const plan = planOf(repo)
  const checked = runSetup(repo, 'check')

  // Then only the bare app's test script and Stryker config are named, by hand and as drift
  assert.deepEqual(plan.hand, [
    { path: 'bare/package.json', todo: TEST_SCRIPT_TODO },
    { path: 'bare/stryker.config.json', todo: STRYKER_TODO },
  ])
  assert.equal(checked.status, 1)
  for (const line of [`- bare/package.json: ${TEST_SCRIPT_TODO}`, `- bare/stryker.config.json: ${STRYKER_TODO}`]) assert.ok(checked.stdout.split('\n').includes(line), checked.stdout)
})

test('a react root beside a backend whose pack commits an OpenAPI document is asked to generate its client from that document, and one beside no document is not', () => {
  // Given a Spring backend at api/ that has committed its document, a React app at web/ generating no client, and one at lone/ in a project with no document
  const web = { 'web/package.json': READY_APP, 'web/stryker.config.json': STRYKER_VITEST, 'web/playwright.config.ts': '' }
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/openapi.json': '{}\n', ...web })
  const lone = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...web })

  // When each is planned
  const [beside, alone] = [repo, lone].map((dir) => planOf(dir).hand.filter(({ path }) => path.startsWith('web/')))

  // Then the first is asked for Hey API's config, reading the backend's document from the frontend's root, and the second for nothing
  assert.deepEqual(beside.map(({ path }) => path), ['web/openapi-ts.config.ts'])
  assert.match(beside[0].todo, /\.\.\/api\/openapi\.json/)
  assert.deepEqual(alone, [])
})

test('a pack\'s steps by hand see the walk-through\'s dev command of the root and the ports the other roots\' dev servers listen on', () => {
  // Given a site with a strict Vite whose walk-through runs the plain dev script, a SPA whose Vite moved to 24500 beside a shell and a backend still on 5173, and a copy where all name 24500 and the walk lets Vite move
  const project = (port, run) => ({
    '.claude/skrymer-ai.config.mjs': `export default { stacks: { react: { roots: ['frontend', 'site'] }, 'web-e2e': { roots: ['site'], verify: { dev: { run: ${JSON.stringify(run)}, ready: /Local:\\s+(http\\S+)/ } } }, desktop: { roots: ['desktop'] } } }\n`,
    'frontend/package.json': JSON.stringify({ name: 'shop', scripts: { dev: 'vite' }, dependencies: { react: '^19.0.0' } }),
    'frontend/vite.config.ts': 'export default { server: { port: 24500, strictPort: true } }\n',
    'site/package.json': JSON.stringify({ name: 'shop-site', scripts: { dev: 'vite' }, dependencies: { react: '^19.0.0' } }),
    'site/vite.config.ts': 'export default { server: { port: 24600, strictPort: true } }\n',
    'desktop/package.json': '{"name":"shop-desktop"}',
    'desktop/src/main/settings.ts': `const devUrl = env.DESKTOP_DEV_URL ?? "http://localhost:${port}"\n`,
    'backend/src/main/resources/config/application-dev.properties': `app.local-api.allowed-origins=app://app,http://localhost:${port}\n`,
  })
  const behind = fixtureRepo(project(5173, ['pnpm', 'dev']))
  const agreeing = fixtureRepo(project(24500, ['pnpm', 'dev', '--strictPort', 'false']))

  // When each is planned
  const [left, none] = [behind, agreeing].map((dir) => planOf(dir).hand.filter(({ todo }) => /24500|strictPort/.test(todo)).map(({ path }) => path))

  // Then the config, the shell and the backend are named in the first, each by its path from the project, and nothing in the second
  assert.deepEqual(left.sort(), ['.claude/skrymer-ai.config.mjs', 'backend/src/main/resources/config/application-dev.properties', 'desktop/src/main/settings.ts'])
  assert.deepEqual(none, [])
})

test('any config file name Stryker looks for counts as the root\'s Stryker config', () => {
  // Given React apps with Stryker's config under each name it reads, and one under a name it doesn't
  const names = ['stryker.conf.json', '.stryker.conf.mjs', 'stryker.config.cjs', '.stryker.config.js']
  const repo = fixtureRepo({
    ...Object.fromEntries(names.flatMap((name, i) => [[`app${i}/package.json`, READY_APP], [`app${i}/${name}`, name.endsWith('json') ? STRYKER_VITEST : "export default { testRunner: 'vitest' }\n"], [`app${i}/playwright.config.ts`, '']])),
    'other/package.json': READY_APP,
    'other/stryker.yaml': '',
    'other/playwright.config.ts': '',
  })

  // When it is planned
  const { hand } = planOf(repo)

  // Then only the app with an unread name is missing one
  assert.deepEqual(hand, [{ path: 'other/stryker.config.json', todo: STRYKER_TODO }])
})

test('a test script that is npm\'s failing placeholder and a Stryker config without the Vitest runner are each named, and a package.json that doesn\'t parse stops the run', () => {
  // Given a root on npm init's test script and one whose Stryker config runs the command runner, then a root whose package.json doesn't parse
  const placeholder = JSON.stringify({ scripts: { build: 'vite build', test: 'echo "Error: no test specified" && exit 1' }, dependencies: { react: '^19.0.0' } })
  const repo = fixtureRepo({
    'npm/package.json': placeholder,
    'npm/stryker.config.json': STRYKER_VITEST,
    'command/package.json': READY_APP,
    'command/.stryker.conf.mjs': "export default { testRunner: 'command' }\n",
    ...Object.fromEntries(['npm', 'command'].map((root) => [`${root}/playwright.config.ts`, ''])),
  })
  const broken = fixtureRepo({ 'web/package.json': '{ "dependencies": { "react": "^19.0.0" }, }', 'web/playwright.config.ts': '' })

  // When each is planned
  const { hand } = planOf(repo)
  const stopped = runSetup(broken, 'plan', '--json')

  // Then each is a step by hand at the file to fix, and the unparseable package.json stops the run, named
  const at = (path) => hand.filter((step) => step.path === path).map(({ todo }) => todo)
  assert.deepEqual(at('npm/package.json'), [TEST_SCRIPT_TODO])
  assert.match(at('command/.stryker.conf.mjs')[0], /^doesn't set testRunner "vitest"/)
  assert.equal(stopped.status, 1)
  assert.match(stopped.stderr, /web\/package\.json is not valid JSON/)
})

test('a project whose own check runs no test script, or whose sign-off runs no mutation gate, or whose Stryker command names its config, is asked for neither', () => {
  // Given React roots with neither a test script nor a Stryker config, each with Playwright, under configs that make each step moot
  const bare = { 'web/package.json': REACT_APP, 'web/playwright.config.ts': '' }
  const configs = {
    ownCheck: "{ stacks: { react: { roots: ['web'], check: [['pnpm', 'exec', 'vitest', 'run']] } }, signOff: { gates: ['simplify'] } }",
    ownStryker: "{ stacks: { react: { roots: ['web'], check: [['pnpm', 'build']], mutation: { run: ['pnpm', 'exec', 'stryker', 'run', 'config/stryker.json', '--mutate', '{targets}'] } } } }",
  }
  const repos = Object.values(configs).map((config) => fixtureRepo({ ...bare, '.claude/skrymer-ai.config.mjs': `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig(${config})\n` }))

  // When each is planned
  const hands = repos.map((repo) => planOf(repo).hand.filter(({ path }) => /package\.json|stryker/.test(path)))

  // Then neither step is asked for
  assert.deepEqual(hands, [[], []])
})

test('a react app with Playwright, in its root or in an e2e package beside it, needs nothing by hand', () => {
  // Given a React app with its own Playwright config, and one whose e2e specs live in a package beside it
  const ready = { 'web/package.json': READY_APP, 'web/stryker.config.json': STRYKER_VITEST }
  const own = fixtureRepo({ ...ready, 'web/playwright.config.ts': 'export default {}\n' })
  const beside = fixtureRepo({ ...ready, 'e2e/playwright.config.ts': 'export default {}\n' })

  // When each is planned
  const plans = [planOf(own), planOf(beside)]

  // Then web-e2e has a root in each, and neither has a step by hand
  assert.deepEqual(plans.map((plan) => plan.stacks.find(({ pack }) => pack === 'web-e2e')?.roots), [['web'], ['e2e']])
  assert.deepEqual(plans.map((plan) => plan.hand), [[], []])
})

test('a project in a folder of its repo gets its hook and workflow where git and GitHub read them, and the hook runs', () => {
  // Given a repo whose project sits in apps/billing, with a Spring Boot root whose lint fails
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { 'kotlin-spring': { roots: ['api'], lint: [['node', '-e', 'process.exit(3)']] } } })\n"
  const repo = gitRepo({ 'apps/billing/api/build.gradle.kts': SPRING_BUILD, 'apps/billing/.claude/skrymer-ai.config.mjs': config, 'README.md': 'Mono\n' })
  const project = join(repo, 'apps', 'billing')

  // When setup plans and applies in the project, and a commit stages a file in its root
  const plan = JSON.parse(runInGit(project, 'plan', '--json').stdout)
  adoptInGit(project)
  git(repo, 'add', '-A')
  const commit = spawnSync('git', ['-c', 'user.email=dev@acme.test', '-c', 'user.name=dev', 'commit', '-qm', 'api'], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })

  // Then the hook and workflow sit at the repo's top, name the root from there, and the hook stops the commit
  assert.deepEqual(plan.changes.map(({ path }) => path).filter((path) => /^(?:\.\.\/)+\.git/.test(path)), ['../../.githooks/pre-commit', '../../.github/workflows/skrymer-ai-apps__billing.yml', '../../.github/skrymer-ai-branch-check'])
  assert.match(readFileSync(join(repo, '.github/workflows/skrymer-ai-apps__billing.yml'), 'utf8'), /^ {8}working-directory: apps\/billing\n {4}steps:\n[^]*?< \.\.\/\.\.\/\.github\/skrymer-ai-branch-check$/m)
  const hook = readFileSync(join(repo, '.githooks/pre-commit'), 'utf8')
  assert.match(hook, /^# skrymer-ai:start apps\/billing$/m)
  assert.match(hook, /^if ! git diff --cached --quiet --diff-filter=ACMR -- apps\/billing\/api; then$/m)
  assert.match(hook, /^ {2}\(cd apps\/billing\/api && node -e 'process\.exit\(3\)'\) \|\| exit 1$/m)
  const workflow = readFileSync(join(repo, '.github/workflows/skrymer-ai-apps__billing.yml'), 'utf8')
  assert.match(workflow, /^ {8}working-directory: apps\/billing\/api$/m)
  assert.match(workflow, /^ {2}pull_request:\n {4}paths: \["apps\/billing\/\*\*", \.github\/workflows\/skrymer-ai-apps__billing\.yml\]$/m)
  assert.equal(git(repo, 'config', '--local', 'core.hooksPath'), '.githooks')
  assert.notEqual(commit.status, 0, commit.stderr)
})

test('in a project in a folder of its repo, a hook or workflow left in that folder is reported', () => {
  // Given a project in apps/billing that an older setup gave a hook and workflow inside its folder
  const repo = gitRepo({
    'apps/billing/api/build.gradle.kts': SPRING_BUILD,
    'apps/billing/.githooks/pre-commit': '#!/bin/sh\n# skrymer-ai:start\n# skrymer-ai:end\n',
    'apps/billing/.github/workflows/skrymer-ai.yml': 'name: skrymer-ai\n',
  })

  // When setup plans in the project
  const plan = JSON.parse(runInGit(join(repo, 'apps', 'billing'), 'plan', '--json').stdout)

  // Then both are named as never run, to delete
  const hand = plan.hand.map(({ path, todo }) => `${path}: ${todo}`)
  assert.ok(hand.some((line) => /^\.githooks\/pre-commit: git never runs a hook here/.test(line)), hand.join('\n'))
  assert.ok(hand.some((line) => /^\.github\/workflows\/skrymer-ai\.yml: GitHub never runs a workflow here/.test(line)), hand.join('\n'))
})

test('in a project in a folder of its repo, the CI job installs from the repo top’s mise config and keys its cache on the lockfile there', () => {
  // Given a pnpm workspace whose lockfile, pin and .nvmrc sit at the repo's top, with a react project in apps/shop
  const repo = gitRepo({
    'package.json': JSON.stringify({ packageManager: 'pnpm@10.0.0' }),
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    '.nvmrc': '22\n',
    'apps/shop/web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
  })

  // When setup plans in the project
  const plan = JSON.parse(runInGit(join(repo, 'apps', 'shop'), 'plan', '--json').stdout)

  // Then the job installs the tools through mise, from the repo top's mise.toml holding that Node, and keys its cache on the lockfile named from the top
  const workflow = plan.changes.find(({ path }) => path.endsWith('skrymer-ai-apps__shop.yml')).after
  assert.match(workflow, /- uses: jdx\/mise-action@/)
  assert.match(plan.changes.find(({ path }) => path === join('..', '..', 'mise.toml')).after, /^node = "22"$/m)
  assert.match(workflow, /hashFiles\('pnpm-lock\.yaml'\)/)
  assert.match(workflow, /working-directory: apps\/shop\/web/)
})

test('a web-e2e root gets a CI job that installs the browsers, runs the Playwright suite and keeps the report when it fails', () => {
  // Given a React app whose Playwright config sits in its root
  const repo = gitRepo({
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' }, devDependencies: { '@playwright/test': '^1.50.0' } }),
    'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'web/playwright.config.ts': 'export default {}\n',
  })

  // When setup plans
  const workflow = changeTo(JSON.parse(runInGit(repo, 'plan', '--json').stdout), WORKFLOW).after

  // Then the web-e2e job installs the browsers, runs the suite, and uploads the report on failure
  const job = workflow.slice(workflow.indexOf('  web-e2e-web:'))
  assert.match(job, /^ {6}- run: pnpm exec playwright install --with-deps$/m)
  assert.match(job, /^ {6}- run: pnpm exec playwright test$/m)
  assert.match(job, /^ {6}- uses: actions\/upload-artifact@[0-9a-f]{40} # v[\d.]+\n {8}if: failure\(\)\n {8}with:\n {10}name: "playwright-report-\$\{\{ github\.job \}\}"\n {10}path: "web\/playwright-report\\nweb\/test-results"$/m)
  assert.match(job, /^ {6}- uses: actions\/cache@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}path: "~\/\.cache\/ms-playwright"$/m)
  assert.ok(job.indexOf('playwright install') < job.indexOf('playwright test') && job.indexOf('playwright test') < job.indexOf('upload-artifact'), job)
})

test('a web-e2e root on npm runs Playwright through npm, and one with no package.json installs where one is', () => {
  // Given an npm React app with its Playwright config in its root, and a pnpm workspace whose e2e folder holds only a config
  const npmRepo = gitRepo({
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/package-lock.json': '{}\n',
    'web/playwright.config.ts': 'export default {}\n',
  })
  const workspace = gitRepo({
    'package.json': JSON.stringify({ devDependencies: { '@playwright/test': '^1.50.0' } }),
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'e2e/playwright.config.ts': 'export default {}\n',
  })

  // When setup plans each
  const [npmJob, workspaceJob] = [npmRepo, workspace].map((repo) => {
    const workflow = changeTo(JSON.parse(runInGit(repo, 'plan', '--json').stdout), WORKFLOW).after
    return workflow.slice(workflow.indexOf('  web-e2e-'))
  })

  // Then npm runs Playwright with exec --no, and the workspace installs at its top
  assert.match(npmJob, /^ {6}- run: npm exec --no -- playwright install --with-deps$/m)
  assert.match(npmJob, /^ {6}- run: npm exec --no -- playwright test$/m)
  assert.match(workspaceJob, /^ {6}- run: pnpm install --frozen-lockfile\n {8}working-directory: "\."$/m)
})

/** A react root in a git repo whose lint fails on any file it's given that says BAD, adopted with setup. */
function lintedRepo() {
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['web'], lint: [['node', '../lint.mjs', '{staged}']] } } })\n"
  const repo = gitRepo({
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/cart.ts': 'export const cart = []\n',
    'lint.mjs': "import { readFileSync } from 'node:fs'\nfor (const file of process.argv.slice(2)) if (readFileSync(file, 'utf8').includes('BAD')) { console.error(`lint: ${file}`); process.exit(1) }\n",
    '.claude/skrymer-ai.config.mjs': config,
  })
  adoptInGit(repo)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'adopt', '--no-verify')
  return repo
}

const commitIn = (repo) => spawnSync('git', ['-c', 'user.email=dev@acme.test', '-c', 'user.name=dev', 'commit', '-qm', 'cart'], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } })

test('the hook lints what is staged: a staged error the work tree has fixed blocks the commit, and the work is left as it was', () => {
  // Given a staged change that says BAD, fixed in the work tree but not staged, beside an untracked file
  const repo = lintedRepo()
  writeFileSync(join(repo, 'web', 'cart.ts'), 'export const cart = [] // BAD\n')
  git(repo, 'add', 'web/cart.ts')
  writeFileSync(join(repo, 'web', 'cart.ts'), 'export const cart = [] // fixed\n')
  writeFileSync(join(repo, 'web', 'notes.ts'), 'export const notes = 1\n')

  // When it is committed
  const commit = commitIn(repo)

  // Then the commit is refused, and the staged, unstaged and untracked work are all as they were
  assert.notEqual(commit.status, 0, commit.stdout)
  assert.equal(git(repo, 'show', ':web/cart.ts'), 'export const cart = [] // BAD')
  assert.equal(readFileSync(join(repo, 'web', 'cart.ts'), 'utf8'), 'export const cart = [] // fixed\n')
  assert.equal(readFileSync(join(repo, 'web', 'notes.ts'), 'utf8'), 'export const notes = 1\n')
})

test('an unstaged error in a file whose staged content is clean does not block the commit, and stays unstaged', () => {
  // Given a clean staged change and a BAD edit on top of it, not staged
  const repo = lintedRepo()
  writeFileSync(join(repo, 'web', 'cart.ts'), 'export const cart = [1]\n')
  git(repo, 'add', 'web/cart.ts')
  writeFileSync(join(repo, 'web', 'cart.ts'), 'export const cart = [1] // BAD\n')

  // When it is committed
  const commit = commitIn(repo)

  // Then the clean content is committed and the BAD edit is still in the work tree, unstaged
  assert.equal(commit.status, 0, commit.stderr)
  assert.equal(git(repo, 'show', 'HEAD:web/cart.ts'), 'export const cart = [1]')
  assert.equal(readFileSync(join(repo, 'web', 'cart.ts'), 'utf8'), 'export const cart = [1] // BAD\n')
  assert.equal(git(repo, 'status', '--porcelain'), 'M web/cart.ts')
})

test('a merge committed beside an untracked file stays a merge, and the hook leaves no stash behind', () => {
  // Given a merge stopped before its commit, with unstaged work and an untracked file
  const repo = lintedRepo()
  git(repo, 'switch', '-qc', 'feature')
  writeFileSync(join(repo, 'web', 'cart.ts'), 'export const cart = [2]\n')
  git(repo, 'commit', '-qam', 'feature', '--no-verify')
  git(repo, 'switch', '-q', 'main')
  writeFileSync(join(repo, 'web', 'other.ts'), 'export const other = 1\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'other', '--no-verify')
  git(repo, 'merge', '-q', '--no-commit', 'feature')
  writeFileSync(join(repo, 'web', 'other.ts'), 'export const other = 2\n')
  writeFileSync(join(repo, 'notes.txt'), 'todo\n')

  // When the merge is committed
  const commit = commitIn(repo)

  // Then it is a merge commit, the work is as it was, and no stash is left
  assert.equal(commit.status, 0, commit.stderr)
  assert.equal(git(repo, 'rev-list', '--parents', '-n1', 'HEAD').split(' ').length, 3)
  assert.equal(readFileSync(join(repo, 'web', 'other.ts'), 'utf8'), 'export const other = 2\n')
  assert.equal(readFileSync(join(repo, 'notes.txt'), 'utf8'), 'todo\n')
  assert.equal(git(repo, 'stash', 'list'), '')
})

test('a lint that fixes and re-stages a file keeps its fix in the commit', () => {
  // Given a root whose lint rewrites "BAD" to "ok" and stages it, with unrelated unstaged work
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['web'], lint: [['node', '../fix.mjs', '{staged}']] } } })\n"
  const repo = gitRepo({
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/cart.ts': 'export const cart = []\n',
    'web/other.ts': 'export const other = 1\n',
    'fix.mjs': "import { readFileSync, writeFileSync } from 'node:fs'\nimport { execFileSync } from 'node:child_process'\nfor (const file of process.argv.slice(2)) { writeFileSync(file, readFileSync(file, 'utf8').replace('BAD', 'ok')); execFileSync('git', ['add', file]) }\n",
    '.claude/skrymer-ai.config.mjs': config,
  })
  adoptInGit(repo)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'adopt', '--no-verify')
  writeFileSync(join(repo, 'web', 'cart.ts'), 'export const cart = [] // BAD\n')
  git(repo, 'add', 'web/cart.ts')
  writeFileSync(join(repo, 'web', 'other.ts'), 'export const other = 2\n')

  // When it is committed
  const commit = commitIn(repo)

  // Then the fixed content is committed, and the unrelated work is still unstaged
  assert.equal(commit.status, 0, commit.stderr)
  assert.equal(git(repo, 'show', 'HEAD:web/cart.ts'), 'export const cart = [] // ok')
  assert.equal(readFileSync(join(repo, 'web', 'other.ts'), 'utf8'), 'export const other = 2\n')
})

test('an intent-to-add file keeps its content, and a lint that stages a fix to a file with unstaged edits stops the commit, keeping them', () => {
  // Given a lint that rewrites BAD to ok and stages it, a file added with intent to add, and an unstaged edit to the staged file
  const config = "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['web'], lint: [['node', '../fix.mjs', '{staged}']] } } })\n"
  const repo = gitRepo({
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/cart.ts': 'export const cart = []\n',
    'fix.mjs': "import { readFileSync, writeFileSync } from 'node:fs'\nimport { execFileSync } from 'node:child_process'\nfor (const file of process.argv.slice(2)) { writeFileSync(file, readFileSync(file, 'utf8').replace('BAD', 'ok')); execFileSync('git', ['add', file]) }\n",
    '.claude/skrymer-ai.config.mjs': config,
  })
  adoptInGit(repo)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'adopt', '--no-verify')
  writeFileSync(join(repo, 'web', 'notes.ts'), 'export const notes = 1\n')
  git(repo, 'add', '-N', 'web/notes.ts')
  writeFileSync(join(repo, 'web', 'cart.ts'), 'export const cart = [] // BAD\n')
  git(repo, 'add', 'web/cart.ts')
  writeFileSync(join(repo, 'web', 'cart.ts'), 'export const cart = [1] // BAD\n')

  // When it is committed
  const commit = commitIn(repo)

  // Then the commit stops, naming a patch in the git dir that holds the unstaged edit, and the new file is whole
  assert.notEqual(commit.status, 0)
  const patch = commit.stderr.match(/They are in (\S+\.patch):/)?.[1]
  assert.ok(patch && patch.includes('skrymer-ai/unstaged-'), commit.stderr)
  assert.match(readFileSync(join(repo, patch), 'utf8'), /^\+export const cart = \[1\] \/\/ BAD$/m)
  assert.equal(readFileSync(join(repo, 'web', 'notes.ts'), 'utf8'), 'export const notes = 1\n')
})

test('a root on lint-staged runs it without setting work aside first', () => {
  // Given a React root that configures lint-staged
  const repo = gitRepo({ 'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' }, 'lint-staged': { '*.ts': 'eslint' } }) })

  // When setup plans
  const hook = changeTo(JSON.parse(runInGit(repo, 'plan', '--json').stdout), HOOK).after

  // Then the root's block runs lint-staged with no aside
  const block = hook.slice(hook.indexOf('if ! git diff --cached'))
  assert.match(block, /lint-staged/)
  assert.doesNotMatch(block, /^ {2}skrymer_aside$/m)
})

test('the generated workflow reads only, keeps no credentials, times out, cancels superseded runs and pins every action to a commit', () => {
  // Given a repo with a Spring Boot root and a React app with Playwright
  const repo = gitRepo({
    'api/build.gradle.kts': SPRING_BUILD,
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'web/playwright.config.ts': 'export default {}\n',
  })

  // When setup plans
  const workflow = changeTo(JSON.parse(runInGit(repo, 'plan', '--json').stdout), WORKFLOW).after

  // Then the token reads only, runs time out and cancel when superseded, checkout keeps no credentials, and every action is pinned
  assert.match(workflow, /^permissions:\n {2}contents: read$/m)
  assert.match(workflow, /^concurrency:\n {2}group: "\$\{\{ github\.workflow_ref \}\}-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.sha \}\}"\n {2}cancel-in-progress: true$/m)
  const jobs = workflow.slice(workflow.indexOf('jobs:')).match(/^ {2}[\w-]+:$/gm)
  assert.equal(workflow.match(/^ {4}timeout-minutes: (?:30|5)$/gm)?.length, jobs.length)
  assert.equal(workflow.match(/^ {6}- uses: actions\/checkout@[0-9a-f]{40} # v\d+\.\d+\.\d+\n {8}with:\n {10}persist-credentials: false$/gm)?.length, jobs.length)
  for (const [, uses] of workflow.matchAll(/^ {6}- uses: (.+)$/gm)) assert.match(uses, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, uses)
})

test('the workflow’s branch check fails a pull request whose merge brings a second ADR of one number, and passes one that takes the next', () => {
  // Given an adopted repo whose main gained ADR 0002 after two branches were cut, one adding another 0002 and one a 0003, each merged as GitHub merges a pull request
  const repo = gitRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  runInGit(repo, 'apply')
  const commit = (message) => (git(repo, 'add', '-A'), git(repo, 'commit', '-q', '--no-verify', '-m', message))
  commit('adopt')
  const main = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')
  const branch = (name, file) => {
    git(repo, 'switch', '-qc', name, main)
    mkdirSync(join(repo, 'docs/adr'), { recursive: true })
    writeFileSync(join(repo, 'docs/adr', file), '# A decision\n')
    commit(name)
  }
  branch('clash', '0002-b.md')
  branch('next', '0003-c.md')
  git(repo, 'switch', '-q', main)
  writeFileSync(join(repo, 'docs/adr/0002-a.md'), '# A decision\n')
  commit('main moves on')
  // Prettier takes a file without an extension for JavaScript by its shebang, and would rewrite the copy into drift.
  assert.doesNotMatch(readFileSync(join(repo, '.github/skrymer-ai-branch-check'), 'utf8'), /^#!/)
  const run = /^ {6}- run: (node .*skrymer-ai-branch-check)$/m.exec(readFileSync(join(repo, WORKFLOW), 'utf8'))[1]

  // When its command runs in a checkout of each merge, two commits deep
  const [clash, next] = ['clash', 'next'].map((name) => {
    git(repo, 'switch', '-qc', `merge-${name}`, main)
    git(repo, 'merge', '-q', '--no-ff', '-m', 'merge', name)
    const checkout = join(tempDir('branch-check-'), 'w')
    git(repo, 'clone', '-q', '--depth', '2', '--branch', `merge-${name}`, `file://${repo}`, checkout)
    return spawnSync('bash', ['-e', '-c', run], { cwd: checkout, encoding: 'utf8' })
  })

  // Then the clash is named, and the next number is clean
  assert.equal(clash.status, 1, clash.stdout + clash.stderr)
  assert.match(clash.stdout, /^- docs\/adr\/0002-b\.md: ADR 0002 is already 0002-a\.md, .* Rename yours to 0003/m)
  assert.deepEqual([next.status, next.stdout], [0, 'branch check: clean\n'])
})

test('a root on a relational database checks out with the default branch, so its migration test can apply the applied migrations first', () => {
  // Given a root on PostgreSQL and one on MongoDB
  const repo = gitRepo({ 'api/build.gradle.kts': springBuildWith(MARKERS.postgres, ...FLYWAY_POSTGRES), 'docs-api/build.gradle.kts': springBuildWith(MARKERS.mongodb) })

  // When setup plans
  const workflow = changeTo(JSON.parse(runInGit(repo, 'plan', '--json').stdout), WORKFLOW).after

  // Then only the first job's checkout fetches every branch, still keeping no credentials
  const job = (id) => workflow.slice(workflow.indexOf(`  ${id}:`)).split(/\n {2}(?=[\w-]+:\n)/)[0]
  assert.match(job('kotlin-spring-api'), /- uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}persist-credentials: false\n {10}fetch-depth: 0\n/)
  assert.doesNotMatch(job('kotlin-spring-docs-api'), /fetch-depth/)
})

test('an older skrymer-ai workflow without the token and concurrency blocks is reported', () => {
  // Given an adopted Spring Boot repo whose workflow predates the top-level blocks
  const repo = gitRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  adoptInGit(repo)
  const path = join(repo, WORKFLOW)
  writeFileSync(path, readFileSync(path, 'utf8').replace(/\n# The token reads only[^]*?\n(?=jobs:)/, '\n'))

  // When setup checks it
  const check = runInGit(repo, 'check')

  // Then it names the blocks to add
  assert.notEqual(check.status, 0)
  assert.match(check.out, /add the top-level permissions \(contents: read\) and concurrency blocks/)
})


test('a language server missing from the PATH is named with its install, and is no drift', () => {
  // Given an adopted Spring repo with its architecture chosen, on a machine with mise but without kotlin-lsp, then with it
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(repo)

  // When it is checked and planned on each
  const without = runSetupWith(repo, { PATH: pathWith(['mise'], { isolated: true }) }, 'check')
  const planned = runSetupWith(repo, { PATH: pathWith(['mise'], { isolated: true }) }, 'plan')
  const withIt = runSetupWith(repo, { PATH: pathWith(['kotlin-lsp', 'mise'], { isolated: true }) }, 'check')

  // Then the check and the plan name kotlin-lsp and how to install it, the check still finds no drift, and nothing is named once it is there
  assert.equal(without.status, 0, without.stdout + without.stderr)
  assert.match(without.stdout, /^skrymer-ai: no drift\.$/m)
  assert.match(without.stdout, /kotlin-lsp is not on the PATH, so the kotlin-lsp plugin does nothing: brew install JetBrains\/utils\/kotlin-lsp/)
  assert.match(planned.stdout, /^This machine lacks what the project runs:\n- kotlin-lsp is not on the PATH/m)
  assert.equal(withIt.stdout, 'skrymer-ai: no drift.\n')
})

/** Where setup writes the project's own kotlin-lsp plugin, and that plugin's id in the settings. */
const KOTLIN_ROOTS_PLUGIN = '.claude/skills/kotlin-lsp-roots/.claude-plugin/plugin.json'
const OFFICIAL_KOTLIN_LSP = 'kotlin-lsp@claude-plugins-official'

/** The Gradle builds the manifest [text] has kotlin-lsp import. */
const importedBuilds = (text) => JSON.parse(text).lspServers['kotlin-lsp'].initializationOptions.projects

/** The enabledPlugins of [plan]'s settings. */
const enabledIn = (plan) => JSON.parse(changeTo(plan, '.claude/settings.json').after).enabledPlugins

test('kotlin-spring roots below the top get a project plugin that has kotlin-lsp import the build of each, in place of the official one', () => {
  // Given a web app beside two Spring Boot roots, one with its settings file, and one a module of a build a folder above it
  const repo = fixtureRepo({
    'api/build.gradle.kts': SPRING_BUILD,
    'api/settings.gradle.kts': 'rootProject.name = "api"\n',
    'billing service/app/build.gradle': SPRING_BUILD,
    'billing service/settings.gradle': "include 'app'\n",
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then the plugin starts kotlin-lsp as the official one does, with one Gradle build per root, and the settings turn the official one off
  const manifest = JSON.parse(changeTo(plan, KOTLIN_ROOTS_PLUGIN).after)
  const { initializationOptions, ...server } = manifest.lspServers['kotlin-lsp']
  assert.equal(manifest.name, 'kotlin-lsp-roots')
  assert.deepEqual(server, { command: 'kotlin-lsp', args: ['--stdio'], extensionToLanguage: { '.kt': 'kotlin', '.kts': 'kotlin' }, startupTimeout: 120000 })
  assert.deepEqual(initializationOptions.projects, [
    { type: 'gradle', path: 'file:///$PROJECT_DIR$/api/settings.gradle.kts' },
    { type: 'gradle', path: 'file:///$PROJECT_DIR$/billing%20service/settings.gradle' },
  ])
  assert.equal(enabledIn(plan)[OFFICIAL_KOTLIN_LSP], false)
})

test('a kotlin-spring root at the top, or a module of the build there, keeps the official kotlin-lsp plugin alone', () => {
  // Given a Spring Boot build at the top, and one whose app is a module of the build at the top
  const atTop = fixtureRepo({ 'build.gradle.kts': SPRING_BUILD, 'settings.gradle.kts': 'rootProject.name = "api"\n' })
  const module = fixtureRepo({ 'app/build.gradle.kts': SPRING_BUILD, 'settings.gradle.kts': 'include("app")\n' })

  // When the planner plans each
  const plans = [atTop, module].map(planOf)

  // Then none gets a plugin of its own, and the official one is on
  for (const plan of plans) {
    assert.equal(changeTo(plan, KOTLIN_ROOTS_PLUGIN), undefined)
    assert.equal(enabledIn(plan)[OFFICIAL_KOTLIN_LSP], true)
  }
})

test('the list holds each build once, the top one beside one below it, in the same order whatever the config lists first', () => {
  // Given a build at the top with two modules listed as roots and a build below it, listed in two orders, beside a React root holding a Gradle settings file
  const files = {
    'settings.gradle.kts': 'include("app", "jobs")\n',
    'app/build.gradle.kts': SPRING_BUILD,
    'jobs/build.gradle.kts': SPRING_BUILD,
    'zeta/build.gradle.kts': SPRING_BUILD,
    'zeta/settings.gradle.kts': '',
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/settings.gradle.kts': '',
  }
  const configured = (roots) => fixtureRepo({ ...files, '.claude/skrymer-ai.config.mjs': `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { react: { roots: ['web'] }, 'kotlin-spring': { roots: ${JSON.stringify(roots)} } } })\n` })

  // When the planner plans each
  const lists = [['zeta', 'app', 'jobs'], ['jobs', 'app', 'zeta']].map((roots) => importedBuilds(changeTo(planOf(configured(roots)), KOTLIN_ROOTS_PLUGIN).after))

  // Then both name the top's build once and the one below it, and nothing of the React root
  for (const list of lists) assert.deepEqual(list.map(({ path }) => path), ['file:///$PROJECT_DIR$/settings.gradle.kts', 'file:///$PROJECT_DIR$/zeta/settings.gradle.kts'])
})

test("a folder's name keeps its #, ? and % in the build's URI", () => {
  // Given a root in a folder whose name holds what a URI gives a meaning
  const repo = fixtureRepo({ 'c# 100%?/build.gradle.kts': SPRING_BUILD, 'c# 100%?/settings.gradle.kts': '' })

  // When the planner plans
  const [{ path }] = importedBuilds(changeTo(planOf(repo), KOTLIN_ROOTS_PLUGIN).after)

  // Then each is encoded, and the slashes are not
  assert.equal(path, 'file:///$PROJECT_DIR$/c%23%20100%25%3F/settings.gradle.kts')
})

test("a list of builds that is missing, or no longer the config's roots, is drift that apply fixes", () => {
  // Given an adopted repo with a Spring Boot root at api/
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/settings.gradle.kts': '', ...CHOSEN })
  adopt(repo)
  const adopted = runSetup(repo, 'check')
  const manifest = readFileSync(join(repo, KOTLIN_ROOTS_PLUGIN), 'utf8')

  // When it is checked with the plugin deleted, then with a second root in the config, and once that is applied
  rmSync(join(repo, KOTLIN_ROOTS_PLUGIN))
  const missing = runSetup(repo, 'check')
  writeFileSync(join(repo, KOTLIN_ROOTS_PLUGIN), manifest)
  mkdirSync(join(repo, 'jobs'))
  writeFileSync(join(repo, 'jobs', 'build.gradle.kts'), SPRING_BUILD)
  writeFileSync(join(repo, 'jobs', 'settings.gradle.kts'), '')
  const config = join(repo, '.claude', 'skrymer-ai.config.mjs')
  writeFileSync(config, readFileSync(config, 'utf8').replace("['api']", "['api', 'jobs']"))
  const stale = runSetup(repo, 'check')
  runSetup(repo, 'apply')

  // Then each is named, and the list holds both roots
  assert.equal(adopted.stdout, 'skrymer-ai: no drift.\n')
  assert.match(missing.stdout, /- \.claude\/skills\/kotlin-lsp-roots\/\.claude-plugin\/plugin\.json: setup would create it\./)
  assert.match(stale.stdout, /- \.claude\/skills\/kotlin-lsp-roots\/\.claude-plugin\/plugin\.json: setup would update it\./)
  assert.deepEqual(importedBuilds(readFileSync(join(repo, KOTLIN_ROOTS_PLUGIN), 'utf8')).map(({ path }) => path), ['file:///$PROJECT_DIR$/api/settings.gradle.kts', 'file:///$PROJECT_DIR$/jobs/settings.gradle.kts'])
})

test('once the only kotlin-spring root is at the top, setup deletes the project plugin and turns the official one back on', () => {
  // Given a repo adopted with its root at api/, whose build then moves to the top
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/settings.gradle.kts': '' })
  adopt(repo)
  rmSync(join(repo, 'api'), { recursive: true })
  writeFileSync(join(repo, 'build.gradle.kts'), SPRING_BUILD)
  writeFileSync(join(repo, 'settings.gradle.kts'), '')
  const config = join(repo, '.claude', 'skrymer-ai.config.mjs')
  writeFileSync(config, readFileSync(config, 'utf8').replace("['api']", "['.']"))

  // When the planner plans, and applies it
  const plan = planOf(repo)
  const { stdout } = runSetup(repo, 'apply')

  // Then the plugin goes, with the folders it leaves empty, apply says it deleted it, and the official one is on
  assert.equal(changeTo(plan, KOTLIN_ROOTS_PLUGIN).action, 'delete')
  assert.equal(enabledIn(plan)[OFFICIAL_KOTLIN_LSP], true)
  assert.match(stdout, /^Deleted \.claude\/skills\/kotlin-lsp-roots\/\.claude-plugin\/plugin\.json\.$/m)
  assert.doesNotMatch(stdout, /Wrote [^\n]*kotlin-lsp-roots/)
  assert.equal(existsSync(join(repo, '.claude', 'skills')), false)
  assert.equal(existsSync(join(repo, '.claude', 'skrymer-ai.config.mjs')), true)
})

test("deleting the project plugin leaves a folder that holds something of the project's own", () => {
  // Given a repo whose only root moved to the top, with a note of the project's own in the plugin's folder
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/settings.gradle.kts': '' })
  adopt(repo)
  rmSync(join(repo, 'api'), { recursive: true })
  writeFileSync(join(repo, 'build.gradle.kts'), SPRING_BUILD)
  const config = join(repo, '.claude', 'skrymer-ai.config.mjs')
  writeFileSync(config, readFileSync(config, 'utf8').replace("['api']", "['.']"))
  const note = join(repo, '.claude', 'skills', 'kotlin-lsp-roots', 'NOTES.md')
  writeFileSync(note, 'ours')

  // When it is applied
  runSetup(repo, 'apply')

  // Then the manifest and its empty folder are gone, and the note stays
  assert.equal(existsSync(join(repo, '.claude', 'skills', 'kotlin-lsp-roots', '.claude-plugin')), false)
  assert.equal(readFileSync(note, 'utf8'), 'ours')
})

test("the project plugin reformatted by the project's own formatter is not drift", () => {
  // Given an adopted repo whose plugin file a formatter put on fewer lines
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, 'api/settings.gradle.kts': '', ...CHOSEN })
  adopt(repo)
  const file = join(repo, KOTLIN_ROOTS_PLUGIN)
  writeFileSync(file, JSON.stringify(JSON.parse(readFileSync(file, 'utf8'))))

  // When it is checked
  const { stdout } = runSetup(repo, 'check')

  // Then there is no drift
  assert.equal(stdout, 'skrymer-ai: no drift.\n')
})

/** A Spring Boot build whose Gradle toolchain pins Java 25, as the wizard's builds do. */
const SPRING_25 = `${SPRING_BUILD}kotlin { jvmToolchain(25) }\n`

test('a Spring Boot API beside a React app gets a mise.toml pinning the tools their build files pin', () => {
  // Given an API whose toolchain pins Java 25, and a React app pinning Node in .nvmrc and pnpm in packageManager
  const repo = fixtureRepo({
    'api/build.gradle.kts': SPRING_25,
    'web/package.json': JSON.stringify({ packageManager: 'pnpm@10.12.1+sha512.abc', dependencies: { react: '^19.0.0' } }),
    'web/.nvmrc': 'v22.11.0\n',
    'web/playwright.config.ts': 'export default {}\n',
  })

  // When the planner plans
  const mise = changeTo(planOf(repo), 'mise.toml')

  // Then it creates mise.toml at the top, saying CI installs from it and how to lock it, each tool at the version its build file pins, and just
  assert.equal(mise.action, 'create')
  assert.equal(
    mise.after,
    `# The tools this project runs: run \`mise install\` (skrymer-ai ADR 0026).
# CI installs them too. Run \`mise lock\` and commit mise.lock, and CI installs exactly the builds you do.
# /core:setup writes this file when it is absent, and never rewrites it.
[tools]
java = "temurin-25"
node = "22.11.0"
pnpm = "10.12.1"
just = "1"
`
  )
})

test('a root that pins nothing gets the tools at their defaults, and an npm root no package manager of its own', () => {
  // Given a Playwright root on npm with no Node pin, and a Spring Boot root with no Gradle toolchain
  const repo = fixtureRepo({ 'e2e/playwright.config.ts': '', 'e2e/package.json': '{}', 'e2e/package-lock.json': '{}', 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const mise = changeTo(planOf(repo), 'mise.toml').after

  // Then Java is the Dockerfile's default, Node the current LTS, and npm comes with Node
  assert.match(mise, /\[tools\]\njava = "temurin-21"\nnode = "lts"\njust = "1"\n$/)
})

test('a Spring Boot API beside a React app gets a justfile running each, the whole app, and every check', () => {
  // Given an API on Spring Boot's Docker Compose support, and a React app with its Playwright config
  const repo = fixtureRepo({
    'api/build.gradle.kts': SPRING_25,
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/playwright.config.ts': 'export default {}\n',
  })

  // When the planner plans
  const justfile = changeTo(planOf(repo), 'justfile')

  // Then it lists the recipes first, runs the app in compose, each root from source, every root's check, and resets the local data
  assert.equal(justfile.action, 'create')
  const recipes = justfile.after.split('\n\n')
  assert.equal(recipes[0], "# The project's dev commands: `just` lists them (skrymer-ai ADR 0026).\n# /core:setup writes this file when it is absent, and never rewrites it: it is the project's to edit.")
  assert.equal(recipes[1], '# List the recipes\ndefault:\n    @just --list')
  assert.equal(recipes[2], '# Build and run the whole app in Docker, as compose.yaml defines it\nup:\n    docker compose up --build')
  assert.equal(recipes[3], "# Run api from source; Spring Boot's Docker Compose support starts the services it needs\napi:\n    cd api && ./gradlew bootRun")
  assert.equal(recipes[4], "# Run web's dev server\nweb:\n    cd web && pnpm dev")
  assert.match(recipes[5], /^# Run every root's check, as CI does\ncheck:\n {4}cd api && \.\/gradlew build\n {4}cd web && pnpm lint\n {4}cd web && pnpm build\n {4}cd web && pnpm test\n {4}cd web && pnpm dlx [^\n]+depcruise [^\n]+\n {4}cd web && pnpm exec playwright test$/)
  assert.equal(recipes[6], '# Stop the app and delete its local data: the database and the monitoring volumes\nreset:\n    docker compose down -v\n')
})

test('a root at the top is named for its pack and runs through its package manager, and a project without compose gets no compose recipes', () => {
  // Given a React app on npm at the repo's top, and a Playwright suite alone, which compose doesn't run
  const react = fixtureRepo({ 'package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }), 'package-lock.json': '{}' })
  const e2e = fixtureRepo({ 'playwright.config.ts': '' })

  // When each is planned
  const [a, b] = [react, e2e].map((repo) => changeTo(planOf(repo), 'justfile').after)

  // Then the React recipe is react, running npm's script with no cd, and the suite's justfile only lists and checks
  assert.match(a, /^# Run react's dev server\nreact:\n {4}npm run dev$/m)
  assert.match(a, /^check:\n {4}npm run lint$/m)
  assert.deepEqual([...b.matchAll(/^([\w-]+):$/gm)].map(([, name]) => name), ['default', 'check'])
})

test('a mise config or justfile the project has is kept, under any name the tool reads', () => {
  // Given a Spring repo with its own .mise.toml and Justfile
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, '.mise.toml': '[tools]\njava = "temurin-21"\n', 'Justfile': 'run:\n    echo\n' })

  // When the planner plans
  const plan = planOf(repo)

  // Then it writes neither, and the workflow section names the project's own
  assert.equal(changeTo(plan, 'mise.toml'), undefined)
  assert.equal(changeTo(plan, 'justfile'), undefined)
  assert.deepEqual(plan.hand.filter(({ path }) => path === '.mise.toml'), [])
  assert.match(changeTo(plan, 'CLAUDE.md').after, /^- Install the tools `\.mise\.toml` pins with `mise install`, and run the dev commands in the `Justfile` with `just` \(`just --list` names them\)\.$/m)
})

test('check reports a mise.toml whose tools disagree with the versions the build files pin', () => {
  // Given an adopted Spring repo whose toolchain pins Java 25, its architecture chosen
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_25, ...CHOSEN })
  adopt(repo)
  const clean = runSetup(repo, 'check')

  // When mise.toml is moved to Java 21 and checked
  const path = join(repo, 'mise.toml')
  writeFileSync(path, readFileSync(path, 'utf8').replace('temurin-25', 'temurin-21'))
  const check = runSetup(repo, 'check')

  // Then the adopted repo has no drift, and the moved one names both versions
  assert.equal(clean.stdout, 'skrymer-ai: no drift.\n')
  assert.equal(check.status, 1)
  assert.match(check.stdout, /^- mise\.toml: pins java temurin-21, but api\/build\.gradle\.kts pins 25\. Pin java = "temurin-25" in a mise\.toml in api, or make them match, so what runs locally is what the build and the image use\.$/m)
})

test('a mise.toml missing a pinned tool, or naming another version of it, is a step by hand', () => {
  // Given a Playwright root pinning Node in .nvmrc and pnpm in packageManager, under a mise.toml with Node at the LTS and no pnpm
  const repo = fixtureRepo({
    'e2e/playwright.config.ts': '',
    'e2e/package.json': JSON.stringify({ packageManager: 'pnpm@10.12.1' }),
    '.nvmrc': '22\n',
    'mise.toml': '[tools]\nnode = "lts"   # the current line\n\n[settings]\npnpm = "9"\n',
  })

  // When the planner plans
  const hand = planOf(repo).hand.filter(({ path }) => path === 'mise.toml')

  // Then it names Node's disagreement and pnpm's absence, and reads no tool outside [tools]
  assert.deepEqual(hand, [
    { path: 'mise.toml', todo: 'pins node lts, but .nvmrc pins 22. Pin node = "22" in a mise.toml in e2e, or make them match, so what runs locally is what the build and the image use.' },
    { path: 'mise.toml', todo: 'pins no pnpm, but e2e/package.json pins 10.12.1. Add pnpm = "10.12.1" under [tools].' },
  ])
})

test('a devEngines range pins mise.toml to its major, and a mise pnpm of that line agrees with it', () => {
  // Given a Playwright root pinning pnpm ^12 through devEngines, alone, under a mise.toml at 12.29.0, and under one at 11
  const files = (mise) => ({ 'e2e/playwright.config.ts': '', 'e2e/package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '^12', onFail: 'ignore' } } }), '.nvmrc': '22\n', ...(mise && { 'mise.toml': `[tools]\nnode = "22"\npnpm = "${mise}"\n` }) })
  const [alone, same, older] = [undefined, '12.29.0', '11'].map((mise) => planOf(fixtureRepo(files(mise))))

  // When each plans
  const written = changeTo(alone, 'mise.toml')?.after ?? ''
  const steps = [same, older].map((plan) => plan.hand.filter(({ path }) => path === 'mise.toml').map(({ todo }) => todo))

  // Then the written mise.toml takes pnpm's 12 line, a 12 release agrees, and 11 is named against the pin
  assert.match(written, /^pnpm = "12"$/m)
  assert.deepEqual(steps, [[], ['pins pnpm 11, but e2e/package.json pins 12. Pin pnpm = "12" in a mise.toml in e2e, or make them match, so what runs locally is what the build and the image use.']])
})

test('a mise pnpm agrees with a range pin when the range admits it, or when it is the release the lockfile recorded', () => {
  // Given Playwright roots pinning pnpm >=12.3, and ^12 with a lockfile recording 12.28.0, under mise.toml files at 13, 12.29.0, 12.28.0 and 11
  const lock = "---\nlockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    packageManagerDependencies:\n      pnpm:\n        specifier: ^12\n        version: 12.28.0\n\n---\n"
  const files = (range, mise, locked) => ({ 'e2e/playwright.config.ts': '', 'e2e/package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: range } } }), ...(locked && { 'e2e/pnpm-lock.yaml': lock }), '.nvmrc': '22\n', 'mise.toml': `[tools]\nnode = "22"\npnpm = "${mise}"\n` })
  const plans = [['>=12.3', '13'], ['^12', '12.29.0', true], ['^12', '12.28.0', true], ['^12', '11', true]].map((args) => planOf(fixtureRepo(files(...args))))

  // When each plans
  const steps = plans.map((plan) => plan.hand.filter(({ path }) => path === 'mise.toml').map(({ todo }) => todo))

  // Then 13, 12.29.0 and the locked 12.28.0 agree, and 11 is named against the lockfile's release
  assert.deepEqual(steps, [[], [], [], ['pins pnpm 11, but e2e/pnpm-lock.yaml pins 12.28.0. Pin pnpm = "12.28.0" in a mise.toml in e2e, or make them match, so what runs locally is what the build and the image use.']])
})

test('mise missing from the PATH is named with its install, and is no drift', () => {
  // Given an adopted Spring repo with its architecture chosen, on a machine with kotlin-lsp but no mise
  const repo = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...CHOSEN })
  adopt(repo)

  // When it is checked
  const check = runSetupWith(repo, { PATH: pathWith(['kotlin-lsp'], { isolated: true }) }, 'check')

  // Then it names mise and how to install it, after finding no drift
  assert.equal(check.status, 0, check.stderr)
  assert.equal(check.stdout, "skrymer-ai: no drift.\nThis machine lacks what the project runs:\n- mise is not on the PATH, so mise.toml's tools aren't installed: curl https://mise.run | sh (https://mise.jdx.dev/installing-mise.html).\n")
})

test('the workflow section names mise and just only where the project keeps them', () => {
  // Given a Spring repo, and a repo with no stack
  const spring = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD })
  const bare = fixtureRepo({ 'README.md': '# Bare\n' })

  // When each is planned
  const [a, b] = [spring, bare].map((repo) => planOf(repo))

  // Then only the Spring repo gets mise.toml, a justfile and the line naming them
  assert.match(changeTo(a, 'CLAUDE.md').after, /^- Install the tools `mise\.toml` pins with `mise install`, and run the dev commands in the `justfile` with `just` \(`just --list` names them\)\.$/m)
  assert.equal(changeTo(b, 'mise.toml'), undefined)
  assert.equal(changeTo(b, 'justfile'), undefined)
  assert.doesNotMatch(changeTo(b, 'CLAUDE.md').after, /mise/)
})

test('in a project in a folder of its repo, mise.toml and the justfile go at the repo’s top, each recipe running the root as the top sees it', () => {
  // Given a Spring Boot project in apps/billing of its repo
  const repo = fixtureRepo({ 'apps/billing/api/build.gradle.kts': SPRING_BUILD })
  git(repo, 'init', '-q', '-b', 'main')

  // When the planner plans in the project's folder
  const plan = planOf(join(repo, 'apps/billing'))

  // Then both go at the top, the recipes cd from there, and the workflow section names them from the project
  assert.equal(changeTo(plan, '../../mise.toml')?.action, 'create')
  const justfile = changeTo(plan, '../../justfile').after
  assert.match(justfile, /^api:\n {4}cd apps\/billing\/api && \.\/gradlew bootRun$/m)
  assert.match(justfile, /^check:\n {4}cd apps\/billing\/api && \.\/gradlew build$/m)
  assert.match(changeTo(plan, 'CLAUDE.md').after, /`\.\.\/\.\.\/mise\.toml` pins with `mise install`, and run the dev commands in the `\.\.\/\.\.\/justfile`/)
})

test('mise.toml pins Yarn at its packageManager pin, and bun at its newest when unpinned', () => {
  // Given a Playwright root on Yarn 4 pinning Node with volta, and one on bun pinning nothing
  const yarn = fixtureRepo({ 'playwright.config.ts': '', 'package.json': JSON.stringify({ packageManager: 'yarn@4.5.0', volta: { node: '22.11.0' } }), 'yarn.lock': '' })
  const bun = fixtureRepo({ 'playwright.config.ts': '', 'package.json': '{}', 'bun.lock': '' })

  // When each is planned
  const [a, b] = [yarn, bun].map((repo) => changeTo(planOf(repo), 'mise.toml').after)

  // Then Yarn and Node are at their pins, and bun at its newest beside the LTS
  assert.match(a, /\[tools\]\nnode = "22\.11\.0"\nyarn = "4\.5\.0"\njust = "1"\n$/)
  assert.match(b, /\[tools\]\nnode = "lts"\nbun = "latest"\njust = "1"\n$/)
})

test('a monorepo whose roots pin different versions of a tool gets a mise.toml in each root that differs from the top, and its check accepts them', () => {
  // Given Spring roots pinning Java 21 and 25, and Playwright roots pinning Node 20 and 22
  const repo = fixtureRepo({
    'api/build.gradle.kts': `${SPRING_BUILD}kotlin { jvmToolchain(21) }\n`,
    'billing/build.gradle.kts': SPRING_25,
    'e2e-a/playwright.config.ts': '',
    'e2e-a/.nvmrc': '20\n',
    'e2e-b/playwright.config.ts': '',
    'e2e-b/.nvmrc': '22\n',
  })

  // When the mise configs setup plans are written and the repo planned again
  const plan = planOf(repo)
  const configs = plan.changes.filter(({ path }) => path.endsWith('mise.toml'))
  for (const { path, after } of configs) writeFileSync(join(repo, path), after)
  const hand = planOf(repo).hand.filter(({ path }) => path.endsWith('mise.toml'))

  // Then the top takes the first root's pins, each root pinning otherwise gets its own mise.toml with only what differs, and no disagreement is named
  assert.deepEqual(configs.map(({ path }) => path).sort(), ['billing/mise.toml', 'e2e-b/mise.toml', 'mise.toml'])
  assert.match(changeTo(plan, 'mise.toml').after, /^java = "temurin-21"\nnode = "20"\n/m)
  assert.match(changeTo(plan, 'billing/mise.toml').after, /\n\[tools\]\njava = "temurin-25"\n$/)
  assert.match(changeTo(plan, 'e2e-b/mise.toml').after, /\n\[tools\]\nnode = "22"\n$/)
  assert.deepEqual(hand, [])
})

test('a mise config missing a tool a root runs is a step by hand, pinned or not, naming the version to add', () => {
  // Given a mise.toml naming only Node, beside a Spring root with no Gradle toolchain and a React root pinning no pnpm
  const repo = fixtureRepo({ 'mise.toml': '[tools]\nnode = "lts"\n', 'api/build.gradle.kts': SPRING_BUILD, 'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }) })

  // When the planner plans
  const hand = planOf(repo).hand.filter(({ path }) => path === 'mise.toml').map(({ todo }) => todo)

  // Then the JDK and pnpm are each named with the default to add, since CI installs every tool from mise
  assert.deepEqual(hand, ['pins no java, which api runs. Add java = "temurin-21" under [tools].', 'pins no pnpm, which web runs. Add pnpm = "12" under [tools].'])
})

test('a root is judged by the nearest mise config naming each tool: its own where it has one, the top’s for the rest', () => {
  // Given a top mise.toml with Java 21 and Node 22, a Spring root pinning 25 with its own mise.toml on 25, and one pinning 25 whose own mise.toml says 24
  const repo = fixtureRepo({
    'mise.toml': '[tools]\njava = "temurin-21"\nnode = "22"\n',
    'billing/build.gradle.kts': SPRING_25,
    'billing/mise.toml': '[tools]\njava = "temurin-25"\n',
    'ledger/build.gradle.kts': SPRING_25,
    'ledger/mise.toml': '[tools]\njava = "temurin-24"\n',
  })

  // When the planner plans
  const plan = planOf(repo)
  const hand = plan.hand.filter(({ path }) => path.endsWith('mise.toml'))

  // Then billing agrees through its own config, ledger's own config is named, no nested config is planned over either, and each job runs mise in its root
  assert.deepEqual(hand, [{ path: 'ledger/mise.toml', todo: 'pins java temurin-24, but ledger/build.gradle.kts pins 25. Pin java = "temurin-25" in a mise.toml in ledger, or make them match, so what runs locally is what the build and the image use.' }])
  assert.deepEqual(plan.changes.filter(({ path }) => path.endsWith('mise.toml')), [])
  assert.match(changeTo(plan, WORKFLOW).after, /working_directory: billing\n[^]*working_directory: ledger\n/)
})

test('a root with an exact pin wins mise.toml over an earlier root with none', () => {
  // Given a React app pinning no Node, and a Playwright root pinning Node 22
  const repo = fixtureRepo({ 'app/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }), 'app/playwright.config.ts': '', 'e2e/playwright.config.ts': '', 'e2e/.nvmrc': '22\n' })

  // When the planner plans
  const mise = changeTo(planOf(repo), 'mise.toml').after

  // Then Node is the pinned 22, not the LTS
  assert.match(mise, /^node = "22"$/m)
})

test('an .nvmrc naming the LTS gives mise its LTS, and a named LTS line as named', () => {
  // Given a Playwright root on lts/*, and one on lts/iron
  const [star, iron] = ['lts/*', 'lts/iron'].map((pin) => fixtureRepo({ 'playwright.config.ts': '', '.nvmrc': `${pin}\n` }))

  // When each is planned
  const [a, b] = [star, iron].map((repo) => changeTo(planOf(repo), 'mise.toml').after)

  // Then lts/* becomes lts, and lts/iron stays, which mise reads as that line
  assert.match(a, /^node = "lts"$/m)
  assert.match(b, /^node = "lts\/iron"$/m)
})

test('a .tool-versions the project has is its mise config: no mise.toml is written, and its pins are checked', () => {
  // Given a .tool-versions pinning Java 21 and nodejs 22.1.0, beside a root pinning Java 25 and one pinning Node 20
  const repo = fixtureRepo({ '.tool-versions': 'java temurin-21\nnodejs 22.1.0\n', 'api/build.gradle.kts': SPRING_25, 'e2e/playwright.config.ts': '', 'e2e/.nvmrc': '20\n' })

  // When the planner plans
  const plan = planOf(repo)

  // Then it writes no mise.toml, names both disagreements on .tool-versions, and the pnpm it lacks in its own line format
  assert.equal(changeTo(plan, 'mise.toml'), undefined)
  assert.deepEqual(plan.hand.filter(({ path }) => path === '.tool-versions').map(({ todo }) => todo), [
    'pins java temurin-21, but api/build.gradle.kts pins 25. Pin java = "temurin-25" in a mise.toml in api, or make them match, so what runs locally is what the build and the image use.',
    'pins node 22.1.0, but e2e/.nvmrc pins 20. Pin node = "20" in a mise.toml in e2e, or make them match, so what runs locally is what the build and the image use.',
    'pins no pnpm, which e2e runs. Add the line "pnpm 12".',
  ])
})

test('a mise.toml\'s tools are read from a dotted key, a tool\'s own table and a multi-line array', () => {
  // Given a mise.toml naming pnpm with a dotted key, Java in its own table and Node in a multi-line array, beside roots pinning Java 25, Node 22.11.0 and pnpm 10.12.1
  const mise = 'tools.pnpm = "9"\n\n[tools.java]\nversion = "temurin-25"\n\n[tools]\nnode = [\n  "22.11.0",\n]\n'
  const repo = fixtureRepo({ 'mise.toml': mise, 'api/build.gradle.kts': SPRING_25, 'e2e/playwright.config.ts': '', 'e2e/.nvmrc': '22.11.0\n', 'e2e/package.json': JSON.stringify({ packageManager: 'pnpm@10.12.1' }) })

  // When the planner plans
  const hand = planOf(repo).hand.filter(({ path }) => path === 'mise.toml').map(({ todo }) => todo)

  // Then Java and Node agree, and only pnpm's dotted 9 is named
  assert.deepEqual(hand, ['pins pnpm 9, but e2e/package.json pins 10.12.1. Pin pnpm = "10.12.1" in a mise.toml in e2e, or make them match, so what runs locally is what the build and the image use.'])
})

test('a recipe quotes a root whose folder the shell would split', () => {
  // Given a Spring Boot root in a folder with a space
  const repo = fixtureRepo({ 'my api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const justfile = changeTo(planOf(repo), 'justfile').after

  // Then each recipe cds into it quoted
  assert.match(justfile, /^my-api:\n {4}cd 'my api' && \.\/gradlew bootRun$/m)
  assert.match(justfile, /^check:\n {4}cd 'my api' && \.\/gradlew build$/m)
})

test('a Spring root whose Docker Compose support a version catalog names gets the recipe saying compose starts its services', () => {
  // Given a build naming Compose support through the top's version catalog
  const repo = fixtureRepo({
    'gradle/libs.versions.toml': '[libraries]\nspring-boot-docker-compose = { module = "org.springframework.boot:spring-boot-docker-compose" }\n',
    'api/build.gradle.kts': `${BARE_SPRING_BUILD}dependencies { developmentOnly(libs.spring.boot.docker.compose) }\n`,
  })

  // When the planner plans
  const justfile = changeTo(planOf(repo), 'justfile').after

  // Then the api recipe says Spring Boot starts the services
  assert.match(justfile, /^# Run api from source; Spring Boot's Docker Compose support starts the services it needs\napi:$/m)
})

/** The files of an architecture `/core:architecture` chose as [variant] for kotlin-spring, and drew. */
const chosenAs = (variant) => ({ ...CHOSEN, 'docs/adr/0001-architecture.md': `${CHOSEN_ADR}\n## Chosen variants\n\n- kotlin-spring: \`${variant}\`, forced by the workload.\n` })

test('the event-driven variant runs a broker from day one, with a topic UI behind a compose profile and a recipe that opens it', () => {
  // Given a Spring Boot root on PostgreSQL whose build names no Kafka yet, and an ADR choosing event-driven
  const repo = fixtureRepo({ ...chosenAs('event-driven'), 'api/build.gradle.kts': springBuildWith(MARKERS.postgres) })

  // When the planner plans
  const plan = planOf(repo)

  // Then the base compose file runs Kafka, and the app connects to it and waits for it
  const base = changeTo(plan, 'compose.yaml').after
  assert.match(serviceIn(base, 'kafka'), /image: apache\/kafka:/)
  assert.match(serviceIn(base, 'api'), /SPRING_KAFKA_BOOTSTRAP_SERVERS: kafka:19092/)
  assert.match(serviceIn(base, 'api'), /kafka:\n {8}condition: service_healthy/)
  // And the local override adds Kafbat UI under the tools profile, pinned, on the loopback, pointed at the broker
  const kafkaUi = serviceIn(changeTo(plan, 'compose.override.yaml').after, 'kafka-ui')
  assert.match(kafkaUi, /image: ghcr\.io\/kafbat\/kafka-ui:v\d+\.\d+\.\d+/)
  assert.match(kafkaUi, /profiles:\n {6}- "tools"/)
  assert.match(kafkaUi, /- "127\.0\.0\.1:8090:8080"/)
  assert.match(kafkaUi, /KAFKA_CLUSTERS_0_BOOTSTRAPSERVERS: kafka:19092/)
  assert.doesNotMatch(base, /kafka-ui/)
  // And the justfile opens it with the topics recipe
  assert.match(changeTo(plan, 'justfile').after, /# Open the topic UI, Kafbat UI, at http:\/\/localhost:8090\ntopics:\n {4}docker compose --profile tools up -d kafka-ui\n {4}@echo "Kafbat UI: http:\/\/localhost:8090"\n/)
})

test('the event-driven variant gets the outbox defaults and names the Kafka and Spring Modulith dependencies its build lacks', () => {
  // Given a Spring Boot root on PostgreSQL whose build names no Kafka or Spring Modulith, and an ADR choosing event-driven
  const repo = fixtureRepo({ ...chosenAs('event-driven'), 'api/build.gradle.kts': springBuildWith(MARKERS.postgres) })

  // When the planner plans
  const plan = planOf(repo)

  // Then the defaults republish outstanding events on restart and delete completed publications
  const defaults = changeTo(plan, `api/${DEFAULTS}`).after
  assert.match(defaults, /^spring\.modulith\.events\.republish-outstanding-events-on-restart=true$/m)
  assert.match(defaults, /^spring\.modulith\.events\.completion-mode=delete$/m)
  // And a step by hand names the broker client, the registry, the externalization and the BOM
  const step = plan.hand.find(({ path, todo }) => path === 'api/build.gradle.kts' && /spring-modulith-starter-jdbc/.test(todo))
  assert.ok(step, JSON.stringify(plan.hand))
  for (const line of ['implementation("org.springframework.boot:spring-boot-starter-kafka")', 'implementation("org.springframework.modulith:spring-modulith-starter-jdbc")', 'runtimeOnly("org.springframework.modulith:spring-modulith-events-kafka")', 'mavenBom("org.springframework.modulith:spring-modulith-bom:2.2.0")']) assert.ok(step.todo.includes(line), step.todo)
})

test('the layered variant brings nothing beyond the stack default', () => {
  // Given a Spring Boot root on PostgreSQL, and an ADR choosing layered
  const repo = fixtureRepo({ ...chosenAs('layered'), 'api/build.gradle.kts': springBuildWith(MARKERS.postgres) })

  // When the planner plans
  const plan = planOf(repo)

  // Then no broker, topic UI, outbox default, Modulith step or Documenter suggestion appears
  assert.doesNotMatch(changeTo(plan, 'compose.yaml').after, /kafka/)
  assert.doesNotMatch(changeTo(plan, 'compose.override.yaml').after, /kafka-ui/)
  assert.doesNotMatch(changeTo(plan, `api/${DEFAULTS}`).after, /modulith/)
  assert.ok(![...plan.hand, ...plan.suggested].some(({ todo }) => /modulith/i.test(todo)), JSON.stringify([...plan.hand, ...plan.suggested]))
})

/** A Spring Boot application class in the package com.acme.shop, as Initializr writes one. */
const APP_CLASS = 'package com.acme.shop\n\nimport org.springframework.boot.autoconfigure.SpringBootApplication\n\n@SpringBootApplication\nclass ShopApplication\n'

test('the domain-modules variant suggests Spring Modulith\'s module docs, and writes their test once the build names Modulith\'s test starter', () => {
  // Given a root without Modulith's test starter, and one with it, each with an application class, under the default variant
  const app = { 'api/src/main/kotlin/com/acme/shop/ShopApplication.kt': APP_CLASS }
  const bare = fixtureRepo({ ...CHOSEN, 'api/build.gradle.kts': SPRING_BUILD.replace(/^.*spring-modulith-starter-test.*\n/m, ''), ...app })
  const named = fixtureRepo({ ...CHOSEN, 'api/build.gradle.kts': SPRING_BUILD, ...app })

  // When the planner plans each
  const [without, with_] = [bare, named].map(planOf)

  // Then the first is suggested the test starter, as no drift, and gets no test
  const starter = 'testImplementation("org.springframework.modulith:spring-modulith-starter-test")'
  assert.ok(without.suggested.some(({ path, todo }) => path === 'api/build.gradle.kts' && todo.includes(starter) && todo.includes('mavenBom("org.springframework.modulith:spring-modulith-bom:2.2.0")')), JSON.stringify(without.suggested))
  assert.ok(!without.changes.some(({ path }) => /ModuleDocumentationTest/.test(path)))
  // And the second gets the Documenter test in the application's package, documenting its modules without verifying them
  const test_ = changeTo(with_, 'api/src/test/kotlin/com/acme/shop/ModuleDocumentationTest.kt')
  assert.equal(test_?.action, 'create')
  assert.match(test_.after, /^package com\.acme\.shop$/m)
  assert.match(test_.after, /ApplicationModules\.of\(ShopApplication::class\.java\)/)
  assert.match(test_.after, /Documenter\(modules\)/)
  assert.doesNotMatch(test_.after, /verify\(\)/)
  assert.ok(!with_.suggested.some(({ todo }) => /modulith/i.test(todo)))
})

test('the Documenter test of an app whose package names a Kotlin keyword keeps it escaped, in the bare folders', () => {
  // Given a root naming Modulith's test starter, its application class in dev.`fun`.shop, as Initializr writes a group naming a Kotlin keyword
  const app = { 'api/src/main/kotlin/dev/fun/shop/ShopApplication.kt': APP_CLASS.replace('package com.acme.shop', 'package dev.`fun`.shop') }
  const repo = fixtureRepo({ ...CHOSEN, 'api/build.gradle.kts': SPRING_BUILD, ...app })

  // When the planner plans
  const plan = planOf(repo)

  // Then the test sits under dev/fun/shop, in the package with fun escaped
  const test_ = changeTo(plan, 'api/src/test/kotlin/dev/fun/shop/ModuleDocumentationTest.kt')
  assert.equal(test_?.action, 'create')
  assert.match(test_.after, /^package dev\.`fun`\.shop$/m)
})

test('a Documenter test of the project\'s own anywhere in its test sources gets no second one', () => {
  // Given a root naming Modulith's test starter, with its own Documenter test in another folder
  const repo = fixtureRepo({
    ...CHOSEN,
    'api/build.gradle.kts': SPRING_BUILD,
    'api/src/main/kotlin/com/acme/shop/ShopApplication.kt': APP_CLASS,
    'api/src/test/kotlin/docs/Docs.kt': 'package docs\n\nclass Docs { fun write() = Documenter(ApplicationModules.of(ShopApplication::class.java)).writeDocumentation() }\n',
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then no Documenter test is planned
  assert.ok(!plan.changes.some(({ path }) => /ModuleDocumentationTest/.test(path)))
})

test('choosing event-driven after setup brings each piece of its dev environment as a step by hand where setup never rewrites the file', () => {
  // Given a project set up under the default variant, whose ADR now chooses event-driven
  const repo = fixtureRepo({ ...CHOSEN, 'api/build.gradle.kts': springBuildWith(MARKERS.postgres) })
  adopt(repo)
  writeFileSync(join(repo, 'docs/adr/0001-architecture.md'), chosenAs('event-driven')['docs/adr/0001-architecture.md'])

  // When the project is checked
  const { status, stdout } = runSetup(repo, 'check')

  // Then the check fails, naming the broker, the topic UI, its recipe and the outbox defaults
  assert.equal(status, 1)
  assert.match(stdout, /compose\.yaml: api's build names kafka, which this file doesn't run/)
  assert.match(stdout, /compose\.override\.yaml: add a kafka-ui service/)
  assert.match(stdout, /justfile: add the topics recipe/)
  assert.match(stdout, /skrymer-ai-defaults\.properties: add spring\.modulith\.events\.republish-outstanding-events-on-restart=true/)
})

test('the event-driven outbox names the registry starter of the root\'s database, and a root with none is told the outbox needs one', () => {
  // Given event-driven roots on PostgreSQL, on MongoDB, and on no database
  const [postgres, mongo, none] = [[MARKERS.postgres], [MARKERS.mongodb], []].map((lines) => fixtureRepo({ ...chosenAs('event-driven'), 'api/build.gradle.kts': springBuildWith(...lines) }))

  // When each plans
  const steps = [postgres, mongo, none].map((repo) => planOf(repo).hand.filter(({ path }) => path === 'api/build.gradle.kts').map(({ todo }) => todo).join('\n'))

  // Then PostgreSQL gets the JDBC registry, MongoDB the MongoDB one, and the root with no database a step saying the outbox needs one
  assert.match(steps[0], /spring-modulith-starter-jdbc/)
  assert.doesNotMatch(steps[0], /spring-modulith-starter-mongodb/)
  assert.match(steps[1], /implementation\("org\.springframework\.modulith:spring-modulith-starter-mongodb"\)/)
  assert.doesNotMatch(steps[1], /spring-modulith-starter-jdbc/)
  assert.match(steps[2], /the outbox needs a database/)
  assert.doesNotMatch(steps[2], /spring-modulith-starter-(?:jdbc|mongodb)/)
})

test('the event-driven outbox on SQLite keeps its registry in the root\'s other database, and a root on SQLite alone is told the registry doesn\'t support it', () => {
  // Given event-driven roots on SQLite beside MongoDB, and on SQLite alone
  const [beside, alone] = [[...SQLITE, MARKERS.mongodb], SQLITE].map((lines) => fixtureRepo({ ...chosenAs('event-driven'), 'api/build.gradle.kts': springBuildWith(...lines) }))

  // When each plans
  const [withMongo, sqlite] = [beside, alone].map((repo) => planOf(repo).hand.filter(({ path }) => path === 'api/build.gradle.kts').map(({ todo }) => todo).join('\n'))

  // Then the first gets MongoDB's registry starter, SQLite not standing in its way, and no step saying the outbox lacks a database
  assert.match(withMongo, /implementation\("org\.springframework\.modulith:spring-modulith-starter-mongodb"\)/)
  assert.doesNotMatch(withMongo, /spring-modulith-starter-jdbc|the outbox needs a database|doesn't support SQLite/)
  // And the second is told Spring Modulith's registry doesn't support SQLite, not to add a driver it already has
  assert.match(sqlite, /Spring Modulith's event publication registry doesn't support SQLite/)
  assert.doesNotMatch(sqlite, /spring-modulith-starter-(?:jdbc|mongodb)|Add one's driver/)
})

test('on Java 25 the AOT training run is kept off Spring Modulith\'s event publication registry', () => {
  // Given Java 25 event-driven roots whose builds name the JDBC registry on PostgreSQL, and the MongoDB registry on MongoDB
  const jdbc = 'implementation("org.springframework.modulith:spring-modulith-starter-jdbc")'
  const mongodb = 'implementation("org.springframework.modulith:spring-modulith-starter-mongodb")'
  const [relational, document] = [[MARKERS.postgres, jdbc], [MARKERS.mongodb, mongodb]].map((lines) => fixtureRepo({ ...chosenAs('event-driven'), 'api/build.gradle.kts': `${springBuildWith(...lines)}kotlin { jvmToolchain(25) }\n` }))

  // When each plans
  const train = (repo) => changeTo(planOf(repo), 'api/Dockerfile').after.split('\n').find((line) => line.includes('AOTCacheOutput'))
  const [a, b] = [relational, document].map(train)

  // Then neither republishes outstanding events while training, which would query the registry
  for (const line of [a, b]) assert.ok(line.includes(' -Dspring.modulith.events.republish-outstanding-events-on-restart=false '), line)
  // And the JDBC registry, which asks the database its type as the context refreshes, is left out of the training run
  assert.ok(a.includes(' -Dspring.autoconfigure.exclude=org.springframework.modulith.events.config.EventPublicationAutoConfiguration,org.springframework.modulith.events.jdbc.JdbcEventPublicationAutoConfiguration '), a)
  assert.doesNotMatch(b, /autoconfigure\.exclude/)
})

test('the module docs test waits for the root\'s own build to name Modulith\'s test starter, not another root\'s', () => {
  // Given two domain-modules roots with application classes, only the first of which names Modulith's test starter
  const repo = fixtureRepo({
    ...CHOSEN,
    'api/build.gradle.kts': SPRING_BUILD,
    'api/src/main/kotlin/com/acme/shop/ShopApplication.kt': APP_CLASS,
    'admin/build.gradle.kts': SPRING_BUILD.replace(/^.*spring-modulith-starter-test.*\n/m, ''),
    'admin/src/main/kotlin/com/acme/shop/ShopApplication.kt': APP_CLASS,
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then only the first gets the test
  assert.equal(changeTo(plan, 'api/src/test/kotlin/com/acme/shop/ModuleDocumentationTest.kt')?.action, 'create')
  assert.equal(changeTo(plan, 'admin/src/test/kotlin/com/acme/shop/ModuleDocumentationTest.kt'), undefined)
  // And the second is suggested the starter in its own build
  assert.ok(plan.suggested.some(({ path, todo }) => path === 'admin/build.gradle.kts' && /spring-modulith-starter-test/.test(todo)), JSON.stringify(plan.suggested))
})

test('the module docs test documents the class the annotation is on, past a KDoc that mentions a class', () => {
  // Given a root naming Modulith's test starter whose application class has a KDoc after its annotation
  const app = 'package com.acme.shop\n\nimport org.springframework.boot.autoconfigure.SpringBootApplication\n\n@SpringBootApplication(scanBasePackages = ["com.acme"])\n/** Boots the shop: every module class lives under this package. */\n// The entry point.\n@Suppress("unused")\nopen class ShopApplication\n'
  const repo = fixtureRepo({ ...CHOSEN, 'api/build.gradle.kts': SPRING_BUILD, 'api/src/main/kotlin/com/acme/shop/ShopApplication.kt': app })

  // When the planner plans
  const test_ = changeTo(planOf(repo), 'api/src/test/kotlin/com/acme/shop/ModuleDocumentationTest.kt')

  // Then the test documents ShopApplication
  assert.match(test_?.after ?? '', /ApplicationModules\.of\(ShopApplication::class\.java\)/)
})

test('a topic UI in the project\'s own compose file doesn\'t count as running the broker', () => {
  // Given an event-driven root on no database, and a compose file of the project's own running only Kafbat UI
  const repo = fixtureRepo({
    ...chosenAs('event-driven'),
    'api/build.gradle.kts': SPRING_BUILD,
    'compose.yaml': 'services:\n  kafka-ui:\n    image: ghcr.io/kafbat/kafka-ui:v1.5.1\n',
  })

  // When the planner plans
  const plan = planOf(repo)

  // Then a step by hand says the file doesn't run Kafka
  assert.ok(plan.hand.some(({ path, todo }) => path === 'compose.yaml' && /names kafka, which this file doesn't run/.test(todo)), JSON.stringify(plan.hand))
})

test('the topic UI takes a host port no app has, however many apps there are', () => {
  // Given eleven event-driven Spring Boot roots, whose apps take host ports 8080 to 8090
  const roots = Array.from({ length: 11 }, (_, i) => `app${String(i).padStart(2, '0')}`)
  const repo = fixtureRepo({ ...chosenAs('event-driven'), ...Object.fromEntries(roots.map((root) => [`${root}/build.gradle.kts`, SPRING_BUILD])) })

  // When the planner plans
  const override = changeTo(planOf(repo), 'compose.override.yaml').after

  // Then Kafbat UI's host port is none of theirs
  const published = (name) => /"127\.0\.0\.1:(\d+):\d+"/.exec(serviceIn(override, name))[1]
  const apps = roots.map(published)
  assert.ok(apps.includes('8090'), apps.join(' '))
  assert.ok(!apps.includes(published('kafka-ui')), published('kafka-ui'))
})

test('a root the image can\'t run brings no dependency service of its own', () => {
  // Given a root that runs, and one that only imports Spring Boot's BOM and names MongoDB
  const repo = fixtureRepo({
    'api/build.gradle.kts': SPRING_BUILD,
    'lib/build.gradle.kts': `dependencies {\n    implementation(platform("org.springframework.boot:spring-boot-dependencies:4.0.0"))\n    ${MARKERS.mongodb}\n}\n`,
  })

  // When the planner plans
  const base = changeTo(planOf(repo), 'compose.yaml').after

  // Then compose runs no MongoDB
  assert.equal(serviceIn(base, 'mongodb'), null)
})

/**
 * The setup.mjs of a plugins folder holding a copy of core, the shipped packs, and each of [packs],
 * a map of a pack's name to its fragment's source, for a seam no shipped pack uses yet. A pack named
 * like a shipped one takes its place, and may import it from [shipped](name).
 */
function setupWith(packs) {
  const dir = tempDir('setup-plugins-')
  cpSync(join(PLUGINS, 'core'), join(dir, 'core'), { recursive: true, filter: (path) => path !== join(PLUGINS, 'core', 'evals') })
  for (const pack of ['kotlin-spring', 'react', 'web-e2e'].filter((name) => !packs[name])) symlinkSync(join(PLUGINS, pack), join(dir, pack))
  for (const [name, source] of Object.entries(packs)) {
    mkdirSync(join(dir, name))
    // A pack taking a shipped one's place keeps its other files, such as the docs its variants name.
    const own = join(PLUGINS, name)
    for (const entry of existsSync(own) ? readdirSync(own).filter((entry) => entry !== 'skrymer-ai.pack.mjs') : []) symlinkSync(join(own, entry), join(dir, name, entry))
    writeFileSync(join(dir, name, 'skrymer-ai.pack.mjs'), source)
  }
  return join(dir, 'core', 'scripts', 'setup.mjs')
}

/** The URL a fixture pack imports the shipped pack [name] from. */
const shipped = (name) => pathToFileURL(join(PLUGINS, name, 'skrymer-ai.pack.mjs')).href

/** The plan the planner at [script] makes for [repo], on a machine with the [path] given, as its JSON. */
function planWith(script, repo, path = WITH_TOOLS) {
  const result = spawnSync('node', [script, 'plan', '--json'], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: path } })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

/** A stand-in desktop pack, found by its electron-vite config, whose app runs in no container. */
const CONTAINERLESS_PACK = "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true }\n"

/** A desktop app: a React frontend, a Spring Boot backend and the shell the stand-in pack finds. */
const DESKTOP_APP = {
  ...under('frontend', VITE_APP),
  'backend/build.gradle.kts': SPRING_25,
  'desktop/electron.vite.config.ts': '',
}

test('a project with a containerless pack gets no image, compose or monitoring file and no image build, but keeps each root\'s runtime files', () => {
  // Given a desktop app, whose shell's pack is containerless
  const script = setupWith({ desktop: CONTAINERLESS_PACK })
  const repo = fixtureRepo(DESKTOP_APP)

  // When the planner plans
  const plan = planWith(script, repo)

  // Then no Dockerfile, .dockerignore, nginx config, compose file, production overlay or monitoring file is planned, no CI job builds an image, and the backend still gets its monitoring defaults
  assert.deepEqual(plan.changes.map(({ path }) => path).filter((path) => /Dockerfile|dockerignore|nginx|compose|monitoring/.test(path)), [])
  assert.doesNotMatch(changeTo(plan, WORKFLOW).after, /docker build/)
  assert.equal(changeTo(plan, 'backend/src/main/resources/skrymer-ai-defaults.properties').action, 'create')
})

test('a containerless project\'s justfile brings the whole app up by running each root\'s dev command in parallel, and resets nothing in compose', () => {
  // Given a desktop app, whose shell's pack is containerless
  const script = setupWith({ desktop: CONTAINERLESS_PACK })
  const repo = fixtureRepo(DESKTOP_APP)

  // When the planner plans
  const justfile = changeTo(planWith(script, repo), 'justfile').after

  // Then up runs the backend's and the frontend's recipes at once, as just 1.42's [parallel] does, and no recipe runs compose
  assert.match(justfile, /\n\n# Run the whole app from source: every root's dev command at once\n\[parallel\]\nup: backend frontend\n\n/)
  assert.match(justfile, /^backend:\n {4}cd backend && \.\/gradlew bootRun$/m)
  assert.doesNotMatch(justfile, /docker compose|^reset:/m)
})

test('a dependency that runs embedded gets no compose service, and the app neither waits for it nor starts it from the IDE', () => {
  // Given a kotlin-spring pack whose SQLite runs embedded, and a backend on SQLite
  const script = setupWith({
    'kotlin-spring': `import pack from '${shipped('kotlin-spring')}'\nconst sqlite = { name: 'sqlite', marker: /\\borg\\.xerial:sqlite-jdbc\\b/, relational: true, embedded: true }\nexport default { ...pack, container: { ...pack.container, dependencies: [sqlite, ...pack.container.dependencies] } }\n`,
  })
  const repo = fixtureRepo({ 'api/build.gradle.kts': `${SPRING_BUILD}dependencies { runtimeOnly("org.xerial:sqlite-jdbc:3.50.3.0") }\n` })

  // When the planner plans
  const plan = planWith(script, repo)

  // Then compose runs the app alone, waiting on nothing, and no dev config starts a service from compose
  const compose = changeTo(plan, 'compose.yaml').after
  assert.deepEqual([...compose.matchAll(/^ {2}([\w-]+):$/gm)].map(([, name]) => name), ['api', 'prometheus', 'grafana'])
  assert.doesNotMatch(compose, /sqlite|depends_on:\n {6}sqlite/)
  assert.equal(changeTo(plan, 'api/src/main/resources/config/application.properties'), undefined)
})

test('a containerless backend is told each dependency it names must run embedded or by hand, and is never asked for Docker Compose support', () => {
  // Given a desktop app whose backend names PostgreSQL
  const script = setupWith({ desktop: CONTAINERLESS_PACK })
  const repo = fixtureRepo({ ...DESKTOP_APP, 'backend/build.gradle.kts': `${springBuildWith(MARKERS.postgres)}kotlin { jvmToolchain(25) }\n` })

  // When the planner plans
  const { hand } = planWith(script, repo)

  // Then the backend is told PostgreSQL runs in no container setup writes, and no step asks for spring-boot-docker-compose
  assert.deepEqual(hand.filter(({ todo }) => /no container/.test(todo)), [{ path: 'backend', todo: 'the project runs in no container, so postgres must run embedded in the app, or be provided by hand.' }])
  assert.deepEqual(hand.filter(({ todo }) => /spring-boot-docker-compose/.test(todo)), [])
})

test('a backend whose embedded database runs on another\'s driver is that database alone, which runs in no container', () => {
  // Given a desktop app whose backend runs PostgreSQL itself, from the binaries its build downloads, through PostgreSQL's driver
  const script = setupWith({ desktop: CONTAINERLESS_PACK })
  const embedded = 'val postgresBinaries = "https://github.com/theseus-rs/postgresql-binaries/releases/download/18.7.0/postgresql-18.7.0-x86_64-unknown-linux-gnu.tar.gz"\n'
  const repo = fixtureRepo({ ...DESKTOP_APP, 'backend/build.gradle.kts': `${springBuildWith(MARKERS.postgres)}kotlin { jvmToolchain(25) }\n${embedded}` })

  // When the planner plans
  const { hand } = planWith(script, repo)

  // Then the backend is never told PostgreSQL must run embedded or by hand: it does
  assert.deepEqual(hand.filter(({ todo }) => /must run embedded/.test(todo)), [])
})

test('a containerless backend is told which of its variant\'s dev tools no compose runs', () => {
  // Given a desktop app whose backend is on PostgreSQL, and an ADR choosing event-driven, whose dev environment runs Kafka and Kafbat UI
  const script = setupWith({ desktop: CONTAINERLESS_PACK })
  const repo = fixtureRepo({ ...DESKTOP_APP, ...chosenAs('event-driven'), 'backend/build.gradle.kts': `${springBuildWith(MARKERS.postgres)}kotlin { jvmToolchain(25) }\n` })

  // When the planner plans
  const { hand } = planWith(script, repo)

  // Then the backend is told Kafbat UI isn't run, and Kafka must run embedded or by hand
  assert.ok(hand.some(({ path, todo }) => path === 'backend' && todo === 'the project runs in no container, so the event-driven variant\'s Kafbat UI is not run: run it by hand if you want it.'), JSON.stringify(hand))
  assert.ok(hand.some(({ path, todo }) => path === 'backend' && todo === 'the project runs in no container, so kafka must run embedded in the app, or be provided by hand.'))
})

test('in a monorepo a containerless pack takes only the roots under its own app out of containers', () => {
  // Given a desktop app in apps/shop beside a Spring Boot service in services/api
  const script = setupWith({ desktop: CONTAINERLESS_PACK })
  const repo = fixtureRepo({ ...under('apps/shop', DESKTOP_APP), 'services/api/build.gradle.kts': SPRING_25 })

  // When the planner plans
  const plan = planWith(script, repo)

  // Then the service keeps its Dockerfile, its compose service and its CI image build, the desktop app's roots get none, and up runs compose
  const paths = plan.changes.map(({ path }) => path)
  assert.ok(paths.includes('services/api/Dockerfile'))
  assert.deepEqual(paths.filter((path) => path.startsWith('apps/shop/') && /Dockerfile|dockerignore|nginx/.test(path)), [])
  assert.deepEqual([...changeTo(plan, 'compose.yaml').after.matchAll(/^ {2}([\w-]+):$/gm)].map(([, name]) => name), ['services-api', 'prometheus', 'grafana'])
  const jobs = changeTo(plan, WORKFLOW).after.split(/\n(?= {2}[\w-]+:\n)/)
  assert.deepEqual(jobs.filter((job) => /docker build/.test(job)).map((job) => job.trim().split(':')[0]), ['kotlin-spring-services-api'])
  assert.match(changeTo(plan, 'justfile').after, /^up:\n {4}docker compose up --build$/m)
  assert.doesNotMatch(changeTo(plan, 'justfile').after, /\[parallel\]/)
})

test('a containerless project names a just older than 1.42, whose justfile\'s parallel up it can\'t run, and leaves a newer one be', () => {
  // Given a desktop app, and machines whose just is 1.40 and 1.42
  const script = setupWith({ desktop: CONTAINERLESS_PACK })
  const repo = fixtureRepo(DESKTOP_APP)
  const justAt = (version) => {
    const bin = tempDir('skrymer-ai-just-')
    writeFileSync(join(bin, 'just'), `#!/bin/sh\necho "just ${version}"\n`)
    chmodSync(join(bin, 'just'), 0o755)
    return `${bin}:${WITH_TOOLS}`
  }

  // When the planner plans on each
  const [old, current] = ['1.40.0', '1.42.4'].map((version) => planWith(script, repo, justAt(version)).machine)

  // Then only the older just is named, with how to get a newer one
  assert.deepEqual(old.filter((line) => line.startsWith('just')), ["just 1.40 is older than 1.42, so the justfile's up can't run its recipes at once under [parallel]: mise install just, or upgrade just (https://just.systems/man/en/packages.html)."])
  assert.deepEqual(current.filter((line) => line.startsWith('just')), [])
})

test('a pack\'s further dev recipes join the justfile beside its root\'s, each named after the root\'s and run in the root', () => {
  // Given a desktop app whose shell's pack runs its dev server and, as a further recipe, the built app
  const script = setupWith({ desktop: "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, toolchain: 'node', dev: { run: ['pnpm', 'dev'], doc: () => 'Run the shell', recipes: [{ name: 'built', doc: 'Build every part, then run the built app', run: ['pnpm', 'built'] }] } }\n" })
  const repo = fixtureRepo({ ...DESKTOP_APP, 'desktop/package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '^12', onFail: 'ignore' } } }) })

  // When the planner plans
  const justfile = changeTo(planWith(script, repo), 'justfile').after

  // Then up runs the shell's dev recipe with the others, and the built app has a recipe of its own that up leaves out
  assert.match(justfile, /\nup: desktop backend frontend\n/)
  assert.match(justfile, /^# Build every part, then run the built app\ndesktop-built:\n {4}cd desktop && pnpm built$/m)
})

test('a pack may name the runner its root\'s CI job runs on, and every other job keeps ubuntu-latest', () => {
  // Given a desktop app whose shell's pack runs its checks on Ubuntu 24.04
  const script = setupWith({ desktop: "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, toolchain: 'node', check: [['pnpm', 'test']], ciRunsOn: 'ubuntu-24.04' }\n" })
  const repo = fixtureRepo({ ...DESKTOP_APP, 'desktop/package.json': '{}' })

  // When the planner plans the workflow
  const jobs = changeTo(planWith(script, repo), WORKFLOW).after.split(/\n(?= {2}[\w-]+:\n)/)

  // Then the shell's job runs on ubuntu-24.04, and the backend's on ubuntu-latest
  assert.match(jobs.find((job) => job.trim().startsWith('desktop-desktop:')), /\n {4}runs-on: ubuntu-24\.04\n/)
  assert.match(jobs.find((job) => job.trim().startsWith('kotlin-spring-backend:')), /\n {4}runs-on: ubuntu-latest\n/)
})

test('a containerless shell names a variant it can\'t run as unsupported, on the architecture ADR, and leaves the others be', () => {
  // Given a desktop app whose shell's pack can't run the backend's event-driven variant, and ADRs choosing it and domain-modules
  const script = setupWith({ desktop: "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, unsupportedVariants: { 'kotlin-spring': { 'event-driven': 'it needs Kafka, which runs in no container here' } } }\n" })
  const [eventDriven, modules] = ['event-driven', 'domain-modules'].map((variant) => fixtureRepo({ ...DESKTOP_APP, ...chosenAs(variant) }))

  // When the planner plans each
  const [unsupported, supported] = [eventDriven, modules].map((repo) => planWith(script, repo).hand.filter(({ todo }) => /unsupported/.test(todo)))

  // Then only the event-driven ADR is told the variant is unsupported here, and why
  assert.deepEqual(unsupported, [{ path: 'docs/adr/0001-architecture.md', todo: 'chooses kotlin-spring\'s `event-driven` variant, which is unsupported on desktop for now: it needs Kafka, which runs in no container here. Choose another with /core:architecture.' }])
  assert.deepEqual(supported, [])
})

test('a pack\'s further dev recipe runs under the root\'s dev profile, as its main recipe does', () => {
  // Given a shell whose pack runs its root under a dev profile's environment, with a further recipe
  const script = setupWith({ desktop: "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, devProfile: () => ({ environment: { APP_MODE: 'dev' } }), dev: { run: ['pnpm', 'dev'], doc: () => 'Run the shell', recipes: [{ name: 'built', doc: 'Run the built app', run: ['pnpm', 'built'] }] } }\n" })
  const repo = fixtureRepo({ ...DESKTOP_APP })

  // When the planner plans the justfile
  const justfile = changeTo(planWith(script, repo), 'justfile').after

  // Then both the main recipe and the further one carry the profile's environment
  assert.match(justfile, /^desktop:\n {4}cd desktop && APP_MODE=dev pnpm dev$/m)
  assert.match(justfile, /^desktop-built:\n {4}cd desktop && APP_MODE=dev pnpm built$/m)
})

test('a project\'s own justfile is told by hand of each further dev recipe it lacks, and not of one it has', () => {
  // Given a shell with a further recipe, in a project with a justfile of its own lacking it, and one having it
  const script = setupWith({ desktop: "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, dev: { run: ['pnpm', 'dev'], doc: () => 'Run the shell', recipes: [{ name: 'built', doc: 'Run the built app', run: ['pnpm', 'built'] }] } }\n" })
  const [lacking, having] = ['default:\n    @just --list\n', 'desktop-built:\n    cd desktop && pnpm built\n'].map((text) => fixtureRepo({ ...DESKTOP_APP, justfile: text }))

  // When the planner plans each
  const [told, untold] = [lacking, having].map((repo) => planWith(script, repo).hand.filter(({ path }) => path === 'justfile'))

  // Then only the first is told to add the recipe, with what it runs
  assert.deepEqual(told, [{ path: 'justfile', todo: 'add the desktop-built recipe ("Run the built app"): cd desktop && pnpm built.' }])
  assert.deepEqual(untold, [])
})

const RELEASE_WORKFLOW = '.github/workflows/skrymer-ai.release.yml'

/** A stand-in desktop pack whose shell releases installers: its version read from package.json, packaged by pnpm, uncached. */
const RELEASING_PACK = `export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, toolchain: 'node', check: [['pnpm', 'test']],
  release: (root, read, { gradleRetries }) => ({ runsOn: 'ubuntu-24.04', version: ['node', '-p', 'require("./package.json").version'], steps: [{ uses: 'gradle/actions/setup-gradle', with: { 'cache-disabled': true } }, gradleRetries, { run: ['pnpm', 'package'] }], artifacts: ['dist/*.AppImage', 'dist/*.deb'] }) }\n`

/** A desktop app whose shell pins pnpm and has a lockfile. */
const RELEASED_APP = { ...DESKTOP_APP, 'desktop/package.json': JSON.stringify({ version: '1.2.3', devEngines: { packageManager: { name: 'pnpm', version: '^12', onFail: 'ignore' } } }), 'desktop/pnpm-lock.yaml': "lockfileVersion: '9.0'\n" }

test('a pack\'s release becomes a release workflow: a v tag builds, checks the version and publishes, a run by hand only builds, and only the publish job writes', () => {
  // Given a desktop app whose shell's pack releases its installers
  const script = setupWith({ desktop: RELEASING_PACK })
  const repo = fixtureRepo(RELEASED_APP)

  // When the planner plans
  const release = changeTo(planWith(script, repo), RELEASE_WORKFLOW)

  // Then it creates the release workflow: tag and dispatch triggers, a read-only token, an uncached build checking the version against the tag, letting Gradle wait out a rate limit and uploading the installers, and a publish job on tag pushes alone that may write
  assert.equal(release.action, 'create')
  assert.equal(
    unpinned(release.after),
    `# The skrymer-ai release: pushing a v tag builds each root's release and attaches it to a GitHub release.
# Run by hand, it builds without publishing. /core:setup rewrites the jobs between the skrymer-ai markers;
# edits outside them are kept.
name: skrymer-ai release

on:
  push:
    tags: ["v*"]
  workflow_dispatch:

# The token reads only; the publish job alone may write, to create the release.
permissions:
  contents: read

# One release of a ref at a time, never cancelled halfway.
concurrency:
  group: "\${{ github.workflow_ref }}"
  cancel-in-progress: false

jobs:
  # skrymer-ai:start
  build-desktop-desktop:
    name: desktop release in desktop
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    defaults:
      run:
        working-directory: desktop
    steps:
      - uses: actions/checkout@<pin>
        with:
          persist-credentials: false
      - uses: jdx/mise-action@<pin>
        with:
          install_args: node pnpm
          working_directory: desktop
          cache: false
      - run: pnpm install --frozen-lockfile
      - name: "Check the version is the tag's"
        if: "startsWith(github.ref, 'refs/tags/')"
        run: "version=\\"$(node -p 'require(\\"./package.json\\").version')\\"\\nif [ \\"$version\\" != \\"\${GITHUB_REF_NAME#v}\\" ]; then\\n  echo \\"::error::The version is $version, but the tag is $GITHUB_REF_NAME. Tag v$version, or set the version to \${GITHUB_REF_NAME#v} and tag that commit.\\"\\n  exit 1\\nfi"
      - uses: gradle/actions/setup-gradle@<pin>
        with:
          cache-disabled: true
      - name: Let Gradle wait out a rate limit
        run: "mkdir -p \\"\${GRADLE_USER_HOME:-$HOME/.gradle}\\"\\nprintf '%s\\\\n' '' 'systemProp.org.gradle.internal.repository.max.tentatives=6' 'systemProp.org.gradle.internal.repository.initial.backoff=2000' >> \\"\${GRADLE_USER_HOME:-$HOME/.gradle}/gradle.properties\\""
      - run: pnpm package
      - uses: actions/upload-artifact@<pin>
        with:
          name: release-desktop-desktop
          path: "desktop/dist/*.AppImage\\ndesktop/dist/*.deb"
          if-no-files-found: error
  publish:
    name: Publish the release
    needs: [build-desktop-desktop]
    if: "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/')"
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: write # to create the release and attach its files
    steps:
      - uses: actions/download-artifact@<pin>
        with:
          pattern: "release-*"
          path: release
          merge-multiple: true
      - env:
          GH_TOKEN: "\${{ github.token }}"
        run: "gh release create \\"$GITHUB_REF_NAME\\" --repo \\"$GITHUB_REPOSITORY\\" --verify-tag --generate-notes release/*"
  # skrymer-ai:end
`
  )
})

test('every job of the shipped packs that runs Gradle on the runner lets it wait out a rate limit first, in CI and in the release', () => {
  // Given a Spring Boot root beside a desktop shell, both on the shipped packs
  const repo = fixtureRepo({ ...RELEASED_APP, 'api/build.gradle.kts': SPRING_BUILD })

  // When the planner plans
  const plan = planOf(repo)
  const [ci, release] = [WORKFLOW, RELEASE_WORKFLOW].map((path) => unpinned(changeTo(plan, path).after))

  // Then every setup-gradle step, one in each backend's and shell's CI job and one in the release's build, is followed at once by the retries
  const setUp = (workflow) => workflow.match(/- uses: gradle\/actions\/setup-gradle@<pin>\n/g)?.length
  const retried = (workflow) => workflow.match(/- uses: gradle\/actions\/setup-gradle@<pin>\n(?: {8}.*\n)* {6}- name: Let Gradle wait out a rate limit\n {8}run: .*max\.tentatives=6.*initial\.backoff=2000/g)?.length
  for (const job of ['kotlin-spring-api', 'desktop-desktop']) assert.match(ci, new RegExp(`^  ${job}:$`, 'm'))
  assert.equal(retried(ci), setUp(ci))
  assert.ok(setUp(ci) >= 2, ci)
  assert.equal(setUp(release), 1)
  assert.equal(retried(release), 1)
})

test('a project none of whose packs releases gets no release workflow', () => {
  // Given a desktop app whose shell's pack has no release
  const script = setupWith({ desktop: "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, toolchain: 'node', check: [['pnpm', 'test']] }\n" })
  const repo = fixtureRepo(RELEASED_APP)

  // When the planner plans
  const plan = planWith(script, repo)

  // Then the check workflow is planned, and no release workflow
  assert.ok(changeTo(plan, WORKFLOW))
  assert.equal(changeTo(plan, RELEASE_WORKFLOW), undefined)
})

test('check reports a release workflow whose jobs drifted from the pack, and keeps edits outside its markers', () => {
  // Given a desktop app set up with its release workflow, then one with its build's steps edited, and one with a line added above the jobs
  const script = setupWith({ desktop: RELEASING_PACK })
  const [drifted, kept] = [0, 1].map(() => fixtureRepo(RELEASED_APP))
  const after = changeTo(planWith(script, drifted), RELEASE_WORKFLOW).after
  for (const repo of [drifted, kept]) mkdirSync(join(repo, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(drifted, RELEASE_WORKFLOW), after.replace('- run: pnpm package\n', ''))
  writeFileSync(join(kept, RELEASE_WORKFLOW), after.replace('jobs:\n', '# Ours.\njobs:\n'))

  // When the planner plans each, and checks the drifted one
  const [fixed, left] = [drifted, kept].map((repo) => changeTo(planWith(script, repo), RELEASE_WORKFLOW))
  const checked = spawnSync('node', [script, 'check'], { cwd: drifted, encoding: 'utf8', env: { ...process.env, PATH: WITH_TOOLS } })

  // Then the drifted build gets its step back, check fails naming the file, and the edit outside the markers is no change
  assert.equal(fixed.action, 'update')
  assert.equal(fixed.after, after)
  assert.equal(checked.status, 1)
  assert.match(checked.stdout, /skrymer-ai\.release\.yml/)
  assert.equal(left, undefined)
})

test('a project in a folder of its repo releases on tags of its own, the folder\'s slug before the v, so projects sharing a repo never release on each other\'s tags', () => {
  // Given a repo whose releasing desktop app sits in apps/desktop
  const script = setupWith({ desktop: RELEASING_PACK })
  const repo = gitRepo(under('apps/desktop', RELEASED_APP))

  // When the planner plans in the project
  const plan = planWith(script, join(repo, 'apps', 'desktop'))

  // Then its release workflow runs on apps__desktop/v tags, and its version check strips that prefix and names it
  const release = changeTo(plan, '../../.github/workflows/skrymer-ai-apps__desktop.release.yml').after
  assert.match(release, /^ {4}tags: \["apps__desktop\/v\*"\]$/m)
  assert.match(release, /\$\{GITHUB_REF_NAME#apps__desktop\/v\}/)
  assert.match(release, /Tag apps__desktop\/v\$version/)
  assert.doesNotMatch(release, /#v\}/)
})

test('a release workflow\'s file is one no project\'s check workflow can be named, even a project in a folder called release', () => {
  // Given a repo with a releasing desktop app at its top, and another in a folder named release
  const script = setupWith({ desktop: RELEASING_PACK })
  const repo = gitRepo({ ...RELEASED_APP, ...under('release', RELEASED_APP) })

  // When the planner plans in each
  const [top, folder] = [repo, join(repo, 'release')].map((dir) => planWith(script, dir).changes.map(({ path }) => path).filter((path) => path.includes('.github/workflows/')))

  // Then the four workflows have four names: the folder's check workflow is skrymer-ai-release.yml, and the release workflows end in .release.yml
  assert.deepEqual(top, ['.github/workflows/skrymer-ai.yml', '.github/workflows/skrymer-ai.release.yml'])
  assert.deepEqual(folder, ['../.github/workflows/skrymer-ai-release.yml', '../.github/workflows/skrymer-ai-release.release.yml'])
})

test('a release workflow no root releases any more is deleted, and check reports it; one edited outside its markers is left, with what to do', () => {
  // Given a desktop app set up with its release workflow, as written and with a line of its own above the jobs, whose pack then stops releasing
  const before = changeTo(planWith(setupWith({ desktop: RELEASING_PACK }), fixtureRepo(RELEASED_APP)), RELEASE_WORKFLOW).after
  const script = setupWith({ desktop: "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, toolchain: 'node', check: [['pnpm', 'test']] }\n" })
  const [stale, edited] = [0, 1].map(() => fixtureRepo(RELEASED_APP))
  for (const repo of [stale, edited]) mkdirSync(join(repo, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(stale, RELEASE_WORKFLOW), before)
  writeFileSync(join(edited, RELEASE_WORKFLOW), before.replace('jobs:\n', '# Ours.\njobs:\n'))

  // When the planner plans each, and checks the stale one
  const [deleted, left] = [stale, edited].map((repo) => planWith(script, repo))
  const checked = spawnSync('node', [script, 'check'], { cwd: stale, encoding: 'utf8', env: { ...process.env, PATH: WITH_TOOLS } })

  // Then the unedited workflow is deleted and check fails naming it, and the edited one is kept with a todo to delete it
  assert.equal(changeTo(deleted, RELEASE_WORKFLOW).action, 'delete')
  assert.equal(checked.status, 1)
  assert.match(checked.stdout, /skrymer-ai\.release\.yml/)
  assert.equal(changeTo(left, RELEASE_WORKFLOW), undefined)
  assert.deepEqual(left.hand.filter(({ path }) => path === RELEASE_WORKFLOW), [{ path: RELEASE_WORKFLOW, todo: 'no root releases any more: delete the file, keeping what you added to it elsewhere.' }])
})

test('a pack may give its check job more minutes than the default 30, for a check that packages and drives installers', () => {
  // Given a desktop app whose shell's pack gives its job 45 minutes
  const script = setupWith({ desktop: "export default { detect: { files: ['electron.vite.config.ts'] }, containerless: true, toolchain: 'node', check: [['pnpm', 'test']], ciTimeoutMinutes: 45 }\n" })
  const repo = fixtureRepo(RELEASED_APP)

  // When the planner plans
  const workflow = changeTo(planWith(script, repo), WORKFLOW).after

  // Then the shell's job has 45 minutes, and the others keep 30
  assert.match(workflow, /^ {2}desktop-desktop:\n(?: {4}.*\n)*? {4}timeout-minutes: 45$/m)
  assert.match(workflow, /^ {2}kotlin-spring-backend:\n(?: {4}.*\n)*? {4}timeout-minutes: 30$/m)
})

/** The react pack's stack starter at [path], under create/stack/. */
const stackStarter = (path) => readFileSync(join(dirname(SETUP), '..', '..', 'react', 'create', 'stack', path), 'utf8')

/** The minutes [text] gives the limit [pattern] captures, written as `<n> * 60_000`. */
const minutesIn = (text, pattern) => {
  const found = pattern.exec(text)
  assert.ok(found, `no ${pattern} in the stack starter`)
  return Number(found[1])
}

/**
 * The most a web-e2e job spends before Playwright starts and after it stops: the checkout, mise, the
 * install, the browsers with their system packages, and the report's upload.
 */
const AROUND_PLAYWRIGHT_MINUTES = 10

test('a frontend running the stack gives its web-e2e job the minutes for the stack\'s own limits to fire first, and one without keeps 30', () => {
  // Given a frontend holding the react pack's stack project, and one with Playwright alone
  const stacked = gitRepo({
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'web/playwright.config.ts': stackStarter('playwright.config.ts'),
    'web/e2e/stack/stack.setup.ts': stackStarter('e2e/stack/stack.setup.ts'),
    'web/e2e/stack/stack.teardown.ts': stackStarter('e2e/stack/stack.teardown.ts'),
  })
  const mocked = gitRepo({
    'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
    'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'web/playwright.config.ts': 'export default {}\n',
  })

  // When setup plans each
  const [withStack, without] = [stacked, mocked].map((repo) => changeTo(JSON.parse(runInGit(repo, 'plan', '--json').stdout), WORKFLOW).after)

  // Then the stack's setup and teardown fit inside Playwright's global timeout, which skips the teardown projects when it fires
  const global = minutesIn(stackStarter('playwright.config.ts'), /globalTimeout: (\d+) \* 60_000/)
  const setup = minutesIn(stackStarter('e2e/stack/stack.setup.ts'), /setup\.setTimeout\((\d+) \* 60_000\)/)
  const teardown = minutesIn(stackStarter('e2e/stack/stack.teardown.ts'), /teardown\.setTimeout\((\d+) \* 60_000\)/)
  assert.ok(setup + teardown < global, `setup ${setup} + teardown ${teardown} must fit inside the global timeout ${global}`)
  // And the stack frontend's job outlasts the global timeout and the steps around Playwright, so GitHub never cancels it first
  const minutes = Number(/^ {2}web-e2e-web:\n(?: {4}.*\n)*? {4}timeout-minutes: (\d+)$/m.exec(withStack)?.[1])
  assert.ok(minutes >= global + AROUND_PLAYWRIGHT_MINUTES, `the job's ${minutes} minutes must cover the global timeout ${global} and ${AROUND_PLAYWRIGHT_MINUTES} around it`)
  // And a frontend without the stack keeps the default 30
  assert.match(without, /^ {2}web-e2e-web:\n(?: {4}.*\n)*? {4}timeout-minutes: 30$/m)
})

test('a frontend running the stack restores the Gradle cache read-only and names its module cache, which the stack’s image builds read', () => {
  // Given a frontend holding the react pack's stack project, and one with Playwright alone
  const app = { 'web/package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }), 'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n" }
  const stacked = gitRepo({ ...app, 'web/playwright.config.ts': stackStarter('playwright.config.ts'), 'web/e2e/stack/stack.setup.ts': stackStarter('e2e/stack/stack.setup.ts') })
  const mocked = gitRepo({ ...app, 'web/playwright.config.ts': 'export default {}\n' })

  // When setup plans each
  const [withStack, without] = [stacked, mocked].map((repo) => unpinned(changeTo(JSON.parse(runInGit(repo, 'plan', '--json').stdout), WORKFLOW).after))

  // Then the stack's job restores the Gradle cache without saving one, and names its module cache for compose before Playwright runs
  assert.match(
    withStack,
    /- uses: gradle\/actions\/setup-gradle@<pin>\n {8}with:\n {10}cache-read-only: true\n {6}- name: "Name the Gradle module cache for the stack's image builds"\n {8}run: "mkdir -p \\"\$HOME\/\.gradle\/caches\/modules-2\\"\\necho \\"GRADLE_RO_CACHE=\$HOME\/\.gradle\/caches\/modules-2\\" >> \\"\$GITHUB_ENV\\""\n(?: {6}.*\n)*? {6}- run: pnpm exec playwright test\n/
  )
  // And a frontend without the stack gets neither
  assert.doesNotMatch(without, /setup-gradle|GRADLE_RO_CACHE/)
})

/** A react root at web/ generating its client and its MSW handlers from the backend's document, its ESLint config [eslint]. */
const generatingApp = (eslint) => ({
  'api/build.gradle.kts': SPRING_BUILD,
  'api/openapi.json': '{}\n',
  'web/package.json': JSON.stringify({ scripts: { build: 'vite build', test: 'vitest run', 'generate:api': 'openapi-ts' }, dependencies: { react: '^19.0.0' }, devDependencies: { msw: '3.0.10' } }),
  'web/stryker.config.json': STRYKER_VITEST,
  'web/playwright.config.ts': '',
  'web/openapi-ts.config.ts': 'export default { input: "../api/openapi.json", output: "src/api/generated", plugins: ["@hey-api/sdk", "msw"] }\n',
  'web/src/api/generated/client.gen.ts': '// generated\n',
  'web/eslint.config.js': eslint,
})

test('a React root at the project\'s top on Prettier is asked to leave setup\'s CLAUDE.md, workflows and .claude/ out of it, until its ignores do, and check reports it', () => {
  // Given a React app at the project's top on Prettier, adopted with setup alone, and the same app once its .prettierignore holds the wizard's lines
  const app = { 'package.json': JSON.stringify({ scripts: { build: 'vite build', test: 'vitest run' }, dependencies: { react: '^19.0.0' }, devDependencies: { prettier: '3.10.1' } }), 'stryker.config.json': STRYKER_VITEST, 'playwright.config.ts': '' }
  const adopted = fixtureRepo(app)
  const ignoring = fixtureRepo({ ...app, '.prettierignore': 'node_modules/\n\n# The skrymer-ai workflow keeps these as it writes them.\n.claude/\nCLAUDE.md\n.github/workflows/skrymer-ai*.yml\n' })
  // And a frontend on Prettier in a folder beside a backend, with no .prettierignore
  const beside = fixtureRepo({ 'api/build.gradle.kts': SPRING_BUILD, ...Object.fromEntries(Object.entries(app).map(([path, content]) => [`web/${path}`, content])) })

  // When each is planned, and the adopted one checked
  const [unignored, ignored, inFolder] = [adopted, ignoring, beside].map((repo) => planOf(repo).hand.filter(({ path }) => path.endsWith('.prettierignore')))
  const checked = runSetup(adopted, 'check')

  // Then the adopted one is named the three lines by hand, and check reports it; the ignoring one and the one in a folder are asked for nothing
  assert.deepEqual(unignored.map(({ path }) => path), ['.prettierignore'])
  assert.match(unignored[0].todo, /^leaves out \.claude\/, CLAUDE\.md, \.github\/workflows\/skrymer-ai\*\.yml, which setup keeps as it writes them/)
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.split('\n').includes(`- .prettierignore: ${unignored[0].todo}`), checked.stdout)
  assert.deepEqual(ignored, [])
  assert.deepEqual(inFolder, [])
})

test('a desktop shell at the project\'s top is asked to leave the workflow\'s files out of Prettier, as a React root there is, and check reports it until its ignores do', () => {
  // Given a desktop shell at the project's top on Prettier, set up with setup alone, its .prettierignore holding its build's folders, and one holding the lines too
  const shell = { 'electron.vite.config.ts': '', 'package.json': JSON.stringify({ devDependencies: { electron: '45.7.0', prettier: '3.10.2' } }), '.prettierignore': 'out\ndist\n' }
  const [adopted, ignoring] = [shell, { ...shell, '.prettierignore': 'out\ndist\n.claude/\nCLAUDE.md\n.github/workflows/skrymer-ai*.yml\n' }].map(fixtureRepo)
  // And one whose own config formats nothing
  const ownFormat = fixtureRepo({ ...shell, '.claude/skrymer-ai.config.mjs': "import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig({ stacks: { desktop: { roots: ['.'], format: [] } } })\n" })

  // When each is planned and checked
  const steps = [adopted, ignoring, ownFormat].map((repo) => planOf(repo).hand.filter(({ path }) => path === '.prettierignore'))
  const reported = [adopted, ignoring].map((repo) => runSetup(repo, 'check').stdout.includes('- .prettierignore: leaves out .claude/'))

  // Then only the one whose Prettier reaches the files is named the lines, once, and check reports it alone
  assert.deepEqual(steps.map((each) => each.length), [1, 0, 0])
  assert.match(steps[0][0].todo, /^leaves out \.claude\/, CLAUDE\.md, \.github\/workflows\/skrymer-ai\*\.yml, which setup keeps as it writes them/)
  assert.deepEqual(reported, [true, false])
})

test('a React root at the top of a project in a folder of its repo is asked for no workflows line, as setup writes the workflows at the repo\'s top', () => {
  // Given a repo whose project, a React app on Prettier at its own top, sits in apps/site, its .prettierignore holding .claude/ and CLAUDE.md
  const app = { 'package.json': JSON.stringify({ scripts: { build: 'vite build', test: 'vitest run' }, dependencies: { react: '^19.0.0' }, devDependencies: { prettier: '3.10.1' } }), 'stryker.config.json': STRYKER_VITEST, 'playwright.config.ts': '', '.prettierignore': '.claude/\nCLAUDE.md\n' }
  const repo = gitRepo({ ...Object.fromEntries(Object.entries(app).map(([path, content]) => [`apps/site/${path}`, content])), 'README.md': 'Mono\n' })

  // When setup plans in the project
  const plan = JSON.parse(runInGit(join(repo, 'apps', 'site'), 'plan', '--json').stdout)

  // Then no step names its .prettierignore
  assert.deepEqual(plan.hand.filter(({ path }) => path.endsWith('.prettierignore')), [])
})

/** The web-e2e pack's MSW lint preset, which setup copies into a frontend generating its handlers. */
const MSW_PRESET_SOURCE = readFileSync(join(PLUGINS, 'web-e2e', 'lint', 'eslint-msw.mjs'), 'utf8')

test('a frontend generating its MSW handlers gets the web-e2e MSW lint preset copied in, and check reports a copy that differs from the release\'s', () => {
  // Given a frontend generating its handlers with no copy of the preset, and one whose copy differs from the pack's
  const wired = 'import { mswBans } from "./eslint/msw-bans.mjs"\n\nexport default [...mswBans({ generatedHandlers: true })]\n'
  const fresh = fixtureRepo(generatingApp(wired))
  const stale = fixtureRepo({ ...generatingApp(wired), 'web/eslint/msw-bans.mjs': MSW_PRESET_SOURCE.replace('mswBans', 'oldBans') })

  // When each is planned, and the stale one checked
  const [created, updated] = [fresh, stale].map((repo) => changeTo(planOf(repo), 'web/eslint/msw-bans.mjs'))
  const checked = runSetup(stale, 'check')

  // Then the first gets the pack's preset, the second gets it back, and check names the copy as drift
  assert.equal(created.action, 'create')
  assert.equal(created.after, MSW_PRESET_SOURCE)
  assert.equal(updated.action, 'update')
  assert.equal(updated.after, MSW_PRESET_SOURCE)
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.split('\n').includes('- web/eslint/msw-bans.mjs: setup would update it.'), checked.stdout)
})

test('setup reports a frontend generating its MSW handlers whose ESLint config lacks the preset, or spreads it without generatedHandlers, and check flags each, without editing the config', () => {
  // Given a frontend generating its handlers whose ESLint config spreads no preset, and one spreading it without the ban
  const missing = 'export default [{ ignores: ["dist", ".stryker-tmp"] }]\n'
  const withoutBan = 'import { mswBans } from "./eslint/msw-bans.mjs"\n\nexport default [{ ignores: [".stryker-tmp"] }, ...mswBans()]\n'
  const repos = [missing, withoutBan].map((eslint) => fixtureRepo({ ...generatingApp(eslint), 'web/eslint/msw-bans.mjs': MSW_PRESET_SOURCE }))

  // When each is planned and checked
  const [noPreset, noBan] = repos.map((repo) => ({ plan: planOf(repo), check: runSetup(repo, 'check') }))

  // Then each is one step by hand at its ESLint config: import and spread the preset with the ban on, or turn the ban on
  const at = ({ plan }) => plan.hand.filter(({ path }) => path === 'web/eslint.config.js')
  assert.equal(at(noPreset).length, 1)
  assert.match(at(noPreset)[0].todo, /^import \{ mswBans \} from "\.\/eslint\/msw-bans\.mjs"[^]*\.\.\.mswBans\(\{ generatedHandlers: true \}\) last/)
  assert.equal(at(noBan).length, 1)
  assert.match(at(noBan)[0].todo, /generatedHandlers: true/)
  // And check flags each, while the plan leaves the ESLint config as written
  for (const each of [noPreset, noBan]) {
    assert.equal(each.check.status, 1)
    assert.ok(each.check.stdout.split('\n').includes(`- web/eslint.config.js: ${at(each)[0].todo}`), each.check.stdout)
    assert.equal(changeTo(each.plan, 'web/eslint.config.js'), undefined)
  }
})

test('a web-e2e at another version than core leaves the copy as it is and is named by hand, so an older pack never rewrites a newer copy', () => {
  // Given plugins whose web-e2e is at an older version than core, and a frontend generating its handlers whose copy is the release's
  const script = setupWith({})
  const plugins = dirname(dirname(dirname(script)))
  rmSync(join(plugins, 'web-e2e'))
  cpSync(join(PLUGINS, 'web-e2e'), join(plugins, 'web-e2e'), { recursive: true, filter: (path) => !path.includes(`${join('web-e2e', 'evals')}`) })
  const manifest = join(plugins, 'web-e2e', '.claude-plugin', 'plugin.json')
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), version: '0.0.1' }))
  writeFileSync(join(plugins, 'web-e2e', 'lint', 'eslint-msw.mjs'), '// an older preset\n')
  const wired = 'import { mswBans } from "./eslint/msw-bans.mjs"\n\nexport default [...mswBans({ generatedHandlers: true })]\n'
  const repo = fixtureRepo({ ...generatingApp(wired), 'web/eslint/msw-bans.mjs': MSW_PRESET_SOURCE })

  // When the planner plans
  const plan = planWith(script, repo)

  // Then the copy is left alone, and a step by hand at it names both versions and the update
  assert.equal(changeTo(plan, 'web/eslint/msw-bans.mjs'), undefined)
  const steps = plan.hand.filter(({ path }) => path === 'web/eslint/msw-bans.mjs')
  assert.equal(steps.length, 1)
  const core = JSON.parse(readFileSync(join(PLUGINS, 'core', '.claude-plugin', 'plugin.json'), 'utf8')).version
  assert.ok(steps[0].todo.includes('0.0.1') && steps[0].todo.includes(core), steps[0].todo)
  assert.match(steps[0].todo, /update the plugins/)
})

test('a frontend that no longer uses msw, holding the copy setup made, is asked to delete it, which setup leaves to the user', () => {
  // Given a frontend that dropped msw and its Hey API plugin, still holding the copy
  const app = generatingApp('export default []\n')
  const { msw: _, ...devDependencies } = JSON.parse(app['web/package.json']).devDependencies
  const manifest = JSON.stringify({ ...JSON.parse(app['web/package.json']), devDependencies })
  const repo = fixtureRepo({ ...app, 'web/package.json': manifest, 'web/openapi-ts.config.ts': app['web/openapi-ts.config.ts'].replace(', "msw"', ''), 'web/eslint/msw-bans.mjs': MSW_PRESET_SOURCE })

  // When it is planned and checked
  const plan = planOf(repo)
  const checked = runSetup(repo, 'check')

  // Then a step by hand at the copy asks to delete it, check flags it, and the plan neither rewrites nor deletes it
  const steps = plan.hand.filter(({ path }) => path === 'web/eslint/msw-bans.mjs')
  assert.equal(steps.length, 1)
  assert.match(steps[0].todo, /delete it/)
  assert.ok(checked.stdout.split('\n').includes(`- web/eslint/msw-bans.mjs: ${steps[0].todo}`), checked.stdout)
  assert.equal(changeTo(plan, 'web/eslint/msw-bans.mjs'), undefined)
})

/** A stand-in pack the wizard builds `tiny` from, whose starters are this release's. */
const TINY_PACK = `export default {
  detect: { files: ['tiny.txt'] },
  create: {
    title: 'Tiny',
    steps: ({ name }) => [
      { name: 'Write notes.txt', write: 'notes.txt', content: () => 'new for ' + name + '\\n' },
      { name: 'Write edited.txt', write: 'edited.txt', content: () => 'new\\n' },
      { name: 'Write same.txt', write: 'same.txt', content: () => 'same\\n' },
      { name: 'Write added.txt', write: 'added.txt', content: () => 'added\\n' },
    ],
  },
}
`

/** The marketplace's repository at the older release [tag], whose stand-in wizard writes the tiny stack's starters as they were. */
function olderRelease(tag) {
  const repo = tempDir('setup-release-')
  const wizard = `export async function creators() { return { tiny: {} } }
export function readAnswers(text) { return JSON.parse(text) }
export function plan(dir, { name }) {
  return [['notes.txt', 'old for ' + name + '\\n'], ['edited.txt', 'old\\n'], ['same.txt', 'same\\n'], ['dropped.txt', 'dropped\\n']].map(([path, content]) => ({ name: 'Write ' + path, write: path, content: () => content }))
}
`
  mkdirSync(join(repo, 'plugins', 'core', 'scripts'), { recursive: true })
  writeFileSync(join(repo, 'plugins', 'core', 'scripts', 'new.mjs'), wizard)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Release')
  git(repo, 'tag', tag)
  return repo
}

/** A project's settings, its marketplace at [url] pinned to [ref] when given. */
const pinnedSettings = (url, ref) => `${JSON.stringify({ extraKnownMarketplaces: { 'skrymer-ai': { source: { source: 'git', url, ...(ref && { ref }) } } } }, null, 2)}\n`

/**
 * A project the wizard made for the tiny stack, its [answers] recorded, its marketplace at [url]
 * pinned to [ref] when given, holding [files], all in the wizard's one commit.
 */
function wizardProject(answers, url, files = {}, ref) {
  const repo = fixtureRepo({
    '.claude/skrymer-ai.answers.json': `${JSON.stringify({ name: 'shop', stacks: ['tiny'], github: 'no', ...answers }, null, 2)}\n`,
    '.claude/settings.json': pinnedSettings(url, ref),
    ...files,
  })
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Start shop on the skrymer-ai workflow')
  return repo
}

/** The files the older release's wizard wrote, as a project holds them: notes.txt untouched, edited.txt and same.txt edited, dropped.txt kept. */
const OLDER_STARTERS = { 'notes.txt': 'old for shop\n', 'edited.txt': 'old, and mine\n', 'same.txt': 'same, and mine\n', 'dropped.txt': 'dropped\n' }

/** Runs the planner at [script] in [repo] with [args], on the tests' machine. */
const runWith = (script, repo, ...args) => spawnSync('node', [script, ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: WITH_TOOLS } })

test('a project the wizard made at an older release is told each starter file this release changed, with the starter diff, and its answers move to this release', () => {
  // Given a project made at v0.0.1, the marketplace's repository holding that release
  const script = setupWith({ tiny: TINY_PACK })
  const repo = wizardProject({ release: 'v0.0.1' }, olderRelease('v0.0.1'), OLDER_STARTERS)

  // When the planner plans, as JSON and for a person, and checks
  const plan = planWith(script, repo)
  const shown = runWith(script, repo, 'plan').stdout
  const checked = runWith(script, repo, 'check')

  // Then each starter the release changed, added or dropped is a step by hand saying how the project holds it, and the one it left alone is not
  const todo = (path) => plan.hand.find((step) => step.path === path)?.todo
  assert.equal(todo('notes.txt'), `the wizard wrote it from v0.0.1's starter, which ${RELEASE} changed, and the project hasn't changed it: replace it with ${RELEASE}'s, as the starter diff shows.`)
  assert.equal(todo('edited.txt'), `the wizard wrote it from v0.0.1's starter, which ${RELEASE} changed, and the project has changed it since: apply the starter diff by hand, keeping the project's own changes.`)
  assert.equal(todo('added.txt'), `${RELEASE}'s wizard writes this starter, which v0.0.1's didn't: add it as the starter diff shows, unless the project has no use for it.`)
  assert.equal(todo('dropped.txt'), `${RELEASE}'s wizard no longer writes this v0.0.1 starter, which moved or went: delete it, unless the project still uses it.`)
  assert.equal(todo('same.txt'), undefined)
  // Then the plan carries both releases' content, and shows the starter diffs after the file changes
  assert.equal(plan.starters.since, 'v0.0.1')
  assert.deepEqual(plan.starters.files.find(({ path }) => path === 'notes.txt'), { path: 'notes.txt', change: 'changed', state: 'untouched', before: 'old for shop\n', after: 'new for shop\n' })
  assert.ok(shown.includes(`Starter changes since v0.0.1, from the wizard's plan for this project's answers at v0.0.1 and at ${RELEASE}:\n`), shown)
  assert.match(shown, /--- a\/notes\.txt\n\+\+\+ b\/notes\.txt\n@@ [^\n]+\n-old for shop\n\+new for shop\n/)
  // Then the answers record this release, so the next run names only what a later release changes
  assert.equal(JSON.parse(changeTo(plan, '.claude/skrymer-ai.answers.json').after).release, RELEASE)
  // Then check reports each as drift
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.split('\n').includes(`- notes.txt: ${todo('notes.txt')}`), checked.stdout)
})

test("a project the wizard made before it recorded its release is told the starters changed since the release its first commit's settings pinned", () => {
  // Given a project whose answers record no release, its wizard commit pinning v0.0.1
  const script = setupWith({ tiny: TINY_PACK })
  const url = olderRelease('v0.0.1')
  const repo = wizardProject({}, url, OLDER_STARTERS, 'v0.0.1')

  // When the planner plans
  const plan = planWith(script, repo)

  // Then the starters are compared with v0.0.1's, and the answers start recording the release
  assert.equal(plan.starters.since, 'v0.0.1')
  assert.ok(plan.hand.some(({ path }) => path === 'notes.txt'), JSON.stringify(plan.hand))
  assert.equal(JSON.parse(changeTo(plan, '.claude/skrymer-ai.answers.json').after).release, RELEASE)
})

/** The step by hand at the answers when the commit that added them pins [pin], a release whose wizard records it. */
const pinnedAt = (pin) => `records no release, and the commit that added it already pins ${pin}, whose wizard would have recorded one, as a squashed history or a pin bumped in that commit does, so setup can't name the starter files changed since: add "release": "v<x.y.z>" with the tag the wizard ran at, such as "v0.4.0", then run /core:setup again.`
const PINNED_AT_RELEASE = pinnedAt(RELEASE)

/** Asserts that [repo], planned and checked by [script], names [todo] at the answers and writes no release. */
function assertNoInferredRelease(script, repo, todo) {
  const plan = planWith(script, repo)
  const checked = runWith(script, repo, 'check')
  assert.equal(plan.hand.find(({ path }) => path === '.claude/skrymer-ai.answers.json')?.todo, todo)
  assert.equal(plan.starters, null)
  assert.equal(changeTo(plan, '.claude/skrymer-ai.answers.json'), undefined)
  assert.equal(checked.status, 1)
  assert.ok(checked.stdout.split('\n').includes(`- .claude/skrymer-ai.answers.json: ${todo}`), checked.stdout)
}

test("a squashed project whose one commit pins this release, its answers recording none, is asked for its release, not taken to be current", () => {
  // Given a project squashed to one commit, its answers recording no release and its settings pinning this one
  const script = setupWith({ tiny: TINY_PACK })
  const repo = wizardProject({}, join(tempDir('setup-nowhere-'), 'missing'), OLDER_STARTERS, RELEASE)

  // When the planner plans and checks
  // Then a step by hand asks for the release, and no release is written
  assertNoInferredRelease(script, repo, PINNED_AT_RELEASE)
})

test('a project whose one commit pins a release newer than setup, its answers recording none, is asked for its release, not left without a word', () => {
  // Given a project squashed to one commit, its answers recording no release and its settings pinning a later release
  const script = setupWith({ tiny: TINY_PACK })
  const repo = wizardProject({}, join(tempDir('setup-nowhere-'), 'missing'), OLDER_STARTERS, 'v99.0.0')

  // When the planner plans and checks
  // Then a step by hand asks for the release, and no release is written
  assertNoInferredRelease(script, repo, pinnedAt('v99.0.0'))
})

test('a project whose answers were committed with the bump to this release, recording none, is asked for its release', () => {
  // Given a project made at v0.0.1 whose answers file was first committed with the pin bumped to this release
  const script = setupWith({ tiny: TINY_PACK })
  const url = olderRelease('v0.0.1')
  const repo = wizardProject({}, url, OLDER_STARTERS, 'v0.0.1')
  git(repo, 'rm', '-q', '--cached', '.claude/skrymer-ai.answers.json')
  git(repo, 'commit', '--amend', '-qm', 'Start shop without its answers')
  writeFileSync(join(repo, '.claude/settings.json'), pinnedSettings(url, RELEASE))
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', `Move to ${RELEASE}, with the answers`)

  // When the planner plans and checks
  // Then a step by hand asks for the release, and no release is written
  assertNoInferredRelease(script, repo, PINNED_AT_RELEASE)
})

test('a shallow clone of a project whose answers record no release infers none, and is asked for its release', () => {
  // Given a project made at v0.0.1 and bumped to this release, cloned with only its last commit
  const script = setupWith({ tiny: TINY_PACK })
  const url = olderRelease('v0.0.1')
  const origin = wizardProject({}, url, OLDER_STARTERS, 'v0.0.1')
  writeFileSync(join(origin, '.claude/settings.json'), pinnedSettings(url, RELEASE))
  git(origin, 'commit', '-qam', `Move to ${RELEASE}`)
  const repo = join(tempDir('setup-shallow-'), 'shop')
  git(origin, 'clone', '-q', '--depth', '1', `file://${origin}`, repo)

  // When the planner plans and checks
  // Then a step by hand names the shallow clone, and no release is written
  assertNoInferredRelease(script, repo, `records no release, and this is a shallow clone, whose history can't tell which release made the project, so setup can't name the starter files changed since: add "release": "v<x.y.z>" with the tag the wizard ran at, such as "v0.4.0", or fetch the whole history with \`git fetch --unshallow\`, then run /core:setup again.`)
})

test('a project the wizard made at this release is told no starter changes, and its answers stay as they are', () => {
  // Given a project made at this release, whose marketplace can't be reached
  const script = setupWith({ tiny: TINY_PACK })
  const repo = wizardProject({ release: RELEASE }, join(tempDir('setup-nowhere-'), 'missing'))

  // When the planner plans
  const plan = planWith(script, repo)

  // Then nothing is fetched or compared, and the answers file is not touched
  assert.equal(plan.starters, null)
  assert.equal(changeTo(plan, '.claude/skrymer-ai.answers.json'), undefined)
  assert.ok(!plan.hand.some(({ path }) => path === '.claude/skrymer-ai.answers.json'), JSON.stringify(plan.hand))
})

test("an older release setup can't fetch is named by hand with why, and the answers keep their release for the next run", () => {
  // Given a project made at v0.0.1 whose marketplace's repository lacks that tag
  const script = setupWith({ tiny: TINY_PACK })
  const url = olderRelease('v0.0.2')
  const repo = wizardProject({ release: 'v0.0.1' }, url, OLDER_STARTERS)

  // When the planner plans
  const plan = planWith(script, repo)

  // Then a step by hand at the answers says why no starter is named, and the release stays
  const step = plan.hand.find(({ path }) => path === '.claude/skrymer-ai.answers.json')
  assert.ok(step?.todo.startsWith(`setup can't name the starter files changed since v0.0.1: can't fetch v0.0.1 from ${url} (`), step?.todo)
  assert.ok(step.todo.endsWith('). Run /core:setup again once it can.'), step.todo)
  assert.equal(changeTo(plan, '.claude/skrymer-ai.answers.json'), undefined)
})

test('answers that record no release, in a project git knows no release of, are named by hand to record the one the wizard ran at', () => {
  // Given a project whose answers record no release and whose first commit pinned none
  const script = setupWith({ tiny: TINY_PACK })
  const repo = wizardProject({}, olderRelease('v0.0.1'), OLDER_STARTERS)

  // When the planner plans
  const plan = planWith(script, repo)

  // Then a step by hand asks for the release, and the answers are left as they are
  const step = plan.hand.find(({ path }) => path === '.claude/skrymer-ai.answers.json')
  assert.equal(step?.todo, `records no release, and git can't tell which made the project, so setup can't name the starter files changed since: add "release": "v<x.y.z>" with the tag the wizard ran at, such as "v0.4.0", then run /core:setup again.`)
  assert.equal(changeTo(plan, '.claude/skrymer-ai.answers.json'), undefined)
})

test('answers that are no JSON object are named by hand, not a crash', () => {
  // Given a project whose answers file holds JSON null
  const script = setupWith({ tiny: TINY_PACK })
  const repo = fixtureRepo({ '.claude/skrymer-ai.answers.json': 'null\n' })

  // When the planner plans
  const plan = planWith(script, repo)

  // Then a step by hand at the answers says setup can't read them
  const step = plan.hand.find(({ path }) => path === '.claude/skrymer-ai.answers.json')
  assert.equal(step?.todo, "setup can't read it (it holds no JSON object), so it can't name the starter files a release changed.")
})

test("answers this release's wizard refuses, such as one lacking a question a later release added, are named by hand with the answer to add", () => {
  // Given a tiny pack whose wizard now asks a question the project's older answers don't answer
  const asking = TINY_PACK.replace("title: 'Tiny',", "title: 'Tiny',\n    questions: [{ key: 'flavour', header: 'Which flavour?', options: [{ label: 'Plain', value: 'plain' }] }],")
  const script = setupWith({ tiny: asking })
  const repo = wizardProject({ release: 'v0.0.1' }, olderRelease('v0.0.1'), OLDER_STARTERS)

  // When the planner plans
  const plan = planWith(script, repo)

  // Then a step by hand names the refusal once, with no doubled stop, and the release stays
  const step = plan.hand.find(({ path }) => path === '.claude/skrymer-ai.answers.json')
  assert.equal(step?.todo, `${RELEASE}'s wizard refuses the recorded answers (.claude/skrymer-ai.answers.json: "flavour" must be one of plain): add or fix that answer as the project was built, then run /core:setup again.`)
  assert.equal(changeTo(plan, '.claude/skrymer-ai.answers.json'), undefined)
})
