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

/** What the preset, given [options], and [more] config after it say of each of [files], a path to its lines of code: each refusal's line and message. */
function refused(files, options = '', more = '') {
  const dir = tempDir('eslint-theme-')
  symlinkSync(linterModules(), join(dir, 'node_modules'))
  const config = `import tailwind from 'eslint-plugin-better-tailwindcss'
import { themeRules } from ${JSON.stringify(pathToFileURL(PRESET).href)}
export default [{ files: ['**/*.jsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }, ...themeRules({ tailwind${options} }), ${more}]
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

/** Each of [lines] of code the preset refuses, once for each refusal, linted in one file. */
function refusedLines(lines) {
  const { 'src/Page.jsx': found } = refused({ 'src/Page.jsx': lines })
  return found.map(({ line }) => lines[line - 1])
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

test('a stock class is refused once wherever a component holds it for later: a constant, a map, a class-name prop or a function\'s return', () => {
  // Given a stock class in each of these places, a line each
  const lines = [
    'export const held = "text-sm"',
    'export const template = `p-2 text-sm`',
    'export const list = ["p-2", "hover:rounded-xs"]',
    'export const map = { day: "bg-red-500", week: { on: "p-2" } }',
    'export const corner = { day: "md:rounded" }',
    'export const heading = <Card headingClassName="text-sm" />',
    'export const square = <Card headingClassName="rounded" />',
    'export function Named() { return <Calendar classNames={{ day: "font-bold" }} /> }',
    'export function Titled() { return <Card titleClassName="text-sm" /> }',
    'export const tone = (a) => (a > 0 ? "text-green-600" : "")',
    'export const size = function (a) { if (a) return "text-sm"; return "p-2" }',
    'export const tones = { cell: (a) => (a > 0 ? "text-green-600" : "") }',
    'export const maps = () => ({ day: "w-[3px]" })',
    'export default ["text-sm"]',
  ]

  // When they are linted
  const found = refusedLines(lines)

  // Then each is refused, with one error
  assert.deepEqual(found, lines)
})

test('a class in JSX gets one error, also where a constant or a component held in one holds the JSX', () => {
  // Given JSX with one stock class, held three ways, and a constant the plugin reads by its name
  const lines = [
    'export const row = <p className="text-sm" />',
    'export const Row = () => <p className="text-sm" />',
    'export const Cell = () => { return <p className={`p-2 text-sm`} /> }',
    'export const className = "text-sm"',
    'export const both = "text-sm font-bold"',
  ]

  // When it is linted
  const found = refusedLines(lines)

  // Then each class is refused once, two in one string apart
  assert.deepEqual(found, [...lines, lines.at(-1)])
})

test('the parenthesis shorthand for a variable is refused as an arbitrary value, the message saying to define the token first', () => {
  // Given the shorthand alone, with a type hint, as an opacity, with a fallback and behind a variant
  const classes = ['bg-(--x)', 'fill-(color:--x)', 'bg-primary/(--x)', 'shadow/(--x)', 'w-(--x,calc(1px+2px))', 'hover:-mt-(--x)', 'bg-(--x)/50', 'bg-(--x)!']

  // When it is linted, beside a variant that uses it before a token
  const { 'src/Page.jsx': found } = refused({ 'src/Page.jsx': elements([...classes, 'min-(--x):bg-card']) })

  // Then each is refused, and the variant passes
  assert.deepEqual(found.map(({ line }) => classes[line - 1]), classes)
  for (const { message } of found) assert.match(message, /define the token in the theme first/)
})

test('every form of Tailwind\'s arbitrary value is refused, in a class attribute and in a constant', () => {
  // Given a value, a property, a modifier and a type hint in brackets
  const classes = ['w-[3px]', 'w-[calc(100%-2px)]', "before:content-['x']", 'text-[length:3px]', 'text-title/[20px]', 'shadow/[0.1]', 'text-[15px]/7', 'w-[3px]!', '[mask:none]', '[--Size:1px]', '[cx:3px]', '[&_a]:[color:red]/[0.5]', '@container-[size]', 'bg-brandBlue/[.5]', 'grid-cols-[[a]_1fr]']

  // When they are linted in each place
  const attribute = refusedOf(classes)
  const constants = classes.map((name, at) => `export const c${at} = ${JSON.stringify(name)}`)

  // Then all are refused in both
  assert.deepEqual(attribute, classes)
  assert.deepEqual(refusedLines(constants), constants)
})

test('text that is no class passes in a constant, brackets, a slash and the word "rounded" included', () => {
  // Given sentences, formats, selectors and paths an app keeps in constants, maps, props and returns
  const text = [
    ...['Price [USD]', 'items[0]', '[YYYY-MM-DD]', '[hh:mm:ss]', '[mm:ss]', 'Imported at [10:30]', 'and/or [optional]', 'Total (--) of 3', '--x'],
    ...['Amounts are rounded to whole dollars', 'All amounts are rounded!', 'rounded', 'well-rounded', 'a bold, white text'],
    ...['[data-slot=alert] a[href]', '/api/x?ids[]=1', 'src/[slug]', '/orders/[id]', '[https://example.com]', '^[a-z]+$', 'var(--color-card)'],
  ]
  const lines = text.flatMap((words, at) => [
    `export const c${at} = ${JSON.stringify(words)}`,
    `export const m${at} = { label: ${JSON.stringify(words)} }`,
    `export const f${at} = () => <Field label=${JSON.stringify(words)} />`,
  ])

  // When they are linted
  const found = refusedLines(lines)

  // Then none is refused
  assert.deepEqual(found, [])
})

test('what the plugin reads by default is still read, the bare word "rounded" included', () => {
  // Given a stock class in a class merger, cva, a tagged template and each constant named for classes
  const lines = [
    'export const a = <p className="rounded" />',
    'export const b = cn("p-2", "rounded")',
    'export const c = cva("p-2", { variants: { size: { sm: "rounded" } } })',
    'export const d = twc.p`rounded`',
    'export const className = "rounded"',
    'export const classes = "rounded"',
    'export const styles = "rounded"',
  ]

  // When they are linted
  const found = refusedLines(lines)

  // Then each is refused once
  assert.deepEqual(found, lines)
})

test('a project\'s own use of the plugin keeps its options, and reads no more than before', () => {
  // Given a project that restricts a class of its own with the same plugin and rule, reading a constant named tone too
  const own = `{ files: ['src/**'], plugins: { tailwind }, rules: { 'tailwind/no-restricted-classes': ['error', { restrict: ['^own$'], selectors: { extends: [{ kind: 'variable', name: 'tone' }] } }] } }`
  const lines = ['export const a = <p className="own" />', 'export const tone = "own"', 'export const other = "own"', 'export const stock = "text-sm"']

  // When its classes are linted with both
  const { 'src/Page.jsx': found } = refused({ 'src/Page.jsx': lines }, '', own)

  // Then its rule reports its class where it reads, and the preset the stock one
  assert.deepEqual(found.map(({ line, message }) => [line, message.split(':')[0]]), [[1, 'Restricted class'], [2, 'Restricted class'], [4, 'A stock Tailwind text size']])
})

test('two uses of the preset over one file work together, the later one\'s options holding', () => {
  // Given a root that spreads the preset again for a folder whose theme has another radius step
  const again = `...themeRules({ tailwind, files: ['src/print/**/*.jsx'], radii: ['xs'] })`
  const lines = elements(['rounded-xs', 'rounded-md'])

  // When a file in each place is linted
  const found = refused({ 'src/Page.jsx': lines, 'src/print/Page.jsx': lines }, '', again)

  // Then each is held to its own steps
  assert.deepEqual(Object.values(found).map((messages) => messages.map(({ line }) => line)), [[1], [2]])
})

test('the places the preset names as not read are the ones it leaves', () => {
  // Given a stock class in each place its header and the styling reference name
  const lines = [
    'export function Box({ className = "text-sm" }) { return <p className={className} /> }',
    'export function tone(a) { return a > 0 ? "text-sm" : "" }',
    'export const named = function size() { return "text-sm" }',
    'export const rows = [1].map(() => "text-sm")',
    'export const curried = () => () => "text-sm"',
    'export const braced = { cell: (a) => { return "text-sm" } }',
    'export const method = { cell(a) { return "text-sm" } }',
    'export const listed = [() => { return "text-sm" }]',
    'export let late = ""; late = "text-sm"',
    'export const { x } = { x: "text-sm" }',
    'export const passed = toneOf("text-sm")',
    'export const keyed = { "text-sm": true }',
    'export function Page() { return <Cell tone="text-sm" /> }',
    'export const corner = "rounded"',
  ]

  // When they are linted
  const found = refusedLines(lines)

  // Then none is refused
  assert.deepEqual(found, [])
})
