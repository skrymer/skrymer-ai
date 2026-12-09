import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './temp-dir.mjs'
import { NewError, apply, creators, plan, readAnswers } from './new.mjs'

const emptyDir = () => tempDir('skrymer-new-')
/** A stand-in pack that builds the stack `web` from two steps. */
const fake = { web: { title: 'Web', steps: ({ name }) => [{ name: 'Scaffold', run: ['true', name] }] } }

test('the installed packs offer React as a stack to build', async () => {
  // Given the plugins beside core

  // When the packs that can start a stack are found
  const found = await creators()

  // Then react is among them, titled for the wizard's list
  assert.equal(found.react.title, 'React SPA')
})

test('an answers file naming React plans its scaffold, then setup, the settings and a commit', async () => {
  // Given an empty folder and answers naming a React SPA called shop
  const dir = emptyDir()
  const answers = readAnswers('{ "name": "shop", "stacks": ["react"] }', 'shop.json', await creators())

  // When the wizard plans
  const steps = plan(dir, answers, await creators())

  // Then shadcn scaffolds first, and the workflow is set up, its settings written and the result committed last
  assert.ok(steps[0].run.some((arg) => arg.startsWith('shadcn@')))
  assert.deepEqual(steps.slice(-5).map(({ name }) => name), ['Make the git repository', 'Set up the workflow', 'Write .claude/settings.json', 'Stage the project', 'Commit'])
  assert.match(steps.at(-1).run.join(' '), /Start shop on the skrymer-ai workflow/)
})

test('a folder that is not empty is refused, naming what is in it', () => {
  // Given a folder holding a file
  const dir = emptyDir()
  writeFileSync(join(dir, 'notes.md'), 'mine')

  // When the wizard plans there
  const planning = () => plan(dir, { name: 'shop', stacks: ['web'] }, fake)

  // Then it refuses and names the file, so nothing is overwritten
  assert.throws(planning, (error) => error instanceof NewError && /not empty \(notes\.md\)/.test(error.message))
})

test('the answers file itself may sit in the folder', () => {
  // Given an otherwise empty folder holding the answers file
  const dir = emptyDir()
  const file = join(dir, 'answers.json')
  writeFileSync(file, '{}')

  // When the wizard plans there
  const steps = plan(dir, { name: 'shop', stacks: ['web'] }, fake, file)

  // Then the folder counts as empty
  assert.equal(steps[0].name, 'Scaffold')
})

test('answers that are not JSON, lack a valid name, or name no known stack are refused with the reason', () => {
  // Given three broken answers files
  const cases = [
    ['{ name: shop }', /not valid JSON/],
    ['{ "name": "My Shop", "stacks": ["web"] }', /"name" must be lowercase/],
    ['{ "name": "shop", "stacks": ["vue"] }', /no pack builds vue; the stacks are web/],
  ]

  // When each is read
  // Then each refusal names the file and what is wrong
  for (const [text, reason] of cases) assert.throws(() => readAnswers(text, 'a.json', fake), (error) => error instanceof NewError && error.message.startsWith('a.json') && reason.test(error.message))
})

test('apply writes, edits and moves files up, and skips a step whose `unless` path exists', () => {
  // Given an empty folder and steps that make a folder, move it up, write, edit, and init git unless present
  const dir = emptyDir()
  mkdirSync(join(dir, '.git'))
  const steps = [
    { name: 'Scaffold', run: ['sh', '-c', 'mkdir -p shop && echo hi > shop/a.txt && echo x > shop/.hidden'] },
    { name: 'Move', hoist: 'shop' },
    { name: 'Write', write: 'src/b.txt', content: () => 'b' },
    { name: 'Edit', edit: 'a.txt', change: (text) => text.toUpperCase() },
    { name: 'Git', run: ['false'], unless: '.git' },
  ]

  // When they are applied
  apply(dir, steps)

  // Then the scaffold sits in the root, dotfiles too, the write and edit landed, and the failing step never ran
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'HI\n')
  assert.ok(existsSync(join(dir, '.hidden')) && !existsSync(join(dir, 'shop')))
  assert.equal(readFileSync(join(dir, 'src/b.txt'), 'utf8'), 'b')
})

test('a failing step stops the wizard, naming the step', () => {
  // Given a step whose command fails
  const steps = [{ name: 'Scaffold the app', run: ['false'] }]

  // When it is applied
  const applying = () => apply(emptyDir(), steps)

  // Then the error names the step and its exit
  assert.throws(applying, (error) => error instanceof NewError && /step 1, Scaffold the app, failed \(exit 1\)/.test(error.message))
})

test('a file step that fails is named too, not left as a stack trace', () => {
  // Given an edit of a file that isn't there
  const steps = [{ name: 'Add the test scripts', edit: 'package.json', change: (text) => text }]

  // When it is applied
  const applying = () => apply(emptyDir(), steps)

  // Then the error names the step and the cause
  assert.throws(applying, (error) => error instanceof NewError && /step 1, Add the test scripts, failed \(ENOENT/.test(error.message))
})

test('an app named like a folder inside its own scaffold moves up whole, leaving out what the step drops', () => {
  // Given a scaffold in src/ that holds src/ and node_modules/
  const dir = emptyDir()
  mkdirSync(join(dir, 'src/src'), { recursive: true })
  mkdirSync(join(dir, 'src/node_modules/x'), { recursive: true })
  writeFileSync(join(dir, 'src/src/main.ts'), 'main')

  // When it is moved up, dropping node_modules
  apply(dir, [{ name: 'Move', hoist: 'src', drop: ['node_modules'] }])

  // Then the inner src is the root's src, and node_modules is gone
  assert.equal(readFileSync(join(dir, 'src/main.ts'), 'utf8'), 'main')
  assert.ok(!existsSync(join(dir, 'node_modules')))
})

test('an answers file in the folder is left out of the first commit', () => {
  // Given an otherwise empty folder holding app.json
  const dir = emptyDir()
  const file = join(dir, 'app.json')
  writeFileSync(file, '{}')

  // When the wizard plans there
  const stage = plan(dir, { name: 'shop', stacks: ['web'] }, fake, file).find(({ name }) => name === 'Stage the project')

  // Then staging excludes it by pathspec
  assert.deepEqual(stage.run, ['git', 'add', '--all', '--', '.', ':!app.json'])
})
