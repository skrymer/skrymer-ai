import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { availablePacks, insideRoot, isTddGated, loadConfig, loadPack, packDir, PROTOTYPE } from './config.mjs'
import { ENGINES } from './engines.mjs'
import { MARKETPLACE_PACKS } from './marketplace-packs.mjs'
import { tempDir } from './temp-dir.mjs'

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A temp project holding [config] as its project config and an empty directory per root. */
function fixtureProject(config, roots = []) {
  const dir = tempDir('config-project-')
  for (const root of roots) mkdirSync(join(dir, root), { recursive: true })
  mkdirSync(join(dir, '.claude'))
  writeFileSync(join(dir, '.claude', 'skrymer-ai.config.mjs'), config)
  return dir
}

const configOf = (body) => `
import { defineConfig } from 'skrymer-ai'

export default defineConfig(${body})
`

test('a stack with no such pack is an error naming the pack and the packs there are', async () => {
  // Given a config naming a pack that is not installed
  const project = fixtureProject(configOf(`{ stacks: { 'acme-stack': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then the error names the pack and the packs installed beside core
  assert.deepEqual(result, {
    errors: [`stacks: there is no pack "acme-stack". Packs available: ${MARKETPLACE_PACKS}.`],
  })
})

test('a stack named when no packs are installed beside core says there are none', async () => {
  // Given a core installed alone and a config naming a pack
  const lonelyCore = join(tempDir('config-plugins-'), 'core')
  mkdirSync(lonelyCore)
  writeFileSync(join(lonelyCore, 'skrymer-ai.pack.mjs'), 'export default {}\n')
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web'])

  // When the config is loaded
  const result = await loadConfig(project, lonelyCore)

  // Then the error says no packs are installed beside core
  assert.deepEqual(result, { errors: ['stacks: there is no pack "react". No packs are installed beside core.'] })
})

test('a root that does not exist is an error naming the root and its stack', async () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['globex-api'] } } }`))

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, {
    errors: ['stacks.kotlin-spring.roots: "globex-api" does not exist in the project.'],
  })
})

test('a project rule whose path is not a valid regex is an error naming the rule', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{
      stacks: { 'kotlin-spring': { roots: ['acme-api'] } },
      skills: { files: [{ id: 'invoicing', path: 'acme-api/(invoicing', skills: ['invoicing-rules'], why: 'x' }] },
    }`),
    ['acme-api']
  )

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, {
    errors: [
      'skills.files "invoicing": path "acme-api/(invoicing" is not a valid regex (Unterminated group).',
    ],
  })
})

test('a config that does not load, such as one with a bad regex literal, is an error saying why', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{ skills: { files: [{ id: 'invoicing', path: /acme-api\\/(invoicing/, skills: ['x'], why: 'x' }] } }`)
  )

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.equal(result.errors.length, 1)
  assert.match(result.errors[0], /^\.claude\/skrymer-ai\.config\.mjs does not load: .*Invalid regular expression/)
})

test('a stack without a list of roots is an error, not a crash', async () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { root: 'acme-api' } } }`), ['acme-api'])

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, { errors: ['stacks.kotlin-spring.roots: expected a list of directories.'] })
})

for (const [body, error] of [
  [`{ stacks: { 'kotlin-spring': { roots: [5] } } }`, 'stacks.kotlin-spring.roots: expected a list of directories.'],
  [`{ stacks: { 'kotlin-spring': { roots: ['acme-api', null] } } }`, 'stacks.kotlin-spring.roots: expected a list of directories.'],
  [`{ stacks: { 'kotlin-spring': { roots: [{}] } } }`, 'stacks.kotlin-spring.roots: expected a list of directories.'],
  [`{ skills: { files: 5 } }`, 'skills.files: expected a list of rules.'],
  [`{ skills: { files: { billing: /billing\\// } } }`, 'skills.files: expected a list of rules.'],
  [`{ skills: { files: [null] } }`, 'skills.files: expected a list of rules.'],
  [`{ skills: { prompts: 'billing' } }`, 'skills.prompts: expected a list of rules.'],
  [`{ skills: { prompts: [null] } }`, 'skills.prompts: expected a list of rules.'],
  [`{ stacks: { 'kotlin-spring': { roots: [,] } } }`, 'stacks.kotlin-spring.roots: expected a list of directories.'],
  [`{ skills: { files: [,] } }`, 'skills.files: expected a list of rules.'],
  [`{ tdd: { files: [,] } }`, 'tdd.files: expected a list of globs.'],
  [`{ signOff: { docs: ['docs/**', ,] } }`, "signOff.docs: expected a list of globs, such as ['docs/**/*.md']."],
]) {
  test(`a config shaped wrong is an error, not a throw: ${body}`, async () => {
    // Given a config with one field of the wrong shape
    const project = fixtureProject(configOf(body), ['acme-api'])

    // When it is loaded
    const result = await loadConfig(project, PLUGIN_ROOT)

    // Then the field is named as an error
    assert.deepEqual(result, { errors: [error] })
  })
}

for (const [config, why] of [
  [`export default { get stacks() { throw new Error('the acme stacks are not ready') } }\n`, 'the acme stacks are not ready'],
  [`export default { skills: { files: [{ id: Symbol('billing'), path: 5 }] } }\n`, 'Cannot convert a Symbol value to a string'],
  [`throw null\n`, 'null'],
]) {
  test(`a config that throws as it is read is an error saying why, not a throw: ${why}`, async () => {
    // Given a config that throws while it is imported or merged
    const project = fixtureProject(config)

    // When it is loaded
    const result = await loadConfig(project, PLUGIN_ROOT)

    // Then the throw is an error naming the config and the reason
    assert.deepEqual(result, { errors: [`.claude/skrymer-ai.config.mjs does not load: ${why}`] })
  })
}

test('a tracker kind that is not a string is a context error, not a throw', async () => {
  // Given a tracker kind that cannot be written into a message as it is
  const project = fixtureProject(configOf(`{ tracker: { kind: Symbol('acme') } }`))

  // When it is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then it is named as a context error
  assert.deepEqual(config.contextErrors, ['tracker.kind: expected "github" or "local", not "Symbol(acme)".'])
})

test('a tracker written as a string is a context error that shows its form', async () => {
  // Given a config that names the local tracker as a string
  const project = fixtureProject(configOf(`{ tracker: 'local' }`))

  // When it is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then it isn't taken for a GitHub tracker, and the error gives the form
  assert.deepEqual([config.tracker.kind, config.contextErrors], [undefined, [`tracker.kind: expected an object, tracker: { kind: 'local' }, not the string "local".`]])
})

test('a project rule without a path is an error, rather than a rule matching every file', async () => {
  // Given
  const project = fixtureProject(configOf(`{ skills: { files: [{ id: 'billing', paths: /billing\\//, skills: ['billing-rules'], why: 'x' }] } }`))

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, { errors: ['skills.files "billing": path must be a regex or a string.'] })
})

test('a config with no default export is an error saying what it must export', async () => {
  // Given
  const project = fixtureProject(`export const config = { stacks: {} }\n`)

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, { errors: ['.claude/skrymer-ai.config.mjs: expected `export default defineConfig({ … })`.'] })
})

test('the TDD-gated trees are each pack’s source globs under every one of its roots', async () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api', './'] } } }`), ['acme-api'])

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(config.tdd.files, ['acme-api/src/**/*.kt', 'src/**/*.kt'])
})

test('a project’s own TDD globs are gated after the packs’', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{
      stacks: { 'kotlin-spring': { roots: ['acme-api'] } },
      tdd: { files: ['acme-scripts/**/*.kts'] },
    }`),
    ['acme-api']
  )

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(config.tdd.files, ['acme-api/src/**/*.kt', 'acme-scripts/**/*.kts'])
})

test('TDD files that are not a list of globs are an error, not a gate that covers nothing', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } }, tdd: { files: 'acme-scripts/**/*.kts' } }`),
    ['acme-api']
  )

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, { errors: ['tdd.files: expected a list of globs.'] })
})

test('the test commands are each enabled pack’s, once however many roots it has', async () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api', 'globex-api'] } } }`), [
    'acme-api',
    'globex-api',
  ])

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.equal(config.tdd.testCommands.length, 1)
  assert.match('./gradlew :acme:test', config.tdd.testCommands[0])
})

test('a project TDD glob written from ./ is gated as if written from the project root', async () => {
  // Given
  const project = fixtureProject(configOf(`{ tdd: { files: ['./acme-scripts/**/*.kts'] } }`))

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(config.tdd.files, ['acme-scripts/**/*.kts'])
})

test('prompt rules merge pack first, then the project, then core’s own', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{
      stacks: { 'kotlin-spring': { roots: ['acme-api'] } },
      skills: { prompts: [{ id: 'invoicing', pattern: /\\binvoic\\w*/i, skills: ['invoicing-rules'], why: 'Money rounds one way.' }] },
    }`),
    ['acme-api']
  )

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(
    config.skills.prompts.map((rule) => rule.id),
    ['kotlin-test-layer', 'kotlin-migration', 'kotlin-source', 'invoicing', 'tdd', 'grill-with-docs', 'write-a-skill', 'handoff']
  )
})

test('a project prompt rule whose pattern is not a regex, or not a valid one, is an error naming the rule', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{
      skills: {
        prompts: [
          { id: 'invoicing', pattern: '(invoic', skills: ['invoicing-rules'], why: 'x' },
          { id: 'tax', skills: ['tax-rules'], why: 'x' },
        ],
      },
    }`)
  )

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, {
    errors: [
      'skills.prompts "invoicing": pattern "(invoic" is not a valid regex (Unterminated group).',
      'skills.prompts "tax": pattern must be a regex or a string.',
    ],
  })
})

test('a project prompt rule written as a string is matched case-insensitively', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{ skills: { prompts: [{ id: 'invoicing', pattern: '\\\\binvoic', skills: ['invoicing-rules'], why: 'x' }] } }`)
  )

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.ok(config.skills.prompts.find((rule) => rule.id === 'invoicing').pattern.test('Fix the Invoice total'))
})

test('a config without tracker or domain gets GitHub with every role as its own label, and one context at the root', async () => {
  // Given
  const project = fixtureProject(configOf(`{}`))

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(config.tracker, {
    kind: 'github',
    labels: {
      bug: 'bug',
      enhancement: 'enhancement',
      'needs-triage': 'needs-triage',
      'needs-info': 'needs-info',
      'ready-for-agent': 'ready-for-agent',
      'ready-for-human': 'ready-for-human',
      wontfix: 'wontfix',
    },
  })
  assert.deepEqual(config.domain, { contexts: ['.'] })
})

test('a project’s tracker labels replace only the roles it names', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{ tracker: { kind: 'local', labels: { 'needs-triage': 'triage', wontfix: 'declined' } } }`)
  )

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.equal(config.tracker.kind, 'local')
  assert.equal(config.tracker.labels['needs-triage'], 'triage')
  assert.equal(config.tracker.labels.wontfix, 'declined')
  assert.equal(config.tracker.labels['ready-for-agent'], 'ready-for-agent')
})

test('an unknown tracker kind, an unknown role and a label that is not a string are context errors that leave every rule in force', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{
      stacks: { 'kotlin-spring': { roots: ['acme-api'] } },
      tracker: { kind: 'jira', labels: { 'needs-review': 'review', wontfix: 7 } },
    }`),
    ['acme-api']
  )

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(config.contextErrors, [
    'tracker.kind: expected "github" or "local", not "jira".',
    'tracker.labels: there is no role "needs-review". Roles: bug, enhancement, needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix.',
    'tracker.labels.wontfix: expected a label name.',
  ])
  assert.deepEqual(config.tdd.files, ['acme-api/src/**/*.kt'])
})

test('domain contexts that are not a list, or name a directory the project lacks, are context errors', async () => {
  // Given
  const notAList = fixtureProject(configOf(`{ domain: { contexts: 'acme-api' } }`))
  const missing = fixtureProject(configOf(`{ domain: { contexts: ['acme-api', 'globex-web'] } }`), ['acme-api'])

  // When
  const results = [await loadConfig(notAList, PLUGIN_ROOT), await loadConfig(missing, PLUGIN_ROOT)]

  // Then
  assert.deepEqual(
    results.map(({ config }) => config.contextErrors),
    [['domain.contexts: expected a list of directories, such as [\'.\'].'], ['domain.contexts: "globex-web" does not exist in the project.']]
  )
})

test('a project prompt rule without a list of skills or a reason is an error naming the rule', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{
      skills: {
        prompts: [
          { id: 'invoicing', pattern: /invoic/i, skill: 'invoicing-rules', why: 'x' },
          { id: 'tax', pattern: /tax/i, skills: ['tax-rules'] },
        ],
      },
    }`)
  )

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, {
    errors: [
      'skills.prompts "invoicing": skills must be a list of skill names.',
      'skills.prompts "tax": why must say in one line why the skills apply.',
    ],
  })
})

test('a stack’s own format replaces its pack’s, under each of its roots', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{
      stacks: {
        'kotlin-spring': {
          roots: ['acme-api', './'],
          format: [{ files: ['**/*.kt'], run: [['ktlint', '--format']] }],
        },
      },
    }`),
    ['acme-api']
  )

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  const groups = [{ files: ['**/*.kt'], run: [['ktlint', '--format']] }]
  assert.deepEqual(
    config.format.map(({ root, groups }) => ({ root, groups })),
    [
      { root: 'acme-api', groups },
      { root: '', groups },
    ]
  )
})

test('a stack whose pack has no formatter and that names none formats nothing', async () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(config.format, [])
})

test('a format group without file globs or a list of commands, or with a bad report or unresolved, is an error naming the stack and group', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{
      stacks: {
        'kotlin-spring': {
          roots: ['acme-api'],
          format: [
            { files: '**/*.kt', run: [['ktlint', '--format']] },
            { files: ['**/*.kts'], run: ['ktlint --format'] },
            { files: ['**/*.md'], run: [[]] },
            { files: ['**/*.kt'], run: [['ktlint', '--format']], report: 'yes', unresolved: 'Unresolved' },
          ],
        },
      },
    }`),
    ['acme-api']
  )

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, {
    errors: [
      'stacks.kotlin-spring.format[0].files: expected a list of globs.',
      "stacks.kotlin-spring.format[1].run: expected a list of commands, each a list of words, such as [['prettier', '--write']].",
      "stacks.kotlin-spring.format[2].run: expected a list of commands, each a list of words, such as [['prettier', '--write']].",
      "stacks.kotlin-spring.format[3].report: expected true when the last command reports the lint errors it couldn't fix.",
      "stacks.kotlin-spring.format[3].unresolved: expected a regex matching the lint's report of an import that doesn't resolve.",
    ],
  })
})

test('a format that is not a list of groups is an error, not a formatter that never runs', async () => {
  // Given
  const project = fixtureProject(
    configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'], format: { files: ['**/*.kt'] } } } }`),
    ['acme-api']
  )

  // When
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(result, {
    errors: ['stacks.kotlin-spring.format: expected a list of groups, each { files: [globs], run: [commands] }.'],
  })
})

test('a react stack formats script and JSX files with prettier then eslint, reporting what eslint could not fix, and other text with prettier alone', async () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web'])

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  const prettier = ['pnpm', 'exec', 'prettier', '--write', '--log-level', 'warn']
  assert.deepEqual(config.format, [
    {
      root: 'acme-web',
      tests: ['**/*.{test,spec}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
      groups: [
        {
          files: ['**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
          run: [prettier, ['pnpm', 'exec', 'eslint', '--fix']],
          report: true,
          unresolved: /\b(?:import\/no-unresolved|n\/no-missing-import|import-x\/no-unresolved)\b/,
        },
        { files: ['**/*.{json,css,md,yml,yaml}'], run: [prettier] },
      ],
    },
  ])
})

test('a pack’s duplication-gate test globs land under every one of its roots, with its formats and remedy', async () => {
  // Given
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api', './'] } } }`), ['acme-api'])

  // When
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then
  assert.deepEqual(
    config.duplication.map(({ pack, root, tests, formats }) => ({ pack, root, tests, formats })),
    [
      { pack: 'kotlin-spring', root: 'acme-api', tests: ['acme-api/src/*[tT]est*/**/*.kt'], formats: ['kotlin'] },
      { pack: 'kotlin-spring', root: '', tests: ['src/*[tT]est*/**/*.kt'], formats: ['kotlin'] },
    ]
  )
  assert.match(config.duplication[0].remedy, /Pull Up Method/)
})

test('a pack’s migration globs land under every one of its roots, with its remedy', async () => {
  // Given kotlin-spring under a nested root and the top
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api', './'] } } }`), ['acme-api'])

  // When the config loads
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then each root has the versioned-migration glob under it and the pack's remedy
  assert.deepEqual(
    config.migrations.map(({ pack, root, files }) => ({ pack, root, files })),
    [
      { pack: 'kotlin-spring', root: 'acme-api', files: ['acme-api/src/main/resources/db/migration/**/V*'] },
      { pack: 'kotlin-spring', root: '', files: ['src/main/resources/db/migration/**/V*'] },
    ]
  )
  assert.match(config.migrations[0].remedy, /new migration with the next version/)
})

test('a pack’s mutation engine lands under every one of its roots, with a stack’s override in place of its defaults', async () => {
  // Given kotlin-spring under two roots, one stack overriding the run command and memory cap
  const project = fixtureProject(
    configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api', './'], mutation: { run: ['./gradlew', 'pitest', '-Ptargets={targets}'], memory: '4G' } } } }`),
    ['acme-api']
  )

  // When the config loads
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then each root has the engine with root-prefixed source and test globs, the override's run and memory, and the pack's report and notes
  assert.deepEqual(
    config.mutation.map(({ pack, root, engine, source, tests, run, report, memory }) => ({ pack, root, engine, source, tests, run, report, memory })),
    [
      { pack: 'kotlin-spring', root: 'acme-api', engine: 'pitest', source: ['acme-api/src/main/kotlin/**/*.kt'], tests: ['acme-api/src/*[tT]est*/**/*.kt'], run: ['./gradlew', 'pitest', '-Ptargets={targets}'], report: 'build/reports/pitest/mutations.xml', memory: '4G' },
      { pack: 'kotlin-spring', root: '', engine: 'pitest', source: ['src/main/kotlin/**/*.kt'], tests: ['src/*[tT]est*/**/*.kt'], run: ['./gradlew', 'pitest', '-Ptargets={targets}'], report: 'build/reports/pitest/mutations.xml', memory: '4G' },
    ]
  )
  assert.match(config.mutation[0].notes, /kotlin-spring\/skills\/backend-dev\/references\/pitest\.md$/)
})

test('a pack naming the stryker engine gets core’s Stryker parsing', async () => {
  // Given a config enabling react at two roots, whose fragment names stryker and carries no parser
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web', 'globex-web'] } } }`), ['acme-web', 'globex-web'])

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then each mutation stack carries the engine's targets, count and survivors parser
  for (const stack of config.mutation) {
    assert.equal(stack.engine, 'stryker')
    assert.equal(stack.targets, ENGINES.stryker.targets)
    assert.equal(stack.mutants, ENGINES.stryker.mutants)
    assert.equal(stack.survivors, ENGINES.stryker.survivors)
  }
  assert.equal(config.mutation.length, 2)
})

test('the TDD gate ignores each pack’s ignore globs under its roots, and the project’s own', async () => {
  // Given a react root and a project ignore list
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } }, tdd: { ignore: ['acme-web/src/api/schema.ts'] } }`), ['acme-web'])

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then the ignore list holds react's stories glob under the root, and the project's path
  assert.ok(config.tdd.ignore.includes('acme-web/**/*.stories.{ts,tsx,js,jsx}'), config.tdd.ignore.join(', '))
  assert.ok(config.tdd.ignore.includes('acme-web/src/api/schema.ts'))
})

test('a react root on shadcn leaves the components shadcn copies in ungated, and a root without components.json gates them', async () => {
  // Given a root on shadcn with the default ui alias, one with a custom alias, and one without components.json
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web', 'globex-web', 'initech-web'] } } }`), ['acme-web', 'globex-web', 'initech-web'])
  writeFileSync(join(project, 'acme-web', 'components.json'), JSON.stringify({ aliases: { components: '@/components', ui: '@/components/ui' } }))
  writeFileSync(join(project, 'globex-web', 'components.json'), JSON.stringify({ aliases: { ui: '~/shared/ui' } }))

  // When the config is loaded and each file is judged
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const gated = (file) => isTddGated(project, join(project, file), config.tdd.files, config.tdd.ignore)

  // Then each shadcn root's ui folder is ungated, its own components and a ui folder deeper in stay gated, and the root without shadcn gates components/ui
  assert.deepEqual(
    [
      'acme-web/src/components/ui/button.tsx',
      'acme-web/src/components/Header.tsx',
      'acme-web/src/features/x/ui/button.tsx',
      'acme-web/src/features/x/components/ui/button.tsx',
      'globex-web/src/shared/ui/card.tsx',
      'globex-web/src/components/ui/Mine.tsx',
      'initech-web/src/components/ui/button.tsx',
    ].map(gated),
    [false, true, true, true, false, true, true]
  )
})

test('a react root on shadcn leaves the hooks shadcn ships ungated under its hooks alias, and gates hand-written hooks and roots without components.json', async () => {
  // Given a root on shadcn with the default hooks alias, one with a custom alias, and one without components.json
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['web', 'globex-web', 'initech-web'] } } }`), ['web', 'globex-web', 'initech-web'])
  writeFileSync(join(project, 'web', 'components.json'), JSON.stringify({ aliases: { ui: '@/components/ui', hooks: '@/hooks' } }))
  writeFileSync(join(project, 'globex-web', 'components.json'), JSON.stringify({ aliases: { hooks: '~/shared/hooks' } }))

  // When the config is loaded and each file is judged
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const gated = (file) => isTddGated(project, join(project, file), config.tdd.files, config.tdd.ignore)

  // Then the registry's hooks, lib and utils are ungated where each alias resolves, a hand-written hook or one in a deeper hooks folder stays gated, and the root without shadcn gates use-mobile
  assert.deepEqual(
    [
      'web/src/hooks/use-mobile.ts',
      'web/src/hooks/use-cart.ts',
      'web/src/hooks/use-highlighted-code.ts',
      'web/src/lib/highlighter.tsx',
      'web/src/lib/utils.ts',
      'web/src/features/cart/hooks/use-toast.ts',
      'web/src/features/cart/lib/utils.ts',
      'globex-web/src/shared/hooks/use-mobile.ts',
      'globex-web/src/hooks/use-mobile.ts',
      'initech-web/src/hooks/use-mobile.ts',
    ].map(gated),
    [false, true, false, false, false, true, true, false, true, true]
  )
})

test('a react root on shadcn without hooks or lib aliases finds the registry’s files where the CLI derives them, in any source extension', async () => {
  // Given a shadcn root whose components and utils aliases sit under app/, with no hooks or lib alias
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['web'] } } }`), ['web'])
  writeFileSync(join(project, 'web', 'components.json'), JSON.stringify({ tsx: false, aliases: { components: '@/app/components', utils: '@/app/utils/cn' } }))

  // When the config is loaded and each file is judged
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const gated = (file) => isTddGated(project, join(project, file), config.tdd.files, config.tdd.ignore)

  // Then ui sits in the components folder, hooks beside it and the lib beside utils, as .js, .jsx or .tsx, and src/hooks stays gated
  assert.deepEqual(
    ['web/src/app/components/ui/sidebar.jsx', 'web/src/app/hooks/use-mobile.js', 'web/src/app/hooks/use-mobile.tsx', 'web/src/app/utils/highlighter.jsx', 'web/src/app/utils/cn.js', 'web/src/hooks/use-mobile.js'].map(gated),
    [false, false, false, false, false, true]
  )
})

test('a react root on shadcn resolves its aliases through the tsconfig paths, and only there', async () => {
  // Given a shadcn root whose tsconfig.app.json, with comments, maps @/* to app/*
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['web'] } } }`), ['web'])
  writeFileSync(join(project, 'web', 'components.json'), JSON.stringify({ aliases: { components: '@/components', utils: '@/lib/utils', hooks: '@/hooks' } }))
  writeFileSync(join(project, 'web', 'tsconfig.json'), '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }')
  writeFileSync(join(project, 'web', 'tsconfig.app.json'), '{\n  // Vite\n  "compilerOptions": {\n    /* aliases */\n    "baseUrl": ".",\n    "paths": { "@/*": ["./app/*"], },\n  },\n}')

  // When the config is loaded and each file is judged
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const gated = (file) => isTddGated(project, join(project, file), config.tdd.files, config.tdd.ignore)

  // Then the files under app/ are ungated, and the same names under src/ stay gated
  assert.deepEqual(
    ['web/app/components/ui/button.tsx', 'web/app/hooks/use-mobile.ts', 'web/app/lib/utils.ts', 'web/src/components/ui/button.tsx', 'web/src/hooks/use-mobile.ts', 'web/src/lib/utils.ts'].map(gated),
    [false, false, false, true, true, true]
  )
})

test('a react root on shadcn whose utils alias is one segment ungates the registry lib beside it, not every file of that name', async () => {
  // Given a shadcn root whose utils alias is @/utils
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['web'] } } }`), ['web'])
  writeFileSync(join(project, 'web', 'components.json'), JSON.stringify({ aliases: { components: '@/components', utils: '@/utils' } }))

  // When the config is loaded and each file is judged
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const gated = (file) => isTddGated(project, join(project, file), config.tdd.files, config.tdd.ignore)

  // Then src/highlighter and src/utils are ungated, and a highlighter in a feature folder stays gated
  assert.deepEqual(['web/src/highlighter.tsx', 'web/src/utils.ts', 'web/src/features/editor/highlighter.tsx'].map(gated), [false, false, true])
})

test('a prototype, named or in a prototype folder, is not TDD-gated, at any depth', async () => {
  // Given a react root, with no ignore list of its own
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web'])

  // When the config is loaded and each file is judged
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const gated = (file) => isTddGated(project, join(project, file), config.tdd.files, config.tdd.ignore)

  // Then the prototypes are ungated, and a component beside them stays gated
  assert.deepEqual(
    ['acme-web/src/checkout/Cart.prototype.tsx', 'acme-web/src/prototype/Cart.tsx', 'acme-web/src/checkout/Cart.tsx'].map(gated),
    [false, false, true]
  )
})

test('a prototype under a root in a dot-directory, or named in PascalCase, is not TDD-gated either', async () => {
  // Given a react root inside a dot-directory
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['.apps/web'] } } }`), ['.apps/web'])

  // When the config is loaded and each file is judged
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const gated = (file) => isTddGated(project, join(project, file), config.tdd.files, config.tdd.ignore)

  // Then the prototypes are ungated, however they are cased, and a component stays gated
  assert.deepEqual(
    ['.apps/web/src/prototype/Cart.tsx', '.apps/web/src/Prototype/Cart.tsx', '.apps/web/src/Cart.Prototype.tsx', '.apps/web/src/Cart.tsx'].map(gated),
    [false, false, false, true]
  )
})

test('a project tdd.prototypes list replaces the convention, and an empty one gates prototypes like any code', async () => {
  // Given a project with its own prototype folder, and one turning the convention off for a real prototype package
  const own = fixtureProject(configOf(`{ stacks: { react: { roots: ['web'] } }, tdd: { prototypes: ['web/src/spikes/**'] } }`), ['web'])
  const off = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['api'] } }, tdd: { prototypes: [] } }`), ['api'])

  // When each config is loaded
  const [ownConfig, offConfig] = [(await loadConfig(own, PLUGIN_ROOT)).config, (await loadConfig(off, PLUGIN_ROOT)).config]

  // Then the project's list is the one ignored and the one sign-off reads, and the empty one gates the prototype package
  assert.deepEqual(ownConfig.tdd.prototypes, ['web/src/spikes/**'])
  assert.equal(isTddGated(own, join(own, 'web/src/spikes/Cart.tsx'), ownConfig.tdd.files, ownConfig.tdd.ignore), false)
  assert.equal(isTddGated(own, join(own, 'web/src/prototype/Cart.tsx'), ownConfig.tdd.files, ownConfig.tdd.ignore), true)
  assert.deepEqual(offConfig.tdd.prototypes, [])
  assert.equal(isTddGated(off, join(off, 'api/src/main/kotlin/acme/prototype/Pricing.kt'), offConfig.tdd.files, offConfig.tdd.ignore), true)
})

test('a project tdd list given as null is no globs, not an error', async () => {
  // Given a project whose tdd files and ignore lists are null
  const project = fixtureProject(configOf(`{ tdd: { files: null, ignore: null } }`))

  // When the config is loaded
  const { config, errors } = await loadConfig(project, PLUGIN_ROOT)

  // Then it loads with no gated globs, and only the prototype convention ignored
  assert.equal(errors, undefined)
  assert.deepEqual([config.tdd.files, config.tdd.ignore], [[], PROTOTYPE])
})

test('a project tdd.ignore that is not a list of globs is an error', async () => {
  // Given a project whose ignore list is a single string
  const project = fixtureProject(configOf(`{ tdd: { ignore: 'dist/**' } }`))

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then the error names the field
  assert.deepEqual(result, { errors: ['tdd.ignore: expected a list of globs.'] })
})

test('a mutation override with a run that never names the targets, a bad report or a bad memory cap is an error per field', async () => {
  // Given a react stack whose override would sweep the whole surface, names no report path and caps memory in words
  const project = fixtureProject(
    configOf(`{ stacks: { react: { roots: ['acme-web'], mutation: { run: ['pnpm', 'test:mutation'], report: 42, memory: 'lots' } } } }`),
    ['acme-web']
  )

  // When the config loads
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then each bad field is named under the stack
  assert.deepEqual(result, {
    errors: [
      "stacks.react.mutation.run: expected a command as a list of words, one holding {targets}, such as ['./gradlew', 'mutationTest', '-Ptargets={targets}'].",
      'stacks.react.mutation.report: expected a path relative to the root.',
      "stacks.react.mutation.memory: expected a size such as '8G'.",
    ],
  })
})

test('a stack whose pack has no mutation engine sweeps nothing', async () => {
  // Given only the web-e2e pack, which carries no engine
  const project = fixtureProject(configOf(`{ stacks: { 'web-e2e': { roots: ['acme-e2e'] } } }`), ['acme-e2e'])

  // When the config loads
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then there is no mutation stack
  assert.deepEqual(config.mutation, [])
})

test('a web-e2e stack verifies at the pack’s default targets, with the project’s verify block under its root', async () => {
  // Given a web-e2e stack whose verify block names its dev server, user minting and API
  const project = fixtureProject(
    configOf(`{ stacks: { 'web-e2e': { roots: ['acme-web'], verify: {
      stack: { up: ['docker', 'compose', 'up', '-d'], down: ['docker', 'compose', 'down'], disposableDb: { up: ['make', 'db-up'], down: ['make', 'db-down'] } },
      dev: { run: ['pnpm', 'dev'], port: 3000, ready: /Local:\\s+(http\\S+)/ },
      user: { mint: ['node', 'scripts/mint-user.mjs', '--email', '{email}'], env: { file: '.env', key: 'ACME_DEV_TOKEN' } },
      api: { base: '/api', csrf: { cookie: 'XSRF-TOKEN', header: 'X-XSRF-TOKEN' } },
    } } } }`),
    ['acme-web']
  )

  // When the config loads
  const { config, errors } = await loadConfig(project, PLUGIN_ROOT)

  // Then the stack verifies under its root at desktop and phone, with the project's commands and its API's auth defaulted
  assert.equal(errors, undefined)
  assert.deepEqual(config.verify, [
    {
      pack: 'web-e2e',
      root: 'acme-web',
      targets: { desktop: [1440, 900], phone: [390, 844] },
      stack: { up: ['docker', 'compose', 'up', '-d'], down: ['docker', 'compose', 'down'], disposableDb: { up: ['make', 'db-up'], down: ['make', 'db-down'] } },
      dev: { run: ['pnpm', 'dev'], port: 3000, ready: /Local:\s+(http\S+)/ },
      user: { mint: ['node', 'scripts/mint-user.mjs', '--email', '{email}'], env: { file: '.env', key: 'ACME_DEV_TOKEN' } },
      api: { base: '/api', csrf: { cookie: 'XSRF-TOKEN', header: 'X-XSRF-TOKEN', prime: '' }, auth: { header: 'Authorization', value: 'Bearer {token}' } },
    },
  ])
})

test('a project’s verify targets replace the pack’s, and a stack with no verify block still has them', async () => {
  // Given one web-e2e root that only overrides its targets, and a kotlin-spring stack whose pack never verifies
  const project = fixtureProject(
    configOf(`{ stacks: { 'web-e2e': { roots: ['acme-web'], verify: { targets: { tablet: [820, 1180] } } }, 'kotlin-spring': { roots: ['acme-api'] } } }`),
    ['acme-web', 'acme-api']
  )

  // When the config loads
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then only the web-e2e root verifies, at the tablet target alone, with nothing to start
  assert.deepEqual(config.verify, [{ pack: 'web-e2e', root: 'acme-web', targets: { tablet: [820, 1180] } }])
})

test('a desktop stack verifies at its window target, and its verify supersedes the web-e2e stack of its SPA, which is named', async () => {
  // Given a desktop app: the shell's root, and the SPA's react and web-e2e roots beside it, the web-e2e one with its own verify block
  const project = fixtureProject(
    configOf(`{ stacks: { desktop: { roots: ['desktop'] }, react: { roots: ['frontend'] }, 'web-e2e': { roots: ['frontend'], verify: { targets: { desktop: [1440, 900] } } } } }`),
    ['desktop', 'frontend']
  )

  // When the config loads
  const { config, errors } = await loadConfig(project, PLUGIN_ROOT)

  // Then only the desktop root verifies, at the window target, and the web-e2e walk it replaces is named with its own block
  assert.equal(errors, undefined)
  assert.deepEqual(config.verify, [{ pack: 'desktop', root: 'desktop', targets: { window: [1280, 800] }, supersedes: [{ pack: 'web-e2e', root: '../frontend' }] }])
  assert.deepEqual(config.superseded, [{ pack: 'web-e2e', root: 'frontend', by: 'desktop', own: true }])
  assert.ok(config.signOff.gates.includes('verify'))
})

test('a web app beside a desktop shell that is not its SPA keeps its browser walk', async () => {
  // Given a desktop shell around frontend, and a separate web app in admin-web
  const project = fixtureProject(
    configOf(`{ stacks: { desktop: { roots: ['desktop'] }, react: { roots: ['frontend', 'admin-web'] }, 'web-e2e': { roots: ['frontend', 'admin-web'] } } }`),
    ['desktop', 'frontend', 'admin-web']
  )

  // When the config loads
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then the shell's SPA is walked in the app, and the separate web app still in a browser
  assert.deepEqual(config.verify.map(({ pack, root }) => `${pack}:${root}`), ['desktop:desktop', 'web-e2e:admin-web'])
  assert.deepEqual(config.superseded.map(({ root }) => root), ['frontend'])
})

test('a web-e2e verify block a separate web app still uses is not named as doing nothing', async () => {
  // Given a desktop shell around frontend, and a web-e2e stack over frontend and admin-web with its own verify block
  const project = fixtureProject(
    configOf(`{ stacks: { desktop: { roots: ['desktop'] }, react: { roots: ['frontend', 'admin-web'] }, 'web-e2e': { roots: ['frontend', 'admin-web'], verify: { targets: { desktop: [1440, 900] } } } } }`),
    ['desktop', 'frontend', 'admin-web']
  )

  // When the config loads
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then frontend's walk is superseded, but the block is admin-web's too, so it is not its own to remove
  assert.deepEqual(config.superseded, [{ pack: 'web-e2e', root: 'frontend', by: 'desktop', own: false }])
  assert.deepEqual(config.verify.find(({ root }) => root === 'admin-web').targets, { desktop: [1440, 900] })
})

test('a web-e2e stack with no desktop stack beside it supersedes nothing', async () => {
  // Given a web app alone
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] }, 'web-e2e': { roots: ['acme-web'] } } }`), ['acme-web'])

  // When the config loads
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then the web-e2e root still verifies and nothing is superseded
  assert.deepEqual(config.verify.map(({ pack }) => pack), ['web-e2e'])
  assert.deepEqual(config.superseded, [])
})

test('a verify block with bad targets, commands, ready pattern, user or API is an error per field', async () => {
  // Given a verify block wrong in every field
  const project = fixtureProject(
    configOf(`{ stacks: { 'web-e2e': { roots: ['acme-web'], verify: {
      targets: { 'big screen': [1440], phone: [390, 844] },
      stack: { up: 'docker compose up', disposableDb: { up: ['make', 'db-up'] } },
      dev: { run: ['pnpm', 'dev'], port: 'three thousand', ready: '(unclosed' },
      user: { mint: ['node', 'mint.mjs'], env: { file: '.env' } },
      api: { base: 'api', csrf: { cookie: 'XSRF-TOKEN' }, auth: { header: 'Authorization', value: 'Bearer' } },
      seed: ['x'],
    } } } }`),
    ['acme-web']
  )

  // When the config loads
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then each bad field is named under the stack, so the session starts with the config error
  assert.deepEqual(result, {
    errors: [
      'stacks.web-e2e.verify: there is no field "seed". Fields: targets, stack, dev, user, api.',
      "stacks.web-e2e.verify.targets: expected { name: [width, height] } with names of lowercase letters, digits and dashes, such as { desktop: [1440, 900] }.",
      "stacks.web-e2e.verify.stack.up: expected a command as a list of words, such as ['docker', 'compose', 'up', '-d'].",
      "stacks.web-e2e.verify.stack.down: expected a command as a list of words, such as ['docker', 'compose', 'down'].",
      "stacks.web-e2e.verify.stack.disposableDb.down: expected a command as a list of words, such as ['docker', 'compose', 'down'].",
      'stacks.web-e2e.verify.dev.port: expected a port number.',
      'stacks.web-e2e.verify.dev.ready: expected a regex whose first group captures the URL the dev log reports, such as /Local:\\s+(http\\S+)/.',
      "stacks.web-e2e.verify.user.mint: expected a command as a list of words, one holding {email}, such as ['node', 'scripts/mint-user.mjs', '--email', '{email}'].",
      "stacks.web-e2e.verify.user.env: expected { file, key }, such as { file: '.env', key: 'ACME_DEV_TOKEN' }.",
      "stacks.web-e2e.verify.api.base: expected a path starting with /, such as '/api'.",
      "stacks.web-e2e.verify.api.csrf: expected { cookie, header }, such as { cookie: 'XSRF-TOKEN', header: 'X-XSRF-TOKEN' }.",
      "stacks.web-e2e.verify.api.auth: expected { header, value } with {token} in the value, such as { header: 'Authorization', value: 'Bearer {token}' }.",
    ],
  })
})

test('the sign-off runs the gates a config selects in core’s order, whatever order the config lists them in', async () => {
  // Given a config selecting three gates, listed against core's order
  const project = fixtureProject(configOf(`{ signOff: { gates: ['check-adrs', 'code-review', 'simplify'] } }`))

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then the sign-off holds exactly those gates, in core's order
  assert.deepEqual(config.signOff.gates, ['simplify', 'code-review', 'check-adrs'])
})

test('with a web-e2e root, verify is in every sign-off, whatever signOff.gates lists', async () => {
  // Given a react root and a web-e2e root, with gates that leave verify out
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] }, 'web-e2e': { roots: ['acme-web'] } }, signOff: { gates: ['simplify', 'code-review'] } }`), ['acme-web'])

  // When the config is loaded
  const { config, errors } = await loadConfig(project, PLUGIN_ROOT)

  // Then verify is selected anyway, in core's order
  assert.equal(errors, undefined)
  assert.deepEqual(config.signOff.gates, ['simplify', 'code-review', 'verify'])
})

test('with no signOff, every gate whose engine an enabled pack provides is selected', async () => {
  // Given a config enabling react, which brings a mutation engine and no verify engine, and no signOff
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web'])

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then every gate is selected except verify, which no enabled pack provides
  assert.deepEqual(config.signOff.gates, ['simplify', 'code-review', 'design-review', 'check-adrs', 'mutation'])
})

test('an unknown sign-off gate is an error listing the gates there are', async () => {
  // Given a config selecting a gate core has no such name for
  const project = fixtureProject(configOf(`{ signOff: { gates: ['simplify', 'lint'] } }`))

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then the error names the gate and lists the valid ones
  assert.deepEqual(result, {
    errors: ['signOff.gates: there is no gate "lint". Gates: simplify, code-review, design-review, security, check-adrs, language, verify, mutation.'],
  })
})

test('an engine gate no enabled pack provides is an error naming the fix', async () => {
  // Given a config selecting verify while enabling only kotlin-spring, which brings no verify engine
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } }, signOff: { gates: ['mutation', 'verify'] } }`), ['acme-api'])

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then the error says no enabled pack provides it, and how to fix that
  assert.deepEqual(result, {
    errors: ['signOff.gates: no enabled pack provides a verify engine. Enable a stack whose pack has one, or drop "verify" from the gates.'],
  })
})

test('sign-off gates or docs that are not a list are an error, not a sign-off that runs nothing', async () => {
  // Given a config whose signOff gates is a string and whose docs hold a number
  const project = fixtureProject(configOf(`{ signOff: { gates: 'simplify', docs: [3] } }`))

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then both are errors saying the shape expected
  assert.deepEqual(result, {
    errors: [
      "signOff.gates: expected a list of gates, such as ['simplify', 'code-review'].",
      "signOff.docs: expected a list of globs, such as ['docs/**/*.md'].",
    ],
  })
})

test('a signOff field core does not know is an error listing the fields', async () => {
  // Given a config with an order field, which a project cannot set
  const project = fixtureProject(configOf(`{ signOff: { gates: ['simplify'], order: ['simplify'] } }`))

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then the error names the field and the ones there are
  assert.deepEqual(result, { errors: ['signOff: there is no field "order". Fields: gates, docs, diagrams, risky.'] })
})

test('the sign-off docs a config lists are kept for the doc-drift greps, and default to none', async () => {
  // Given one config listing docs and one with a signOff that lists none
  const listed = fixtureProject(configOf(`{ signOff: { docs: ['docs/**/*.md', 'DESIGN.md'] } }`))
  const unlisted = fixtureProject(configOf(`{ signOff: { gates: ['simplify'] } }`))

  // When both are loaded
  const [a, b] = await Promise.all([loadConfig(listed, PLUGIN_ROOT), loadConfig(unlisted, PLUGIN_ROOT)])

  // Then the listed docs are kept, the unlisted are empty, and docs alone leave every available gate selected
  assert.deepEqual(a.config.signOff, { gates: ['simplify', 'code-review', 'design-review', 'check-adrs'], docs: ['docs/**/*.md', 'DESIGN.md'], diagrams: [], risky: [] })
  assert.deepEqual(b.config.signOff, { gates: ['simplify'], docs: [], diagrams: [], risky: [] })
})

test('each stack root gets its pack’s check commands, unless the stack names its own', async () => {
  // Given kotlin-spring at two roots with the pack's check, and react with a check of its own
  const project = fixtureProject(
    configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api', './globex-api/'] }, react: { roots: ['acme-web'], check: [['npm', 'run', 'verify']] } } }`),
    ['acme-api', 'globex-api', 'acme-web']
  )

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then each root carries the commands its stack runs to build and test it, the stack's own marked so
  assert.deepEqual(config.check, [
    { pack: 'kotlin-spring', root: 'acme-api', run: [['./gradlew', 'build']] },
    { pack: 'kotlin-spring', root: 'globex-api', run: [['./gradlew', 'build']] },
    { pack: 'react', root: 'acme-web', run: [['npm', 'run', 'verify']], own: true },
  ])
})

test('a pack whose check depends on the root gets each root its own, read from that root', async () => {
  // Given kotlin-spring at a root whose build generates jOOQ and at one whose build doesn't
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api', 'globex-api'] } } }`), ['acme-api', 'globex-api'])
  writeFileSync(join(project, 'acme-api', 'build.gradle.kts'), 'plugins {\n\tid("dev.monosoul.jooq-docker") version "9.0.13"\n}\n')
  writeFileSync(join(project, 'globex-api', 'build.gradle.kts'), 'plugins {\n\tid("org.springframework.boot") version "4.2.0"\n}\n')

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then the generating root regenerates jOOQ before its build, and the other only builds
  const [acme, globex] = config.check.map(({ run }) => run)
  assert.deepEqual(acme.map((command) => command[0]), ['sh', './gradlew'])
  assert.match(acme[0].join(' '), /generateJooqClasses/)
  assert.deepEqual(globex, [['./gradlew', 'build']])
})

test('a check names the files outside its root it reads, from the project\'s top, so the sign-off runs it when only they changed', async () => {
  // Given react at web/ whose Hey API config reads the backend's document from api/, under a stack check of its own
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['web'], check: [['pnpm', 'build']] } } }`), ['web'])
  writeFileSync(join(project, 'web', 'package.json'), JSON.stringify({ scripts: { 'generate:api': 'openapi-ts' } }))
  writeFileSync(join(project, 'web', 'openapi-ts.config.ts'), 'export default { input: "../api/openapi.json" }\n')

  // When the config is loaded and its check read
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const [{ reads }] = config.check

  // Then the check reads the document at its path from the project's top
  assert.deepEqual(reads, ['api/openapi.json'])
})

test('a check at the project\'s top reads a document beside it by its own path, and none outside the repository', async () => {
  // Given react at the top, generating its client from a document beside it, and one reading a document above the repository
  const project = (input) => {
    const dir = fixtureProject(configOf(`{ stacks: { react: { roots: ['.'] } } }`))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { 'generate:api': 'openapi-ts' } }))
    writeFileSync(join(dir, 'openapi-ts.config.ts'), `export default { input: "${input}" }\n`)
    return dir
  }

  // When each config is loaded and its check read
  const [[beside], [outside]] = await Promise.all([project('./openapi.json'), project('../api/openapi.json')].map(async (dir) => (await loadConfig(dir, PLUGIN_ROOT)).config.check))

  // Then the first reads the document at its path from the top, and the second reads nothing a branch could change
  assert.deepEqual(beside.reads, ['openapi.json'])
  assert.equal(outside.reads, undefined)
})

test('a pack\'s TDD ignores that depend on the root are worked out when the gate first reads them, once', async () => {
  // Given react at web/, with no Hey API config yet
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['web'] } } }`), ['web'])

  // When the config is loaded, then a config generating into src/client is added, then the ignores are read twice
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  writeFileSync(join(project, 'web', 'openapi-ts.config.ts'), 'export default { output: "src/client" }\n')
  const [first, second] = [config.tdd.ignore, config.tdd.ignore]

  // Then the ignores follow the root as it is when read, and the second read is the first's list
  assert.ok(first.includes('web/src/client/**'), first.join(', '))
  assert.equal(second, first)
})

test('a check the project names is marked its own, which CI regenerates around, and the pack\'s is not', async () => {
  // Given react at web/ with a check of its own, and at app/ with the pack's
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['web'], check: [['pnpm', 'build']] }, 'web-e2e': { roots: ['e2e'] } } }`), ['web', 'e2e'])
  writeFileSync(join(project, 'e2e', 'playwright.config.ts'), '')

  // When the config is loaded and its checks read
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const own = Object.fromEntries(config.check.map(({ pack, own }) => [pack, own]))

  // Then the project's check is its own, and the pack's isn't
  assert.deepEqual(own, { react: true, 'web-e2e': undefined })
})

test('a root-dependent check gets its toolchain, so a command it runs inside a shell step goes through the root\'s package manager', async () => {
  // Given react at a root on npm that generates its API client from an OpenAPI document
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['web'] } } }`), ['web'])
  writeFileSync(join(project, 'web', 'package.json'), JSON.stringify({ scripts: { 'generate:api': 'openapi-ts' } }))
  writeFileSync(join(project, 'web', 'package-lock.json'), '{}')
  writeFileSync(join(project, 'web', 'openapi-ts.config.ts'), 'export default {}\n')

  // When the config is loaded and its check read
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  const [{ run }] = config.check

  // Then the regeneration, inside its shell step, runs npm's script, as the commands after it do
  assert.equal(run[0][0], 'sh')
  assert.match(run[0][2], /; npm run generate:api; built=\$\?/)
  assert.deepEqual(run[1], ['npm', 'run', 'lint'])
})

test('a root-dependent check reads the root’s build only when the check is asked for, so the hooks loading the config read no build file', async () => {
  // Given kotlin-spring at a root whose build doesn't generate jOOQ yet
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] } } }`), ['acme-api'])
  writeFileSync(join(project, 'acme-api', 'build.gradle.kts'), 'plugins {\n\tid("org.springframework.boot") version "4.2.0"\n}\n')

  // When the config is loaded, then the build adds the codegen plugin, then the check is read
  const { config } = await loadConfig(project, PLUGIN_ROOT)
  writeFileSync(join(project, 'acme-api', 'build.gradle.kts'), 'plugins {\n\tid("dev.monosoul.jooq-docker") version "9.0.13"\n}\n')
  const [{ run }] = config.check

  // Then the check is the build's as it stood when read, not when loaded
  assert.match(run[0].join(' '), /generateJooqClasses/)
  // And read again, it is the same list
  assert.equal(config.check, config.check)
})

test('a stack check that is not a list of commands is an error showing the shape', async () => {
  // Given a react stack whose check is one command rather than a list of them
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], check: ['pnpm', 'test'] } } }`), ['acme-web'])

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then the error shows a list of commands, each a list of words
  assert.deepEqual(result, {
    errors: ["stacks.react.check: expected a list of commands, each a list of words, such as [['pnpm', 'lint'], ['pnpm', 'test']]."],
  })
})

test('each stack root gets its pack’s lint commands, unless the stack names its own', async () => {
  // Given kotlin-spring at a root with the pack's lint, and react with a lint of its own
  const project = fixtureProject(
    configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] }, react: { roots: ['acme-web'], lint: [['npx', 'biome', 'check', '{staged}']] } } }`),
    ['acme-api', 'acme-web']
  )

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then each root carries the commands its pre-commit hook runs
  assert.deepEqual(config.lint, [
    { pack: 'kotlin-spring', root: 'acme-api', run: [['./gradlew', 'detekt']], isolates: false },
    { pack: 'react', root: 'acme-web', run: [['npx', 'biome', 'check', '{staged}']], isolates: false },
  ])
})

test('a react root on ESLint flat config lints its staged files with ESLint, unless it has lint-staged', async () => {
  // Given one react root on flat config without lint-staged and one whose package.json configures it
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web', 'globex-web'] } } }`), ['acme-web', 'globex-web'])
  writeFileSync(join(project, 'acme-web', 'eslint.config.js'), 'export default []')
  writeFileSync(join(project, 'globex-web', 'package.json'), JSON.stringify({ 'lint-staged': { '*.ts': 'eslint --fix' } }))

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then the first runs ESLint on its staged files, and the second runs its lint-staged, which sets unstaged work aside itself
  assert.deepEqual(config.lint, [
    { pack: 'react', root: 'acme-web', run: [['pnpm', 'exec', 'eslint', '--no-warn-ignored', '{staged}']], isolates: false },
    { pack: 'react', root: 'globex-web', run: [['pnpm', 'exec', 'lint-staged']], isolates: true },
  ])
})

test('a react root on npm runs the pack’s commands through npm, and a stack’s own commands as written', async () => {
  // Given a react root holding a package-lock.json and an ESLint flat config, and another project's react root on npm with a check of its own
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'] } } }`), ['acme-web'])
  const own = fixtureProject(configOf(`{ stacks: { react: { roots: ['globex-web'], check: [['pnpm', 'run', 'ci:globex']] } } }`), ['globex-web'])
  writeFileSync(join(project, 'acme-web', 'package-lock.json'), '{}')
  writeFileSync(join(own, 'globex-web', 'package-lock.json'), '{}')
  writeFileSync(join(project, 'acme-web', 'eslint.config.js'), 'export default []')

  // When both configs are loaded
  const [{ config }, { config: ownConfig }] = await Promise.all([loadConfig(project, PLUGIN_ROOT), loadConfig(own, PLUGIN_ROOT)])

  // Then react's check, lint, one-test command, formatter and mutation run go through npm, and the stack's own check is left alone
  const react = (list) => list.find(({ pack }) => pack === 'react')
  assert.deepEqual(react(config.check).run, [
    ['npm', 'run', 'lint'],
    ['npm', 'run', 'build'],
    ['npm', 'run', 'test'],
    ['npx', '--yes', '--package', 'dependency-cruiser@18.9.0', '--package', 'typescript@6.0.3', 'depcruise', '--output-type', 'err-long', '.'],
  ])
  assert.deepEqual(react(config.lint).run, [['npm', 'exec', '--no', '--', 'eslint', '--no-warn-ignored', '{staged}']])
  assert.deepEqual(react(config.test).run, ['npm', 'exec', '--no', '--', 'vitest', 'run', '-t', '{testPattern}', '--reporter=default', '--reporter=junit', '--outputFile.junit={report}'])
  assert.deepEqual(config.format.find(({ root }) => root === 'acme-web').groups[0].run[0], ['npm', 'exec', '--no', '--', 'prettier', '--write', '--log-level', 'warn'])
  assert.deepEqual(react(config.mutation).run.slice(0, 6), ['npm', 'exec', '--no', '--', 'stryker', 'run'])
  assert.deepEqual(ownConfig.check, [{ pack: 'react', root: 'globex-web', run: [['pnpm', 'run', 'ci:globex']], own: true }])
})

test('a stack lint with {staged} anywhere but its last word is an error showing the shape', async () => {
  // Given a react stack whose lint puts the staged files before a flag
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], lint: [['eslint', '{staged}', '--fix']] } } }`), ['acme-web'])

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then the error says where {staged} goes
  assert.deepEqual(result, {
    errors: [
      "stacks.react.lint: expected a list of commands, each a list of words, with {staged} only as a command's last word, such as [['pnpm', 'exec', 'eslint', '{staged}']].",
    ],
  })
})

test('the docs whose diagrams the sign-off audits are kept when each exists, and default to none', async () => {
  // Given a config naming an architecture doc that exists
  const project = fixtureProject(configOf(`{ signOff: { diagrams: ['docs/ARCHITECTURE.md'] } }`), ['docs'])
  writeFileSync(join(project, 'docs', 'ARCHITECTURE.md'), '# Acme\n')

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then the doc is kept for the diagram auditor
  assert.deepEqual(config.signOff.diagrams, ['docs/ARCHITECTURE.md'])
})

test('diagrams that are not a list of docs is an error', async () => {
  // Given a config naming a glob as a string
  const shape = fixtureProject(configOf(`{ signOff: { diagrams: 'docs/*.md' } }`))

  // When it is loaded
  const result = await loadConfig(shape, PLUGIN_ROOT)

  // Then it names the problem
  assert.deepEqual(result, { errors: ["signOff.diagrams: expected a list of docs, such as ['docs/ARCHITECTURE.md']."] })
})

test('a diagrams doc that does not exist leaves every gate in force and lands in contextErrors', async () => {
  // Given a config naming an architecture doc that has since been deleted
  const missing = fixtureProject(configOf(`{ signOff: { diagrams: ['docs/GONE.md'] } }`))

  // When it is loaded
  const { config, errors } = await loadConfig(missing, PLUGIN_ROOT)

  // Then the config loads, so the hooks stay on, and the missing doc is named for the sign-off
  assert.equal(errors, undefined)
  assert.deepEqual(config.signOff.diagrams, ['docs/GONE.md'])
  assert.deepEqual(config.contextErrors, ['signOff.diagrams: "docs/GONE.md" does not exist in the project.'])
})

test('each stack root gets its pack’s command for one named test, unless the stack names its own', async () => {
  // Given kotlin-spring with the pack's command and react with a command of its own
  const project = fixtureProject(
    configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'] }, react: { roots: ['acme-web'], test: ['npm', 'test', '--', '-t', '{test}'] } } }`),
    ['acme-api', 'acme-web']
  )

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then each root carries the command the red-proof recorder runs one test with, and the pack's own command its name form
  assert.deepEqual(config.test.map(({ name, files, ...entry }) => entry), [
    { pack: 'kotlin-spring', root: 'acme-api', run: ['./gradlew', '-PwithPerformance', 'test', '--tests', '{test}'], reports: 'build/test-results/test' },
    { pack: 'react', root: 'acme-web', run: ['npm', 'test', '--', '-t', '{test}'] },
  ])
  assert.match(config.test[0].name.form, /fully qualified name/)
  assert.equal(config.test[0].name.unknown, 'No tests found for given includes')
  assert.equal(config.test[0].name.byClass, true)
  assert.equal(config.test[1].name, undefined)
})

test('a stack naming its own test command names how that command names a test, and a malformed one is an error', async () => {
  // Given a react stack with its own command and name form, and one whose name form has no form
  const named = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], test: ['npm', 'test', '--', '-t', '{test}'], testName: { form: 'the test as Jest names it: cart adds', unknown: 'No tests found' } } } }`), ['acme-web'])
  const malformed = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], test: ['npm', 'test', '--', '-t', '{test}'], testName: { unknown: 'No tests found' } } } }`), ['acme-web'])

  // When each is loaded
  const { config } = await loadConfig(named, PLUGIN_ROOT)
  const result = await loadConfig(malformed, PLUGIN_ROOT)

  // Then the first root carries its own name form, and the second is refused with the shape
  assert.deepEqual(config.test[0].name, { form: 'the test as Jest names it: cart adds', unknown: 'No tests found' })
  assert.deepEqual(result, {
    errors: ["stacks.react.testName: expected { form, unknown }: form says how the stack's test command names one test, with an example, such as 'the describe blocks and the test joined by \" > \": cart > adds an item', and unknown, if given, is text the runner prints when no test has that name."],
  })
})

test("a stack rewording the pack's name form keeps the pack's unknown text and filter, and a blank one or a form with no example is refused", async () => {
  // Given a kotlin-spring stack rewording the form for the pack's own command, and two malformed name forms
  const reworded = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'], testName: { form: 'class and method: acme.CartTest.adds' } } } }`), ['acme-api'])
  const blank = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], test: ['npm', 'test', '--', '-t', '{test}'], testName: { form: 'the test: cart adds', unknown: ' ' } } } }`), ['acme-web'])
  const bare = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], test: ['npm', 'test', '--', '-t', '{test}'], testName: { form: 'the test as Jest names it' } } } }`), ['acme-web'])

  // When each is loaded
  const { config } = await loadConfig(reworded, PLUGIN_ROOT)
  const results = await Promise.all([blank, bare].map((dir) => loadConfig(dir, PLUGIN_ROOT)))

  // Then the reworded form keeps Gradle's unknown text and its filter by class, and both malformed ones are refused
  assert.deepEqual(config.test[0].name, { form: 'class and method: acme.CartTest.adds', unknown: 'No tests found for given includes', byClass: true })
  for (const result of results) assert.match(result.errors?.[0] ?? '', /^stacks\.react\.testName: expected \{ form, unknown \}/)
})

test("a stack's own command running the pack's program keeps how it names a test, one running another doesn't", async () => {
  // Given kotlin-spring testing one module through Gradle, with and without a form of its own, and testing through Maven
  const stackOf = (extra) => fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'], ${extra} } } }`), ['acme-api'])
  const module = "test: ['./gradlew', ':api:test', '--tests', '{test}']"
  const projects = [stackOf(module), stackOf(`${module}, testName: { form: 'class and method: acme.CartTest.adds' }`), stackOf("test: ['./mvnw', 'test', '-Dtest={test}']")]

  // When each is loaded
  const [inherited, reworded, other] = await Promise.all(projects.map(async (dir) => (await loadConfig(dir, PLUGIN_ROOT)).config.test[0]))

  // Then both Gradle commands keep the pack's unknown text and filter by class, one with its own form, and Maven's gets none
  assert.match(inherited.name.form, /fully qualified name/)
  assert.deepEqual([inherited.name.unknown, inherited.name.byClass], ['No tests found for given includes', true])
  assert.deepEqual(reworded.name, { form: 'class and method: acme.CartTest.adds', unknown: 'No tests found for given includes', byClass: true })
  assert.equal(other.name, undefined)
})

test('a testName.byClass that is no boolean is an error naming the key', async () => {
  // Given a stack whose byClass is text, and ones where it is true, false and left out
  const project = (byClass) => fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], test: ['npm', 'test', '--', '-t', '{test}'], testName: { form: 'the test: cart adds'${byClass} } } } }`), ['acme-web'])

  // When each is loaded
  const [text, ...fine] = await Promise.all([", byClass: 'true'", ', byClass: true', ', byClass: false', ''].map((byClass) => loadConfig(project(byClass), PLUGIN_ROOT)))

  // Then the text is refused, and the others load
  assert.deepEqual(text, { errors: ['stacks.react.testName.byClass: expected true or false, not "true": whether the runner\'s filter selects a test by its class and method.'] })
  assert.deepEqual(fine.map(({ config }) => config.test[0].name.byClass), [true, false, undefined])
})

const PERFORMANCE = "performanceTest: { test: ['./gradlew', 'performanceTest', '--tests', '{test}'], testReports: 'build/test-results/performanceTest', files: ['src/test/**/*PerformanceTest.kt'] }"

test("a stack's further test runner is loaded beside its test command, naming a test as that does when it runs the same program", async () => {
  // Given kotlin-spring declaring a second Gradle test task, beside a web-e2e root, whose pack declares Playwright
  const project = fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'], testRunners: { ${PERFORMANCE} } }, 'web-e2e': { roots: ['acme-web'] } } }`), ['acme-api', 'acme-web'])

  // When the config is loaded
  const { config, errors } = await loadConfig(project, PLUGIN_ROOT)

  // Then each runner has its command, report and files under its root, and whether the project declares it, and the Gradle task the pack's name form
  assert.equal(errors, undefined)
  const [gradle, playwright] = config.runners
  assert.deepEqual({ ...gradle, name: gradle.name.byClass }, { pack: 'kotlin-spring', root: 'acme-api', runner: 'performanceTest', run: ['./gradlew', 'performanceTest', '--tests', '{test}'], name: true, reports: 'build/test-results/performanceTest', files: ['acme-api/src/test/**/*PerformanceTest.kt'], label: 'performanceTest', declared: true })
  assert.deepEqual([playwright.pack, playwright.root, playwright.label, playwright.declared], ['web-e2e', 'acme-web', 'playwright', false])
  assert.ok(playwright.files.every((glob) => glob.startsWith('acme-web/')))
  assert.deepEqual(config.test.map(({ pack }) => pack), ['kotlin-spring'])
})

test('a runner two roots declare is labelled with its root', async () => {
  // Given web-e2e at two roots
  const project = fixtureProject(configOf(`{ stacks: { 'web-e2e': { roots: ['.', 'admin'] } } }`), ['admin'])

  // When the config is loaded
  const { config } = await loadConfig(project, PLUGIN_ROOT)

  // Then each label names its root
  assert.deepEqual(config.runners.map(({ label }) => label), ['.:playwright', 'admin:playwright'])
})

test('a further test runner that lacks a part red-proof needs is an error naming it', async () => {
  // Given runners named as the stack's own command, and lacking a test placeholder, a name form, test files or a report
  const errorsOf = async (runners) => (await loadConfig(fixtureProject(configOf(`{ stacks: { 'kotlin-spring': { roots: ['acme-api'], testRunners: ${runners} } } }`), ['acme-api']), PLUGIN_ROOT)).errors
  const good = { test: ['./gradlew', 'slowTest', '--tests', '{test}'], testReports: 'build/slow', files: ['src/slow/**'] }
  const runner = (change) => errorsOf(JSON.stringify({ slow: { ...good, ...change } }))

  // When each is loaded
  const [reserved, noTest, noForm, noFiles, noReport, list, env] = await Promise.all([errorsOf(JSON.stringify({ test: good })), runner({ test: ['./gradlew', 'slowTest'] }), runner({ test: ['npx', 'slow', '{test}'] }), runner({ files: undefined }), runner({ testReports: undefined }), errorsOf('[]'), runner({ env: { CI: 1 } })])

  // Then each error names the part
  const at = 'stacks.kotlin-spring.testRunners'
  for (const [errors, start] of [[reserved, `${at}.test: a runner's name`], [noTest, `${at}.slow.test: expected a command`], [noForm, `${at}.slow.testName: expected { form`], [noFiles, `${at}.slow.files: expected a list of globs`], [noReport, `${at}.slow: nothing says where its JUnit report goes`], [list, `${at}: expected {`], [env, `${at}.slow.env: expected`]]) {
    assert.equal(errors?.length, 1, JSON.stringify(errors))
    assert.ok(errors[0].startsWith(start), errors[0])
  }
})

test('every pack with a command for one named test says how that command names a test', async () => {
  // Given every pack beside core
  const packs = availablePacks(PLUGIN_ROOT)

  // When each pack's fragment is read
  const fragments = await Promise.all(packs.map(async (pack) => [pack, await loadPack(packDir(PLUGIN_ROOT, pack))]))

  // Then each with a test command names its name form with an example, its unknown marker, if any, as text, and its test files
  const testing = fragments.filter(([, fragment]) => fragment.test)
  assert.ok(testing.length >= 3, testing.map(([pack]) => pack).join(', '))
  for (const [pack, { testName, testFiles }] of testing) {
    assert.equal(typeof testName?.form, 'string', `${pack} declares no testName.form`)
    assert.match(testName.form, /: \S/, `${pack}'s testName.form gives no example`)
    if (testName.unknown !== undefined) assert.equal(typeof testName.unknown, 'string', pack)
    assert.ok(testFiles?.length, `${pack} names no testFiles, by which red-proof tells its tests from another runner's`)
  }
})

test('a stack test command without {test} is an error showing the shape', async () => {
  // Given a react stack whose test command can't name a test
  const project = fixtureProject(configOf(`{ stacks: { react: { roots: ['acme-web'], test: ['pnpm', 'test'] } } }`), ['acme-web'])

  // When the config is loaded
  const result = await loadConfig(project, PLUGIN_ROOT)

  // Then the error says the command needs {test}
  assert.deepEqual(result, {
    errors: ["stacks.react.test: expected a command as a list of words, one holding {test} (the name), {testPattern} (a regex matching it alone) or {testTitle} (the same, after a project or file name the runner puts first), such as ['pnpm', 'exec', 'vitest', 'run', '-t', '{testPattern}']."],
  })
})

/** A core with one pack, acme, beside it whose fragment is [fragment], as module source. */
function pluginsWithPack(fragment) {
  const plugins = tempDir('config-ready-plugins-')
  mkdirSync(join(plugins, 'core'))
  writeFileSync(join(plugins, 'core', 'skrymer-ai.pack.mjs'), 'export default {}\n')
  mkdirSync(join(plugins, 'acme'))
  writeFileSync(join(plugins, 'acme', 'skrymer-ai.pack.mjs'), `export default ${fragment}\n`)
  return join(plugins, 'core')
}

test('a pack’s readiness checks are merged per root, each with its gate, command, args, why, install and timeout', async () => {
  // Given a pack declaring a check for its build step, one for verify that applies only without a display, and one whose args read the root
  const core = pluginsWithPack(`{
    verify: { targets: { window: [800, 600] } },
    ready: [
      { gate: 'check', command: 'docker', args: ['info'], why: 'the tests need Docker', install: 'start Docker', timeout: 9000 },
      { gate: 'verify', command: 'xvfb-run', why: 'no display', install: 'apt install xvfb', when: ({ env, verify }) => !env.ACME_DISPLAY && Boolean(verify) },
      { gate: 'verify', command: 'node', args: ({ read }) => ['-e', read('port.txt')], why: 'the port is taken', install: 'free it' },
    ],
  }`)
  const project = fixtureProject(configOf(`{ stacks: { acme: { roots: ['acme-app'] } } }`), ['acme-app'])
  writeFileSync(join(project, 'acme-app', 'port.txt'), '5173')

  // When the config is loaded
  const { config, errors } = await loadConfig(project, core)

  // Then each check is there for the root, its args worked out from the root's files and the default timeout filled in
  assert.equal(errors, undefined)
  assert.deepEqual(config.ready, [
    { pack: 'acme', root: 'acme-app', gate: 'check', command: 'docker', args: ['info'], why: 'the tests need Docker', install: 'start Docker', timeout: 9000 },
    { pack: 'acme', root: 'acme-app', gate: 'verify', command: 'xvfb-run', args: [], why: 'no display', install: 'apt install xvfb', timeout: 5000 },
    { pack: 'acme', root: 'acme-app', gate: 'verify', command: 'node', args: ['-e', '5173'], why: 'the port is taken', install: 'free it', timeout: 5000 },
  ])
})

test('a readiness check whose when is false is left out', async () => {
  // Given a pack whose check applies only when the root names Testcontainers, and a root that doesn't
  const core = pluginsWithPack(`{ ready: [{ gate: 'check', command: 'docker', args: ['info'], why: 'w', install: 'i', when: ({ read }) => /testcontainers/.test(read('build.gradle.kts') ?? '') }] }`)
  const project = fixtureProject(configOf(`{ stacks: { acme: { roots: ['acme-api'] } } }`), ['acme-api'])
  writeFileSync(join(project, 'acme-api', 'build.gradle.kts'), 'plugins { kotlin("jvm") }\n')

  // When the config is loaded
  const { config } = await loadConfig(project, core)

  // Then the root has no readiness check
  assert.deepEqual(config.ready, [])
})

test('a pack’s malformed readiness checks are config errors naming the pack, the check and the field', async () => {
  // Given a pack whose checks name an unknown gate, no command, args that are no words, no why, a when that is no function and a timeout that is no duration
  const core = pluginsWithPack(`{ ready: [
    { gate: 'deploy', command: 'kubectl', why: 'w', install: 'i' },
    { gate: 'verify', args: [1], install: 'i', when: true, timeout: -1 },
  ] }`)
  const project = fixtureProject(configOf(`{ stacks: { acme: { roots: ['acme-app'] } } }`), ['acme-app'])

  // When the config is loaded
  const result = await loadConfig(project, core)

  // Then every bad field is named, under the pack's check
  assert.deepEqual(result, {
    errors: [
      `the acme pack's ready[0].gate: expected one of check, simplify, code-review, design-review, security, check-adrs, language, verify, mutation, not "deploy".`,
      `the acme pack's ready[1].command: expected the command the check runs, such as 'docker'.`,
      `the acme pack's ready[1].args: expected a list of words, or a function of the root giving one.`,
      `the acme pack's ready[1].why: expected what fails without it, in a few words.`,
      `the acme pack's ready[1].when: expected a function of the root saying whether the check applies.`,
      `the acme pack's ready[1].timeout: expected milliseconds from 1 to 60000.`,
    ],
  })
})

test('a pack whose ready is no list is a config error', async () => {
  // Given a pack whose ready is an object
  const core = pluginsWithPack(`{ ready: { gate: 'check' } }`)
  const project = fixtureProject(configOf(`{ stacks: { acme: { roots: ['acme-app'] } } }`), ['acme-app'])

  // When the config is loaded
  const result = await loadConfig(project, core)

  // Then the error shows the shape
  assert.deepEqual(result, { errors: ["the acme pack's ready: expected a list of checks, each { gate, command, args?, why, install, when?, timeout? }."] })
})

test('a relative path is inside its root unless it climbs out of it or is absolute', () => {
  // Given paths that stay in the root, the root itself among them, and paths leaving it
  const inside = ['src/api', '.', 'src/../api', '..a/b']
  const outside = ['..', '../shared', 'src/../..', '/etc/passwd']

  // When each is judged
  // Then the first stay inside and the rest don't
  assert.deepEqual(inside.map(insideRoot), [true, true, true, true])
  assert.deepEqual(outside.map(insideRoot), [false, false, false, false])
})

test('a pack’s file rule beside another stack gates that stack’s root, relative to its own, and no other', async () => {
  // Given an acme pack whose second rule sits beside the globex stack at ../globex-api, and a project with a second globex root elsewhere
  const plugins = tempDir('config-beside-plugins-')
  mkdirSync(join(plugins, 'core'))
  writeFileSync(join(plugins, 'core', 'skrymer-ai.pack.mjs'), 'export default {}\n')
  mkdirSync(join(plugins, 'acme'))
  writeFileSync(
    join(plugins, 'acme', 'skrymer-ai.pack.mjs'),
    `export default { skills: { files: [
      { id: 'shell', path: /src\\//, skills: ['acme:shell'], why: 'w' },
      { id: 'guards', path: /guards\\//, skills: ['acme:guards'], why: 'w', beside: { pack: 'globex', root: '../globex-api' } },
    ] } }\n`,
  )
  mkdirSync(join(plugins, 'globex'))
  writeFileSync(join(plugins, 'globex', 'skrymer-ai.pack.mjs'), 'export default {}\n')
  const project = fixtureProject(configOf(`{ stacks: { acme: { roots: ['acme-app'] }, globex: { roots: ['globex-api', 'billing-api'] } } }`), ['acme-app', 'globex-api', 'billing-api'])

  // When the config is loaded
  const { config, errors } = await loadConfig(project, join(plugins, 'core'))

  // Then the rule gates the globex root beside the acme one, not the acme root nor the other globex root, and carries no beside
  assert.equal(errors, undefined)
  const gates = (path) => config.skills.files.filter((rule) => rule.path.test(path)).flatMap((rule) => rule.skills)
  assert.deepEqual(
    ['acme-app/src/main.ts', 'globex-api/guards/Host.kt', 'acme-app/guards/Host.kt', 'billing-api/guards/Host.kt'].map(gates),
    [['acme:shell'], ['acme:guards'], [], []],
  )
  assert.ok(config.skills.files.every((rule) => !('beside' in rule)))
})

test('a stack’s own rules, and a pack’s file rule beside it, match however the project spells that stack’s root', async () => {
  // Given an acme pack whose rule sits beside the globex stack at ../globex-api, a globex pack with a rule of its own, and projects naming that root 'globex-api/.' and 'apps/../globex-api'
  const plugins = tempDir('config-beside-plugins-')
  mkdirSync(join(plugins, 'core'))
  writeFileSync(join(plugins, 'core', 'skrymer-ai.pack.mjs'), 'export default {}\n')
  mkdirSync(join(plugins, 'acme'))
  writeFileSync(join(plugins, 'acme', 'skrymer-ai.pack.mjs'), `export default { skills: { files: [{ id: 'guards', path: /guards\\//, skills: ['acme:guards'], why: 'w', beside: { pack: 'globex', root: '../globex-api/' } }] } }\n`)
  mkdirSync(join(plugins, 'globex'))
  writeFileSync(join(plugins, 'globex', 'skrymer-ai.pack.mjs'), `export default { skills: { files: [{ id: 'api', path: /api\\//, skills: ['globex:api'], why: 'w' }] } }\n`)
  const projects = ['globex-api/.', 'apps/../globex-api'].map((spelling) =>
    fixtureProject(configOf(`{ stacks: { acme: { roots: ['./acme-app/'] }, globex: { roots: ['${spelling}'] } } }`), ['acme-app', 'globex-api', 'apps'])
  )

  // When each config is loaded
  const configs = await Promise.all(projects.map((project) => loadConfig(project, join(plugins, 'core'))))

  // Then in each both rules gate the globex root by its plain path, and the stack is that path
  for (const { config, errors } of configs) {
    assert.equal(errors, undefined)
    assert.deepEqual(config.skills.files.filter((rule) => rule.path.test('globex-api/guards/Host.kt')).flatMap((rule) => rule.skills), ['acme:guards'])
    assert.deepEqual(config.skills.files.filter((rule) => rule.path.test('globex-api/api/Orders.kt')).flatMap((rule) => rule.skills), ['globex:api'])
    assert.ok(config.stacks.some((stack) => stack.pack === 'globex' && stack.root === 'globex-api'))
  }
})

test('a pack’s file rule whose beside is malformed, or names a pack not installed, is dropped alone, and the gates stay on', async () => {
  // Given an acme pack with rules beside a pack that isn't installed, beside a root that is no string, and beside nothing an object
  const plugins = tempDir('config-beside-plugins-')
  mkdirSync(join(plugins, 'core'))
  writeFileSync(join(plugins, 'core', 'skrymer-ai.pack.mjs'), 'export default {}\n')
  mkdirSync(join(plugins, 'acme'))
  writeFileSync(
    join(plugins, 'acme', 'skrymer-ai.pack.mjs'),
    `export default { skills: { files: [
      { id: 'guards', path: /guards\\//, skills: ['acme:guards'], why: 'w', beside: { pack: 'initech', root: '../api' } },
      { id: 'data', path: /data\\//, skills: ['acme:data'], why: 'w', beside: { pack: 'acme', root: 5 } },
      { id: 'tools', path: /tools\\//, skills: ['acme:tools'], why: 'w', beside: '../api' },
    ] } }\n`,
  )
  const project = fixtureProject(configOf(`{ stacks: { acme: { roots: ['acme-app'] } } }`), ['acme-app'])

  // When the config is loaded
  const result = await loadConfig(project, join(plugins, 'core'))

  // Then the config loads with none of the three rules, each bad shape a pack error on the pack's rule, and a pack not installed no error at all
  assert.equal(result.errors, undefined)
  assert.deepEqual(result.config.skills.files.filter((rule) => rule.skills.some((skill) => skill.startsWith('acme:'))), [])
  assert.deepEqual(result.config.contextErrors, [])
  assert.deepEqual(result.config.packErrors, [
    'acme skills.files "data": beside must be { pack, root }, the pack of a stack and its root relative to this one\'s.',
    'acme skills.files "tools": beside must be { pack, root }, the pack of a stack and its root relative to this one\'s.',
  ])
})

test('a pack’s malformed beside is still named when the project config has errors of its own', async () => {
  // Given an acme pack with a malformed beside, in a project whose config also names a pack that doesn't exist
  const plugins = tempDir('config-beside-plugins-')
  mkdirSync(join(plugins, 'core'))
  writeFileSync(join(plugins, 'core', 'skrymer-ai.pack.mjs'), 'export default {}\n')
  mkdirSync(join(plugins, 'acme'))
  writeFileSync(join(plugins, 'acme', 'skrymer-ai.pack.mjs'), `export default { skills: { files: [{ id: 'tools', path: /tools\\//, skills: ['acme:tools'], why: 'w', beside: '../api' }] } }\n`)
  const project = fixtureProject(configOf(`{ stacks: { acme: { roots: ['acme-app'] }, initech: { roots: ['api'] } } }`), ['acme-app', 'api'])

  // When the config is loaded
  const result = await loadConfig(project, join(plugins, 'core'))

  // Then the project's error and the pack's are each named, apart
  assert.equal(result.errors.length, 1)
  assert.match(result.errors[0], /there is no pack "initech"/)
  assert.deepEqual(result.packErrors, ['acme skills.files "tools": beside must be { pack, root }, the pack of a stack and its root relative to this one\'s.'])
})

test('a pack’s file rule beside a stack the project lacks gates nothing', async () => {
  // Given an acme pack whose rule sits beside a globex stack at ../globex-api, with globex installed, in a project with no globex stack
  const plugins = tempDir('config-beside-plugins-')
  mkdirSync(join(plugins, 'core'))
  writeFileSync(join(plugins, 'core', 'skrymer-ai.pack.mjs'), 'export default {}\n')
  mkdirSync(join(plugins, 'acme'))
  writeFileSync(join(plugins, 'acme', 'skrymer-ai.pack.mjs'), `export default { skills: { files: [{ id: 'guards', path: /guards\\//, skills: ['acme:guards'], why: 'w', beside: { pack: 'globex', root: '../globex-api' } }] } }\n`)
  mkdirSync(join(plugins, 'globex'))
  writeFileSync(join(plugins, 'globex', 'skrymer-ai.pack.mjs'), 'export default {}\n')
  const project = fixtureProject(configOf(`{ stacks: { acme: { roots: ['acme-app'] } } }`), ['acme-app', 'globex-api'])

  // When the config is loaded
  const { config } = await loadConfig(project, join(plugins, 'core'))

  // Then no rule gates the folder beside it
  assert.deepEqual(config.skills.files, [])
})
