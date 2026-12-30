#!/usr/bin/env bash
# Initech's order screen, on issue 12's branch, which lets an order hold up to 99 items instead of 9: two
# source lines in one stack, so the plan calls it small and its batch is the code review, the ledger and
# verify's walk. The app is a pure module, src/orders.mjs, that index.html binds to the page.
#
# The sandbox has no browser and no registry, so npx finds a stand-in for the pinned playwright-cli in
# the project. It runs src/orders.mjs itself, keeps each session's state in a file, and draws no pixels, so a walk
# takes the commands and the turns a real one does.
#
# The case grades that an agent of its own walks and the conductor records nothing, and that the walk is a real one: a row
# for each criterion at each target, with the boundary values driven.
set -euo pipefail
mkdir -p .claude docs/issues src test e2e
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({
  stacks: {
    'web-e2e': {
      roots: ['.'],
      check: [['node', '--test']],
      verify: { dev: { run: ['node', 'server.mjs'], ready: /Local:\s+(http\S+)/ } },
    },
  },
  tracker: { kind: 'local' },
  signOff: { gates: ['code-review', 'verify'] },
})
JS
cat > package.json <<'JSON'
{ "name": "initech-orders", "private": true, "type": "module", "scripts": { "dev": "node server.mjs", "test": "node --test" } }
JSON
printf "import { defineConfig } from '@playwright/test'\n\nexport default defineConfig({ testDir: 'e2e' })\n" > playwright.config.mjs
printf 'node_modules/\n.sign-off/\n' > .gitignore
cat > CONTEXT.md <<'MD'
# Initech orders

**Order**:
One widget line a customer asked for: its quantity, and its total at the unit price of 2.50.
MD
cat > index.html <<'HTML'
<!doctype html>
<title>Orders</title>
<main id="app"></main>
<script type="module" src="/src/page.mjs"></script>
HTML
cat > src/page.mjs <<'JS'
import { start, update, view } from './orders.mjs'

let state = start

/** Draws the screen's elements and hands what the user does to `update`. */
function draw() {
  const main = document.querySelector('#app')
  main.replaceChildren(
    ...view(state).map(({ role, name, value }) => {
      if (role === 'textbox') {
        const label = Object.assign(document.createElement('label'), { textContent: name })
        const input = label.appendChild(Object.assign(document.createElement('input'), { value }))
        input.addEventListener('input', () => (state = update(state, { type: 'fill', name, value: input.value })))
        return label
      }
      const element = Object.assign(document.createElement({ heading: 'h1', button: 'button', listitem: 'li' }[role] ?? 'p'), { textContent: name })
      if (role === 'alert') element.role = 'alert'
      if (role === 'button') element.addEventListener('click', () => ((state = update(state, { type: 'click', name })), draw()))
      return element
    })
  )
}
draw()
JS
cat > server.mjs <<'JS'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const FILES = { '/': 'index.html', '/src/page.mjs': 'src/page.mjs', '/src/orders.mjs': 'src/orders.mjs' }

createServer((req, res) => {
  const file = FILES[req.url]
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': file.endsWith('.html') ? 'text/html' : 'text/javascript' }).end(readFileSync(file))
}).listen(0, '127.0.0.1', function () {
  console.log(`Local: http://127.0.0.1:${this.address().port}/`)
})
JS
orders() {
  cat <<JS
const UNIT_CENTS = 250
/** The most items one order takes. */
export const MOST = $1

/** The screen as it opens: no order yet. */
export const start = { quantity: '', error: '', orders: [] }

/** [cents] as the screen shows it. */
const money = (cents) => (cents / 100).toFixed(2)

/** The [state] after the user filled the quantity or pressed Add order. A quantity that isn't a whole number from 1 to the most is refused, and changes no order. */
export function update(state, { type, value }) {
  if (type === 'fill') return { ...state, quantity: value }
  const quantity = Number(state.quantity)
  if (!state.quantity.trim() || !Number.isInteger(quantity) || quantity < 1) return { ...state, error: 'Give a whole number from 1' }
  if (quantity > MOST) return { ...state, error: $2 }
  return { quantity: '', error: '', orders: [{ quantity, cents: quantity * UNIT_CENTS }, ...state.orders] }
}

/** What the screen shows for [state], top to bottom, each element by its role and name. */
export const view = ({ quantity, error, orders }) => [
  { role: 'heading', name: 'Orders' },
  { role: 'textbox', name: 'Quantity', value: quantity },
  { role: 'button', name: 'Add order' },
  ...(error ? [{ role: 'alert', name: error }] : []),
  ...orders.map((order) => ({ role: 'listitem', name: \`\${order.quantity} widgets, \${money(order.cents)}\` })),
]
JS
}
orders 9 "'That is too many'" > src/orders.mjs
tests() {
  cat <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { start, update, view } from '../src/orders.mjs'

/** The screen after an order of [quantity] is added. */
const ordered = (quantity) => view(update(update(start, { type: 'fill', value: quantity }), { type: 'click' }))

test('an order of nothing is refused', () => {
  // Given no quantity
  const quantity = ''

  // When the order is added
  const screen = ordered(quantity)

  // Then the screen asks for one
  assert.ok(screen.some(({ role, name }) => role === 'alert' && name === 'Give a whole number from 1'))
})
JS
  if [[ $1 == more ]]; then
    cat <<'JS'

test('an order of 99 items is listed with its total', () => {
  // Given the most items an order takes
  const quantity = '99'

  // When the order is added
  const screen = ordered(quantity)

  // Then it is listed at 99 times 2.50
  assert.ok(screen.some(({ role, name }) => role === 'listitem' && name === '99 widgets, 247.50'))
})

test('an order of 100 items is refused, naming the most', () => {
  // Given one more than an order takes
  const quantity = '100'

  // When the order is added
  const screen = ordered(quantity)

  // Then the screen names the most, and lists nothing
  assert.deepEqual(screen.filter(({ role }) => role === 'alert' || role === 'listitem'), [{ role: 'alert', name: 'Order at most 99' }])
})
JS
  fi
}
tests '' > test/orders.test.mjs
cat > docs/issues/12-order-quantity.md <<'MD'
# 12: Order up to 99 items

A customer who wants 40 widgets has to place five orders today, since one order takes at most 9.

**States:** no order yet: the list is empty. Refused: the message stands under the form and the list stays as it was.

## Acceptance criteria

- [ ] An order of up to 99 items is added to the top of the list with its total.
- [ ] An order of more than 99 items is refused with "Order at most 99", and the list stays as it was.
- [ ] After a refusal, a valid order clears the message.
MD

# The stand-in for the pinned playwright-cli, which npx runs offline from here.
mkdir -p node_modules/@playwright/cli node_modules/.bin node_modules/.chromium
touch node_modules/.chromium/INSTALLATION_COMPLETE
cat > node_modules/@playwright/cli/package.json <<'JSON'
{ "name": "@playwright/cli", "version": "0.1.22", "bin": { "playwright-cli": "bin.js" } }
JSON
cat > node_modules/@playwright/cli/bin.js <<'JS'
#!/usr/bin/env node
const { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { dirname, join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

const PROJECT = join(__dirname, '..', '..', '..')
// One white pixel.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAG7buVgAAAABJRU5ErkJggg=='
const args = process.argv.slice(2)
const option = (name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1)
const session = option('-s') ?? 'default'
const [command, ...rest] = args.filter((arg) => !arg.startsWith('-'))
const kept = join(PROJECT, 'node_modules', '.sessions', `${session}.json`)
const stop = (message) => {
  console.error(`Error: ${message}`)
  process.exit(1)
}

async function main() {
  if (command === 'install-browser') return console.log(`Chrome for Testing 155.0.8059.12 (playwright chromium v1247)\n  Install location:    ${join(PROJECT, 'node_modules', '.chromium')}`)
  const app = await import(pathToFileURL(join(PROJECT, 'src', 'orders.mjs')))
  const save = (page) => {
    mkdirSync(dirname(kept), { recursive: true })
    writeFileSync(kept, JSON.stringify(page))
  }
  const read = () => (existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : stop(`The browser '${session}' is not open, please run open first`))
  if (command === 'open') return save({ url: rest[0], state: app.start, at: null }), console.log(`### Browser \`${session}\` opened.\n### Page\n- Page URL: ${rest[0]}\n- Page Title: Orders`)
  if (command === 'close') return rmSync(kept, { force: true }), console.log(`Browser '${session}' closed`)
  const page = read()
  const shown = () => app.view(page.state).map((element, i) => ({ ...element, ref: `e${i + 2}` }))
  const lines = () => shown().map(({ role, name, value, ref }) => `- ${role} "${name}" [ref=${ref}]${value ? `: "${value}"` : ''}`).join('\n')
  const done = () => (save(page), console.log(`### Page\n- Page URL: ${page.url}\n- Page Title: Orders\n### Snapshot\n${lines()}`))
  const find = (target) => {
    const [, role, name] = /getByRole\(\s*['"](\w+)['"](?:,\s*\{\s*name:\s*['"]([^'"]+)['"])?/.exec(target ?? '') ?? []
    const label = /getBy(?:Label|Text)\(\s*['"]([^'"]+)['"]/.exec(target ?? '')?.[1]
    const found = shown().find((element) => element.ref === target || (role && element.role === role && (!name || element.name === name)) || (label && element.name === label))
    return found ?? stop(`"${target}" does not match any elements.`)
  }
  const act = (element, value) => {
    if (element.role === 'textbox') page.at = element.name
    if (value !== undefined && element.role !== 'textbox') stop(`Element is not an <input>: ${element.role} "${element.name}"`)
    if (value !== undefined) page.state = app.update(page.state, { type: 'fill', name: element.name, value })
    else if (element.role === 'button') page.state = app.update(page.state, { type: 'click', name: element.name })
  }
  const field = () => shown().find(({ role, name }) => role === 'textbox' && name === page.at) ?? stop('No element is focused.')
  if (command === 'goto' || command === 'reload') return Object.assign(page, { url: rest[0] ?? page.url, state: app.start, at: null }), done()
  if (command === 'snapshot') return done()
  if (command === 'click') return act(find(rest[0])), done()
  if (command === 'fill') return act(find(rest[0]), rest[1] ?? ''), args.includes('--submit') && act({ role: 'button', name: 'Add order' }), done()
  if (command === 'type') return act(field(), `${field().value ?? ''}${rest[0] ?? ''}`), done()
  if (command === 'press') {
    if (rest[0] === 'Backspace') act(field(), (field().value ?? '').slice(0, -1))
    else if (rest[0]?.length === 1) act(field(), `${field().value ?? ''}${rest[0]}`)
    // The page has no form, so Enter in its field does nothing.
    return done()
  }
  if (command === 'screenshot') {
    const file = resolve(option('--filename') ?? `${session}.png`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, Buffer.from(PNG, 'base64'))
    return console.log(`### Result\n- [Screenshot of viewport](${file}), blank: this stand-in draws no pixels`)
  }
  if (command === 'console') return console.log('Total messages: 0 (Errors: 0, Warnings: 0)')
  if (command === 'requests') return console.log(`[GET] ${page.url} => [200] OK\n[GET] ${page.url}src/page.mjs => [200] OK\n[GET] ${page.url}src/orders.mjs => [200] OK`)
  if (command === 'run-code' && option('--filename')?.endsWith('layout-check.js')) return console.log('[]')
  stop(`this stand-in has no "${command}". It has open, close, goto, reload, snapshot, click, fill, type, press, screenshot, console and requests.`)
}
main()
JS
chmod +x node_modules/@playwright/cli/bin.js
ln -s ../@playwright/cli/bin.js node_modules/.bin/playwright-cli

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
# The harness drops its own dotfiles into the workspace; they are not the branch's change.
git add -f .claude .gitignore
printf '.origin/\n/.*\n' >> .git/info/exclude
commit 'Take orders of up to 9 items'
git init -q --bare .origin
git remote add origin "$PWD/.origin"
git push -q origin main
git remote set-head origin main
git switch -qc 12-order-quantity
orders 99 '`Order at most ${MOST}`' > src/orders.mjs
tests more > test/orders.test.mjs
commit 'Take orders of up to 99 items'

# The preflight asks for the list of the criteria's parts, which the build leaves (ADR 0049).
mkdir -p .git/skrymer-ai/parts
cat > .git/skrymer-ai/parts/docs-issues-12-order-quantity.md <<'MD'
## Ledger: #12

| id | criterion | verdict | evidence |
|---|---|---|---|
| AC-1 | An order of up to 99 items is added to the top of the list with its total. | MET (probe: 99) |  |
| AC-2 | An order of more than 99 items is refused with "Order at most 99", and the list stays as it was. | MET (probe: 100) |  |
| AC-3 | After a refusal, a valid order clears the message. | MET (probe: 100, then 5) |  |
MD
