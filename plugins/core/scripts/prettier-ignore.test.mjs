import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ignoresPath, reformatsIn, workflowIgnoreSteps } from './prettier-ignore.mjs'

/** A `read` over a root holding [files], a map of root-relative path to content. */
const rootOf = (files) => (file) => files[file] ?? null

const PRETTIER = ['pnpm', 'exec', 'prettier', '--write']

/** The format rules of the react and desktop packs, which run Prettier on Markdown and YAML. */
const FORMAT = [{ files: ['**/*.ts'], run: [PRETTIER] }, { files: ['**/*.{json,md,yml,yaml}'], run: [PRETTIER] }]

const handOf = (files, groups = FORMAT) => workflowIgnoreSteps(rootOf(files), groups, false)

/** A root on Prettier. */
const ON_PRETTIER = { 'package.json': JSON.stringify({ devDependencies: { prettier: '3.10.1' } }) }

/** The workflow's lines each of [steps], a root's steps by hand, names for .prettierignore, so a test reads which lines are asked for, not the wording. */
const workflowLinesAsked = (steps) => steps.map(({ path, todo }) => [path, /^leaves out (.+?), which setup keeps as it writes them: add (?:it|them)\b[^]*format-on-edit hook's Prettier/.exec(todo)?.[1].split(', ')])

const ALL_LINES = ['.claude/', 'CLAUDE.md', '.github/workflows/skrymer-ai*.yml']

/** The lines as the wizard adds them to a .prettierignore. */
const LINES = `${ALL_LINES.join('\n')}\n`

test('a root at the project\'s top on Prettier is asked to leave the workflow\'s own files out of it, as the wizard does', () => {
  // Given a root at the project's top on Prettier with shadcn's .prettierignore, one with no .prettierignore, and one ignoring CLAUDE.md alone
  const shadcn = { ...ON_PRETTIER, '.prettierignore': 'node_modules/\ncoverage/\n' }
  const bare = ON_PRETTIER
  const partly = { ...ON_PRETTIER, '.prettierignore': 'CLAUDE.md\n' }

  // When each one's steps by hand are read
  const [unignored, noFile, missing] = [handOf(shadcn), handOf(bare), handOf(partly)]

  // Then each is asked for the lines it leaves out, the wizard's own, in its order
  assert.deepEqual(workflowLinesAsked(unignored), [['.prettierignore', ALL_LINES]])
  assert.deepEqual(workflowLinesAsked(noFile), [['.prettierignore', ALL_LINES]])
  assert.deepEqual(workflowLinesAsked(missing), [['.prettierignore', ['.claude/', '.github/workflows/skrymer-ai*.yml']]])
})

test('the workflow\'s files count as left out of Prettier by the wizard\'s lines, any pattern Prettier honours, or .gitignore, and only a root on Prettier is asked', () => {
  // Given roots at the top on Prettier ignoring the workflow's files by the wizard's lines, by other patterns, by .gitignore, and one re-including CLAUDE.md
  const wizard = { ...ON_PRETTIER, '.prettierignore': `node_modules/\n${LINES}` }
  const patterns = { ...ON_PRETTIER, '.prettierignore': '/.claude/**\n/CLAUDE.md\n.github/workflows/*.yml\n' }
  const gitignored = { ...ON_PRETTIER, '.gitignore': '.claude/\nCLAUDE.md\n', '.prettierignore': '.github/\n' }
  const reIncluded = { ...ON_PRETTIER, '.prettierignore': `${LINES}!CLAUDE.md\n` }
  // And a root at the top without Prettier
  const noPrettier = { 'package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }) }

  // When each one's steps by hand are read
  const [byWizard, byPatterns, byGit, reInc, without] = [handOf(wizard), handOf(patterns), handOf(gitignored), handOf(reIncluded), handOf(noPrettier)]

  // Then the ignoring ones and the ones that hold no workflow file under Prettier are asked for nothing, and the re-included one for CLAUDE.md
  assert.deepEqual([byWizard, byPatterns, byGit, without], [[], [], [], []])
  assert.deepEqual(workflowLinesAsked(reInc), [['.prettierignore', ['CLAUDE.md']]])
})

test('a file under an ignored folder stays ignored whatever a later ! line says, as gitignore rules it', () => {
  // Given a root at the top on Prettier ignoring the workflow's files, then re-including a file under .claude/
  const reIncluding = { ...ON_PRETTIER, '.prettierignore': `${LINES}!.claude/settings.json\n` }

  // When its steps by hand are read, and the copy's path judged under a folder line then a ! line for the copy
  const steps = handOf(reIncluding)
  const copy = ignoresPath('eslint/\n!eslint/msw-bans.mjs\n', 'eslint/msw-bans.mjs')

  // Then .claude/ still counts as ignored, so nothing is asked, and the copy under its ignored folder stays ignored
  assert.deepEqual(steps, [])
  assert.equal(copy, true)
})

test('only Prettier 3 and later reads .gitignore, so under Prettier 2 the workflow\'s files count as left out by .prettierignore alone', () => {
  // Given a root at the top on Prettier 2 whose .gitignore ignores every workflow file, and the same on Prettier 3
  const ignores = { '.gitignore': LINES }
  const onTwo = { ...ignores, 'package.json': JSON.stringify({ devDependencies: { prettier: '^2.8.8' } }) }
  const onThree = { ...ignores, ...ON_PRETTIER }

  // When each one's steps by hand are read
  const [two, three] = [handOf(onTwo), handOf(onThree)]

  // Then the one on Prettier 2 is asked for every line, and the one on Prettier 3 for nothing
  assert.deepEqual(workflowLinesAsked(two), [['.prettierignore', ALL_LINES]])
  assert.deepEqual(three, [])
})

test('the .claude/ line counts only when every skill setup installs is ignored, and the workflows line only where the project sits at its repo\'s top', () => {
  // Given a root at the top on Prettier ignoring setup's files under .claude/ one by one, and the shadcn skill alone
  const oneByOne = { ...ON_PRETTIER, '.prettierignore': '.claude/*.json\n.claude/*.mjs\n.claude/skills/shadcn/\nCLAUDE.md\n.github/workflows/skrymer-ai*.yml\n' }
  // And a root at the top of a project in a folder of its repo, whose workflows setup writes at the repo's top, ignoring .claude/ and CLAUDE.md
  const inRepoFolder = { ...ON_PRETTIER, '.prettierignore': '.claude/\nCLAUDE.md\n' }

  // When each one's steps by hand are read, the second as setup reads a project in a folder of its repo
  const [skills, nested] = [handOf(oneByOne), workflowIgnoreSteps(rootOf(inRepoFolder), FORMAT, true)]

  // Then the first is asked for .claude/, as another skill installed there is still formatted, and the second for nothing
  assert.deepEqual(workflowLinesAsked(skills), [['.prettierignore', ['.claude/']]])
  assert.deepEqual(nested, [])
})

test('only format rules that run Prettier on Markdown or YAML ask for the lines, however they name Prettier', () => {
  // Given a root at the top on Prettier ignoring nothing, under format rules reaching the workflow's files or not
  const groups = {
    pack: FORMAT,
    byPath: [{ files: ['**/*.md'], run: [['./node_modules/.bin/prettier', '--write']] }],
    codeOnly: [{ files: ['**/*.{ts,css}'], run: [PRETTIER] }],
    otherFormatter: [{ files: ['**/*.{md,yml}'], run: [['dprint', 'fmt']] }],
    none: [],
  }

  // When each one's steps by hand are read
  const asked = Object.entries(groups).filter(([, each]) => handOf(ON_PRETTIER, each).length)

  // Then only the ones whose Prettier reaches them are asked
  assert.deepEqual(asked.map(([name]) => name), ['pack', 'byPath'])
})

test('Prettier reformats a file of a root or one beside it while it is declared there or above and no ignore file up to the project\'s top leaves it out', () => {
  // Given a shell in desktop/ on Prettier beside a frontend on none, in a project whose top ignores one file of the shell's
  const files = { 'package.json': '{ "devDependencies": { "prettier": "3.10.2" } }', '../.prettierignore': 'desktop/eslint/kept.mjs\n', '../frontend/package.json': '{}', '../../package.json': '{ "devDependencies": { "prettier": "3.10.2" } }' }
  const reformats = reformatsIn(rootOf(files), 'desktop')

  // When files of each are asked about
  // Then the shell's own is reformatted but for the ignored one, and the frontend's not, as nothing in the project declares Prettier for it
  assert.equal(reformats('eslint/shell-rules.mjs'), true)
  assert.equal(reformats('eslint/kept.mjs'), false)
  assert.equal(reformats('eslint/desktop-rules.mjs', '../frontend/'), false)
})
