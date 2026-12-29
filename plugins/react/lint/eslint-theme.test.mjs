import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import { ESLINT, THEME_LINTER } from '../../web-e2e/lint/eslint-pin.mjs'

const PRESET = join(import.meta.dirname, 'eslint-theme.mjs')

/** Where npx keeps the plugin the preset reads class names with, installed on first use beside the Tailwind it reads. */
const linterModules = () => {
  const path = execFileSync('npx', ['-y', ...[ESLINT, ...THEME_LINTER].flatMap((name) => ['-p', name]), 'node', '-p', 'process.env.PATH'], { encoding: 'utf8' })
  return dirname(path.split(':').find((folder) => /_npx\/[^/]+\/node_modules\/\.bin$/.test(folder)))
}

/** What the preset, given [options], says of each of [files], a path to its lines of code: each refusal's line and message. */
function refused(files, options = '') {
  const dir = tempDir('eslint-theme-')
  symlinkSync(linterModules(), join(dir, 'node_modules'))
  const config = `import tailwind from 'eslint-plugin-better-tailwindcss'
import { themeRules } from ${JSON.stringify(pathToFileURL(PRESET).href)}
export default [{ files: ['**/*.jsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }, ...themeRules({ tailwind${options} })]
`
  for (const [path, lines] of Object.entries({ 'eslint.config.mjs': [config], ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), lines.join('\n'))
  }
  const { stdout, stderr } = spawnSync('npx', ['-y', ESLINT, '--format', 'json', '.'], { cwd: dir, encoding: 'utf8' })
  assert.ok(stdout, stderr)
  const results = JSON.parse(stdout).filter(({ filePath }) => !filePath.endsWith('eslint.config.mjs'))
  for (const { messages } of results) assert.deepEqual(messages.filter(({ fatal }) => fatal), [])
  return Object.fromEntries(results.map(({ filePath, messages }) => [filePath.slice(dir.length + 1), messages.map(({ line, message }) => ({ line, message }))]))
}

/** A line of JSX for each of [classes], an element with that class alone. */
const elements = (classes) => classes.map((name, at) => `export const e${at} = <p className="${name}" />`)

/** Those of [classes] the preset refuses, linted in one file. */
function refusedOf(classes, options) {
  const { 'src/Page.jsx': found } = refused({ 'src/Page.jsx': elements(classes) }, options)
  return classes.filter((_, at) => found.some(({ line }) => line === at + 1))
}

/** The part of the frontend-dev skill on styling, which the preset holds the finished code to. */
const STYLING = readFileSync(join(import.meta.dirname, '../skills/frontend-dev/SKILL.md'), 'utf8').split(/^## /m).find((part) => part.startsWith('Styling'))

test('a stock colour, size, weight or radius and an arbitrary value are refused, behind any variant, opacity or important mark', () => {
  // Given elements each styled with one class the app's theme should name
  const classes = [
    ...['text-sm', 'font-bold', 'bg-gray-500', 'bg-[#1f2328]', 'text-white', 'rounded-xs', 'rounded', 'text-[15px]', 'grid-cols-[1fr_auto]'],
    ...['hover:text-2xl', 'dark:md:bg-black/80', 'data-[state=open]:font-medium', '[&_svg]:text-xs', 'text-lg/7', '!text-base', 'text-base!', '-mt-[3px]', 'bg-primary/[0.08]'],
    ...['border-x-red-200', 'from-mist-50', 'rounded-tl-xs', '[mask-type:luminance]'],
  ]

  // When they are linted
  const found = refusedOf(classes)

  // Then every one is refused
  assert.deepEqual(found, classes)
})

test('the theme\'s own tokens pass, as do shapes, spacing, a class with no value of its own and an arbitrary variant', () => {
  // Given elements styled by tokens and by classes that restate no value
  const classes = [
    ...['text-title', 'font-strong', 'font-sans', 'bg-card', 'text-muted-foreground', 'bg-warning/50', 'bg-brand-500', 'text-xl-title'],
    ...['rounded-full', 'rounded-none', 'rounded-md', 'rounded-t-lg', 'gap-4', 'p-6', 'bg-transparent', 'text-current', 'border', 'border-b', 'text-center', 'whitespace-normal'],
    ...['[&_svg]:size-4', 'hover:[&>[data-open]]:p-4', 'data-[state=open]:bg-card'],
  ]

  // When they are linted
  const found = refusedOf(classes)

  // Then none is refused
  assert.deepEqual(found, [])
})

test('a class is refused where cn or a template builds it, each message saying to define the token in the theme first', () => {
  // Given a component building its classes in code
  const files = { 'src/features/order/Row.jsx': ["export const row = (on) => <tr className={cn('flex', on && 'text-sm')} />", 'export const cell = (on) => <td className={`p-2 ${on ? "font-bold" : ""}`} />', "export const other = <td className={cn('bg-gray-500', 'rounded-xs', 'w-[3px]')} />"] }

  // When it is linted
  const { 'src/features/order/Row.jsx': found } = refused(files)

  // Then each is refused on its line, by the rule's name for it
  assert.deepEqual(found.map(({ line }) => line), [1, 2, 3, 3, 3])
  for (const { message } of found) assert.match(message, /define the token in the theme first/)
})

test('what shadcn copies in is not judged, nor a file outside the app\'s source', () => {
  // Given stock classes in shadcn's components, beside one of the app's own components and in a script
  const lines = elements(['text-sm'])
  const files = { 'src/components/ui/button.jsx': lines, 'src/components/OrderCard.jsx': lines, 'scripts/email.jsx': lines }

  // When they are linted
  const found = refused(files)

  // Then only the app's own component is refused
  assert.deepEqual(Object.entries(found).filter(([, messages]) => messages.length).map(([path]) => path), ['src/components/OrderCard.jsx'])
})

test('a test\'s classes are not judged, as one of the class merger has to name the stock class it replaces', () => {
  // Given a stock class in a component's test and in a spec, beside one in the app's own component
  const lines = elements(['text-sm'])
  const files = { 'src/lib/utils.test.jsx': lines, 'src/lib/merge.spec.jsx': lines, 'src/lib/latest.jsx': lines }

  // When they are linted
  const found = refused(files)

  // Then only the component is refused
  assert.deepEqual(Object.entries(found).filter(([, messages]) => messages.length).map(([path]) => path), ['src/lib/latest.jsx'])
})

test('a root whose theme defines other radius steps names them', () => {
  // Given a theme that defines xs and md alone
  const classes = ['rounded-xs', 'rounded-md', 'rounded-lg']

  // When its classes are linted with those steps
  const found = refusedOf(classes, ", radii: ['xs', 'md']")

  // Then only the step it lacks is refused
  assert.deepEqual(found, ['rounded-lg'])
})

test('the classes the frontend-dev skill names as stock are refused, and the ones it names as the theme\'s pass', () => {
  // Given the classes the skill's styling section gives as examples of each
  const stock = ['text-sm', 'text-2xl', 'font-bold', 'rounded-xs', 'text-gray-500', 'text-white', 'text-[15px]', 'bg-[#1f2328]']
  const tokens = ['text-title', 'text-body', 'rounded-full', 'rounded-none', 'gap-4', 'p-6', 'bg-card', 'text-muted-foreground', 'text-destructive', 'bg-transparent', 'text-current', 'fill-current']
  for (const name of [...stock, ...tokens]) assert.ok(STYLING.includes(`\`${name}\``) || STYLING.includes(name), `the skill no longer names ${name}`)

  // When they are linted
  const found = refusedOf([...stock, ...tokens])

  // Then the preset draws the line where the skill does
  assert.deepEqual(found, stock)
})
