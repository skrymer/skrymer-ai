import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findAgentProblems, findSkillProblems } from './skill-check.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')

test('a SKILL.md whose name differs from its directory is a problem', () => {
  // Given
  const files = [{ path: 'plugins/acme/skills/billing/SKILL.md', content: '---\nname: invoicing\ndescription: Bills.\n---\n' }]

  // When
  const problems = findSkillProblems(files)

  // Then
  assert.deepEqual(problems, ['plugins/acme/skills/billing/SKILL.md: name "invoicing" should be "billing"'])
})

test('a SKILL.md whose description is longer than 1024 characters is a problem, and one of 1024 is not', () => {
  // Given a skill with a description one character over the limit, and one at it
  const skill = (dir, length) => ({ path: `plugins/acme/skills/${dir}/SKILL.md`, content: `---\nname: ${dir}\ndescription: ${'x'.repeat(length)}\n---\n` })
  const files = [skill('billing', 1025), skill('invoicing', 1024)]

  // When they are checked
  const problems = findSkillProblems(files)

  // Then only the longer is a problem, naming its length
  assert.deepEqual(problems, ['plugins/acme/skills/billing/SKILL.md: description is 1025 characters; the most is 1024'])
})

test('a SKILL.md body of 500 lines or more is a problem, one of 499 is not, and its frontmatter does not count', () => {
  // Given a skill whose body is 500 lines, and one whose body is 499 under a long frontmatter
  const skill = (dir, frontmatter, body) => ({ path: `plugins/acme/skills/${dir}/SKILL.md`, content: `---\nname: ${dir}\n${frontmatter}---\n${'x\n'.repeat(body)}` })
  const files = [skill('billing', '', 500), skill('invoicing', 'note: y\n'.repeat(20), 499)]

  // When they are checked
  const problems = findSkillProblems(files)

  // Then only the 500-line body is a problem, naming its length
  assert.deepEqual(problems, ['plugins/acme/skills/billing/SKILL.md: body is 500 lines; keep it under 500 and move detail to reference files'])
})

test('a SKILL.md body over 18,000 characters is a problem, one of 18,000 is not', () => {
  // Given a skill whose body is 18,001 characters, and one whose body is 18,000
  const skill = (dir, chars) => ({ path: `plugins/acme/skills/${dir}/SKILL.md`, content: `---\nname: ${dir}\n---\n${'x'.repeat(chars)}` })
  const files = [skill('billing', 18001), skill('invoicing', 18000)]

  // When they are checked
  const problems = findSkillProblems(files)

  // Then only the longer body is a problem, naming its length
  assert.deepEqual(problems, ['plugins/acme/skills/billing/SKILL.md: body is 18001 characters; the most is 18000, so a compaction can re-attach it whole; split it by responsibility, or move examples and catalogues to reference files (ADR 0057)'])
})

test('a SKILL.md body is counted in UTF-16 code units, as Claude Code cuts it', () => {
  // Given a skill of 18,000 code points whose last is outside the BMP, so 18,001 code units
  const files = [{ path: 'plugins/acme/skills/billing/SKILL.md', content: `---\nname: billing\n---\n${'x'.repeat(17999)}\u{1F600}` }]

  // When it is checked
  const problems = findSkillProblems(files)

  // Then its body counts as 18,001 characters
  assert.match(problems.join('\n'), /body is 18001 characters/)
})

test('a frontmatter closed with trailing spaces is not counted as body', () => {
  // Given a skill whose closing delimiter has a trailing space, a long frontmatter and a 495-line body
  const files = [{ path: 'plugins/acme/skills/billing/SKILL.md', content: `---\nname: billing\n${'note: y\n'.repeat(10)}--- \n${'x\n'.repeat(495)}` }]

  // When it is checked
  const problems = findSkillProblems(files)

  // Then it is no problem
  assert.deepEqual(problems, [])
})

test('the name is read from the frontmatter only, with its quotes stripped', () => {
  // Given
  const files = [{ path: 'plugins/acme/skills/billing/SKILL.md', content: '---\nname: "billing"\n---\nname: invoicing\n' }]

  // When
  const problems = findSkillProblems(files)

  // Then
  assert.deepEqual(problems, [])
})

test('a relative markdown link to a file that does not exist is a problem, and one that does is not', () => {
  // Given
  const files = [
    { path: 'plugins/acme/skills/billing/SKILL.md', content: '---\nname: billing\n---\nSee [rounding](ROUNDING.md) and [tax](../tax/TAX.md).\n' },
    { path: 'plugins/acme/skills/billing/ROUNDING.md', content: 'Round half up. [Site](https://example.com) [Top](#top)\n' }
  ]

  // When
  const problems = findSkillProblems(files)

  // Then
  assert.deepEqual(problems, ['plugins/acme/skills/billing/SKILL.md:4: link "../tax/TAX.md" points at no file'])
})

test('a link inside a fenced code block is an example, not a link', () => {
  // Given
  const files = [{ path: 'plugins/acme/skills/billing/SKILL.md', content: '---\nname: billing\n---\n```md\n[Globex](./src/globex/CONTEXT.md)\n```\n' }]

  // When
  const problems = findSkillProblems(files)

  // Then
  assert.deepEqual(problems, [])
})

test('a link inside an inline code span is an example, and a link to a directory resolves when the directory holds a file', () => {
  // Given
  const files = [
    { path: 'plugins/acme/skills/billing/SKILL.md', content: '---\nname: billing\n---\nWrite `[Globex](./CONTEXT.md)`. Scripts in [scripts](scripts/).\n' },
    { path: 'plugins/acme/skills/billing/scripts/round.sh', content: 'echo' }
  ]

  // When
  const problems = findSkillProblems(files)

  // Then
  assert.deepEqual(problems, [])
})

test('a four-backtick fence holding a three-backtick block stays an example to its own closing fence, as does a tilde fence', () => {
  // Given
  const example = '````md\n```\ncode\n```\n[Ref](REFERENCE.md)\n````\n~~~\n[Ref](REFERENCE.md)\n~~~\n'
  const files = [{ path: 'plugins/acme/skills/billing/SKILL.md', content: `---\nname: billing\n---\n${example}[Gone](GONE.md)\n` }]

  // When
  const problems = findSkillProblems(files)

  // Then
  assert.deepEqual(problems, ['plugins/acme/skills/billing/SKILL.md:13: link "GONE.md" points at no file'])
})

test('links in a plugin reference file are checked too, and a root-absolute link is left alone', () => {
  // Given
  const files = [{ path: 'plugins/acme/reference/tracker.md', content: 'See [docs](/docs/adr/) and [labels](LABELS.md).\n' }]

  // When
  const problems = findSkillProblems(files)

  // Then
  assert.deepEqual(problems, ['plugins/acme/reference/tracker.md:1: link "LABELS.md" points at no file'])
})

test('every skill shipped in this repo passes the skill check: its name, description, body length and links', () => {
  // Given
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'plugins'], { cwd: REPO, encoding: 'utf8' })
    .split('\n')
    .filter((path) => path && existsSync(join(REPO, path)))
    .map((path) => ({ path, content: readFileSync(join(REPO, path), 'utf8') }))

  // When
  const problems = findSkillProblems(files)

  // Then
  assert.deepEqual(problems, [])
})

/** Each plugin with a pack file, with its pack's fragment. */
async function packFragments() {
  const plugins = readdirSync(join(REPO, 'plugins')).filter((plugin) => existsSync(join(REPO, 'plugins', plugin, 'skrymer-ai.pack.mjs')))
  return Object.fromEntries(await Promise.all(plugins.map(async (plugin) => [plugin, (await import(pathToFileURL(join(REPO, 'plugins', plugin, 'skrymer-ai.pack.mjs')).href)).default])))
}

test('every skill a core or pack rule names has a SKILL.md in its own plugin, and only project rules are worktree-scoped', async () => {
  // Given
  const fragments = await packFragments()
  const rules = Object.entries(fragments).flatMap(([plugin, fragment]) => [...(fragment.skills?.files ?? []), ...(fragment.skills?.prompts ?? [])].map((rule) => ({ plugin, rule })))

  // When
  const problems = rules.flatMap(({ plugin, rule }) => [
    ...rule.skills
      .filter((skill) => {
        const [owner, name] = skill.split(':')
        return !name || !existsSync(join(REPO, 'plugins', owner, 'skills', name, 'SKILL.md'))
      })
      .map((skill) => `${plugin} rule "${rule.id}" names ${skill}, which has no SKILL.md`),
    ...(rule.worktreeScoped ? [`${plugin} rule "${rule.id}" is worktree-scoped`] : []),
  ])

  // Then
  assert.ok('core' in fragments && rules.length > 0)
  assert.deepEqual(problems, [])
})

const agent = (frontmatter) => ({ path: 'plugins/core/agents/adversary.md', content: `---\n${frontmatter}\n---\n\nYou argue.\n` })

test('every skill a file rule gates is named by a prompt rule, so the injector suggests it before the gate refuses a write', async () => {
  // Given every pack's rules, with core's prompt rules applying in every project
  const fragments = await packFragments()
  const named = (owner) => (fragments[owner]?.skills?.prompts ?? []).flatMap((rule) => rule.skills)

  // When each gated skill is looked up among the prompt rules of its pack and core
  const problems = Object.entries(fragments).flatMap(([plugin, fragment]) => {
    const prompted = new Set([...named(plugin), ...named('core')])
    return (fragment.skills?.files ?? []).flatMap((rule) => rule.skills.filter((skill) => !prompted.has(skill)).map((skill) => `${plugin} rule "${rule.id}" gates ${skill}, which no prompt rule names`))
  })

  // Then none is gated without a prompt rule to suggest it
  assert.deepEqual([...new Set(problems)], [])
})

test('every pack rule\'s regex compiles on Node 22: no v flag and no inline modifier group', async () => {
  // Given every pack's prompt and file rules, whose regexes an adopter's Node compiles when the pack loads
  const fragments = await packFragments()
  const regexes = Object.entries(fragments).flatMap(([plugin, fragment]) =>
    [...(fragment.skills?.prompts ?? []).map((rule) => [rule.id, rule.pattern]), ...(fragment.skills?.files ?? []).map((rule) => [rule.id, rule.path])].map(([id, regex]) => ({ plugin, id, regex }))
  )

  // When each is checked for the syntax Node 22's V8 rejects: the v flag, and (?i:…) or (?-i:…) modifier groups
  const problems = regexes
    .filter(({ regex }) => regex instanceof RegExp && (regex.flags.includes('v') || /\(\?[a-z]*-?[a-z]+:/.test(regex.source)))
    .map(({ plugin, id }) => `${plugin} rule "${id}" uses syntax Node 22 cannot compile`)

  // Then none does
  assert.ok(regexes.length > 0)
  assert.deepEqual(problems, [])
})

test('a judging agent that can write, or that inherits every tool, is a problem', () => {
  // Given one agent listing Edit, one listing no tools at all, and one with memory, which turns on writing
  const files = [
    agent('name: adversary\ntools: Read, Edit, Bash\nmodel: inherit'),
    { ...agent('name: retro-miner\nmodel: inherit'), path: 'plugins/core/agents/retro-miner.md' },
    { ...agent('name: blind-arbiter\ntools: Read\nmodel: inherit\nmemory: project'), path: 'plugins/core/agents/blind-arbiter.md' },
  ]

  // When the agents are checked
  const problems = findAgentProblems(files)

  // Then each is named with what makes it able to write
  assert.deepEqual(problems, [
    'plugins/core/agents/adversary.md: tools include Edit; a judging agent is read-only',
    'plugins/core/agents/retro-miner.md: no tools list, so it inherits Edit and Write; list its tools',
    'plugins/core/agents/blind-arbiter.md: memory turns on Write and Edit; a judging agent is read-only',
  ])
})

test('a judging agent on a model of its own, or named apart from its file, is a problem', () => {
  // Given an agent pinned to a model and named for another file
  const files = [agent('name: devils-advocate\ntools: Read, Grep\nmodel: opus')]

  // When the agents are checked
  const problems = findAgentProblems(files)

  // Then both are named
  assert.deepEqual(problems, [
    'plugins/core/agents/adversary.md: name "devils-advocate" should be "adversary"',
    'plugins/core/agents/adversary.md: model "opus" should be "inherit"; neutrality comes from a fresh context, not a different model',
  ])
})

test('the break-it tester is the one agent on a model of its own: Opus, and nothing else', () => {
  // Given the break-it tester on Opus, and again on the session's model
  const tester = (model) => ({ ...agent(`name: break-it-tester\ntools: Bash, Read, Grep, Glob\nmodel: ${model}`), path: 'plugins/core/agents/break-it-tester.md' })

  // When each is checked
  const onOpus = findAgentProblems([tester('opus')])
  const inherited = findAgentProblems([tester('inherit')])

  // Then Opus is no problem, and the session's model is
  assert.deepEqual(onOpus, [])
  assert.deepEqual(inherited, ['plugins/core/agents/break-it-tester.md: model "inherit" should be "opus"; exploring for what nobody asked about is where the strongest model earns its cost'])
})

test('every agent shipped in this repo is read-only, runs on its model and is named for its file', () => {
  // Given every agent definition under plugins/
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'plugins/*/agents/*.md'], { cwd: REPO, encoding: 'utf8' })
    .split('\n')
    .filter((path) => path && existsSync(join(REPO, path)))
    .map((path) => ({ path, content: readFileSync(join(REPO, path), 'utf8') }))

  // When they are checked
  const problems = findAgentProblems(files)

  // Then core ships the sign-off's agents and none has a problem
  assert.deepEqual(
    files.map(({ path }) => path.split('/').at(-1)).sort(),
    ['acceptance-ledger.md', 'adversary.md', 'blind-arbiter.md', 'break-it-tester.md', 'check-adrs.md', 'code-reviewer.md', 'conformance-auditor.md', 'design-reviewer.md', 'diagram-auditor.md', 'language-judge.md', 'mutant-triager.md', 'resolutions.md', 'retro-miner.md', 'security-reviewer.md', 'verdict-auditor.md', 'verify-walker.md']
  )
  assert.deepEqual(problems, [])
})

test('no text tells an agent to read an issue with `--comments` alone, which prints no body when gh writes to a pipe', () => {
  // Given every file the plugins ship, evals aside
  const files = execFileSync('git', ['ls-files', 'plugins'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter((file) => /\.(?:md|txt)$/.test(file) && !file.includes('/evals/'))

  // When each `gh issue view … --comments` is looked at
  const alone = files.flatMap((file) => [...readFileSync(join(REPO, file), 'utf8').matchAll(/(.{0,40})gh issue view (\S+) --comments/g)].filter(([, before, n]) => !before.endsWith(`gh issue view ${n}; `)).map(([text]) => `${file}: "${text}" also needs \`gh issue view <n>\` before it, which prints the body`))

  // Then it follows a view of the issue itself
  assert.deepEqual(alone, [])
})
